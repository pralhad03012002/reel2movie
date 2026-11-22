// Rules tests for the friends/sharing collections: one allowed case plus negatives for every row of the spec table.
import assert from 'node:assert/strict';
import { test, describe, before, after, beforeEach } from 'node:test';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp,
  collection, collectionGroup, query, where, orderBy, limit, startAt, endAt,
} from 'firebase/firestore';
import { env, as, anon, seed } from './helpers.js';
import { acceptOps, cancelOrDeclineOps, claimOps, prefixRange, requestOps, shareOps, unfriendOps } from '../app/src/social-lib.js';

let testEnv;
before(async () => { testEnv = await env(); });
after(async () => { await testEnv.cleanup(); });

const profile = (username, name = username.toUpperCase()) => ({ username, usernameLower: username, name });
const PROFILES = {
  'profiles/alice': profile('alice'), 'usernames/alice': { uid: 'alice' },
  'profiles/bob': profile('bob'), 'usernames/bob': { uid: 'bob' },
  'profiles/carol': profile('carol'), 'usernames/carol': { uid: 'carol' },
};
const friendDoc = (uid) => ({ uid, username: uid, name: uid.toUpperCase(), since: new Date() });
const friendsOf = (a, b) => ({ [`users/${a}/friends/${b}`]: friendDoc(b), [`users/${b}/friends/${a}`]: friendDoc(a) });
// The request bob sent to alice (stored in alice's inbox).
const BOB_REQUEST = { 'users/alice/friendRequests/bob': { fromUid: 'bob', fromUsername: 'bob', fromName: 'BOB', createdAt: new Date() } };

beforeEach(async () => { await testEnv.clearFirestore(); await seed(testEnv, PROFILES); });

const alice = () => as(testEnv, 'alice');
const bob = () => as(testEnv, 'bob');
const carol = () => as(testEnv, 'carol');
const dave = () => as(testEnv, 'dave');

// One test per labelled case so a failure names the case. cases: { label: () => promise }.
const refused = (cases) => { for (const [label, run] of Object.entries(cases)) test(`refused: ${label}`, () => assertFails(run())); };
const allowed = (cases) => { for (const [label, run] of Object.entries(cases)) test(`allowed: ${label}`, () => assertSucceeds(run())); };

// Claim batch: usernames doc + profile, written by `uid`.
const claim = (uid, name, claimedUid = uid, profileName = name) => {
  const db = as(testEnv, uid);
  const batch = writeBatch(db);
  batch.set(doc(db, `usernames/${name}`), { uid: claimedUid });
  batch.set(doc(db, `profiles/${uid}`), profile(profileName, 'N'));
  return batch.commit();
};

describe('usernames', () => {
  test('claim a free name with the matching profile (one batch)', () => assertSucceeds(claim('dave', 'dave')));
  allowed({
    '3 chars with a dot': () => claim('a1', 'd.v'),
    '20 chars': () => claim('a2', 'x'.repeat(20)),
    'underscore and dot': () => claim('a3', 'a_b.c'),
  });
  refused({
    'claim without the profile in the same batch (no half state)': () => setDoc(doc(dave(), 'usernames/dave'), { uid: 'dave' }),
    'taken name': () => claim('dave', 'alice'),
    'uid mismatch': () => claim('dave', 'dave', 'alice'),
    'second claim by someone who already has a profile': () => seed(testEnv, { 'profiles/dave': profile('dave'), 'usernames/dave': { uid: 'dave' } })
      .then(() => setDoc(doc(dave(), 'usernames/dave2'), { uid: 'dave' })),
    'extra field': async () => {
      const batch = writeBatch(dave());
      batch.set(doc(dave(), 'usernames/dave'), { uid: 'dave', email: 'x@y.z' });
      batch.set(doc(dave(), 'profiles/dave'), profile('dave', 'D'));
      return batch.commit();
    },
    'list': () => getDocs(collection(alice(), 'usernames')),
    'anon get': () => getDoc(doc(anon(testEnv), 'usernames/alice')),
    'update by the owner': () => updateDoc(doc(alice(), 'usernames/alice'), { uid: 'bob' }),
    'delete by the owner': () => deleteDoc(doc(alice(), 'usernames/alice')),
  });
  test('signed-in get ok', () => assertSucceeds(getDoc(doc(bob(), 'usernames/alice'))));

  // Only the usernames doc is written; a matching profile is pre-seeded so the claim's profile check passes
  // and the ONLY thing that can refuse is the name itself. The seeded control proves the setup works.
  const claimNameOnly = async (name) => {
    await seed(testEnv, { [`profiles/dave`]: profile(name) });
    return setDoc(doc(dave(), `usernames/${name}`), { uid: 'dave' });
  };
  test('control: a good name passes with a pre-seeded matching profile', () => claimNameOnly('dave').then(assertSucceeds));
  for (const bad of ['Ab', 'ab', 'has space', 'a'.repeat(21), 'Dave', 'dä.ve', 'da-ve', 'admin', 'reelpicks', 'support', 'root', 'me', 'help'])
    test(`refused name ${JSON.stringify(bad)}`, async () => assertFails(claimNameOnly(bad)));
});

