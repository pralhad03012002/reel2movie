import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const R = new URL('../../../', import.meta.url).pathname.replace(/\/$/, ''); // repo root
const OUT = process.argv[2] ?? new URL('./shots7/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const { toMovie, sharedMovie } = await import(`${R}/app/src/movie.ts`);
const { mergeMovies } = await import(`${R}/app/src/social-lib.js`);
const raws = process.env.DEV_MOVIES ? JSON.parse(readFileSync(process.env.DEV_MOVIES, 'utf8')) : (await import('../sample-movies.mjs')).sampleMovies;
const DAY = 864e5, ago = (d) => new Date(Date.now() - d * DAY).toISOString();
const own = [0, 1, 2, 3, 5, 8, 9, 11, 12, 13, 15, 19, 21, 24].map((i, k) => ({ ...toMovie({ ...raws[i], watched: k % 5 === 4, sources: [{ postUrl: 'https://x.test/' + k, creatorHandle: 'midnight.matinee', at: ago(5 + k) }] }, `${raws[i].mediaType}_${raws[i].tmdbId}`, 'IN') }));
const shared = [0, 16, 17, 22].map((i, k) => sharedMovie({ fromUid: 'bob', fromUsername: k === 2 ? 'a_friend_with_a_long.name' : 'bob', createdAt: ago(2 + k), watched: false, movie: raws[i] }, `shared_bob_${raws[i].mediaType}_${raws[i].tmdbId}`, 'IN'));
const MOVIES = mergeMovies(own, shared.filter(Boolean));
console.log('own', own.length, 'shared shown', MOVIES.length - own.length);
const SETTINGS = { region: 'IN', services: ['Netflix'] };
const PAGE = `<!doctype html><meta charset=utf-8><meta name="rp-test-site" content="netflix"><title>Fake Netflix</title><style>body{margin:0;height:4000px;background:#c9c9cf}</style>`;
const server = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(PAGE); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', pipe: true, enableExtensions: true, ignoreDefaultArgs: ['--disable-extensions'], userDataDir: mkdtempSync(join(tmpdir(), 'rp7-')), args: ['--enable-unsafe-extension-debugging', '--no-first-run'] });
await (await browser.target().createCDPSession()).send('Extensions.loadUnpacked', { path: `${R}/extension/dist` });
const errors = [];
try {
  const sw = await (await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'))).worker();
  await sw.evaluate((d) => chrome.storage.local.set({ 'rp-dev': d }), { connected: true, movies: MOVIES, settings: SETTINGS });
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.keyboard.down('Alt'); await page.keyboard.down('Shift'); await page.keyboard.press('KeyR'); await page.keyboard.up('Shift'); await page.keyboard.up('Alt');
  let f; for (let i = 0; i < 80 && !f; i++) { f = page.frames().find((x) => x.url().includes('overlay.html')); await sleep(100); }
  await f.waitForSelector('.bs-root');
  const clip = async (name) => { await sleep(400); await page.screenshot({ path: `${OUT}/${name}.png`, clip: { x: 0, y: 0, width: 700, height: 440 } }); };
  const info = () => f.evaluate(() => ({ tabs: [...document.querySelectorAll('[role=tab],.bs-tab')].map((e) => e.textContent), chips: [...document.querySelectorAll('.ext-chip')].map((e) => e.textContent), cards: document.querySelectorAll('.bs-card').length, shared: document.querySelectorAll('.bs-shared').length }));
  console.log('on site', JSON.stringify(await info()));
  console.log(await f.evaluate(() => { const b = document.querySelector('.bs-bar'); const sc = [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => e.className); return JSON.stringify({ rg: getComputedStyle(b).rowGap, cls: b.parentElement.className, sc }); }));
  const rows = () => f.evaluate(() => [...document.querySelectorAll('.bs-bar')].at(-1).children.length && [...[...document.querySelectorAll('.bs-bar')].at(-1).children].map((e) => `${e.className.slice(0, 14)}@${Math.round(e.getBoundingClientRect().top)}:${Math.round(e.getBoundingClientRect().width)}`).join(' '));
  console.log('ROWS', await rows(), await f.evaluate(() => 'docW ' + document.documentElement.scrollWidth + '/' + innerWidth));
  await clip('1-on-netflix');
  await f.evaluate(() => [...document.querySelectorAll('.ext-chip')].find((c) => c.textContent.startsWith('All my picks')).click());
  await sleep(300); console.log('all', JSON.stringify(await info())); await clip('2-all-picks');
  await f.evaluate(() => [...document.querySelectorAll('button,[role=tab]')].find((c) => /^Shared/.test(c.textContent) && !c.className.includes('ext-')).click());
  await sleep(300); console.log('shared', JSON.stringify(await info())); await clip('3-shared-filter');
  await page.setViewport({ width: 1920, height: 1080 }); await sleep(400); await page.screenshot({ path: `${OUT}/3b-shared-tiles-1920.png`, clip: { x: 0, y: 0, width: 800, height: 580 } }); await page.setViewport({ width: 1280, height: 800 }); await sleep(300);
  await f.evaluate(() => [...document.querySelectorAll('button,[role=tab]')].find((c) => /^Mine/.test(c.textContent)).click());
  await sleep(300); console.log('mine', JSON.stringify(await info())); await clip('4-mine-filter');
  await f.evaluate(() => [...document.querySelectorAll('button,[role=tab]')].find((c) => /^Shared/.test(c.textContent) && !c.className.includes('ext-')).click());
  await sleep(300);
  await f.click('.bs-card');
  await sleep(900); await clip('5-shared-details');
  const det = await f.evaluate(() => document.body.innerText.match(/Shared[^\n]*/g));
  console.log('details', det);
  // toggle watched on the shared pick, then the stored value
  await f.evaluate(() => [...document.querySelectorAll('button')].find((b) => /watched/i.test(b.textContent))?.click());
  await sleep(400);
  console.log('watched stored', await sw.evaluate(async () => (await chrome.storage.local.get('rp-dev'))['rp-dev'].movies.filter((m) => m.shared).map((m) => [m.id, m.watched])));
  await page.setViewport({ width: 900, height: 700 }); await sleep(400);
  await page.screenshot({ path: `${OUT}/6-small-900.png`, clip: { x: 0, y: 0, width: 480, height: 380 } });
  await page.keyboard.press('Escape'); await sleep(500);
  for (const [w, h] of [[1280, 800], [900, 700], [1920, 1080]]) {
    await page.setViewport({ width: w, height: h }); await sleep(400);
    const m = await f.evaluate(() => ({ ovf: document.documentElement.scrollWidth > innerWidth, top: Math.round(document.querySelector('.bs-top').getBoundingClientRect().height), card: (() => { const c = document.querySelector('.bs-card'); const r = c.getBoundingClientRect(); const chip = c.closest('li,article,div')?.parentElement; return Math.round(r.bottom); })(), vh: innerHeight, w: innerWidth }));
    console.log('GEOM', w, JSON.stringify(m));
    await page.screenshot({ path: `${OUT}/7-final-${w}.png`, clip: { x: 0, y: 0, width: Math.min(w, 800), height: Math.min(h, 580) } });
  }
} finally { console.log('errors', errors); await browser.close(); server.close(); }
