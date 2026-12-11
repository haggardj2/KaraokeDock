/** What the Player shows about keeping the screen awake; canRetry is false when retrying cannot help. */
export type WakeLockNotice = { message: string; canRetry: boolean } | null;

type PageLike = Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> & {
  body?: { append: (node: Node) => void } | null;
  createElement?: Document['createElement'];
};

// Keeps the Player's screen on. Where the page may use the Screen Wake Lock API (HTTPS or
// localhost) it does; elsewhere, such as a Player opened by http://<address> on the network, it
// loops a tiny silent video. Browsers keep the display on while a video with sound plays, which is
// how media apps stay awake over plain HTTP. Starting playback with sound needs a tap, so the
// first tap on the Player starts it if the browser refused it on load.
export function keepPlayerScreenAwake(
  report: (notice: WakeLockNotice) => void,
  page: PageLike = document,
  browser: Pick<Navigator, 'userAgent'> & Partial<Pick<Navigator, 'wakeLock'>> = navigator,
  secureContext: boolean = typeof window === 'undefined' ? true : window.isSecureContext,
) {
  if (browser.userAgent.includes('KaraokeDockTV/')) {
    return { retry: () => {}, dispose: () => {} };
  }

  let disposed = false;
  let pending = false;
  let lock: WakeLockSentinel | null = null;
  let video: HTMLVideoElement | null = null;
  const useWakeLockApi = secureContext && Boolean(browser.wakeLock);
  const tapToKeepAwake: WakeLockNotice = { message: 'Tap the screen to keep it awake.', canRetry: true };
  const unavailable: WakeLockNotice = {
    message: 'This browser cannot keep the screen awake. Set the display\'s screen timeout to Never.',
    canRetry: false,
  };
  const released: WakeLockNotice = { message: 'Screen wake lock was released. The screen may sleep; retry keeping it awake.', canRetry: true };

  async function release(sentinel: WakeLockSentinel) {
    try {
      await sentinel.release();
    } catch (error) {
      console.warn('Could not release Player screen wake lock:', error);
    }
  }

  function keepAwakeVideo() {
    if (video) return video;
    if (!page.createElement || !page.body) return null;
    const element = page.createElement('video');
    element.setAttribute('playsinline', '');
    element.setAttribute('aria-hidden', 'true');
    element.setAttribute('title', 'Keeps the screen awake');
    element.disableRemotePlayback = true;
    element.loop = true;
    element.preload = 'auto';
    // Inside the viewport and barely visible: some browsers only count videos that are on screen.
    Object.assign(element.style, {
      position: 'fixed', right: '0', bottom: '0', width: '2px', height: '2px',
      opacity: '0.01', pointerEvents: 'none', zIndex: '0',
    });
    for (const [src, type] of [['/keep-awake.webm', 'video/webm'], ['/keep-awake.mp4', 'video/mp4']] as const) {
      const source = page.createElement('source');
      source.src = src;
      source.type = type;
      element.append(source);
    }
    page.body.append(element);
    video = element;
    return element;
  }

  async function playVideo() {
    const element = keepAwakeVideo();
    if (!element) {
      report(unavailable);
      return;
    }
    if (!element.paused) return;
    try {
      await element.play();
      if (!disposed) report(null);
    } catch (error) {
      // NotAllowedError: the browser wants a tap before playing sound. The next tap retries.
      if (!disposed && page.visibilityState === 'visible') {
        if ((error as DOMException)?.name !== 'NotAllowedError') console.warn('Could not start the keep-awake video:', error);
        report(tapToKeepAwake);
      }
    }
  }

  async function acquire() {
    if (disposed || pending || page.visibilityState !== 'visible') return;
    if (!useWakeLockApi) {
      pending = true;
      try {
        await playVideo();
      } finally {
        pending = false;
      }
      return;
    }
    if (lock && !lock.released) return;
    pending = true;
    let discarded = false;
    try {
      const sentinel = await browser.wakeLock!.request('screen');
      if (disposed || page.visibilityState !== 'visible') {
        discarded = true;
        await release(sentinel);
        return;
      }
      if (sentinel.released) {
        report(released);
        return;
      }
      lock = sentinel;
      sentinel.addEventListener('release', () => {
        if (lock !== sentinel) return;
        lock = null;
        if (!disposed && page.visibilityState === 'visible') report(released);
      }, { once: true });
      report(null);
    } catch (error) {
      if (!disposed && page.visibilityState === 'visible') {
        // Refused (battery saver, permissions policy): fall back to the video.
        console.warn('Could not keep Player screen awake with a wake lock; using the keep-awake video:', error);
        await playVideo();
      }
    } finally {
      pending = false;
      // Visibility can change again while a stale request is being released.
      if (discarded && !disposed && page.visibilityState === 'visible') void acquire();
    }
  }

  function onVisibilityChange() {
    if (page.visibilityState === 'visible') {
      void acquire();
      return;
    }
    if (lock) {
      const sentinel = lock;
      lock = null;
      void release(sentinel);
    }
    video?.pause();
  }

  page.addEventListener('visibilitychange', onVisibilityChange);
  page.addEventListener('pointerdown', acquire);
  void acquire();
  return {
    retry: () => { void acquire(); },
    dispose: () => {
      disposed = true;
      page.removeEventListener('visibilitychange', onVisibilityChange);
      page.removeEventListener('pointerdown', acquire);
      if (lock) {
        const sentinel = lock;
        lock = null;
        void release(sentinel);
      }
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.remove();
        video = null;
      }
    },
  };
}