// The app's own write shape (claimOps) applied as a batch, as useSocial does.
const claimWithOps = (uid, username, name = 'N') => {
  const db = as(testEnv, uid);
  const batch = writeBatch(db);
  for (const o of claimOps(uid, username, name)) batch.set(doc(db, o.path), o.data);
  return batch.commit();
};
describe('claimOps (the app write shape)', () => {
  test('a new user claims a free name', () => assertSucceeds(claimWithOps('dave', 'dave')));
  test('uppercase input is normalised and accepted', () => assertSucceeds(claimWithOps('dave', ' Dave.K ', 'Dave K')));
  test('concurrent claims: exactly one wins', async () => {
    const r = await Promise.allSettled([claimWithOps('dave', 'sam'), claimWithOps('erin', 'sam')]);
    assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
    // no half-written state: the loser has no profile, the winner owns the name
    const [win, lose] = r[0].status === 'fulfilled' ? ['dave', 'erin'] : ['erin', 'dave'];
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      assert.equal((await getDoc(doc(ctx.firestore(), `profiles/${lose}`))).exists(), false);
      assert.equal((await getDoc(doc(ctx.firestore(), 'usernames/sam'))).data().uid, win);
    });
  });
});

describe('profiles', () => {
  test('get ok for any signed-in', () => assertSucceeds(getDoc(doc(bob(), 'profiles/alice'))));
  test('anon get refused', () => assertFails(getDoc(doc(anon(testEnv), 'profiles/alice'))));
  const prefixQuery = (db, max) => query(collection(db, 'profiles'), orderBy('usernameLower'), startAt('a'), endAt('a'), ...(max ? [limit(max)] : []));
  test('prefix search with limit 10 ok', () => assertSucceeds(getDocs(prefixQuery(bob(), 10))));
  refused({
    'prefix search with limit 11': () => getDocs(prefixQuery(bob(), 11)),
    'prefix search without a limit': () => getDocs(prefixQuery(bob())),
    'anon prefix search': () => getDocs(prefixQuery(anon(testEnv), 5)),
    'create when the name is claimed by someone else': () => setDoc(doc(dave(), 'profiles/dave'), profile('alice', 'D')),
    'create when the name is not claimed at all': () => setDoc(doc(dave(), 'profiles/dave'), profile('dave', 'D')),
    "create someone else's profile": () => setDoc(doc(dave(), 'profiles/erin'), profile('dave', 'D')),
    'delete': () => deleteDoc(doc(alice(), 'profiles/alice')),
    'update by another user': () => updateDoc(doc(bob(), 'profiles/alice'), { name: 'Hacked' }),
    'update username': () => updateDoc(doc(alice(), 'profiles/alice'), { username: 'zed', usernameLower: 'zed' }),
    'update usernameLower': () => updateDoc(doc(alice(), 'profiles/alice'), { usernameLower: 'zed' }),
    'update adding email': () => updateDoc(doc(alice(), 'profiles/alice'), { email: 'a@b.c' }),
    'update name over 60 chars': () => updateDoc(doc(alice(), 'profiles/alice'), { name: 'x'.repeat(61) }),
  });
  test('owner may change name only', () => assertSucceeds(updateDoc(doc(alice(), 'profiles/alice'), { name: 'Al' })));

  // Daves' claim docs are pre-seeded (also an upper-case one) so only the profile's own fields can refuse.
  describe('create validation', () => {
    const createDave = async (data) => {
      await seed(testEnv, { 'usernames/dave': { uid: 'dave' }, 'usernames/DAVE': { uid: 'dave' } });
      return setDoc(doc(dave(), 'profiles/dave'), data);
    };
    test('control: valid profile', () => assertSucceeds(createDave(profile('dave', 'D'))));
    for (const [label, data] of Object.entries({
      'extra email field': { ...profile('dave', 'D'), email: 'a@b.c' },
      'extra field': { ...profile('dave', 'D'), photo: 'x' },
      'upper-case username (regex only)': profile('DAVE', 'D'),
      'username differs from usernameLower': { ...profile('dave', 'D'), username: 'Dave' },
      'name over 60 chars': profile('dave', 'x'.repeat(61)),
      'name not a string': profile('dave', 5),
    })) test(`refused: ${label}`, () => assertFails(createDave(data)));
  });
});

