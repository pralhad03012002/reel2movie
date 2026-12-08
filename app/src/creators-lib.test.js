// Run: npm --prefix app test
import test from 'node:test';
import assert from 'node:assert/strict';
import { creatorsOf, hasCreator, profileUrl } from './creators-lib.js';

const rec = (handle, at, postUrl) => ({ creator: handle.slice(1), handle, at, postUrl });
const mv = (id, ...recommendations) => ({ id, recommendations });

test('creatorsOf: counts, busiest first, ties by handle', () => {
  const out = creatorsOf([
    mv('a', rec('@zed', '2026-01-01', 'https://www.instagram.com/reel/1/'), rec('@amy', '2026-01-02')),
    mv('b', rec('@zed', '2026-02-01', 'https://www.instagram.com/reel/2/')),
    mv('c', rec('@bob', '2026-01-05')),
  ]);
  assert.deepEqual(out.map((c) => [c.handle, c.count]), [['@zed', 2], ['@amy', 1], ['@bob', 1]]);
  assert.equal(out[0].latest, '2026-02-01');
  assert.equal(out[0].profileUrl, 'https://www.instagram.com/zed/');
});

test('creatorsOf: skips empty handles, shared (no recs) and an empty list', () => {
  assert.deepEqual(creatorsOf([]), []);
  assert.deepEqual(creatorsOf([mv('a'), mv('b', rec('', '2026-01-01', 'https://instagram.com/reel/1'))]), []);
});

test('creatorsOf: a movie counts once per creator', () => {
  const out = creatorsOf([mv('a', rec('@x', '1'), rec('@x', '2'))]);
  assert.equal(out[0].count, 1);
});

test('profileUrl: hosts, unknown host, bad url, odd characters', () => {
  assert.equal(profileUrl('@a.b', 'https://www.youtube.com/shorts/xyz'), 'https://www.youtube.com/@a.b');
  assert.equal(profileUrl('@a', 'https://vm.tiktok.com/abc'), 'https://www.tiktok.com/@a');
  assert.equal(profileUrl('@a', 'https://example.com/x'), null);
  assert.equal(profileUrl('@a', 'https://notinstagram.com/x'), null);
  assert.equal(profileUrl('@a', undefined), null);
  assert.equal(profileUrl('@a', 'not a url'), null);
  assert.equal(profileUrl('@a/b?c#d', 'https://instagram.com/reel/1'), 'https://www.instagram.com/a%2Fb%3Fc%23d/');
  assert.equal(profileUrl('@', 'https://instagram.com/reel/1'), null);
});

test('profileUrl uses the creator\'s most recent postUrl', () => {
  const out = creatorsOf([
    mv('a', rec('@x', '2026-03-01', 'https://www.tiktok.com/@x/video/1')),
    mv('b', rec('@x', '2026-01-01', 'https://www.instagram.com/reel/2/')),
  ]);
  assert.equal(out[0].profileUrl, 'https://www.tiktok.com/@x');
});

test('hasCreator', () => {
  const m = mv('a', rec('@x', '1'));
  assert.equal(hasCreator(m, '@x'), true);
  assert.equal(hasCreator(m, '@y'), false);
  assert.equal(hasCreator(m, ''), true); // '' = any
  assert.equal(hasCreator(mv('s'), '@x'), false);
});

test('link falls back to an older postUrl when the latest rec has none', () => {
  const out = creatorsOf([
    mv('a', rec('@x', '2026-03-01')),
    mv('b', rec('@x', '2026-01-01', 'https://www.instagram.com/reel/2/')),
  ]);
  assert.equal(out[0].profileUrl, 'https://www.instagram.com/x/');
  assert.equal(profileUrl('@x', 'https://youtu.be/abc'), 'https://www.youtube.com/@x');
});

test('creatorsOf ignores shared / manual picks (no recommendations)', () => {
  const out = creatorsOf([{ id: 's', shared: { fromUid: 'u' } }, mv('m'), mv('a', rec('@x', '1'))]);
  assert.deepEqual(out.map((c) => c.handle), ['@x']);
});

test('creator + rating filter predicate (as catalog.filterMovies composes them)', () => {
  const ms = [{ id: 'a', rating: 8, ...mv('a', rec('@x', '1')) }, { id: 'b', rating: 6, ...mv('b', rec('@x', '1')) }, { id: 'c', rating: 9, ...mv('c', rec('@y', '1')) }];
  assert.deepEqual(ms.filter((m) => m.rating >= 7 && hasCreator(m, '@x')).map((m) => m.id), ['a']);
});
