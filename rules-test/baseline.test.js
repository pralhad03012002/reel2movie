// The pre-existing rules (settings, movies, processingPosts) must behave exactly as before the friends work.
import { test, before, after, beforeEach } from 'node:test';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { env, as, anon, seed } from './helpers.js';

let t;
before(async () => { t = await env(); });
after(async () => { await t.cleanup(); });
beforeEach(async () => {
  await t.clearFirestore();
  await seed(t, {
    'users/alice': { region: 'US', services: [] },
    'users/bob': { region: 'GB' },
    'users/alice/movies/m1': { title: 'X', watched: false, tmdbId: 1 },
    'users/alice/processingPosts/p1': { url: 'https://x.y', source: 'paste', status: 'queued' },
  });
});

const A = () => as(t, 'alice');

test('owner reads own settings; others and anon cannot', async () => {
  await assertSucceeds(getDoc(doc(A(), 'users/alice')));
  await assertFails(getDoc(doc(as(t, 'bob'), 'users/alice')));
  await assertFails(getDoc(doc(anon(t), 'users/alice')));
});
test('owner writes only region/services/localStt, validated', async () => {
  await assertSucceeds(setDoc(doc(A(), 'users/alice'), { region: 'DE', services: ['n'], localStt: true }));
  await assertFails(setDoc(doc(A(), 'users/alice'), { region: 'DE', email: 'a@b.c' }));
  await assertFails(setDoc(doc(A(), 'users/alice'), { region: 'de' }));
  await assertFails(setDoc(doc(A(), 'users/alice'), { localStt: 'yes' }));
  await assertFails(setDoc(doc(as(t, 'bob'), 'users/alice'), { region: 'DE' }));
});
test('movies: owner reads, deletes, updates only watched; a bare doc cannot be created', async () => {
  await assertSucceeds(getDoc(doc(A(), 'users/alice/movies/m1')));
  await assertFails(getDoc(doc(as(t, 'bob'), 'users/alice/movies/m1')));
  await assertSucceeds(updateDoc(doc(A(), 'users/alice/movies/m1'), { watched: true }));
  await assertFails(updateDoc(doc(A(), 'users/alice/movies/m1'), { title: 'Y' }));
  await assertFails(updateDoc(doc(A(), 'users/alice/movies/m1'), { watched: 'y' }));
  await assertFails(setDoc(doc(A(), 'users/alice/movies/new'), { title: 'N', watched: false }));
  await assertSucceeds(deleteDoc(doc(A(), 'users/alice/movies/m1')));
});
test('processingPosts: owner creates valid, reads, deletes; bad shapes and others refused; no update', async () => {
  const ok = { url: 'https://x.y/z', source: 'share_target', status: 'queued', createdAt: serverTimestamp() };
  await assertSucceeds(setDoc(doc(A(), 'users/alice/processingPosts/p2'), ok));
  await assertFails(setDoc(doc(A(), 'users/alice/processingPosts/p3'), { ...ok, url: 'http://x.y' }));
  await assertFails(setDoc(doc(A(), 'users/alice/processingPosts/p3'), { ...ok, status: 'done' }));
  await assertFails(setDoc(doc(A(), 'users/alice/processingPosts/p3'), { ...ok, source: 'other' }));
  await assertFails(setDoc(doc(A(), 'users/alice/processingPosts/p3'), { ...ok, extra: 1 }));
  await assertFails(setDoc(doc(as(t, 'bob'), 'users/alice/processingPosts/p3'), ok));
  await assertSucceeds(getDoc(doc(A(), 'users/alice/processingPosts/p1')));
  await assertFails(getDoc(doc(as(t, 'bob'), 'users/alice/processingPosts/p1')));
  await assertFails(updateDoc(doc(A(), 'users/alice/processingPosts/p1'), { status: 'done' }));
  await assertSucceeds(deleteDoc(doc(A(), 'users/alice/processingPosts/p1')));
});
test('anything unlisted stays closed', async () => {
  await assertFails(getDoc(doc(A(), 'other/x')));
  await assertFails(setDoc(doc(A(), 'users/alice/misc/x'), { a: 1 }));
});