describe('friendRequests', () => {
  const requestDoc = (over = {}) => ({ fromUid: 'bob', fromUsername: 'bob', fromName: 'BOB', createdAt: serverTimestamp(), ...over });
  const bobSends = (over, path = 'users/alice/friendRequests/bob') => setDoc(doc(bob(), path), requestDoc(over));
  test('sender creates a valid request', () => assertSucceeds(bobSends()));
  refused({
    'request to yourself': () => setDoc(doc(alice(), 'users/alice/friendRequests/alice'), requestDoc({ fromUid: 'alice', fromUsername: 'alice', fromName: 'ALICE' })),
    'request written as someone else': () => setDoc(doc(carol(), 'users/alice/friendRequests/bob'), requestDoc()),
    'spoofed fromUsername': () => bobSends({ fromUsername: 'carol' }),
    'spoofed fromName': () => bobSends({ fromName: 'Evil' }),
    'extra field (email)': () => bobSends({ email: 'a@b.c' }),
    'fromUid differs from the doc id': () => bobSends({ fromUid: 'carol' }),
    'createdAt not server time': () => bobSends({ createdAt: new Date(0) }),
    'anon': () => setDoc(doc(anon(testEnv), 'users/alice/friendRequests/bob'), requestDoc()),
    'sender without a profile': () => setDoc(doc(as(testEnv, 'ghost'), 'users/alice/friendRequests/ghost'), requestDoc({ fromUid: 'ghost', fromUsername: 'ghost', fromName: 'G' })),
  });
  test('refused: already friends', async () => {
    await seed(testEnv, friendsOf('alice', 'bob'));
    await assertFails(bobSends());
  });
  describe('with a pending request', () => {
    beforeEach(() => seed(testEnv, BOB_REQUEST));
    allowed({
      'recipient reads it': () => getDoc(doc(alice(), 'users/alice/friendRequests/bob')),
      'recipient lists the inbox': () => getDocs(collection(alice(), 'users/alice/friendRequests')),
      'recipient declines (delete)': () => deleteDoc(doc(alice(), 'users/alice/friendRequests/bob')),
      'sender cancels (delete)': () => deleteDoc(doc(bob(), 'users/alice/friendRequests/bob')),
    });
    refused({
      'third party get': () => getDoc(doc(carol(), 'users/alice/friendRequests/bob')),
      'third party list': () => getDocs(collection(carol(), 'users/alice/friendRequests')),
      'third party delete': () => deleteDoc(doc(carol(), 'users/alice/friendRequests/bob')),
      'sender get (no read access to the inbox)': () => getDoc(doc(bob(), 'users/alice/friendRequests/bob')),
      'sender list': () => getDocs(collection(bob(), 'users/alice/friendRequests')),
      'update by the sender': () => updateDoc(doc(bob(), 'users/alice/friendRequests/bob'), { fromName: 'X' }),
      'update by the recipient': () => updateDoc(doc(alice(), 'users/alice/friendRequests/bob'), { fromName: 'X' }),
      'overwrite by the sender (resend)': () => bobSends(),
    });
  });
});

