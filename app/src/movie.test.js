// Run: npm --prefix app test (node strips the types of movie.ts)
import test from 'node:test';
import assert from 'node:assert/strict';
import { ownMovie, sharedMovie } from './movie.ts';

const doc = (movie, over = {}) => ({ fromUid: 'bob', fromUsername: 'bob', watched: false, createdAt: { toDate: () => new Date('2026-01-02T03:04:05Z') }, movie, ...over });

test('sharedMovie: shared info, watched from the share doc, no recommendations', () => {
  const m = sharedMovie(doc({ tmdbId: 603, mediaType: 'movie', title: 'The Matrix', posterUrl: 'https://image.tmdb.org/p.jpg', providers: { IN: { stream: [{ name: 'Max' }] } } }, { watched: true }), 'shared_bob_movie_603', 'IN');
  assert.equal(m.id, 'shared_bob_movie_603');
  assert.equal(m.shared.fromUsername, 'bob');
  assert.equal(m.watched, true);
  assert.deepEqual(m.recommendations, []);
  assert.deepEqual(m.providers, [{ name: 'Max', kind: 'stream' }]);
});

test('sharedMovie: hostile payload stays inert', () => {
  const providers = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`R${i}`, { stream: [{ name: 'x' }] }]));
  const m = sharedMovie(doc({ tmdbId: 1, mediaType: 'movie', title: '<img src=x onerror=alert(1)>', posterUrl: 'javascript:alert(1)', backdropUrl: 'javascript:alert(2)', providers }), 'shared_bob_movie_1', 'R7');
  assert.equal(m.title, '<img src=x onerror=alert(1)>'); // plain string; React renders it as text
  assert.equal(m.poster, '');
  assert.equal(m.backdrop, '');
  assert.equal(m.providers.length, 1);
  assert.equal(m.shared.fromUsername, 'bob');
  assert.equal(m.watched, false);
});

test('sharedMovie: no recommendations (so no date to derive)', () => {
  assert.deepEqual(sharedMovie(doc({ tmdbId: 1, mediaType: 'movie', title: 'T' }), 'shared_x', 'IN').recommendations, []);
});

test('sharedMovie: shared.at is the share date (Timestamp or ISO string), else now', () => {
  const t = (createdAt) => sharedMovie(doc({ tmdbId: 1, mediaType: 'movie', title: 'T' }, { createdAt }), 'shared_x', 'IN').shared.at;
  assert.equal(t({ toDate: () => new Date('2026-01-02T03:04:05Z') }), '2026-01-02T03:04:05.000Z');
  assert.equal(t('2026-05-06T00:00:00Z'), '2026-05-06T00:00:00Z');
  assert.ok(Math.abs(Date.parse(t(undefined)) - Date.now()) < 5000);
});

// A friend controls the movie map; the rules only check top-level types and counts. None of these may throw; they give null or a safe Movie.
const base = { tmdbId: 1, mediaType: 'movie', title: 'T' };
const big = (v) => Array.from({ length: 10_000 }, () => v);
const hostile = {
  'providers region stream is a string': { providers: { IN: { stream: 'boom' } } },
  'providers is a string': { providers: 'boom' },
  'providers region is an array': { providers: { IN: [1, 2] } },
  'providers names are objects': { providers: { IN: { stream: [{ name: { a: 1 } }, null, 5], rent: [{}] } } },
  'genres are objects': { genres: [{ x: 1 }] },
  'genres is a number': { genres: 5 },
  'cast name is an object': { cast: [{ name: { a: 1 }, character: 'x' }] },
  'cast is a string': { cast: 'boom' },
  'title is an object': { title: { a: 1 } },
  'overview is an object': { overview: { a: 1 }, tagline: [], director: 7 },
  'numbers are strings': { year: '1999', rating: 'x', runtimeMin: {}, seasons: NaN },
  '10k element lists': { genres: big('g'), cast: big({ name: 'n', character: 'c' }), providers: { IN: { stream: big({ name: 'x' }), rent: big({ name: 'y' }) } } },
  'trailerUrl is an object': { trailerUrl: { a: 1 } },
};
for (const [label, over] of Object.entries(hostile))
  test(`sharedMovie never throws: ${label}`, () => {
    const m = sharedMovie(doc({ ...base, ...over }), 'shared_x', 'IN');
    if (!m) return;
    assert.equal(typeof m.title, 'string');
    assert.ok(Array.isArray(m.genres) && m.genres.every((g) => typeof g === 'string') && m.genres.length <= 20);
    assert.ok(m.cast.length <= 6 && m.cast.every((c) => typeof c.name === 'string' && typeof c.character === 'string'));
    assert.ok(m.providers.length <= 100 && m.providers.every((p) => typeof p.name === 'string'));
    for (const n of [m.year, m.rating]) assert.ok(Number.isFinite(n));
  });

