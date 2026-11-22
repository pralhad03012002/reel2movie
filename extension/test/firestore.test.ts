import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeValue, decodeFields, listMovies, listShared, getSettings, setWatched } from '../src/firestore.ts';
import { sharedMovie, toMovie } from '../../app/src/movie.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test('decoder handles every type', () => {
  assert.equal(decodeValue({ stringValue: 'a' }), 'a');
  assert.equal(decodeValue({ integerValue: '27205' }), 27205);
  assert.equal(decodeValue({ doubleValue: 8.4 }), 8.4);
  assert.equal(decodeValue({ booleanValue: false }), false);
  assert.equal(decodeValue({ nullValue: null }), null);
  assert.equal(decodeValue({ timestampValue: '2025-01-02T03:04:05.123Z' }), '2025-01-02T03:04:05.123Z');
  assert.deepEqual(decodeValue({ arrayValue: {} }), []);
  assert.deepEqual(decodeFields({
    cast: { arrayValue: { values: [{ mapValue: { fields: { name: { stringValue: 'X' }, n: { integerValue: '3' } } } }] } },
    providers: { mapValue: { fields: { IN: { mapValue: { fields: { stream: { arrayValue: { values: [] } } } } } } } },
    empty: { mapValue: {} },
  }), { cast: [{ name: 'X', n: 3 }], providers: { IN: { stream: [] } }, empty: {} });
});

test('listMovies paginates, takes the id from the name and sorts newest first', async () => {
  const urls: string[] = [];
  const doc = (id: string, at: string) => ({ name: `projects/p/databases/(default)/documents/users/u/movies/${id}`, fields: { updatedAt: { timestampValue: at }, title: { stringValue: id } } });
  const f = (async (url: string, init: RequestInit) => {
    urls.push(url);
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer TOK');
    return url.includes('pageToken=P2')
      ? json({ documents: [doc('movie_2', '2025-02-01T00:00:00Z')] })
      : json({ documents: [doc('movie_1', '2025-01-01T00:00:00Z')], nextPageToken: 'P2' });
  }) as unknown as typeof fetch;
  const out = await listMovies('u', 'TOK', f);
  assert.deepEqual(out.map((m) => m.id), ['movie_2', 'movie_1']);
  assert.equal(urls.length, 2);
  assert.match(urls[0], /\/users\/u\/movies\?pageSize=300$/);
});

test('errors carry the status only', async () => {
  const f = (async () => json({}, 403)) as unknown as typeof fetch;
  await assert.rejects(listMovies('uid-secret', 'TOKSECRET', f), (e: Error) => /403/.test(e.message) && !/secret/i.test(e.message));
});

test('getSettings: defaults on 404, merges stored fields', async () => {
  const def = { region: 'IN', services: [] };
  assert.deepEqual(await getSettings('u', 't', (async () => json({}, 404)) as unknown as typeof fetch), def);
  const f = (async () => json({ fields: { region: { stringValue: 'US' }, services: { arrayValue: { values: [{ stringValue: 'Netflix' }] } } } })) as unknown as typeof fetch;
  assert.deepEqual(await getSettings('u', 't', f), { region: 'US', services: ['Netflix'] });
  await assert.rejects(getSettings('u', 't', (async () => json({}, 500)) as unknown as typeof fetch), /500/);
});

test('setWatched sends a masked PATCH', async () => {
  let seen: { url: string; init: RequestInit } | undefined;
  await setWatched('u', 'TOK', 'movie_1', true, (async (url: string, init: RequestInit) => { seen = { url, init }; return json({}); }) as unknown as typeof fetch);
  assert.match(seen!.url, /\/users\/u\/movies\/movie_1\?updateMask\.fieldPaths=watched/);
  assert.equal(seen!.init.method, 'PATCH');
  assert.deepEqual(JSON.parse(seen!.init.body as string), { fields: { watched: { booleanValue: true } } });
  await assert.rejects(setWatched('u', 't', 'x', true, (async () => json({}, 403)) as unknown as typeof fetch), /403/);
});