describe('friends', () => {
  const newFriendDoc = (uid, over = {}) => ({ uid, username: uid, name: uid.toUpperCase(), since: serverTimestamp(), ...over });
  // A batch by `db` writing the listed [path, data] docs and (optionally) deleting alice's inbox request from bob.
  const batchOf = (db, writes, deleteRequest = true) => {
    const batch = writeBatch(db);
    for (const [path, data] of writes) batch.set(doc(db, path), data);
    if (deleteRequest) batch.delete(doc(db, 'users/alice/friendRequests/bob'));
    return batch.commit();
  };
  const aliceAccepts = (over = {}, deleteRequest = true) =>
    batchOf(alice(), [['users/alice/friends/bob', newFriendDoc('bob', over)], ['users/bob/friends/alice', newFriendDoc('alice')]], deleteRequest);

  describe('accepting bob request', () => {
    beforeEach(() => seed(testEnv, BOB_REQUEST));
    test('accept batch (both docs + delete request) succeeds', async () => {
      await assertSucceeds(aliceAccepts());
      await assertSucceeds(getDoc(doc(alice(), 'users/alice/friends/bob')));
      await assertSucceeds(getDoc(doc(bob(), 'users/bob/friends/alice')));
    });
    refused({
      'accept batch that keeps the request (stale-request re-friend precondition)': () => aliceAccepts({}, false),
      'own-side doc alone, request kept': () => setDoc(doc(alice(), 'users/alice/friends/bob'), newFriendDoc('bob')),
      'spoofed username': () => aliceAccepts({ username: 'carol' }),
      'spoofed name': () => aliceAccepts({ name: 'Evil' }),
      'spoofed uid': () => aliceAccepts({ uid: 'carol' }),
      'extra field (email)': () => aliceAccepts({ email: 'a@b.c' }),
      'since not server time': () => aliceAccepts({ since: new Date(0) }),
      'requester forges both sides themself': () => batchOf(bob(), [['users/bob/friends/alice', newFriendDoc('alice')], ['users/alice/friends/bob', newFriendDoc('bob')]], false),
      'requester writes the mirror doc alone': () => setDoc(doc(bob(), 'users/alice/friends/bob'), newFriendDoc('bob')),
      'third party writes alice side': () => setDoc(doc(carol(), 'users/alice/friends/bob'), newFriendDoc('bob')),
      'third party writes bob side': () => setDoc(doc(carol(), 'users/bob/friends/alice'), newFriendDoc('alice')),
    });
  });
  refused({
    'accept without any pending request': () => aliceAccepts(),
    'own-side doc without a request': () => setDoc(doc(alice(), 'users/alice/friends/bob'), newFriendDoc('bob')),
    'requester writes the doc without a request': () => setDoc(doc(bob(), 'users/alice/friends/bob'), newFriendDoc('bob')),
  });
  test('after a proper accept and an unfriend no request is left to re-friend with', async () => {
    await seed(testEnv, BOB_REQUEST);
    await assertSucceeds(aliceAccepts());
    const unfriend = writeBatch(bob());
    unfriend.delete(doc(bob(), 'users/bob/friends/alice'));
    unfriend.delete(doc(bob(), 'users/alice/friends/bob'));
    await assertSucceeds(unfriend.commit());
    await assertFails(batchOf(alice(), [['users/alice/friends/bob', newFriendDoc('bob')], ['users/bob/friends/alice', newFriendDoc('alice')]], false));
  });

  describe('existing friendship', () => {
    beforeEach(() => seed(testEnv, friendsOf('alice', 'bob')));
    allowed({
      'owner reads own friend doc': () => getDoc(doc(alice(), 'users/alice/friends/bob')),
      'owner lists own friends': () => getDocs(collection(alice(), 'users/alice/friends')),
      'unfriend from the A side deletes both docs': () => {
        const batch = writeBatch(alice());
        batch.delete(doc(alice(), 'users/alice/friends/bob'));
        batch.delete(doc(alice(), 'users/bob/friends/alice'));
        return batch.commit();
      },
      'unfriend from the B side deletes both docs': () => {
        const batch = writeBatch(bob());
        batch.delete(doc(bob(), 'users/bob/friends/alice'));
        batch.delete(doc(bob(), 'users/alice/friends/bob'));
        return batch.commit();
      },
    });
    refused({
      'stranger reads': () => getDoc(doc(carol(), 'users/alice/friends/bob')),
      'stranger lists': () => getDocs(collection(carol(), 'users/alice/friends')),
      'the friend reads the other side': () => getDoc(doc(bob(), 'users/alice/friends/bob')),
      'anon reads': () => getDoc(doc(anon(testEnv), 'users/alice/friends/bob')),
      'stranger deletes the A-side doc': () => deleteDoc(doc(carol(), 'users/alice/friends/bob')),
      'stranger deletes the B-side doc': () => deleteDoc(doc(carol(), 'users/bob/friends/alice')),
      'update by the owner': () => updateDoc(doc(alice(), 'users/alice/friends/bob'), { name: 'X' }),
    });
  });
});

