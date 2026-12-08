// Pure helpers for people (no React, no env): search hits, credits, name matching against your picks, role line.
import { creditsToCards, imageUrl } from './tmdb-lib.js';

/** People in a search/multi page: one per TMDB id, as chips (photo null when TMDB has none). */
export function peopleFrom(res, limit = 12) {
  const seen = new Set();
  const out = [];
  for (const r of res?.results ?? []) {
    if (r.media_type !== 'person' || !r.id || !r.name || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push({ id: r.id, name: r.name, photoUrl: imageUrl(r.profile_path, 'w185'), sub: r.known_for_department ?? '' });
  }
  return out.slice(0, limit);
}

/** Cast and directors of a movie/tv credits payload: [{id, name, photoUrl}], first seen wins. */
export function creditPeople(credits) {
  const out = new Map();
  for (const c of [...(credits?.cast ?? []), ...(credits?.crew ?? []).filter((c) => c.job === 'Director')]) {
    if (c.id && c.name && !out.has(c.id)) out.set(c.id, { id: c.id, name: c.name, photoUrl: imageUrl(c.profile_path, 'w185') });
  }
  return [...out.values()];
}

// ponytail: stored cast has names only (no TMDB person ids), so matching is by normalised name; two people with the same name collide. Upgrade: store ids in the worker.
/** Your movies where `name` is in the cast or is the director (tv: creator). `norm` is catalog.ts's. */
export function picksWith(movies, name, norm) {
  const n = norm(name);
  if (!n) return [];
  return movies.filter((m) => norm(m.director ?? '') === n || (m.cast ?? []).some((c) => norm(c.name) === n));
}

/** People in your picks whose name contains every query token, most picks first. `tokens` = queryTokens(q). */
export function pickPeople(movies, tokens, norm, limit = 12) {
  if (!tokens.length) return [];
  const by = new Map();
  for (const m of movies) {
    for (const name of new Set([m.director, ...(m.cast ?? []).map((c) => c.name)])) {
      if (!name) continue;
      const k = norm(name);
      const words = k.split(/\s+/);
      if (!tokens.every((t) => words.some((w) => w.startsWith(t)))) continue; // word starts, like the title search
      const e = by.get(k) ?? { name, count: 0 };
      e.count++;
      by.set(k, e);
    }
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, limit);
}

/** "Acting · Directing": the known-for department first, then Acting/Directing when the credits show them. */
export const roles = (p) => [...new Set([p?.known_for_department, p?.combined_credits?.cast?.length && 'Acting', p?.combined_credits?.crew?.some((c) => c.job === 'Director') && 'Directing'].filter(Boolean))];

// TMDB lists every talk-show appearance and one-episode guest spot next to real roles; drop them so films and long roles lead.
const NOISE_GENRES = [10763, 10767, 10764]; // News, Talk, Reality
const strip = (s) => (s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const noise = (c, who) =>
  /\b(self|himself|herself|themselves)\b/i.test(c.character ?? '') || (c.genre_ids ?? []).some((g) => NOISE_GENRES.includes(g)) ||
  (c.media_type === 'tv' && (c.episode_count ?? 99) < 3) || (!!who && strip(c.character) === who);
/** Filmography cards (movies/series, de-duplicated, max `max`), best-known first = most votes (popularity breaks ties), without guest spots unless that leaves nothing. */
export function filmography(credits, max = 30, name = '') {
  const who = strip(name);
  const rank = (cr) => {
    const key = (c) => `${c.media_type}_${c.id}`;
    const by = new Map([...(cr.cast ?? []), ...(cr.crew ?? [])].map((c) => [key(c), c.vote_count ?? 0]));
    return creditsToCards(cr).sort((a, b) => (by.get(b.key) - by.get(a.key)) || b.popularity - a.popularity);
  };
  const keep = { cast: (credits?.cast ?? []).filter((c) => !noise(c, who)), crew: (credits?.crew ?? []).filter((c) => !noise(c, who)) };
  const cards = rank(keep);
  return (cards.length ? cards : rank(credits ?? {})).slice(0, max);
}

/** Add to the name -> {id, photoUrl} cache: search hits (`overwrite` false) only fill empty entries, a title's own credits overwrite. */
export function remember(cache, people, norm, overwrite) {
  for (const p of people) {
    const k = norm(p.name);
    if (overwrite || !cache.has(k)) cache.set(k, { id: p.id, photoUrl: p.photoUrl });
  }
  while (cache.size > 500) cache.delete(cache.keys().next().value); // ponytail: oldest-first cap, no LRU
}

/** Same person by name with punctuation and accents ignored ("Robert Downey Jr" = "Robert Downey Jr."). */
export const sameName = (a, b) => strip(a) === strip(b);

/** The search hit for a name: the one with the same name, else the only person found, else none. */
export const personByName = (people, name) => people.find((p) => sameName(p.name, name)) ?? (people.length === 1 ? people[0] : undefined);
