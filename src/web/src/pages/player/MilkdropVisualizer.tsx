import { useEffect, useRef, useState, type RefObject } from "react";

// MilkDrop presets rendered with Butterchurn (WebGL 2), driven by the break music. The library and
// its presets are loaded only when this background is chosen. Displays without WebGL 2 (GPUs or
// drivers limited to OpenGL ES 2, or blocklisted by the browser) get a Canvas 2D spectrum instead.

const PRESET_SECONDS = 30;
const GESTURE_EVENTS = ["pointerdown", "keydown", "touchstart"] as const;
const BLEND_SECONDS = 5.7;

type Visualizer = {
  connectAudio: (node: AudioNode) => void;
  loadPreset: (preset: unknown, blendTime: number) => void;
  setRendererSize: (width: number, height: number) => void;
  render: () => void;
};

// An <audio> element can feed only one MediaElementSource ever, and once it does its sound goes
// through that AudioContext, so the context is kept for the element's whole life.
const audioGraphs = new WeakMap<HTMLMediaElement, { context: AudioContext; source: MediaElementAudioSourceNode }>();
let sharedContext: AudioContext | null = null;

function getContext() {
  sharedContext ??= new AudioContext();
  return sharedContext;
}

// Cross-origin media without CORS would play as silence once routed through Web Audio, so only
// same-origin break music is connected; otherwise the visuals run without audio.
function canRouteAudio(audio: HTMLMediaElement) {
  const src = audio.currentSrc || audio.src;
  if (!src) return false;
  try {
    return new URL(src, window.location.href).origin === window.location.origin || Boolean(audio.crossOrigin);
  } catch {
    return false;
  }
}

async function connectBreakAudio(audio: HTMLMediaElement): Promise<AudioNode | null> {
  const existing = audioGraphs.get(audio);
  if (existing) return existing.source;
  if (!canRouteAudio(audio)) return null;
  const context = getContext();
  if (context.state !== "running") {
    try {
      await context.resume();
    } catch {
      // Not allowed yet; try again when the music starts.
    }
  }
  // A suspended context would mute the music, so never route through one.
  if (context.state !== "running" || audioGraphs.has(audio)) return audioGraphs.get(audio)?.source ?? null;
  const source = context.createMediaElementSource(audio);
  source.connect(context.destination);
  audioGraphs.set(audio, { context, source });
  return source;
}

// Both packages are webpack UMD bundles whose real export sits under `default`; depending on how the
// bundler wraps CommonJS it can arrive nested one or two levels deep, so look for the function.
function unwrapModule(module: unknown, member: string): any {
  let current: any = module;
  for (let depth = 0; depth < 4 && current; depth++) {
    if (typeof current[member] === "function") return current;
    current = current.default;
  }
  throw new Error(`The visualizer library did not load correctly (no ${member}).`);
}

export function supportsWebGL2() {
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
}

type Renderer = {
  connect: (node: AudioNode) => void;
  resize: (width: number, height: number) => void;
  render: () => void;
  dispose: () => void;
};

// Mirrored bars around the centre line with a slowly turning hue. Without audio it drifts on its
// own so the screen is never frozen.
function createSpectrumRenderer(canvas: HTMLCanvasElement): Renderer {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This display supports neither WebGL 2 nor Canvas 2D.");
  let analyser: AnalyserNode | null = null;
  let bins = new Uint8Array(0);
  const BARS = 64;
  const levels = new Float32Array(BARS);
  const started = performance.now();

  return {
    connect(node) {
      analyser = node.context.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.8;
      node.connect(analyser);
      bins = new Uint8Array(analyser.frequencyBinCount);
    },
    resize(width, height) {
      // Resizing clears the canvas to transparent; start from solid black so trails fade to black.
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, width, height);
    },
    render() {
      const { width, height } = canvas;
      const t = (performance.now() - started) / 1000;
      if (analyser) analyser.getByteFrequencyData(bins);
      // Use the lower ~70% of bins; the top end is mostly empty for music.
      const usable = Math.max(1, Math.floor(bins.length * 0.7));
      let energy = 0;
      for (let i = 0; i < BARS; i++) {
        let target: number;
        if (analyser && bins.length) {
          const start = Math.floor((i / BARS) ** 1.6 * usable);
          const end = Math.max(start + 1, Math.floor(((i + 1) / BARS) ** 1.6 * usable));
          let sum = 0;
          for (let b = start; b < end; b++) sum += bins[b];
          target = sum / (end - start) / 255;
        } else {
          target = 0.12 + 0.1 * Math.sin(t * 1.3 + i * 0.35) * Math.sin(t * 0.7 + i * 0.11);
        }
        levels[i] += (target - levels[i]) * 0.35;
        energy += levels[i];
      }
      energy /= BARS;

      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "rgba(0, 0, 0, 0.25)";
      ctx.fillRect(0, 0, width, height);

      const hue = (t * 12) % 360;
      const glow = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, Math.max(width, height) * 0.6);
      glow.addColorStop(0, `hsla(${hue}, 80%, 45%, ${0.02 + energy * 0.12})`);
      glow.addColorStop(1, "hsla(0, 0%, 0%, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);

      ctx.globalCompositeOperation = "lighter";
      const slot = width / 2 / BARS;
      const mid = height / 2;
      for (let i = 0; i < BARS; i++) {
        const h = Math.max(2, levels[i] * height * 0.42);
        ctx.fillStyle = `hsla(${(hue + i * 3) % 360}, 90%, ${50 + levels[i] * 20}%, 0.85)`;
        const w = slot * 0.7;
        const offset = i * slot + slot * 0.15;
        ctx.fillRect(width / 2 + offset, mid - h, w, h * 2);
        ctx.fillRect(width / 2 - offset - w, mid - h, w, h * 2);
      }
    },
    dispose() {
      analyser?.disconnect();
      analyser = null;
    },
  };
}

