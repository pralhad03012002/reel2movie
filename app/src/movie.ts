// Pure mapping from a Firestore movie doc (worker/pipeline.js toMovieDoc) to the UI `Movie`. No Firebase imports: shared with the extension.
import { httpsUrl } from './lib.js';
import type { Movie, Provider, Recommendation } from './components/types';

export type Raw = Record<string, any>; // a Firestore movie doc; written by worker/pipeline.js toMovieDoc

const trailerKey = (url: unknown) => {
  try { return new URL(String(url)).searchParams.get('v'); } catch { return null; }
};

export function toMovie(raw: Raw, id: string, region: string): Movie {
  const created = raw.createdAt as { toDate(): Date } | string | undefined; // Firestore Timestamp, or an ISO string decoded from REST
  const fallbackAt = typeof created === 'string' ? created : created?.toDate().toISOString() ?? new Date().toISOString();
  // One entry per creator (the latest reel), so "recommended by N" counts people, not reels.
  const byCreator = new Map<string, Recommendation>();
  for (const s of (raw.sources ?? []) as Raw[]) {
    const handle = s.creatorHandle ? `@${s.creatorHandle}` : '';
    const rec: Recommendation = { creator: s.creatorHandle || 'A saved reel', handle, at: s.at ?? fallbackAt, quote: s.evidence || undefined, postUrl: httpsUrl(s.postUrl) ?? undefined };
    const key = handle || s.postUrl;
    const seen = byCreator.get(key);
    if (!seen || rec.at >= seen.at) byCreator.set(key, rec);
  }
  const p = raw.providers?.[region] as { stream?: { name: string }[]; rent?: { name: string }[] } | undefined;
  const providers: Provider[] = [
    ...(p?.stream ?? []).map((x) => ({ name: x.name, kind: 'stream' as const })),
    ...(p?.rent ?? []).map((x) => ({ name: x.name, kind: 'rent' as const })),
  ];
  const poster = httpsUrl(raw.posterUrl) ?? '';
  return {
    id,
    tmdbId: raw.tmdbId,
    mediaType: raw.mediaType,
    title: raw.title ?? '',
    year: raw.year ?? 0,
    runtimeMin: raw.runtimeMin ?? null,
    seasons: raw.seasons ?? undefined,
    overview: raw.overview ?? '',
    tagline: raw.tagline || undefined,
    rating: Math.round((raw.rating ?? 0) * 10) / 10,
    genres: raw.genres ?? [],
    director: raw.director ?? null,
    cast: raw.cast ?? [],
    poster,
    backdrop: httpsUrl(raw.backdropUrl) ?? poster,
    trailerKey: trailerKey(raw.trailerUrl),
    providers,
    recommendations: [...byCreator.values()],
    watched: !!raw.watched,
    addedAt: !raw.sources?.length && created ? fallbackAt : undefined, // a manual add has no recommendation date: its createdAt stands in
  };
}

// What a friend's movie map may contain once it reaches toMovie. The rules check only top-level types and counts, never list items or the providers map,
// so every field is rebuilt here with the types toMovie expects and sane caps. Poster/backdrop only from TMDB's image host (no tracking pixels).
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const tmdbImage = (v: unknown) => (typeof v === 'string' && v.startsWith('https://image.tmdb.org/') ? v.slice(0, 500) : undefined);
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const names = (v: unknown) => list(v, 50).flatMap((x) => (typeof (x as Raw)?.name === 'string' ? [{ name: (x as Raw).name.slice(0, 100) }] : []));

function cleanMovie(m: Raw, region: string): Raw | null {
  if (!m || typeof m !== 'object' || typeof m.tmdbId !== 'number' || !Number.isFinite(m.tmdbId) || (m.mediaType !== 'movie' && m.mediaType !== 'tv')) return null;
  const p = m.providers?.[region];
  return {
    tmdbId: m.tmdbId, mediaType: m.mediaType, title: str(m.title, 300) ?? '',
    year: num(m.year), rating: num(m.rating), runtimeMin: num(m.runtimeMin), seasons: num(m.seasons),
    overview: str(m.overview, 3000), tagline: str(m.tagline, 500), director: str(m.director, 200),
    genres: list(m.genres, 20).flatMap((g) => (typeof g === 'string' ? [g.slice(0, 50)] : [])),
    cast: list(m.cast, 20).flatMap((c) => (typeof (c as Raw)?.name === 'string' && typeof (c as Raw)?.character === 'string'
      ? [{ name: (c as Raw).name.slice(0, 100), character: (c as Raw).character.slice(0, 100) }] : [])).slice(0, 6),
    posterUrl: tmdbImage(m.posterUrl), backdropUrl: tmdbImage(m.backdropUrl),
    trailerUrl: str(m.trailerUrl, 500), // only its ?v= key is read (never loaded as an image), so any https host is harmless
    providers: { [region]: { stream: names(p?.stream), rent: names(p?.rent) } },
  };
}

// A received pick (users/{me}/shared doc) as a Movie, or null when it is unusable. `id` is `shared_${docId}`.
// The one place both the app and the extension convert a friend's data: it never throws (a poisoned pick is skipped, not a blank page).
export const sharedMovie = (raw: Raw, id: string, region: string): Movie | null => {
  try {
    if (typeof raw?.fromUid !== 'string' || typeof raw.fromUsername !== 'string') return null;
    const movie = cleanMovie(raw.movie, region);
    if (!movie) return null;
    const c = raw.createdAt as { toDate(): Date } | string | undefined; // Timestamp in the app, ISO string from REST
    // at falls back to now while createdAt is a pending (null) server timestamp or missing
    const at = typeof c === 'string' ? c : c?.toDate().toISOString() ?? new Date().toISOString();
    return { ...toMovie(movie, id, region), shared: { fromUid: raw.fromUid, fromUsername: raw.fromUsername, at }, watched: !!raw.watched };
  } catch {
    return null;
  }
};

// An own doc as a Movie, or null when it is malformed (rules bound only top-level shapes): one bad doc is skipped, not the whole list.
// Same sanitising as a friend's pick; sources/watched/createdAt are kept from the doc.
export const ownMovie = (raw: Raw, id: string, region: string): Movie | null => {
  try {
    const clean = cleanMovie(raw, region);
    return clean ? toMovie({ ...raw, ...clean }, id, region) : null;
  } catch { return null; }
};

export const present = <T>(x: T | null): x is T => x !== null;
