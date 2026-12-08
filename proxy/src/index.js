// TMDB proxy: GET <worker>/<tmdb path>?<params> with `Authorization: Bearer <Firebase ID token>`. Holds TMDB_KEY; never echoes it or the upstream URL.
import { makeVerifier } from './verify.js';

const ID = '[0-9]{1,9}';
const PATHS = [
  /^search\/multi$/, /^trending\/all\/week$/, new RegExp(`^movie/${ID}$`), new RegExp(`^tv/${ID}$`), new RegExp(`^person/${ID}$`),
  new RegExp(`^movie/${ID}/credits$`), new RegExp(`^tv/${ID}/aggregate_credits$`),
];
const APPENDS = new Set(['watch/providers,videos,credits', 'combined_credits']);
const PARAMS = {
  query: (v) => v.length >= 1 && v.length <= 100,
  page: (v) => /^[1-5]$/.test(v),
  include_adult: () => true, // ignored: always sent as false
  append_to_response: (v) => APPENDS.has(v),
  language: (v) => /^[a-z]{2}(-[A-Z]{2})?$/.test(v),
};
const ORIGINS = ['https://reelpicks-32e42.web.app', 'https://reelpicks-32e42.firebaseapp.com'];
const DEV_ORIGINS = ['http://localhost:5199', 'http://localhost:5173'];

const reply = (status, body, headers = {}) => new Response(body === undefined ? null : JSON.stringify({ error: body }), { status, headers: { 'content-type': 'application/json', ...headers } });

// Returns { path, params } for a valid request URL, or null.
export function parse(url) {
  const u = new URL(url);
  if (/[%\\]|\.\./.test(u.pathname)) return null;
  const path = u.pathname.slice(1);
  if (!PATHS.some((re) => re.test(path))) return null;
  const params = new URLSearchParams();
  for (const [k, v] of u.searchParams) {
    if (!Object.hasOwn(PARAMS, k) || params.has(k) || !PARAMS[k](v)) return null;
    if (k !== 'include_adult') params.set(k, v);
  }
  params.set('include_adult', 'false');
  params.sort();
  return { path, params };
}

export function makeHandler({ fetchFn = (...a) => fetch(...a), now } = {}) {
  const verify = makeVerifier(fetchFn, now);
  return async (request, env) => {
    const origin = request.headers.get('origin');
    const local = ['localhost', '127.0.0.1'].includes(new URL(request.url).hostname); // DEV flags only count on a local run
    const skipAuth = local && env.DEV_SKIP_AUTH;
    const allowed = [...ORIGINS, ...(local && env.DEV ? DEV_ORIGINS : [])];
    const cors = { vary: 'Origin', ...(origin && allowed.includes(origin) ? { 'access-control-allow-origin': origin } : {}) };
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: cors['access-control-allow-origin'] ? 204 : 403, headers: { ...cors, 'access-control-allow-methods': 'GET', 'access-control-allow-headers': 'Authorization', 'access-control-max-age': '86400' } });
    }
    if (request.method !== 'GET') return reply(405, 'method not allowed', { ...cors, allow: 'GET, OPTIONS' });

    if (skipAuth) console.warn('WARNING: DEV_SKIP_AUTH is on, tokens are not checked');
    else {
      const m = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '');
      let claims;
      try { if (!m) throw new Error(); claims = await verify(m[1]); } catch (e) { return e?.unavailable ? reply(503, 'try again', cors) : reply(401, 'unauthorized', cors); }
      if (claims.firebase?.sign_in_provider !== 'google.com') return reply(401, 'unauthorized', cors); // the app only offers Google sign-in
      // per-user limit; binding absent in local dev and tests
      if (env.PER_USER && !(await env.PER_USER.limit({ key: claims.sub })).success) return reply(429, 'slow down', { ...cors, 'retry-after': '60' });
    }
    const q = parse(request.url);
    if (!q) return reply(400, 'bad request', cors);
    if (!env.TMDB_KEY) return reply(500, 'not configured', cors);

    const v4 = env.TMDB_KEY.startsWith('eyJ');
    const cacheKey = `https://tmdb-cache.invalid/${q.path}?${q.params}`; // path+params only, no key
    const up = new URL(`https://api.tmdb.org/3/${q.path}`);
    up.search = q.params;
    if (!v4) up.searchParams.set('api_key', env.TMDB_KEY);
    let res;
    try {
      res = await fetchFn(up, { redirect: 'manual', headers: v4 ? { Authorization: `Bearer ${env.TMDB_KEY}` } : {}, cf: { cacheTtlByStatus: { '200-299': 300, '404': 60, '300-599': 0 }, cacheKey, cacheEverything: true } });
    } catch { return reply(502, 'upstream unreachable', cors); }
    if (res.ok) return new Response(res.body, { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'private, max-age=300', ...cors } });
    return reply(res.status === 404 || res.status === 429 ? // any 3xx falls to 502
       res.status : 502, 'upstream error', cors);
  };
}

const handler = makeHandler();
export default { fetch: (request, env) => handler(request, env) };
