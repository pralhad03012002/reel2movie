// Manual add of a TMDB title: users/{me}/movies/{movie|tv}_{tmdbId} created from the browser (see firestore.rules validRaw).
import { test, before, after, beforeEach } from 'node:test';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, deleteDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { env, as, anon, seed } from './helpers.js';
import { toRawMovie } from '../app/src/tmdb-lib.js';

let t;
before(async () => { t = await env(); });
after(async () => { await t.cleanup(); });
beforeEach(async () => { await t.clearFirestore(); await seed(t, { 'users/alice': { region: 'US' } }); });

const details = {
  id: 438631, title: 'Dune', overview: 'Paul...', poster_path: '/dune.jpg', backdrop_path: '/b.jpg', release_date: '2021-09-15', vote_average: 7.8,
  tagline: 'Beyond fear', runtime: 155, genres: [{ id: 878, name: 'Science Fiction' }],
  videos: { results: [{ site: 'YouTube', type: 'Trailer', key: 'off', official: true }] },
  credits: { cast: [{ name: 'Timothee', character: 'Paul' }], crew: [{ job: 'Director', name: 'Denis' }] },
  'watch/providers': { results: { IN: { flatrate: [{ provider_id: 8, provider_name: 'Netflix' }] } } },
};
// What useReelPicks.addMovie writes.
const mk = (over = {}, raw = toRawMovie(details, 'movie')) => ({ ...raw, sources: [], watched: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...over });
const A = () => as(t, 'alice');
const path = 'users/alice/movies/movie_438631';
const put = (data, p = path, db = A()) => setDoc(doc(db, p), data);