test('sharedMovie: unusable identity gives null', () => {
  for (const movie of [{ ...base, tmdbId: '1' }, { ...base, tmdbId: NaN }, { ...base, mediaType: 'x' }, undefined, 'str', null])
    assert.equal(sharedMovie(doc(movie), 'shared_x', 'IN'), null);
  assert.equal(sharedMovie(doc(base, { fromUid: 7 }), 'shared_x', 'IN'), null);
  assert.equal(sharedMovie(null, 'shared_x', 'IN'), null);
});

test('sharedMovie: only TMDB image hosts are accepted for poster and backdrop', () => {
  const m = (over) => sharedMovie(doc({ ...base, ...over }), 'shared_x', 'IN');
  assert.equal(m({ posterUrl: 'https://image.tmdb.org/t/p/w500/a.jpg' }).poster, 'https://image.tmdb.org/t/p/w500/a.jpg');
  for (const bad of ['https://evil.example/track.gif', 'http://image.tmdb.org/a.jpg', 'https://image.tmdb.org.evil.example/a.jpg', 'data:image/png;base64,AA'])
    assert.equal(m({ posterUrl: bad, backdropUrl: bad }).poster, '', bad);
  assert.equal(m({ backdropUrl: 'https://evil.example/x' }).backdrop, '');
});

test('sharedMovie: a well-formed pick keeps its fields', () => {
  const full = { tmdbId: 5, mediaType: 'tv', title: 'Show', year: 2020, overview: 'o', tagline: 't', rating: 8.26, genres: ['Drama'], director: 'D', seasons: 3, runtimeMin: 50,
    cast: [{ name: 'A', character: 'B' }], trailerUrl: 'https://www.youtube.com/watch?v=abc', posterUrl: 'https://image.tmdb.org/p.jpg', backdropUrl: 'https://image.tmdb.org/b.jpg',
    providers: { IN: { stream: [{ name: 'Max' }], rent: [{ name: 'Apple' }] }, US: { stream: [{ name: 'Hulu' }] } } };
  const m = sharedMovie(doc(full), 'shared_x', 'IN');
  assert.deepEqual([m.title, m.year, m.overview, m.tagline, m.rating, m.genres, m.director, m.seasons, m.runtimeMin, m.cast, m.trailerKey, m.poster, m.backdrop],
    ['Show', 2020, 'o', 't', 8.3, ['Drama'], 'D', 3, 50, [{ name: 'A', character: 'B' }], 'abc', full.posterUrl, full.backdropUrl]);
  assert.deepEqual(m.providers, [{ name: 'Max', kind: 'stream' }, { name: 'Apple', kind: 'rent' }]);
});

test('ownMovie: a malformed own doc is skipped or cleaned, never throws', () => {
  const bad = { tmdbId: 5, mediaType: 'movie', title: 'T', providers: { IN: { stream: 'notalist' } }, cast: [5], sources: [], watched: true };
  const m = ownMovie(bad, 'movie_5', 'IN');
  assert.deepEqual(m.providers, []);
  assert.deepEqual(m.cast, []);
  assert.equal(m.watched, true);
  assert.equal(ownMovie({ title: 'no id' }, 'x', 'IN'), null);
  assert.equal(ownMovie(null, 'x', 'IN'), null);
  const ok = ownMovie({ tmdbId: 1, mediaType: 'tv', title: 'A', sources: [{ creatorHandle: 'h', postUrl: 'https://www.instagram.com/reel/x/', at: '2026-01-01' }] }, 'tv_1', 'IN');
  assert.equal(ok.recommendations[0].creator, 'h');
});

test('ownMovie: a manual add (no sources) gets addedAt from createdAt; a reel pick does not', () => {
  const base = { tmdbId: 1, mediaType: 'movie', title: 'T', createdAt: { toDate: () => new Date('2026-05-01T00:00:00Z') } };
  assert.equal(ownMovie({ ...base, sources: [] }, 'movie_1', 'IN').addedAt, '2026-05-01T00:00:00.000Z');
  assert.equal(ownMovie({ ...base, sources: [{ creatorHandle: 'a', postUrl: 'https://x' }] }, 'movie_1', 'IN').addedAt, undefined);
  assert.equal(sharedMovie(doc({ tmdbId: 1, mediaType: 'movie', title: 'T' }), 'shared_x', 'IN').addedAt, undefined);
});
