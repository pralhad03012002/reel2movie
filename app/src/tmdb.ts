// Browser TMDB client: talks to the Cloudflare Worker proxy (no TMDB key in the app) with the Firebase ID token.
// No VITE_TMDB_PROXY = tmdbEnabled false and every call rejects.
import { auth } from './firebase';
import { makeTmdb } from './tmdb-lib.js';
export { toRawMovie, imageUrl } from './tmdb-lib.js';
export const { tmdbEnabled, searchMulti, trending, details, person, credits } = makeTmdb(
  import.meta.env.VITE_TMDB_PROXY,
  async (fresh?: boolean) => { const u = auth.currentUser; if (!u) throw new Error('signed out'); return u.getIdToken(fresh); },
  (url: string, init?: RequestInit) => fetch(url, init),
);
