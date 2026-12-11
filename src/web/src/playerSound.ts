// Whether this page may play sound before anyone taps it. Browsers decide per site (Chrome learns
// from past visits; kiosk and app shells allow it), so ask the browser directly: play a short
// silent clip at volume 0 and see whether it is refused.
export async function canPlaySoundWithoutTap(): Promise<boolean> {
  const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  if (activation?.hasBeenActive) return true;
  const probe = new Audio("/keep-awake.mp4");
  probe.volume = 0;
  try {
    await probe.play();
    probe.pause();
    return true;
  } catch (error) {
    // Only NotAllowedError means "blocked"; anything else (a codec gap) says nothing about sound.
    return (error as DOMException)?.name !== "NotAllowedError";
  } finally {
    probe.removeAttribute("src");
    probe.load();
  }
}
