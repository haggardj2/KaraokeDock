// YouTube video IDs from the URL forms Karaoke Nerds and hosts use.

/**
 * Extract YouTube video ID from various URL formats
 */
export function extractYouTubeVideoId(url: string): string | null {
  if (!url) return null;

  const normalizedUrl = url.trim();
  const directIdMatch = normalizedUrl.match(/^([a-zA-Z0-9_-]{11})$/);
  if (directIdMatch?.[1]) {
    return directIdMatch[1];
  }

  const normalizeVideoId = (candidate: string | null | undefined) =>
    candidate && /^[a-zA-Z0-9_-]{11}$/.test(candidate) ? candidate : null;

  try {
    const parsedUrl = new URL(normalizedUrl);
    const hostname = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
    const segments = parsedUrl.pathname.split('/').filter(Boolean);

    if (hostname === 'youtu.be') {
      return normalizeVideoId(segments[0]);
    }

    if (
      hostname.endsWith('youtube.com') ||
      hostname.endsWith('youtube-nocookie.com')
    ) {
      const queryVideoId = normalizeVideoId(parsedUrl.searchParams.get('v'));
      if (queryVideoId) return queryVideoId;

      if (segments[0] === 'embed' || segments[0] === 'shorts' || segments[0] === 'live') {
        return normalizeVideoId(segments[1]);
      }
    }
  } catch {
    return null;
  }

  return null;
}
