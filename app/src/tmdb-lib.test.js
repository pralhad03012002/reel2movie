// Run: npm --prefix app test
import test from 'node:test';
import assert from 'node:assert/strict';
import { toMovieDoc } from '../../worker/pipeline.js';
import { DETAILS_APPEND, creditsToCards, imageUrl, makeTmdb, toRawMovie } from './tmdb-lib.js';

const p = (provider_id, provider_name) => ({ provider_id, provider_name, logo_path: '/x.jpg' });
const movie = {
  id: 438631, title: 'Dune', overview: 'Paul...', poster_path: '/dune.jpg', backdrop_path: '/b.jpg', release_date: '2021-09-15', vote_average: 7.8,
  tagline: 'Beyond fear', runtime: 155, genres: [{ id: 878, name: 'Science Fiction' }],
  videos: { results: [{ site: 'YouTube', type: 'Trailer', key: 'fan', official: false }, { site: 'YouTube', type: 'Trailer', key: 'off', official: true }] },
  credits: { cast: Array.from({ length: 8 }, (_, i) => ({ name: `Actor ${i}`, character: i ? `C${i}` : undefined, profile_path: '/p.jpg' })), crew: [{ job: 'Writer', name: 'W' }, { job: 'Director', name: 'Denis' }] },
  'watch/providers': { results: { IN: { flatrate: [p(8, 'Netflix')], free: [p(8, 'Netflix')], rent: [p(2, 'Apple TV')], buy: [p(2, 'Apple TV')] }, FR: { link: 'x' } } },
};
const tv = { id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20', episode_run_time: [47], number_of_seasons: 5, created_by: [{ name: 'Vince' }] };
const bare = { id: 5, name: 'Bare', first_air_date: '' };

test('toRawMovie equals worker toMovieDoc minus sources/watched', () => {
  for (const [d, t] of [[movie, 'movie'], [tv, 'tv'], [bare, 'tv']]) {
    const { sources, watched, ...expected } = toMovieDoc(d, t, { postUrl: 'x' });
    assert.deepEqual(toRawMovie(d, t), expected);
  }
});

test('imageUrl', () => {
  assert.equal(imageUrl(null, 'w500'), null);
  assert.equal(imageUrl('/a.jpg', 'w185'), 'https://image.tmdb.org/t/p/w185/a.jpg');
});

test('creditsToCards: titles only, deduped, popular first', () => {
  const cards = creditsToCards({
    cast: [{ media_type: 'movie', id: 1, title: 'Low', release_date: '2001-01-01', popularity: 1 }, { media_type: 'person', id: 9 }, { media_type: 'tv', id: 2, name: 'Hi', popularity: 9, poster_path: '/h.jpg' }],
    crew: [{ media_type: 'movie', id: 1, title: 'Low', popularity: 1 }, { media_type: 'movie', title: 'no id' }],
  });
  assert.deepEqual(cards.map((c) => c.key), ['tv_2', 'movie_1']);
  assert.equal(cards[0].posterUrl, 'https://image.tmdb.org/t/p/w342/h.jpg');
  assert.equal(cards[1].year, 2001);
  assert.deepEqual(creditsToCards(undefined), []);
});

const BASE = 'https://proxy.example.workers.dev';
const TOKEN = 'tok.en.value';
const getToken = async () => TOKEN;
const mk = (f, retryMs = 0, gt = getToken) => makeTmdb(BASE, gt, f, retryMs);
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const stub = (...answers) => { const calls = []; const f = async (url, init) => { calls.push({ url, init }); const a = answers.shift(); if (a instanceof Error) throw a; return a; }; f.calls = calls; return f; };

test('endpoints and params go to the proxy with a Bearer token; no api_key anywhere', async () => {
  const f = stub(ok({}), ok({}), ok({}), ok({}), ok({}));
  const t = mk(f);
  const s = new AbortController().signal;
  await t.searchMulti('dune', s); await t.trending(s); await t.details('tv', 7, s); await t.person(3, s); await t.credits('movie', 4, s);
  const urls = f.calls.map((c) => new URL(c.url));
  assert.ok(urls.every((u) => u.origin === BASE && !u.searchParams.has('api_key')));
  assert.deepEqual(urls.map((u) => u.pathname), ['/search/multi', '/trending/all/week', '/tv/7', '/person/3', '/movie/4/credits']);
  assert.equal(urls[0].searchParams.get('query'), 'dune');
  assert.equal(urls[0].searchParams.get('include_adult'), 'false');
  assert.equal(urls[2].searchParams.get('append_to_response'), DETAILS_APPEND);
  assert.equal(urls[3].searchParams.get('append_to_response'), 'combined_credits');
  assert.equal(f.calls[0].init.signal, s);
  assert.ok(f.calls.every((c) => c.init.headers.Authorization === `Bearer ${TOKEN}` && !c.url.includes(TOKEN)));
});

test('trailing slash on the base url is tolerated; a fresh token is asked for on each call', async () => {
  const f = stub(ok({}), ok({}));
  let n = 0;
  const t = makeTmdb(`${BASE}/`, async () => `t${++n}`, f, 0);
  await t.trending(); await t.trending();
  assert.equal(f.calls[0].url, `${BASE}/trending/all/week?`);
  assert.deepEqual(f.calls.map((c) => c.init.headers.Authorization), ['Bearer t1', 'Bearer t2']);
});

test('retries once on 429/5xx/network, then fails without the URL or token', async () => {
  const s = new AbortController().signal;
  const f1 = stub({ ok: false, status: 429 }, ok({ a: 1 }));
  assert.deepEqual(await mk(f1).trending(s), { a: 1 });
  assert.equal(f1.calls.length, 2);
  const f2 = stub(new TypeError(`fetch failed ${TOKEN}`), { ok: false, status: 503 });
  await assert.rejects(mk(f2).trending(s), (e) => e.message === 'TMDB error 503');
  const f3 = stub(new TypeError(TOKEN), new TypeError(TOKEN));
  await assert.rejects(mk(f3).trending(s), (e) => e.message === 'TMDB unreachable');
  const f4 = stub({ ok: false, status: 404 }, ok({}));
  await assert.rejects(mk(f4).trending(s), (e) => e.message === 'TMDB error 404');
  assert.equal(f4.calls.length, 1); // 4xx is not retried
});

test('401 and a missing sign-in map to a calm sign-in message, not retried', async () => {
  const s = new AbortController().signal;
  const asks = [];
  const f = stub({ ok: false, status: 401 }, { ok: false, status: 401 }, ok({}));
  await assert.rejects(mk(f, 0, async (fresh) => { asks.push(!!fresh); return TOKEN; }).trending(s), (e) => e.message === 'Sign in again to search' && !e.message.includes(TOKEN));
  assert.equal(f.calls.length, 2); // one retry with a force-refreshed token, then give up
  assert.deepEqual(asks, [false, true]);
  const f1 = stub({ ok: false, status: 401 }, ok({ a: 1 }));
  assert.deepEqual(await mk(f1).trending(s), { a: 1 }); // a refreshed token fixes it
  const f2 = stub(ok({}));
  await assert.rejects(mk(f2, 0, async () => { throw new Error(`signed out ${TOKEN}`); }).trending(s), (e) => e.message === 'Sign in again to search');
  assert.equal(f2.calls.length, 0);
});

test('abort: before the call, during the call, during the retry wait', async () => {
  const ac = new AbortController(); ac.abort();
  const f = stub(ok({}));
  await assert.rejects(mk(f).trending(ac.signal), { name: 'AbortError' });
  assert.equal(f.calls.length, 0);
  const ac2 = new AbortController();
  const slow = async (_u, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(new Error(`x ${TOKEN}`))));
  const pr = mk(slow).trending(ac2.signal);
  ac2.abort();
  await assert.rejects(pr, (e) => e.name === 'AbortError' && !e.message.includes(TOKEN));
  const ac3 = new AbortController();
  const pr3 = mk(stub({ ok: false, status: 500 }), 60_000).trending(ac3.signal);
  setTimeout(() => ac3.abort(), 5);
  await assert.rejects(pr3, { name: 'AbortError' });
});

