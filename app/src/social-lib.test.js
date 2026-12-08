// Run: npm --prefix app test
import test from 'node:test';
import assert from 'node:assert/strict';
import { RESERVED, canSend, toggleSelect, visiblePicks, bySource, latestAt, recCount, sharedLabel, acceptOps, cancelOrDeclineOps, claimOps, mergeMovies, prefixRange, requestOps, shareKey, shareOps, tally, uniqueRaws, unfriendOps, usernameKey, validUsername, wellFormed } from './social-lib.js';

test('validUsername', () => {
  for (const ok of ['maya.k_1', 'abc', 'a'.repeat(20), 'a..b']) assert.equal(validUsername(ok), true, ok); // spec regex allows a..b
  for (const bad of ['Ab', 'ab', 'a b', 'a'.repeat(21), 'ÄÖÜ', 'dä.ve', 'da-ve', '', ...RESERVED]) assert.equal(validUsername(bad), false, bad);
  assert.equal(validUsername('Maya'), false); // callers normalise with usernameKey first
  assert.deepEqual(RESERVED, ['admin', 'reelpicks', 'support', 'root', 'me', 'help']);
});

test('usernameKey', () => {
  assert.equal(usernameKey('  Maya '), 'maya');
});

test('claimOps: usernames + profile, no email', () => {
  const ops = claimOps('u1', ' Maya.K ', 'Maya Kay');
  assert.deepEqual(ops, [
    { op: 'set', path: 'usernames/maya.k', data: { uid: 'u1' } },
    { op: 'set', path: 'profiles/u1', data: { username: 'maya.k', usernameLower: 'maya.k', name: 'Maya Kay' } },
  ]);
  assert.ok(!JSON.stringify(ops).includes('email'));
});

const me = { uid: 'a', username: 'amy', name: 'Amy' };
const NOW = { now: true };

test('requestOps: one set in the recipient inbox, no email', () => {
  const ops = requestOps(me, 'b', NOW);
  assert.deepEqual(ops, [{ op: 'set', path: 'users/b/friendRequests/a', data: { fromUid: 'a', fromUsername: 'amy', fromName: 'Amy', createdAt: NOW } }]);
  assert.ok(!JSON.stringify(ops).includes('email'));
});

test('acceptOps: 2 friend sets + delete both directions of the request', () => {
  const ops = acceptOps(me, { uid: 'b', username: 'bo', name: 'Bo' }, NOW);
  assert.deepEqual(ops, [
    { op: 'set', path: 'users/a/friends/b', data: { uid: 'b', username: 'bo', name: 'Bo', since: NOW } },
    { op: 'set', path: 'users/b/friends/a', data: { uid: 'a', username: 'amy', name: 'Amy', since: NOW } },
    { op: 'delete', path: 'users/a/friendRequests/b' },
    { op: 'delete', path: 'users/b/friendRequests/a' },
  ]);
  assert.ok(!JSON.stringify(ops).includes('email'));
});

test('unfriendOps and cancelOrDeclineOps', () => {
  assert.deepEqual(unfriendOps('a', 'b'), [{ op: 'delete', path: 'users/a/friends/b' }, { op: 'delete', path: 'users/b/friends/a' }]);
  assert.deepEqual(cancelOrDeclineOps('b', 'a'), [{ op: 'delete', path: 'users/b/friendRequests/a' }]);
});

test('prefixRange', () => {
  assert.deepEqual(prefixRange('  Ma '), ['ma', 'ma\uf8ff']);
  assert.equal(prefixRange('Ma')[1].charCodeAt(2), 0xf8ff);
  assert.equal(prefixRange(''), null);
  assert.equal(prefixRange('   '), null);
});

test('shareOps: whitelist copy, providers whole, private fields absent, id via shareKey', () => {
  const providers = { IN: { stream: [{ name: 'Max' }] } };
  const raw = { tmdbId: 603, mediaType: 'movie', title: 'T', year: 1999, providers, trailerUrl: null, sources: [{ postUrl: 'https://x' }], watched: true,
    createdAt: 1, updatedAt: 2, extra: 'x', seasons: undefined };
  const [op, ...rest] = shareOps({ uid: 'a', username: 'amy' }, 'b', [raw], NOW);
  assert.equal(rest.length, 0);
  assert.equal(op.path, `users/b/shared/${shareKey('a', 'movie', 603)}`);
  assert.equal(shareKey('a', 'movie', 603), 'a_movie_603');
  assert.deepEqual(Object.keys(op.data.movie).sort(), ['mediaType', 'providers', 'title', 'tmdbId', 'trailerUrl', 'year']);
  assert.deepEqual([op.data.fromUid, op.data.watched], ['a', false]);
  assert.equal(op.data.movie.providers, providers);
  assert.ok(!JSON.stringify(op).includes('email'));
});