export default function MilkdropVisualizer({ audioRef }: { audioRef?: RefObject<HTMLAudioElement | null> }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [failed, setFailed] = useState("");

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let frame = 0;
    let presetTimer = 0;
    let visualizer: Renderer | null = null;
    let connected = false;
    let onPlay: (() => void) | null = null;

    const resize = () => {
      if (!visualizer || !canvas) return;
      const width = canvas.clientWidth || window.innerWidth;
      const height = canvas.clientHeight || window.innerHeight;
      canvas.width = Math.round(width * window.devicePixelRatio);
      canvas.height = Math.round(height * window.devicePixelRatio);
      visualizer.resize(canvas.width, canvas.height);
    };

    const tryConnect = async () => {
      const audio = audioRef?.current;
      if (!audio || connected || !visualizer) return;
      const node = await connectBreakAudio(audio).catch(() => null);
      if (node && visualizer && !cancelled) {
        visualizer.connect(node);
        connected = true;
      }
    };

    (async () => {
      try {
        if (supportsWebGL2()) {
          const [butterchurnModule, presetsModule] = await Promise.all([
            import("butterchurn"),
            import("butterchurn-presets"),
          ]);
          if (cancelled) return;
          const butterchurn = unwrapModule(butterchurnModule, "createVisualizer");
          const presetPack = unwrapModule(presetsModule, "getPresets");
          const presets: Record<string, unknown> = presetPack.getPresets();
          const presetNames = Object.keys(presets);
          const milkdrop = butterchurn.createVisualizer(getContext(), canvas, {
            width: canvas.clientWidth || window.innerWidth,
            height: canvas.clientHeight || window.innerHeight,
            pixelRatio: window.devicePixelRatio || 1,
          }) as Visualizer;
          visualizer = {
            connect: (node) => milkdrop.connectAudio(node),
            resize: (width, height) => milkdrop.setRendererSize(width, height),
            render: () => milkdrop.render(),
            dispose: () => {},
          };
          const nextPreset = (blend: number) => {
            if (cancelled || presetNames.length === 0) return;
            const name = presetNames[Math.floor(Math.random() * presetNames.length)];
            milkdrop.loadPreset(presets[name], blend);
          };
          nextPreset(0);
          presetTimer = window.setInterval(() => nextPreset(BLEND_SECONDS), PRESET_SECONDS * 1000);
        } else {
          console.warn("WebGL 2 is not available on this display; using the Canvas 2D visualizer instead of MilkDrop.");
          visualizer = createSpectrumRenderer(canvas);
        }
        resize();

        await tryConnect();
        onPlay = () => void tryConnect();
        audioRef?.current?.addEventListener("play", onPlay);
        // The audio graph can only start after a tap; connect on the first one, even when the
        // music was already playing (so no new "play" event comes).
        for (const name of GESTURE_EVENTS) window.addEventListener(name, onPlay, { capture: true, passive: true });

        const draw = () => {
          if (cancelled || !visualizer) return;
          visualizer.render();
          frame = window.requestAnimationFrame(draw);
        };
        draw();
      } catch (error) {
        console.error("Visualizer could not start:", error);
        if (!cancelled) setFailed(`The visualizer could not start: ${error instanceof Error ? error.message : String(error)}`);
      }
    })();

    window.addEventListener("resize", resize);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      window.clearInterval(presetTimer);
      window.removeEventListener("resize", resize);
      if (onPlay) {
        audioRef?.current?.removeEventListener("play", onPlay);
        for (const name of GESTURE_EVENTS) window.removeEventListener(name, onPlay, { capture: true });
      }
      visualizer?.dispose();
      visualizer = null;
    };
  }, [audioRef]);

  return (
    <>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", zIndex: 0, display: "block", filter: "brightness(0.75)" }}
      />
      {failed && <div role="alert" className="player-background-error">{failed}</div>}
    </>
  );
}