describe('shared', () => {
  const movie = (over = {}) => ({
    tmdbId: 603, mediaType: 'movie', title: 'The Matrix', year: 1999, overview: 'o',
    posterUrl: 'https://image.tmdb.org/t/p/w500/x.jpg', backdropUrl: null, rating: 8.2, genres: ['Action'],
    trailerUrl: null, tagline: null, runtimeMin: 136, seasons: null, director: 'W', cast: ['K'],
    providers: { US: { stream: [{ name: 'Max' }] } }, ...over,
  });
  const shareDoc = (over = {}) => ({ fromUid: 'bob', fromUsername: 'bob', createdAt: serverTimestamp(), watched: false, movie: movie(), ...over });
  const SHARE_ID = 'bob_movie_603';
  const SHARE_PATH = `users/alice/shared/${SHARE_ID}`;
  const bobSends = (over, path = SHARE_PATH) => setDoc(doc(bob(), path), shareDoc(over));
  const bobSendsMovie = (movieOver, id = SHARE_ID) => bobSends({ movie: movie(movieOver) }, `users/alice/shared/${id}`);
  const seededShare = () => seed(testEnv, { [SHARE_PATH]: shareDoc({ createdAt: new Date() }) });
  const providers = (count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`R${i}`, { stream: [] }]));
  const longString = (n) => 'x'.repeat(n);
  beforeEach(() => seed(testEnv, friendsOf('alice', 'bob')));

  describe('create', () => {
    allowed({
      'friend sends a valid pick': () => bobSends(),
      'a second pick to the same friend': () => bobSendsMovie({ tmdbId: 1, mediaType: 'tv', seasons: 3 }, 'bob_tv_1'),
      '250 providers keys': () => bobSendsMovie({ providers: providers(250) }),
      'optional fields omitted': () => bobSends({ movie: { tmdbId: 603, mediaType: 'movie', title: 'T' } }),
      'https urls in poster/backdrop/trailer': () => bobSendsMovie({ backdropUrl: 'https://image.tmdb.org/b.jpg', trailerUrl: 'https://www.youtube.com/watch?v=x' }),
      'hostile text in title (stored; the UI renders text only)': () => bobSendsMovie({ title: '<img src=x onerror=alert(1)>' }),
    });
    refused({
      'non-friend': () => setDoc(doc(carol(), 'users/alice/shared/carol_movie_603'), shareDoc({ fromUid: 'carol', fromUsername: 'carol' })),
      'self': () => setDoc(doc(alice(), 'users/alice/shared/alice_movie_603'), shareDoc({ fromUid: 'alice', fromUsername: 'alice' })),
      'friend of someone else writing into this inbox': () => seed(testEnv, friendsOf('carol', 'bob'))
        .then(() => setDoc(doc(carol(), 'users/alice/shared/carol_movie_603'), shareDoc({ fromUid: 'carol', fromUsername: 'carol' }))),
      'reverse direction without the recipient-side friend doc': () => seed(testEnv, { 'users/alice/friends/dave': friendDoc('dave'), 'profiles/dave': profile('dave') })
        .then(() => setDoc(doc(alice(), 'users/dave/shared/alice_movie_603'), shareDoc({ fromUid: 'alice', fromUsername: 'alice' }))),
      'spoofed fromUid': () => bobSends({ fromUid: 'carol' }),
      'spoofed fromUsername': () => bobSends({ fromUsername: 'carol' }),
      'createdAt not server time': () => bobSends({ createdAt: new Date(0) }),
      'watched true': () => bobSends({ watched: true }),
      'doc id unrelated to the movie': () => bobSends({}, 'users/alice/shared/whatever'),
      'doc id with the wrong mediaType': () => bobSends({}, 'users/alice/shared/bob_tv_603'),
      'doc id with another sender prefix': () => bobSends({}, 'users/alice/shared/carol_movie_603'),
      'extra top-level key (email)': () => bobSends({ email: 'a@b.c' }),
      'missing watched key': () => setDoc(doc(bob(), SHARE_PATH), { fromUid: 'bob', fromUsername: 'bob', createdAt: serverTimestamp(), movie: movie() }),
      'movie is not a map': () => bobSends({ movie: 'str' }),
      'movie key sources (private)': () => bobSendsMovie({ sources: [{ postUrl: 'x' }] }),
      'movie key watched': () => bobSendsMovie({ watched: true }),
      'movie key email': () => bobSendsMovie({ email: 'a@b.c' }),
      'mediaType book': () => bobSendsMovie({ mediaType: 'book' }, 'bob_book_603'),
      'tmdbId a string': () => bobSendsMovie({ tmdbId: '603' }),
      'title over 300': () => bobSendsMovie({ title: longString(301) }),
      'title not a string': () => bobSendsMovie({ title: 5 }),
      'overview over 3000': () => bobSendsMovie({ overview: longString(3001) }),
      'tagline over 500': () => bobSendsMovie({ tagline: longString(501) }),
      'director over 200': () => bobSendsMovie({ director: longString(201) }),
      'posterUrl over 500': () => bobSendsMovie({ posterUrl: `https://x/${longString(500)}` }),
      'posterUrl javascript:': () => bobSendsMovie({ posterUrl: 'javascript:alert(1)' }),
      'posterUrl other https host (tracking pixel)': () => bobSendsMovie({ posterUrl: 'https://evil.example/t.gif' }),
      'backdropUrl other https host': () => bobSendsMovie({ backdropUrl: 'https://evil.example/t.gif' }),
      'posterUrl data:': () => bobSendsMovie({ posterUrl: 'data:image/png;base64,AA' }),
      'posterUrl lookalike host': () => bobSendsMovie({ posterUrl: 'https://image.tmdb.org.evil.example/a.jpg' }),
      'backdropUrl http: tmdb': () => bobSendsMovie({ backdropUrl: 'http://image.tmdb.org/b.jpg' }),
      'posterUrl http:': () => bobSendsMovie({ posterUrl: 'http://x/y.jpg' }),
      'backdropUrl javascript:': () => bobSendsMovie({ backdropUrl: 'javascript:alert(1)' }),
      'backdropUrl over 500': () => bobSendsMovie({ backdropUrl: `https://x/${longString(500)}` }),
      'trailerUrl javascript:': () => bobSendsMovie({ trailerUrl: 'javascript:alert(1)' }),
      'trailerUrl data:': () => bobSendsMovie({ trailerUrl: 'data:text/html,x' }),
      'year not a number': () => bobSendsMovie({ year: '1999' }),
      'rating not a number': () => bobSendsMovie({ rating: 'high' }),
      'cast over 100 entries': () => bobSendsMovie({ cast: Array.from({ length: 101 }, (_, i) => `c${i}`) }),
      'genres over 100 entries': () => bobSendsMovie({ genres: Array.from({ length: 101 }, (_, i) => `g${i}`) }),
      'genres not a list': () => bobSendsMovie({ genres: 'Action' }),
      '251 providers keys': () => bobSendsMovie({ providers: providers(251) }),
      'providers not a map': () => bobSendsMovie({ providers: 'x' }),
    });
    test('refused: ex-friend (unfriended on the recipient side)', async () => {
      await assertSucceeds(deleteDoc(doc(alice(), 'users/alice/friends/bob')));
      await assertFails(bobSends());
    });
  });

  describe('existing share', () => {
    beforeEach(seededShare);
    allowed({
      'recipient reads': () => getDoc(doc(alice(), SHARE_PATH)),
      'recipient lists the inbox': () => getDocs(collection(alice(), 'users/alice/shared')),
      'recipient toggles watched': () => updateDoc(doc(alice(), SHARE_PATH), { watched: true }),
      'recipient deletes': () => deleteDoc(doc(alice(), SHARE_PATH)),
    });
    refused({
      'sender overwrites (resend with other data)': () => bobSendsMovie({ title: 'Changed' }),
      'sender resends the same pick': () => bobSends(),
      'sender updates watched': () => updateDoc(doc(bob(), SHARE_PATH), { watched: true }),
      'sender reads': () => getDoc(doc(bob(), SHARE_PATH)),
      'sender lists': () => getDocs(collection(bob(), 'users/alice/shared')),
      'sender deletes': () => deleteDoc(doc(bob(), SHARE_PATH)),
      'recipient sets watched to a non-bool': () => updateDoc(doc(alice(), SHARE_PATH), { watched: 'y' }),
      'recipient edits fromUsername': () => updateDoc(doc(alice(), SHARE_PATH), { fromUsername: 'x' }),
      'recipient edits movie.title': () => updateDoc(doc(alice(), SHARE_PATH), { 'movie.title': 'x' }),
      'recipient edits watched together with fromUid': () => updateDoc(doc(alice(), SHARE_PATH), { watched: true, fromUid: 'carol' }),
      'third party reads': () => getDoc(doc(carol(), SHARE_PATH)),
      'third party deletes': () => deleteDoc(doc(carol(), SHARE_PATH)),
      'anon reads': () => getDoc(doc(anon(testEnv), SHARE_PATH)),
    });
  });
});

