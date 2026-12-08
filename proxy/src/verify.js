// Firebase ID token check with WebCrypto only. Strict: RS256 pinned, kid looked up in Google's JWKS, iss/aud/exp/iat/sub checked.
export const PROJECT = 'reelpicks-32e42';
export const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const SKEW = 60;

const b64 = (s) => {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('bad');
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const json = (s) => JSON.parse(new TextDecoder().decode(b64(s)));

// JWKS cached per closure for its max-age; fetchFn is injected so tests never touch the network.
export function makeVerifier(fetchFn, now = () => Math.floor(Date.now() / 1000)) {
  let cache = null; // { keys, exp }
  async function keys() {
    if (cache && cache.exp > now()) return cache.keys;
    const res = await fetchFn(JWKS_URL).catch(() => ({ ok: false }));
    if (!res.ok) throw Object.assign(new Error('jwks'), { unavailable: true });
    const ttl = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 300);
    cache = { keys: (await res.json()).keys ?? [], exp: now() + Math.min(ttl, 86400) };
    return cache.keys;
  }
  // Resolves to the claims, rejects with a generic Error otherwise.
  return async (token) => {
    const parts = typeof token === 'string' ? token.split('.') : [];
    if (parts.length !== 3) throw new Error('invalid');
    const header = json(parts[0]);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('invalid');
    const jwk = (await keys()).find((k) => k.kid === header.kid && k.kty === 'RSA');
    if (!jwk) throw new Error('invalid');
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const good = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!good) throw new Error('invalid');
    const c = json(parts[1]);
    const t = now();
    if (c.iss !== `https://securetoken.google.com/${PROJECT}` || c.aud !== PROJECT) throw new Error('invalid');
    if (typeof c.exp !== 'number' || c.exp <= t || typeof c.iat !== 'number' || c.iat > t + SKEW) throw new Error('invalid');
    if (typeof c.sub !== 'string' || !c.sub) throw new Error('invalid');
    return c;
  };
}
