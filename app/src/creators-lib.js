// Pure creator helpers. A creator is a recommendation `handle` ("@name") on your own picks; shared picks have none.
const HOSTS = [
  ['instagram.com', (h) => `https://www.instagram.com/${h}/`],
  ['youtube.com', (h) => `https://www.youtube.com/@${h}`],
  ['youtu.be', (h) => `https://www.youtube.com/@${h}`],
  ['tiktok.com', (h) => `https://www.tiktok.com/@${h}`],
];

/** Profile page for `handle`, from the host of one of their reel links; null if the host is unknown. */
export function profileUrl(handle, postUrl) {
  const h = String(handle ?? '').replace(/^@/, '');
  let host;
  try { host = new URL(postUrl).hostname.toLowerCase(); } catch { return null; }
  const hit = h && HOSTS.find(([d]) => host === d || host.endsWith('.' + d));
  return hit ? hit[1](encodeURIComponent(h)) : null;
}

/** [{ handle, count, latest, profileUrl }], busiest first, ties by handle. Each movie counts once per creator. */
export function creatorsOf(movies) {
  const by = new Map();
  for (const m of movies) {
    for (const handle of new Set((m.recommendations ?? []).map((r) => r.handle).filter(Boolean))) {
      const mine = m.recommendations.filter((r) => r.handle === handle);
      const c = by.get(handle) ?? { handle, count: 0, latest: '', urlAt: '', postUrl: undefined };
      c.count++;
      for (const r of mine) {
        if (r.at >= c.latest) c.latest = r.at;
        if (r.postUrl && r.at >= c.urlAt) { c.urlAt = r.at; c.postUrl = r.postUrl; } // newest rec that has a link
      }
      by.set(handle, c);
    }
  }
  return [...by.values()]
    .sort((a, b) => b.count - a.count || (a.handle < b.handle ? -1 : 1))
    .map(({ handle, count, latest, postUrl }) => ({ handle, count, latest, profileUrl: profileUrl(handle, postUrl) }));
}

/** '' = any creator. */
export const hasCreator = (movie, handle) => !handle || (movie.recommendations ?? []).some((r) => r.handle === handle);