test('toMovie accepts decoded (ISO string) createdAt', () => {
  const m = toMovie({ title: 'T', createdAt: '2025-01-01T00:00:00Z', sources: [{ creatorHandle: 'a', postUrl: 'https://x.y/z' }], providers: { IN: { stream: [{ name: 'Netflix' }], rent: [] } }, posterUrl: 'https://i/p.jpg' }, 'movie_1', 'IN');
  assert.equal(m.recommendations[0].at, '2025-01-01T00:00:00Z');
  assert.deepEqual(m.providers, [{ name: 'Netflix', kind: 'stream' }]);
});

const S = { stringValue: 'x' };
const sharedDoc = (id: string, at: string, over: Record<string, any> = {}) => ({
  name: `projects/p/databases/(default)/documents/users/u/shared/${id}`,
  fields: {
    fromUid: { stringValue: 'bob_uid' }, fromUsername: { stringValue: 'bob' }, createdAt: { timestampValue: at }, watched: { booleanValue: false },
    movie: { mapValue: { fields: { tmdbId: { integerValue: '27205' }, mediaType: { stringValue: 'movie' }, title: { stringValue: 'Inception' }, genres: { arrayValue: { values: [{ stringValue: 'Sci-Fi' }] } } } } },
    ...over,
  },
});

test('listShared paginates, decodes the nested movie map and the Timestamp, newest first', async () => {
  const urls: string[] = [];
  const f = (async (url: string, init: RequestInit) => {
    urls.push(url);
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer TOK');
    return url.includes('pageToken=P2')
      ? json({ documents: [sharedDoc('bob_uid_movie_2', '2025-02-01T00:00:00Z')] })
      : json({ documents: [sharedDoc('bob_uid_movie_1', '2025-01-01T00:00:00Z')], nextPageToken: 'P2' });
  }) as unknown as typeof fetch;
  const out = await listShared('u', 'TOK', f);
  assert.deepEqual(out.map((r) => r.id), ['bob_uid_movie_2', 'bob_uid_movie_1']);
  assert.match(urls[0], /\/users\/u\/shared\?pageSize=300$/);
  assert.equal(urls.length, 2);
  assert.deepEqual(out[0].data.movie, { tmdbId: 27205, mediaType: 'movie', title: 'Inception', genres: ['Sci-Fi'] });
  assert.equal(out[0].data.createdAt, '2025-02-01T00:00:00Z');
  assert.equal(out[0].data.fromUsername, 'bob');
  const m = sharedMovie(out[0].data, `shared_${out[0].id}`, 'IN'); // the real consumer accepts the REST shape (ISO createdAt)
  assert.deepEqual([m!.title, m!.shared?.fromUsername, m!.shared?.at], ['Inception', 'bob', '2025-02-01T00:00:00Z']);
});

test('listShared skips malformed docs and carries the status only on errors', async () => {
  const f = (async () => json({ documents: [
    sharedDoc('ok', '2025-01-01T00:00:00Z'),
    sharedDoc('nomovie', '2025-01-01T00:00:00Z', { movie: undefined }),
    sharedDoc('nouser', '2025-01-01T00:00:00Z', { fromUsername: undefined }),
    sharedDoc('strid', '2025-01-01T00:00:00Z', { movie: { mapValue: { fields: { tmdbId: S, mediaType: S } } } }),
  ] })) as unknown as typeof fetch;
  assert.deepEqual((await listShared('u', 't', f)).map((r) => r.id), ['ok']);
  await assert.rejects(listShared('uid-secret', 'TOKSECRET', (async () => json({}, 403)) as unknown as typeof fetch), (e: Error) => /403/.test(e.message) && !/secret/i.test(e.message));
});

test('setWatched on a shared id PATCHes users/{uid}/shared/{docId} with the watched mask; own ids keep movies/', async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => { seen.push({ url, init }); return json({}); }) as unknown as typeof fetch;
  await setWatched('u', 'TOK', 'shared_bob_uid_movie_27205', true, f);
  await setWatched('u', 'TOK', 'movie_27205', false, f);
  assert.match(seen[0].url, /\/users\/u\/shared\/bob_uid_movie_27205\?updateMask\.fieldPaths=watched&currentDocument\.exists=true$/);
  assert.match(seen[1].url, /\/users\/u\/movies\/movie_27205\?updateMask\.fieldPaths=watched/);
  assert.equal(seen[0].init.method, 'PATCH');
  assert.deepEqual(JSON.parse(seen[0].init.body as string), { fields: { watched: { booleanValue: true } } });
});