describe('a friend can read nothing outside shared', () => {
  const PRIVATE = {
    'users/alice': { region: 'US' },
    'users/alice/movies/m1': { title: 'X', watched: false },
    'users/alice/processingPosts/p1': { url: 'https://x.y' },
    'users/alice/friendRequests/carol': { fromUid: 'carol', fromUsername: 'carol', fromName: 'C', createdAt: new Date() },
  };
  beforeEach(() => seed(testEnv, { ...friendsOf('alice', 'bob'), ...PRIVATE }));
  for (const path of ['users/alice', 'users/alice/movies/m1', 'users/alice/processingPosts/p1', 'users/alice/friends/bob', 'users/alice/friendRequests/carol'])
    test(`friend cannot read ${path}`, () => assertFails(getDoc(doc(bob(), path))));
  refused({
    'friend lists movies': () => getDocs(collection(bob(), 'users/alice/movies')),
    'friend updates a movie': () => updateDoc(doc(bob(), 'users/alice/movies/m1'), { watched: true }),
    'friend writes settings': () => setDoc(doc(bob(), 'users/alice'), { region: 'DE' }),
  });
});

// ---- Task 3: the app's friend op builders applied through the emulator ----
// Applies an Op[] as one batch by `uid`, exactly like useSocial.run. now = serverTimestamp() as in the app.
const run = (uid, ops) => {
  const db = as(testEnv, uid);
  const batch = writeBatch(db);
  for (const o of ops) o.op === 'set' ? batch.set(doc(db, o.path), o.data) : batch.delete(doc(db, o.path));
  return batch.commit();
};
const prof = (uid) => ({ uid, username: uid, name: uid.toUpperCase() });
const exists = async (path) => {
  let found; // withSecurityRulesDisabled does not return the callback's value
  await testEnv.withSecurityRulesDisabled(async (ctx) => { found = (await getDoc(doc(ctx.firestore(), path))).exists(); });
  return found;
};

