// Dev harness seed (see README, "Dev emulator mode"). From the repo root:
//   npx firebase-tools@15.37.0 emulators:exec --only auth,firestore --project demo-reelpicks "node app/dev/seed.mjs && sleep 1e6"
// Creates alice (the signed-in "me"), bob + caleb (friends), carol (no friends), carmen (pending request to alice); alice owns 14 movies, 4 picks from bob (one she owns).
// Plain node; borrows @firebase/rules-unit-testing from ../../rules-test/node_modules (no dependency added to the app).
// usage: node app/dev/seed.mjs [movies.json]   (default: DEV_MOVIES env, else the built-in sample in sample-movies.mjs)
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { sampleMovies } from './sample-movies.mjs';
import { acceptOps, claimOps, requestOps, shareOps } from '../src/social-lib.js';

const { initializeTestEnvironment } = createRequire(new URL('../../rules-test/package.json', import.meta.url))('@firebase/rules-unit-testing');
const file = process.argv[2] ?? process.env.DEV_MOVIES;
const movies = file ? JSON.parse(readFileSync(file, 'utf8')) : sampleMovies; // needs at least 25 movies
const DAY = 864e5, now = Date.now(), ago = (d) => new Date(now - d * DAY);

const env = await initializeTestEnvironment({ projectId: 'demo-reelpicks', firestore: { host: '127.0.0.1', port: 8080 } });
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  const write = (ops) => Promise.all(ops.map((o) => (o.op === 'set' ? db.doc(o.path).set(o.data) : db.doc(o.path).delete())));
  const alice = { uid: 'alice', username: 'alice', name: 'Alice Doe' }, bob = { uid: 'bob', username: 'bob', name: 'Bob Roe' };
  const handles = ['midnight.matinee', 'cinephile.daily', 'reel.rewind', 'the.watchlist'];
  // caleb: a second friend (picker list); carol: no friends yet, 5 own picks (empty-friends picker, accepts alice's request in the e2e);
  // carmen: has asked alice to be friends (Requests tab, Accept state in search for 'ca')
  const caleb = { uid: 'caleb', username: 'caleb', name: 'Caleb Stone' }, carol = { uid: 'carol', username: 'carol', name: 'Carol Vega' }, carmen = { uid: 'carmen', username: 'carmen', name: 'Carmen Ortiz' };
  await write([...claimOps('alice', 'alice', alice.name), ...claimOps('bob', 'bob', bob.name), ...acceptOps(alice, bob, ago(5)),
    ...claimOps('caleb', 'caleb', caleb.name), ...acceptOps(alice, caleb, ago(4)), ...claimOps('carol', 'carol', carol.name),
    ...claimOps('carmen', 'carmen', carmen.name), ...requestOps(carmen, 'alice', ago(1))]);
  await Promise.all([2, 3, 5, 8, 9].map((i, k) => db.doc(`users/carol/movies/${movies[i].mediaType}_${movies[i].tmdbId}`).set({
    ...movies[i], watched: false, createdAt: ago(10 - k), updatedAt: ago(10 - k),
    sources: [{ postUrl: `https://www.instagram.com/reel/carol${k}/`, creatorHandle: handles[k % 4], evidence: '', at: ago(10 - k).toISOString() }],
  })));

  const own = [0, 1, 2, 3, 5, 8, 9, 11, 12, 13, 15, 19, 21, 24].map((i) => movies[i]);
  await Promise.all(own.map((m, i) => db.doc(`users/alice/movies/${m.mediaType}_${m.tmdbId}`).set({
    ...m, watched: i % 5 === 4, createdAt: ago(40 - i), updatedAt: ago(40 - i),
    sources: Array.from({ length: 1 + (i % 3) }, (_, k) => ({ postUrl: `https://www.instagram.com/reel/seed${i}${k}/`, creatorHandle: handles[(i + k) % 4], evidence: k ? '' : 'A must-watch, honestly.', at: ago(3 + i * 2 + k * 5).toISOString() })),
  })));

  // bob's picks: index 0 is a movie alice already owns (dedupe: stays under Mine); the others are new to her
  const picks = [0, 16, 17, 22].map((i) => movies[i]);
  const ops = picks.flatMap((m, i) => shareOps(bob, 'alice', [m], ago(1 + i * 2)));
  await write(ops);
});
await env.cleanup();
console.log('seeded: alice (own 14, shared 4 from bob, 1 duplicate)');