test('shareOps: over-long text is cut to the rule caps', () => {
  const [op] = shareOps({ uid: 'a', username: 'amy' }, 'b', [{ tmdbId: 1, mediaType: 'movie', title: 'T'.repeat(400), overview: 'o'.repeat(5000), tagline: 't'.repeat(600), director: 'd'.repeat(300) }], NOW);
  assert.deepEqual([op.data.movie.title.length, op.data.movie.overview.length, op.data.movie.tagline.length, op.data.movie.director.length], [300, 3000, 500, 200]);
});

test('latestAt: a manual add counts its addedAt', () => {
  assert.equal(latestAt({ recommendations: [], addedAt: '2026-04-01T00:00:00Z' }), Date.parse('2026-04-01T00:00:00Z'));
});

test('mergeMovies: drops an owned shared duplicate, keeps the rest and the order', () => {
  const m = (id, mediaType, tmdbId) => ({ id, mediaType, tmdbId });
  const own = [m('x', 'movie', 1), m('y', 'tv', 2)];
  const shared = [m('s1', 'movie', 1), m('s2', 'tv', 1), m('s3', 'movie', 3)]; // tv_1 is not movie_1
  assert.deepEqual(mergeMovies(own, shared).map((x) => x.id), ['x', 'y', 's2', 's3']);
});

test('uniqueRaws + tally: duplicates collapse, counts add up', () => {
  const a = { mediaType: 'movie', tmdbId: 1 };
  const docs = uniqueRaws([a, { ...a }, { mediaType: 'tv', tmdbId: 1 }]);
  assert.equal(docs.length, 2);
  // 4 distinct ids requested: 3 resolved to 2 docs, 1 denied, 1 id had no raw doc
  assert.deepEqual(tally(['a', 'b', 'c', 'd', 'd'], docs.length, 1), { sent: 1, notDelivered: 3 });
});

const own = { id: 'a', recommendations: [{ at: '2026-01-05T00:00:00Z' }, { at: '2026-03-01T00:00:00Z' }] };
const sh = { id: 'b', recommendations: [], shared: { fromUid: 'u', fromUsername: 'maya', at: '2026-02-01T00:00:00Z' } };

test('bySource: all, mine, shared, empty, only shared', () => {
  assert.deepEqual(bySource([own, sh], 'all'), [own, sh]);
  assert.deepEqual(bySource([own, sh], 'mine'), [own]);
  assert.deepEqual(bySource([own, sh], 'shared'), [sh]);
  assert.deepEqual(bySource([], 'shared'), []);
  assert.deepEqual(bySource([sh], 'mine'), []);
});

test('sharedLabel', () => {
  assert.equal(sharedLabel(sh), 'Shared \u00b7 @maya');
  assert.equal(sharedLabel(own), '');
});

test('latestAt and recCount: a shared pick uses its share date and counts as one', () => {
  assert.equal(latestAt(own), Date.parse('2026-03-01T00:00:00Z'));
  assert.equal(latestAt(sh), Date.parse('2026-02-01T00:00:00Z'));
  assert.equal(latestAt({ recommendations: [] }), 0);
  assert.equal(recCount(own), 2);
  assert.equal(recCount(sh), 1);
  assert.equal(recCount({ recommendations: [] }), 0);
});

test('toggleSelect adds and removes without mutating the input', () => {
  const a = new Set(['x']);
  const b = toggleSelect(a, 'y');
  assert.deepEqual([...b].sort(), ['x', 'y']);
  assert.deepEqual([...a], ['x']);
  const c = toggleSelect(b, 'x');
  assert.deepEqual([...c], ['y']);
  assert.deepEqual([...b].sort(), ['x', 'y']);
  assert.notEqual(b, a);
});

test('canSend needs a pick and a friend', () => {
  assert.equal(canSend(new Set(['x']), 'bob'), true);
  assert.equal(canSend(new Set(), 'bob'), false);
  assert.equal(canSend(new Set(['x']), ''), false);
  assert.equal(canSend(new Set(['x']), undefined), false);
  assert.equal(canSend(new Set(['x']), null), false);
});

test('visiblePicks keeps only ticked picks that are on screen, without touching the selection', () => {
  const sel = new Set(['a', 'b', 'c']);
  const v = visiblePicks(sel, ['b', 'c', 'd']);
  assert.deepEqual([...v].sort(), ['b', 'c']);
  assert.deepEqual([...sel].sort(), ['a', 'b', 'c']); // 'a' is hidden, still remembered
  assert.equal(visiblePicks(sel, []).size, 0);
  assert.equal(visiblePicks(new Set(), ['x']).size, 0);
  assert.deepEqual([...visiblePicks(sel, new Set(['a', 'a']))], ['a']);
});

test('wellFormed: needs sender and a movie with mediaType + numeric tmdbId', () => {
  const ok = { fromUid: 'u', fromUsername: 'bob', movie: { mediaType: 'movie', tmdbId: 1 } };
  assert.equal(wellFormed(ok), true);
  for (const bad of [{ ...ok, movie: undefined }, { ...ok, fromUid: 3 }, { ...ok, fromUsername: undefined }, { ...ok, movie: { mediaType: 'movie', tmdbId: '1' } }, { ...ok, movie: { tmdbId: 1 } }]) assert.equal(wellFormed(bad), false);
});