test('the real app doc (toRawMovie + timestamps) is accepted, movie and tv', async () => {
  await assertSucceeds(put(mk()));
  await assertSucceeds(put(mk({}, toRawMovie({ id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20', number_of_seasons: 5 }, 'tv')), 'users/alice/movies/tv_1396'));
  await assertSucceeds(put(mk({}, toRawMovie({ id: 7 }, 'movie')), 'users/alice/movies/movie_7')); // bare payload: nulls everywhere
});

test('wrong owner, anonymous', async () => {
  await assertFails(put(mk(), path, as(t, 'bob')));
  await assertFails(put(mk(), path, anon(t)));
});

test('id must be mediaType_tmdbId', async () => {
  await assertFails(put(mk(), 'users/alice/movies/movie_1'));
  await assertFails(put(mk(), 'users/alice/movies/tv_438631'));
  await assertFails(put(mk(), 'users/alice/movies/abc'));
  await assertFails(put(mk({ tmdbId: '438631' })));
  await assertFails(put(mk({ tmdbId: 438631.5 }), 'users/alice/movies/movie_438631.5'));
  await assertFails(put(mk({ tmdbId: 1234567890 }, toRawMovie({ id: 1234567890 }, 'movie')), 'users/alice/movies/movie_1234567890')); // 10 digits
  await assertFails(put(mk({ mediaType: 'person' })));
});

test('watched, sources, extra and missing fields', async () => {
  await assertFails(put(mk({ watched: true })));
  await assertFails(put(mk({ watched: 'no' })));
  await assertFails(put(mk({ sources: [{ postUrl: 'https://www.instagram.com/reel/x/', creatorHandle: 'a' }] })));
  await assertFails(put(mk({ extra: 1 })));
  await assertFails(put(mk({ isAdmin: true })));
  for (const k of ['tmdbId', 'mediaType', 'title', 'sources', 'watched', 'createdAt', 'updatedAt']) {
    const d = mk(); delete d[k];
    await assertFails(put(d));
  }
});

test('images only from TMDB, sizes capped', async () => {
  await assertFails(put(mk({ posterUrl: 'https://evil.example/p.jpg' })));
  await assertFails(put(mk({ backdropUrl: 'https://image.tmdb.org.evil.example/p.jpg' })));
  await assertFails(put(mk({ posterUrl: 'http://image.tmdb.org/t/p/w500/a.jpg' })));
  await assertFails(put(mk({ trailerUrl: 'javascript:alert(1)' })));
  await assertFails(put(mk({ overview: 'x'.repeat(3001) })));
  await assertFails(put(mk({ title: 'x'.repeat(301) })));
  await assertFails(put(mk({ title: 5 })));
  await assertFails(put(mk({ genres: Array(101).fill('g') })));
  await assertFails(put(mk({ cast: Array(101).fill({ name: 'n' }) })));
  await assertFails(put(mk({ providers: 'x' })));
  await assertFails(put(mk({ rating: 'high' })));
  await assertSucceeds(put(mk({ overview: 'x'.repeat(3000) })));
});

test('forged timestamps', async () => {
  await assertFails(put(mk({ createdAt: new Date('2020-01-01') })));
  await assertFails(put(mk({ updatedAt: new Date() })));
  await assertFails(put(mk({ createdAt: 'now' })));
});

test('an existing doc cannot be overwritten by a client set', async () => {
  await seed(t, { [path]: { ...toRawMovie(details, 'movie'), sources: [{ creatorHandle: 'a' }], watched: false } });
  await assertFails(put(mk())); // becomes an update: only `watched` may change
});

test('owner can still toggle watched and delete; other fields stay locked', async () => {
  await assertSucceeds(put(mk()));
  await assertSucceeds(updateDoc(doc(A(), path), { watched: true }));
  await assertFails(updateDoc(doc(A(), path), { sources: [{ creatorHandle: 'a' }] }));
  await assertFails(updateDoc(doc(A(), path), { title: 'Y' }));
  await assertSucceeds(deleteDoc(doc(A(), path)));
});

const raw = (id, mediaType = 'movie') => toRawMovie({ id }, mediaType);

test('id edge cases', async () => {
  for (const [p, id] of [['movie_0438631', 438631], ['movie_0', 0], ['movie_-5', -5], ['MOVIE_5', 5], ['movie_5 ', 5], ['movie_1234567890', 1234567890]])
    await assertFails(put(mk({}, raw(id)), `users/alice/movies/${p}`));
  await assertSucceeds(put(mk({}, raw(999999999)), 'users/alice/movies/movie_999999999'));
});

test('merge-set cannot slip fields in', async () => {
  await assertSucceeds(setDoc(doc(A(), path), mk(), { merge: true })); // a valid create
  await assertFails(setDoc(doc(A(), 'users/alice/movies/movie_1'), { ...mk({}, raw(1)), extra: 1 }, { merge: true }));
  await assertFails(setDoc(doc(A(), 'users/alice/movies/movie_2'), { watched: true }, { merge: true })); // missing doc: partial create
  await assertFails(setDoc(doc(A(), path), { sources: [{ creatorHandle: 'a' }] }, { merge: true })); // existing doc
  await assertFails(setDoc(doc(A(), path), { title: 'Y' }, { merge: true }));
});

test('batch: create then update cannot add sources', async () => {
  const b = writeBatch(A());
  b.set(doc(A(), path), mk());
  b.update(doc(A(), path), { sources: [{ creatorHandle: 'a' }] });
  await assertFails(b.commit());
});

test('null required fields', async () => {
  for (const k of ['tmdbId', 'mediaType', 'title', 'sources', 'watched', 'createdAt', 'updatedAt']) await assertFails(put(mk({ [k]: null })));
});

test('poster userinfo trick, trailer over http, other caps and types', async () => {
  await assertFails(put(mk({ posterUrl: 'https://image.tmdb.org@evil.example/x.jpg' })));
  await assertFails(put(mk({ trailerUrl: 'http://www.youtube.com/watch?v=x' })));
  await assertFails(put(mk({ tagline: 'x'.repeat(501) })));
  await assertFails(put(mk({ director: 'x'.repeat(201) })));
  await assertFails(put(mk({ providers: Object.fromEntries(Array.from({ length: 251 }, (_, i) => [`C${i}`, {}])) })));
  await assertFails(put(mk({ year: '2021' })));
  await assertFails(put(mk({ seasons: 'five' })));
  await assertSucceeds(put(mk({ tagline: 'x'.repeat(500), director: 'x'.repeat(200) })));
});

test('a movie-shaped doc is not accepted in another user\'s shared inbox', async () => {
  await seed(t, { 'users/bob': {}, 'users/bob/friends/alice': { uid: 'alice', username: 'alice', name: 'A' }, 'profiles/alice': { username: 'alice', usernameLower: 'alice', name: 'A' } });
  await assertFails(put(mk(), 'users/bob/shared/alice_movie_438631'));
});
