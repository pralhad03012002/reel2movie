import test from 'node:test';
import assert from 'node:assert/strict';
import { peopleFrom, creditPeople, filmography, remember, sameName, personByName, picksWith, pickPeople, roles } from './people-lib.js';

const norm = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const movies = [
  { id: 'movie_1', director: 'Christopher Nolan', cast: [{ name: 'Leonardo DiCaprio' }, { name: 'Elliot Page' }] },
  { id: 'movie_2', director: 'Greta Gerwig', cast: [{ name: 'Léonardo DiCaprio' }] },
  { id: 'tv_3', director: null, cast: [] },
];

test('peopleFrom keeps people only, one per id, with photo urls', () => {
  const r = peopleFrom({ results: [{ media_type: 'person', id: 1, name: 'A', profile_path: '/a.jpg', known_for_department: 'Acting' }, { media_type: 'person', id: 1, name: 'A' }, { media_type: 'movie', id: 2 }, { media_type: 'person', id: 3, name: 'B' }] });
  assert.deepEqual(r.map((p) => p.id), [1, 3]);
  assert.equal(r[0].photoUrl, 'https://image.tmdb.org/t/p/w185/a.jpg');
  assert.equal(r[1].photoUrl, null);
  assert.equal(peopleFrom(null).length, 0);
});

test('creditPeople: cast plus directors, de-duplicated', () => {
  const r = creditPeople({ cast: [{ id: 1, name: 'A', profile_path: '/a' }], crew: [{ id: 1, name: 'A', job: 'Director' }, { id: 2, name: 'D', job: 'Director' }, { id: 3, name: 'X', job: 'Editor' }] });
  assert.deepEqual(r.map((p) => p.id), [1, 2]);
});

test('picksWith matches cast or director, accents and case ignored', () => {
  assert.deepEqual(picksWith(movies, 'leonardo dicaprio', norm).map((m) => m.id), ['movie_1', 'movie_2']);
  assert.deepEqual(picksWith(movies, 'CHRISTOPHER NOLAN', norm).map((m) => m.id), ['movie_1']);
  assert.deepEqual(picksWith(movies, 'Nolan', norm), []); // whole name, not a substring
  assert.deepEqual(picksWith(movies, '', norm), []);
});

test('pickPeople: tokens must all match, most picks first, no query no people', () => {
  assert.deepEqual(pickPeople(movies, ['leonardo'], norm), [{ name: 'Leonardo DiCaprio', count: 2 }]);
  assert.deepEqual(pickPeople(movies, ['ge'], norm).map((p) => p.name), ['Greta Gerwig']); // word starts: not the "ge" inside Page
  assert.deepEqual(pickPeople(movies, ['pa'], norm).map((p) => p.name), ['Elliot Page']);
  assert.deepEqual(pickPeople(movies, [], norm), []);
});

test('roles: department first, then what the credits show', () => {
  assert.deepEqual(roles({ known_for_department: 'Acting', combined_credits: { cast: [{}], crew: [{ job: 'Director' }] } }), ['Acting', 'Directing']);
  assert.deepEqual(roles({ known_for_department: 'Directing', combined_credits: { cast: [{}], crew: [{ job: 'Director' }] } }), ['Directing', 'Acting']);
  assert.deepEqual(roles({}), []);
});

test('filmography: guest spots out, de-duped, most votes first, fallback when only noise', () => {
  const c = { cast: [
    { id: 1, media_type: 'movie', title: 'Film', popularity: 5, vote_count: 100, character: 'Hero' },
    { id: 2, media_type: 'tv', name: 'Talk', popularity: 99, vote_count: 9000, character: 'Self', genre_ids: [10767] },
    { id: 3, media_type: 'movie', title: 'Big', popularity: 50, vote_count: 5000, character: 'Dad' },
    { id: 3, media_type: 'movie', title: 'Big', popularity: 50, vote_count: 5000, character: 'Dad' },
    { id: 5, media_type: 'tv', name: 'Guest', popularity: 80, vote_count: 8000, character: 'Cop', episode_count: 1 },
    { id: 6, media_type: 'tv', name: 'Show', popularity: 1, vote_count: 300, character: 'Lead', episode_count: 40 },
    { id: 7, media_type: 'tv', name: 'Cameo', popularity: 70, vote_count: 7000, character: 'Tom Hanks', episode_count: 20 },
    { id: 8, media_type: 'movie', title: 'Tie', popularity: 9, vote_count: 100, character: 'X' },
    { id: 4, media_type: 'person', name: 'x' },
  ], crew: [] };
  assert.deepEqual(filmography(c, 30, 'Tom Hanks').map((x) => x.key), ['movie_3', 'tv_6', 'movie_8', 'movie_1']);
  assert.equal(filmography(c, 1, 'Tom Hanks').length, 1);
  assert.deepEqual(filmography({ cast: [c.cast[1]] }).map((x) => x.key), ['tv_2']);
});

test('remember: search hits only fill empty entries, credits overwrite (Chris Evans)', () => {
  const norm = (s) => s.toLowerCase();
  const cache = new Map();
  remember(cache, [{ id: 1, name: 'Chris Evans', photoUrl: 'actor' }, { id: 2, name: 'Chris Evans', photoUrl: 'presenter' }], norm, false);
  assert.equal(cache.get('chris evans').id, 1); // first (most popular) hit wins within a batch
  remember(cache, [{ id: 3, name: 'Chris Evans', photoUrl: 'other' }], norm, false);
  assert.equal(cache.get('chris evans').id, 1);
  remember(cache, [{ id: 9, name: 'Chris Evans', photoUrl: 'cast' }], norm, true);
  assert.equal(cache.get('chris evans').id, 9);
});

test('name lookup ignores punctuation; one hit is taken, several need the same name', () => {
  assert.ok(sameName('Robert Downey Jr', 'Robert Downey Jr.'));
  assert.equal(personByName([{ id: 1, name: 'Elliot Page' }], 'Ellen Page').id, 1);
  assert.equal(personByName([{ id: 1, name: 'A B' }, { id: 2, name: 'C D' }], 'x y'), undefined);
  assert.equal(personByName([{ id: 1, name: 'A B' }, { id: 2, name: 'C D' }], 'c d').id, 2);
});