describe('requestOps', () => {
  test('bob requests alice', async () => {
    await assertSucceeds(run('bob', requestOps(prof('bob'), 'alice', serverTimestamp())));
    assert.equal(await exists('users/alice/friendRequests/bob'), true);
  });
  refused({
    'request with a spoofed sender profile': () => run('bob', requestOps({ ...prof('bob'), username: 'carol' }, 'alice', serverTimestamp())),
    'request to yourself': () => run('bob', requestOps(prof('bob'), 'bob', serverTimestamp())),
    'request on behalf of someone else': () => run('carol', requestOps(prof('bob'), 'alice', serverTimestamp())),
  });
});

describe('acceptOps', () => {
  test('alice accepts bob (both friend docs, request gone)', async () => {
    await seed(testEnv, BOB_REQUEST);
    await assertSucceeds(run('alice', acceptOps(prof('alice'), prof('bob'), serverTimestamp())));
    assert.deepEqual(await Promise.all(['users/alice/friends/bob', 'users/bob/friends/alice', 'users/alice/friendRequests/bob'].map(exists)), [true, true, false]);
  });
  test('crossed requests: both deleted, both friend docs created', async () => {
    await seed(testEnv, {
      ...BOB_REQUEST,
      'users/bob/friendRequests/alice': { fromUid: 'alice', fromUsername: 'alice', fromName: 'ALICE', createdAt: new Date() },
    });
    await assertSucceeds(run('alice', acceptOps(prof('alice'), prof('bob'), serverTimestamp())));
    assert.deepEqual(
      await Promise.all(['users/alice/friends/bob', 'users/bob/friends/alice', 'users/alice/friendRequests/bob', 'users/bob/friendRequests/alice'].map(exists)),
      [true, true, false, false]);
  });
  describe('sender renamed while the request was pending', () => {
    beforeEach(() => seed(testEnv, { ...BOB_REQUEST, 'profiles/bob': profile('bob', 'Robert') }));
    test('refused: accept with the old name', () => assertFails(run('alice', acceptOps(prof('alice'), prof('bob'), serverTimestamp()))));
    test('allowed: accept with the current name', () =>
      assertSucceeds(run('alice', acceptOps(prof('alice'), { ...prof('bob'), name: 'Robert' }, serverTimestamp()))));
  });
  refused({
    'accept without a request': () => run('alice', acceptOps(prof('alice'), prof('bob'), serverTimestamp())),
    'a stranger accepts someone else request': async () => {
      await seed(testEnv, BOB_REQUEST);
      return run('carol', acceptOps(prof('alice'), prof('bob'), serverTimestamp()));
    },
    'requester accepts their own request': async () => {
      await seed(testEnv, BOB_REQUEST);
      return run('bob', acceptOps(prof('alice'), prof('bob'), serverTimestamp()));
    },
  });
});

describe('cancelOrDeclineOps', () => {
  beforeEach(() => seed(testEnv, BOB_REQUEST));
  allowed({
    'alice declines': () => run('alice', cancelOrDeclineOps('alice', 'bob')),
    'bob cancels': () => run('bob', cancelOrDeclineOps('alice', 'bob')),
  });
  refused({ 'carol declines for alice': () => run('carol', cancelOrDeclineOps('alice', 'bob')) });
});

