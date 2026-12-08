// Pure TMDB helpers + the fetch client (no env, no Firebase): shared by tmdb.ts and tested with a stub fetch.
// toRawMovie is the browser port of worker/pipeline.js toMovieDoc (minus sources/watched); tmdb-lib.test.js keeps them equal.
export const DETAILS_APPEND = 'watch/providers,videos,credits';

export const imageUrl = (path, size) => (path ? `https://image.tmdb.org/t/p/${size}${path}` : null);

export function toRawMovie(details, mediaType) {
  const pick = (country, kinds) => [
    ...new Map(kinds.flatMap((k) => country[k] ?? []).map((p) => [p.provider_id, { id: p.provider_id, name: p.provider_name }])).values(),
  ];
  const providers = {};
  for (const [code, country] of Object.entries(details['watch/providers']?.results ?? {})) {
    const stream = pick(country, ['flatrate', 'free', 'ads']);
    const rent = pick(country, ['rent', 'buy']);
    if (stream.length || rent.length) providers[code] = { stream, rent };
  }
  const trailers = (details.videos?.results ?? []).filter((v) => v.site === 'YouTube' && v.type === 'Trailer');
  const trailer = trailers.find((v) => v.official) ?? trailers[0];
  const year = parseInt(details.release_date ?? details.first_air_date);
  return {
    tmdbId: details.id,
    mediaType,
    title: details.title ?? details.name ?? '',
    year: Number.isNaN(year) ? null : year,
    overview: details.overview ?? '',
    posterUrl: imageUrl(details.poster_path, 'w500'),
    rating: details.vote_average ?? 0,
    genres: (details.genres ?? []).map((g) => g.name),
    trailerUrl: trailer ? `https://www.youtube.com/watch?v=${encodeURIComponent(trailer.key)}` : null,
    backdropUrl: imageUrl(details.backdrop_path, 'w1280'),
    tagline: details.tagline || null,
    runtimeMin: (mediaType === 'tv' ? details.episode_run_time?.[0] ?? details.last_episode_to_air?.runtime : details.runtime) || null,
    seasons: mediaType === 'tv' ? details.number_of_seasons ?? null : null,
    director: (mediaType === 'tv' ? details.created_by?.[0]?.name : details.credits?.crew?.find((c) => c.job === 'Director')?.name) ?? null,
    cast: (details.credits?.cast ?? []).slice(0, 6).map((c) => ({ name: c.name, character: c.character ?? '' })),
    providers,
  };
}

// Cards for a person's filmography (combined_credits: cast + crew), movies and series only, one per title, most popular first.
export function creditsToCards(credits) {
  const byKey = new Map();
  for (const c of [...(credits?.cast ?? []), ...(credits?.crew ?? [])]) {
    if ((c.media_type !== 'movie' && c.media_type !== 'tv') || !c.id) continue;
    const key = `${c.media_type}_${c.id}`;
    if (byKey.has(key)) continue;
    const year = parseInt(c.release_date ?? c.first_air_date);
    byKey.set(key, {
      key, mediaType: c.media_type, tmdbId: c.id, title: c.title ?? c.name ?? '', year: Number.isNaN(year) ? null : year,
      posterUrl: imageUrl(c.poster_path, 'w342'), rating: c.vote_average ?? 0, popularity: c.popularity ?? 0,
    });
  }
  return [...byKey.values()].sort((a, b) => b.popularity - a.popularity);
}

// Client over an injected fetch, talking to the TMDB proxy Worker (it holds the key and checks the Firebase token).
// No baseUrl: tmdbEnabled false and every call rejects with a plain message. Errors never carry the URL or token;
// one retry on a network failure, 429 or 5xx, like the worker. 401 = token refused: one retry with a fresh token, then a sign-in message.
export function makeTmdb(baseUrl, getToken, fetchFn, retryMs = 1000) {
  const base = baseUrl?.replace(/\/+$/, '');
  const sleep = (ms, signal) => new Promise((res, rej) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); rej(signal.reason); }, { once: true });
  });
  async function get(path, params, signal, retry = true, fresh = false) {
    if (!base) throw new Error('TMDB is not configured');
    signal?.throwIfAborted();
    let token;
    try { token = await getToken(fresh); } catch { throw new Error('Sign in again to search'); }
    signal?.throwIfAborted();
    const res = await fetchFn(`${base}/${path}?${new URLSearchParams(params)}`, { signal, headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
    signal?.throwIfAborted();
    if (res?.ok) return res.json();
    if (res?.status === 401 && !fresh) return get(path, params, signal, retry, true); // one retry with a force-refreshed token
    if (res?.status === 401) throw new Error('Sign in again to search');
    if (retry && (!res || res.status === 429 || res.status >= 500)) { await sleep(retryMs, signal); return get(path, params, signal, false); }
    throw new Error(res ? `TMDB error ${res.status}` : 'TMDB unreachable');
  }
  return {
    tmdbEnabled: !!base,
    searchMulti: (q, signal) => get('search/multi', { query: q, include_adult: 'false' }, signal),
    trending: (signal) => get('trending/all/week', {}, signal),
    details: (mediaType, id, signal) => get(`${mediaType}/${id}`, { append_to_response: DETAILS_APPEND }, signal),
    person: (id, signal) => get(`person/${id}`, { append_to_response: 'combined_credits' }, signal),
    // tv: aggregate_credits (plain tv credits list only the latest season's cast); its roles[] is flattened to `character`.
    credits: async (mediaType, id, signal) => {
      if (mediaType !== 'tv') return get(`${mediaType}/${id}/credits`, {}, signal);
      const r = await get(`tv/${id}/aggregate_credits`, {}, signal);
      return { ...r, cast: (r.cast ?? []).map((c) => ({ ...c, character: c.character ?? c.roles?.[0]?.character ?? '' })) };
    },
  };
}
