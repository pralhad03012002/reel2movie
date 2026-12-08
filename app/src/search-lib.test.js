import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeLatest, resultCards } from './search-lib.js';

test('resultCards keeps movies and series, drops people, dedupes, maps fields', () => {
  const cards = resultCards({ results: [
    { id: 1, media_type: 'movie', title: 'Dune', release_date: '2021-10-22', poster_path: '/a.jpg', vote_average: 7.8 },
    { id: 2, media_type: 'tv', name: 'Dark', first_air_date: '2017-12-01', poster_path: null },
    { id: 3, media_type: 'person', name: 'Zendaya' },
    { id: 1, media_type: 'movie', title: 'Dune' },
    { media_type: 'movie', title: 'no id' },
  ] });
  assert.deepEqual(cards.map((c) => c.key), ['movie_1', 'tv_2']);
  assert.equal(cards[0].year, 2021);
  assert.equal(cards[0].posterUrl, 'https://image.tmdb.org/t/p/w342/a.jpg');
  assert.equal(cards[1].title, 'Dark');
  assert.equal(cards[1].posterUrl, null);
  assert.equal(cards[1].rating, 0);
  assert.deepEqual(resultCards(undefined), []);
});

test('makeLatest: an older request is dead once a newer one starts', () => {
  const l = makeLatest();
  const a = l.start();
  assert.ok(a.live());
  const b = l.start();
  assert.ok(a.signal.aborted && !a.live());
  assert.ok(b.live());
  l.cancel();
  assert.ok(b.signal.aborted && !b.live());
});

test('makeLatest: out-of-order answers, only the newest is applied', async () => {
  const l = makeLatest();
  const shown = [];
  const run = (q, ms) => { const r = l.start(); return new Promise((res) => setTimeout(res, ms)).then(() => { if (r.live()) shown.push(q); }); };
  await Promise.all([run('du', 30), run('dune', 5)]); // the older one answers last
  assert.deepEqual(shown, ['dune']);
});
