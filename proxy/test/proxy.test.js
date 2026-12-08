// Run: npm test (no network: JWKS and TMDB are stubbed, tokens signed with a throwaway RSA key)
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler } from '../src/index.js';
import { JWKS_URL } from '../src/verify.js';

const KEY = 'k'.repeat(32);
const NOW = 1_800_000_000;
const ISS = 'https://securetoken.google.com/reelpicks-32e42';
const b64u = (b) => Buffer.from(b).toString('base64url');
const enc = (o) => b64u(JSON.stringify(o));
const rsa = () => crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const good = await rsa();
const other = await rsa();
const jwks = { keys: [{ ...(await crypto.subtle.exportKey('jwk', good.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }] };
const claims = (o = {}) => ({ iss: ISS, aud: 'reelpicks-32e42', sub: 'u1', firebase: { sign_in_provider: 'google.com' }, iat: NOW - 10, exp: NOW + 3000, ...o });
async function token(c = claims(), { kid = 'k1', alg = 'RS256', priv = good.privateKey } = {}) {
  const head = `${enc({ alg, kid, typ: 'JWT' })}.${enc(c)}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', priv, new TextEncoder().encode(head));
  return `${head}.${b64u(sig)}`;
}

const upstream = [];
const fetchFn = async (url, init) => {
  const u = String(url);
  if (u === JWKS_URL) return new Response(JSON.stringify(jwks), { headers: { 'cache-control': 'public, max-age=3600' } });
  upstream.push({ url: u, init });
  if (u.includes('/missing')) return new Response('nope', { status: 404 });
  if (u.includes('/movie/500')) return new Response('boom', { status: 500 });
  if (u.includes('/movie/999')) throw new TypeError(`fetch failed ${u}`);
  return new Response(JSON.stringify({ results: [] }));
};
const handle = makeHandler({ fetchFn, now: () => NOW });
let host = 'https://proxy.test';
const call = (path, { tok, headers = {}, method = 'GET', env = {} } = {}) =>
  handle(new Request(`${host}/${path}`, { method, headers: { ...(tok ? { authorization: `Bearer ${tok}` } : {}), ...headers } }), { TMDB_KEY: KEY, ...env });
const authed = async (path, o = {}) => call(path, { ...o, tok: await token() });

test('valid token: ok, key added upstream (v3 api_key), include_adult forced false, nothing leaks', async () => {
  upstream.length = 0;
  const r = await authed('search/multi?query=dune&include_adult=true');
  assert.equal(r.status, 200);
  const u = new URL(upstream[0].url);
  assert.equal(u.origin + u.pathname, 'https://api.tmdb.org/3/search/multi');
  assert.equal(u.searchParams.get('api_key'), KEY);
  assert.equal(u.searchParams.get('include_adult'), 'false');
  assert.ok(!(await r.text()).includes(KEY));
});

test('v4 read token goes in a Bearer header, not the URL', async () => {
  upstream.length = 0;
  await authed('trending/all/week', { env: { TMDB_KEY: 'eyJabc' } });
  assert.ok(!upstream[0].url.includes('eyJ'));
  assert.equal(upstream[0].init.headers.Authorization, 'Bearer eyJabc');
});

test('token failures are all 401 with no detail', async () => {
  const bad = {
    'wrong iss': await token(claims({ iss: 'https://securetoken.google.com/other' })),
    'wrong aud': await token(claims({ aud: 'other' })),
    expired: await token(claims({ exp: NOW - 1 })),
    'future iat': await token(claims({ iat: NOW + 3600 })),
    'empty sub': await token(claims({ sub: '' })),
    'bad signature': await token(claims(), { priv: other.privateKey }),
    'unknown kid': await token(claims(), { kid: 'nope' }),
    'alg none': `${enc({ alg: 'none', kid: 'k1' })}.${enc(claims())}.`,
    'alg none + sig': `${enc({ alg: 'none', kid: 'k1' })}.${enc(claims())}.${b64u('x')}`,
    garbage: 'abc',
  };
  // HS256 confusion: MAC the token with the public key material as the secret
  const head = `${enc({ alg: 'HS256', kid: 'k1' })}.${enc(claims())}`;
  const mac = await crypto.subtle.importKey('raw', new TextEncoder().encode(JSON.stringify(jwks.keys[0])), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  bad['HS256 confusion'] = `${head}.${b64u(await crypto.subtle.sign('HMAC', mac, new TextEncoder().encode(head)))}`;
  for (const [name, tok] of Object.entries(bad)) {
    const r = await call('trending/all/week', { tok });
    assert.equal(r.status, 401, name);
    assert.equal(await r.text(), '{"error":"unauthorized"}');
  }
  assert.equal((await call('trending/all/week')).status, 401);
  assert.equal((await call('trending/all/week', { headers: { authorization: 'Basic abc' } })).status, 401);
});

test('allowlisted paths pass', async () => {
  for (const p of ['search/multi?query=a', 'trending/all/week', 'movie/1', 'tv/123456789', 'person/9?append_to_response=combined_credits',
    'movie/4?append_to_response=watch/providers,videos,credits', 'movie/4/credits', 'tv/4/aggregate_credits', 'search/multi?query=a&page=5&language=en-US']) {
    assert.equal((await authed(p)).status, 200, p);
  }
});

test('off-list paths are refused (400)', async () => {
  for (const p of ['', 'account', 'movie/1/images', 'movie/1/credits/x', '../', 'movie/../account', 'movie%2F1', 'movie/1%2Fimages', 'movie/%2e%2e/account',
    'movie/abc', 'movie/', 'movie/1234567890', 'tv/1/credits', 'movie/1/aggregate_credits', 'search/person?query=a', 'trending/all/day', 'person/1/combined_credits', 'search/multi/']) {
    assert.equal((await authed(p)).status, 400, p);
  }
});

test('query limits', async () => {
  const bad = ['search/multi?api_key=x', 'search/multi?query=', `search/multi?query=${'a'.repeat(101)}`, 'search/multi?query=a&page=0', 'search/multi?query=a&page=6',
    'search/multi?query=a&page=x', 'search/multi?query=a&query=b', 'movie/1?append_to_response=images', 'movie/1?append_to_response=credits', 'search/multi?query=a&language=english', 'search/multi?query=a&foo=1'];
  for (const p of bad) assert.equal((await authed(p)).status, 400, p);
  assert.equal((await authed(`search/multi?query=${'a'.repeat(100)}`)).status, 200);
});

test('methods: only GET and OPTIONS', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) assert.equal((await authed('trending/all/week', { method })).status, 405);
});

test('upstream errors map plainly; key and upstream URL never appear', async () => {
  upstream.length = 0;
  for (const [p, want] of [['movie/500', 502], ['movie/999', 502]]) {
    const r = await authed(p);
    assert.equal(r.status, want);
    const t = await r.text();
    assert.ok(!t.includes(KEY) && !t.includes('tmdb'), t);
  }
  const h = makeHandler({ fetchFn: async (u) => (String(u) === JWKS_URL ? new Response(JSON.stringify(jwks)) : new Response('x', { status: 429 })), now: () => NOW });
  assert.equal((await h(new Request('https://p.test/trending/all/week', { headers: { authorization: `Bearer ${await token()}` } }), { TMDB_KEY: KEY })).status, 429);
  const h2 = makeHandler({ fetchFn: async (u) => (String(u) === JWKS_URL ? new Response(JSON.stringify(jwks)) : new Response('x', { status: 404 })), now: () => NOW });
  assert.equal((await h2(new Request('https://p.test/movie/1', { headers: { authorization: `Bearer ${await token()}` } }), { TMDB_KEY: KEY })).status, 404);
  assert.equal((await authed('movie/1', { env: { TMDB_KEY: '' } })).status, 500);
});

const local = async (fn) => { host = 'http://localhost:8787'; try { await fn(); } finally { host = 'https://proxy.test'; } };
test('CORS: allowed origin echoed, foreign origin not, dev origins only with DEV, preflight', async () => {
  const web = 'https://reelpicks-32e42.web.app';
  let r = await authed('trending/all/week', { headers: { origin: web } });
  assert.equal(r.headers.get('access-control-allow-origin'), web);
  assert.equal(r.headers.get('vary'), 'Origin');
  r = await authed('trending/all/week', { headers: { origin: 'https://evil.example' } });
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  r = await authed('trending/all/week', { headers: { origin: 'http://localhost:5199' } });
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  r = await authed('trending/all/week', { headers: { origin: 'http://localhost:5199' }, env: { DEV: '1' } }); // DEV ignored on a deployed hostname
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  await local(async () => {
    r = await authed('trending/all/week', { headers: { origin: 'http://localhost:5199' }, env: { DEV: '1' } });
    assert.equal(r.headers.get('access-control-allow-origin'), 'http://localhost:5199');
  });
  r = await call('search/multi', { method: 'OPTIONS', headers: { origin: web } }); // no token needed for preflight
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), web);
  assert.match(r.headers.get('access-control-allow-headers'), /Authorization/);
  r = await call('search/multi', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  assert.equal((await call('trending/all/week', { tok: 'x', headers: { origin: web } })).headers.get('access-control-allow-origin'), web); // errors carry CORS too
});

test('DEV_SKIP_AUTH skips only the token check, only on localhost', async () => {
  assert.equal((await call('trending/all/week', { env: { DEV_SKIP_AUTH: '1' } })).status, 401); // deployed hostname: flag ignored
  await local(async () => {
    assert.equal((await call('trending/all/week', { env: { DEV_SKIP_AUTH: '1' } })).status, 200);
    assert.equal((await call('account', { env: { DEV_SKIP_AUTH: '1' } })).status, 400);
  });
});

test('only Google sign-in tokens pass (anonymous / password refused)', async () => {
  for (const firebase of [{ sign_in_provider: 'anonymous' }, { sign_in_provider: 'password' }, {}, undefined]) {
    assert.equal((await call('trending/all/week', { tok: await token(claims({ firebase })) })).status, 401);
  }
});

test('per-user rate limit: keyed by sub, 429 with retry-after, absent binding skips', async () => {
  const keys = [];
  const PER_USER = { limit: async ({ key }) => { keys.push(key); return { success: keys.length <= 1 }; } };
  assert.equal((await authed('trending/all/week', { env: { PER_USER } })).status, 200);
  const r = await authed('trending/all/week', { env: { PER_USER } });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('retry-after'), '60');
  assert.deepEqual(keys, ['u1', 'u1']);
});

test('JWKS fetch failure is 503, not 401', async () => {
  for (const jf of [async () => new Response('x', { status: 500 }), async () => { throw new TypeError('down'); }]) {
    const h = makeHandler({ fetchFn: jf, now: () => NOW });
    const r = await h(new Request('https://p.test/trending/all/week', { headers: { authorization: `Bearer ${await token()}` } }), { TMDB_KEY: KEY });
    assert.equal(r.status, 503);
  }
});

test('upstream: redirects are not followed (3xx -> 502) and cache ttl is per status', async () => {
  upstream.length = 0;
  const h = makeHandler({ fetchFn: async (u, init) => { if (String(u) === JWKS_URL) return new Response(JSON.stringify(jwks)); upstream.push(init); return new Response(null, { status: 302, headers: { location: 'https://evil.example' } }); }, now: () => NOW });
  const r = await h(new Request('https://p.test/trending/all/week', { headers: { authorization: `Bearer ${await token()}` } }), { TMDB_KEY: KEY });
  assert.equal(r.status, 502);
  assert.equal(upstream[0].redirect, 'manual');
  assert.deepEqual(upstream[0].cf.cacheTtlByStatus, { '200-299': 300, '404': 60, '300-599': 0 });
  assert.equal(upstream[0].cf.cacheTtl, undefined);
});
