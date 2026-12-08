// Pure helpers for the search overlay (no React, no env): result cards, the stale-response guard.
import { imageUrl } from './tmdb-lib.js';

/** Movies and series from a TMDB search/multi or trending page, as the same card shape creditsToCards makes. People are Task 4's. */
export function resultCards(res) {
  const seen = new Set();
  const out = [];
  for (const r of res?.results ?? []) {
    if ((r.media_type !== 'movie' && r.media_type !== 'tv') || !r.id) continue;
    const key = `${r.media_type}_${r.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const year = parseInt(r.release_date ?? r.first_air_date);
    out.push({ key, mediaType: r.media_type, tmdbId: r.id, title: r.title ?? r.name ?? '', year: year || null, posterUrl: imageUrl(r.poster_path, 'w342'), rating: r.vote_average ?? 0 });
  }
  return out;
}

/** One request in flight: start() aborts the previous one; its `live()` is false once superseded or cancelled, so a late answer is dropped. */
export function makeLatest() {
  let cur = null;
  return {
    start() {
      cur?.abort();
      const ctl = (cur = new AbortController());
      return { signal: ctl.signal, live: () => cur === ctl && !ctl.signal.aborted };
    },
    cancel() { cur?.abort(); cur = null; },
  };
}