test('no proxy url: disabled, calls reject with a plain message and never fetch or ask for a token', async () => {
  const f = stub(ok({}));
  let asked = false;
  const t = makeTmdb(undefined, async () => { asked = true; return 'x'; }, f);
  assert.equal(t.tmdbEnabled, false);
  await assert.rejects(t.searchMulti('x', new AbortController().signal), { message: 'TMDB is not configured' });
  assert.equal(f.calls.length, 0);
  assert.equal(asked, false);
  assert.equal(makeTmdb('', getToken, f).tmdbEnabled, false);
  assert.equal(mk(f).tmdbEnabled, true);
});

test('tv credits use aggregate_credits and keep the card shape; no signal is allowed', async () => {
  const f = stub(ok({ cast: [{ id: 1, name: 'A', profile_path: '/a.jpg', roles: [{ character: 'Walter' }] }, { id: 2, name: 'B' }] }), ok({ cast: [] }));
  const t = mk(f);
  const r = await t.credits('tv', 1396); // no signal
  assert.equal(new URL(f.calls[0].url).pathname, '/tv/1396/aggregate_credits');
  assert.deepEqual(r.cast.map((c) => c.id), [1, 2]);
  await t.credits('movie', 4);
  assert.equal(new URL(f.calls[1].url).pathname, '/movie/4/credits');
});
