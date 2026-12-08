// Harness: emulators + seed + vite + Chrome. Search overlay shots + a keyboard pass. Run: node search-shots.mjs [outDir]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const REPO = new URL('../../../', import.meta.url).pathname.replace(/\/$/, '');
const OUT = process.argv[2] ?? new URL('./shots/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const kids = [];
const run = (cmd, args, cwd, env = {}) => { const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, detached: true }); kids.push(p); return p; };
const until = (p, re, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout waiting for ' + re)), ms); const on = (d) => { if (re.test(String(d))) { clearTimeout(t); res(); } }; p.stdout.on('data', on); p.stderr.on('data', on); });
const stop = () => kids.forEach((p) => { try { process.kill(-p.pid); } catch {} });
process.on('exit', stop);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  const reuse = !!process.env.REUSE; // servers already running (emulators + vite :5199)
  if (!reuse) {
  const em = run('npx', ['--yes', 'firebase-tools@15.37.0', 'emulators:exec', '--only', 'auth,firestore', '--project', 'demo-reelpicks', 'node app/dev/seed.mjs && sleep 900'], REPO);
  await until(em, /seeded:/, 300000);
  // TMDB proxy (local wrangler, port 8787). Needs proxy/.dev.vars with TMDB_KEY=..., DEV=1, DEV_SKIP_AUTH=1 (git-ignored).
  const proxy = run('npx', ['wrangler', 'dev', '--local', '--port', '8787'], REPO + '/proxy');
  await until(proxy, /Ready on/, 120000);
  const vite = run('npx', ['vite', '--port', '5199', '--strictPort'], REPO + '/app', { VITE_EMULATORS: '1' });
  await until(vite, /Local:/, 60000);
  }
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ iss: 'x', sub: 'alice', uid: 'alice', aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit', iat: 0, exp: 4e9 })}.`;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
  for (const [tag, w, h] of [['desktop', 1280, 800], ['mobile', 390, 844]]) {
    const page = await browser.newPage();
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 2 });
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text()));
    await page.goto('http://localhost:5199/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__rp);
    await page.evaluate((t) => window.__rp.signInWithCustomToken(window.__rp.auth, t), token);
    const shot = async (name) => { await wait(900); await page.screenshot({ path: `${OUT}/${tag}-${name}.png` }); };
    const click = (sel, text) => page.evaluate((sel, text) => { const el = [...document.querySelectorAll(sel)].find((e) => !text || e.textContent.includes(text)); if (!el) throw new Error('no ' + sel + text); el.click(); }, sel, text);
    const active = () => page.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName}${a.hasAttribute('data-search') ? '[data-search]' : ''}.${a.className}` : 'none'; });
    page.on('dialog', (d) => d.accept()); // the Remove confirm
    await page.waitForSelector('[data-search]');
    await wait(1200);
    // keyboard pass: "/" opens, focus is in the input, type, ArrowDown to a result, Esc closes and focus returns to Search
    await page.keyboard.press('/');
    await page.waitForSelector('dialog.so[open]');
    console.log(tag, 'after / :', await active());
    await page.keyboard.type('a');
    await page.keyboard.press('ArrowDown');
    console.log(tag, 'after ArrowDown:', await active());
    await page.keyboard.press('Escape'); await wait(400);
    console.log(tag, 'after Esc, open dialogs:', await page.evaluate(() => document.querySelectorAll('dialog[open]').length), await active());
    await click('[data-search]'); await page.waitForSelector('dialog.so[open]');
    await page.keyboard.type('actor 1'); await wait(300);
    await shot('1-mypicks-match');
    await page.click('.so-clear');
    await shot('1b-mypicks-recent');
    // All tab: trending
    await click('[role=tab]', 'All movies'); await page.waitForFunction(() => /Trending/i.test(document.querySelector('.so h3.sh-sub')?.textContent ?? ''), { timeout: 20000 }); await shot('2-all-trending');
    // query
    await page.click('.so input'); await page.keyboard.type('dune'); await page.waitForFunction(() => /for .?dune/.test(document.querySelector('.so h3.sh-sub')?.textContent ?? ''), { timeout: 20000 }); await shot('3-all-query');
    // owned result: an own pick found through TMDB
    // share one (from a tile)
    await click('.so-tile:not(:has(.so-in)) .so-ico'); await page.waitForSelector('dialog.sh-sheet[open]', { timeout: 20000 }); await shot('5-share-picker');
    await page.keyboard.press('Escape'); await wait(500);
    console.log(tag, 'after Esc in picker, search still open:', await page.evaluate(() => !!document.querySelector('dialog.so[open]')), 'picker still open:', await page.evaluate(() => !!document.querySelector('dialog.sh-sheet[open]')));
    // details with Add
    await click('.so-tile:not(:has(.so-in)) .so-open'); await page.waitForSelector('[role=dialog][aria-modal] [data-close]', { timeout: 20000 }); await shot('6-add-details');
    await page.keyboard.press('Escape'); await wait(700);
    console.log(tag, 'after Esc in details, search still open:', await page.evaluate(() => !!document.querySelector('dialog.so[open]')), await active());
    // add from the tile
    const key = await page.evaluate(() => document.querySelector('.so-tile:not([data-have])')?.getAttribute('data-key'));
    const before = await page.evaluate(() => document.querySelectorAll('.so-in').length);
    await click('.so-tile .sh-small:not(.is-state):not(.so-in)'); await wait(2500); console.log(tag, 'add result: in-picks', before, '->', await page.evaluate(() => document.querySelectorAll('.so-in').length), 'toast:', await page.evaluate(() => document.querySelector('.so [role=status].fixed, .so .fixed[role=status]')?.textContent ?? ''));
    await shot('7-added');
    // Remove repro: open the title just added (owned, no TMDB call), remove it, the tile must offer Add again
    await click(`.so-tile[data-key="${key}"] .so-open`); await page.waitForSelector('[role=dialog][aria-modal] [data-close]', { timeout: 20000 });
    await click('[role=dialog][aria-modal] button', 'Remove from my list'); await wait(2000);
    console.log(tag, 'after Remove, tile offers Add:', await page.evaluate((k) => !!document.querySelector(`.so-tile[data-key="${k}"] .sh-small:not(.so-in)`) && !document.querySelector(`.so-tile[data-key="${k}"][data-have]`), key));
    await page.keyboard.press('Escape'); await wait(500);
    console.log(tag, 'closed; open dialogs:', await page.evaluate(() => document.querySelectorAll('dialog[open]').length), 'focus:', await active());
    await click('.gn-tile'); await page.waitForSelector('.bs-head'); await shot('8-browse-header');
    await page.close();
  }
  await browser.close();
} catch (e) { console.error(e); process.exitCode = 1; } finally { stop(); }