describe('unfriendOps', () => {
  beforeEach(() => seed(testEnv, friendsOf('alice', 'bob')));
  for (const [who, other] of [['alice', 'bob'], ['bob', 'alice']])
    test(`${who} unfriends ${other}: both docs gone`, async () => {
      await assertSucceeds(run(who, unfriendOps(who, other)));
      assert.deepEqual(await Promise.all(['users/alice/friends/bob', 'users/bob/friends/alice'].map(exists)), [false, false]);
    });
  refused({ 'carol unfriends alice and bob': () => run('carol', unfriendOps('alice', 'bob')) });
});

describe('outgoing requests (collection group friendRequests by fromUid)', () => {
  beforeEach(() => seed(testEnv, BOB_REQUEST));
  const group = (db, ...c) => getDocs(query(collectionGroup(db, 'friendRequests'), ...c));
  test('bob lists his own outgoing requests', async () => {
    const snap = await assertSucceeds(group(bob(), where('fromUid', '==', 'bob')));
    assert.equal(snap.size, 1);
  });
  refused({
    'unconstrained group query': () => group(bob()),
    'another user fromUid': () => group(carol(), where('fromUid', '==', 'bob')),
    'anon': () => group(anon(testEnv), where('fromUid', '==', 'bob')),
  });
});

describe('search query shape (profiles prefix range, limit 10)', () => {
  const [lo, hi] = prefixRange('A');
  const search = (db, ...extra) => getDocs(query(collection(db, 'profiles'), where('usernameLower', '>=', lo), where('usernameLower', '<', hi), orderBy('usernameLower'), ...extra));
  test('allowed: limit 10', async () => assert.equal((await assertSucceeds(search(bob(), limit(10)))).size, 1)); // alice
  refused({ 'no limit': () => search(bob()), 'limit 11': () => search(bob(), limit(11)) });
});

describe('shareOps (the app\'s real share writes)', () => {
  // A worker-shaped movie doc: private fields must not travel.
  const raw = { tmdbId: 603, mediaType: 'movie', title: 'The Matrix', year: 1999, overview: 'o', posterUrl: 'https://image.tmdb.org/p.jpg', backdropUrl: null,
    rating: 8.2, genres: ['Action'], trailerUrl: null, tagline: null, runtimeMin: 136, seasons: null, director: 'W', cast: [{ name: 'K', character: 'Neo' }],
    providers: { US: { stream: [{ name: 'Max' }] } }, sources: [{ postUrl: 'https://x' }], watched: true, createdAt: new Date(), updatedAt: new Date() };
  const send = (uid, to, from = prof(uid), raws = [raw]) =>
    Promise.all(shareOps(from, to, raws, serverTimestamp()).map((o) => setDoc(doc(as(testEnv, uid), o.path), o.data)));
  const MINE = 'users/alice/shared/bob_movie_603';

  test('a friend sends; the recipient gets the whitelisted copy only', async () => {
    await seed(testEnv, friendsOf('alice', 'bob'));
    await assertSucceeds(send('bob', 'alice'));
    let got;
    await testEnv.withSecurityRulesDisabled(async (ctx) => { got = (await getDoc(doc(ctx.firestore(), MINE))).data(); });
    assert.deepEqual(Object.keys(got.movie).sort(), Object.keys(raw).filter((k) => !['sources', 'watched', 'createdAt', 'updatedAt'].includes(k)).sort());
    assert.equal(got.watched, false);
  });
  refused({
    'non-friend sends': () => send('carol', 'alice'),
    'sends to self': async () => { await seed(testEnv, friendsOf('alice', 'bob')); return send('alice', 'alice'); },
    'ex-friend sends after unfriend': async () => {
      await seed(testEnv, friendsOf('alice', 'bob'));
      await run('alice', unfriendOps('alice', 'bob'));
      return send('bob', 'alice');
    },
    're-send of the same movie': async () => {
      await seed(testEnv, friendsOf('alice', 'bob'));
      await send('bob', 'alice');
      return send('bob', 'alice');
    },
  });
  test('the recipient marks watched and deletes', async () => {
    await seed(testEnv, friendsOf('alice', 'bob'));
    await send('bob', 'alice');
    await assertSucceeds(updateDoc(doc(alice(), MINE), { watched: true }));
    await assertSucceeds(deleteDoc(doc(alice(), MINE)));
  });
});
