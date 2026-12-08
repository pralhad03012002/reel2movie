// Harness: emulators + seed + vite + Chrome. People shots (chips, person page, cast photos) + Esc/focus pass. Run: node people-shots.mjs [outDir]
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
    page.on('response', (r) => r.status() >= 400 && console.log('HTTP', r.status(), r.url().split('?')[0]));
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
    const log = (...a) => console.log(tag, ...a);
    const dlgs = () => page.evaluate(() => document.querySelectorAll('dialog[open]').length);
    const top = () => page.evaluate(() => { const d = [...document.querySelectorAll('dialog[open]')].pop(); return d ? `${d.className} / ${d.getAttribute('aria-label') ?? d.querySelector('h1')?.textContent ?? ''}` : 'none'; });
    await click('[data-search]'); await page.waitForSelector('dialog.so[open]');
    // My picks: people row for "actor"
    await page.keyboard.type('actor'); await wait(400); await shot('1-people-mypicks');
    // person from a picks chip (fake name: TMDB has no such person -> graceful page with picks)
    await click('.pr-chip'); await page.waitForSelector('dialog.pp[open]'); await shot('2-person-from-picks');
    await page.keyboard.press('Escape'); await wait(400);
    log('Esc on person: dialogs', await dlgs(), 'focus', await active());
    await page.click('.so-clear');
    // All tab: tom hanks
    await click('[role=tab]', 'All movies'); await page.click('.so input'); await page.keyboard.type('tom hanks');
    await page.waitForFunction(() => document.querySelector('.pr-chip'), { timeout: 20000 }); await shot('3-people-all');
    await click('.pr-chip'); await page.waitForSelector('dialog.pp[open] .so-tile', { timeout: 20000 }); await shot('4-person-page');
    log('person page top:', await top());
    // keyboard: Tab order lands inside the person dialog
    await page.keyboard.press('Tab'); log('Tab ->', await active());
    // Add from filmography
    const before = await page.evaluate(() => document.querySelectorAll('dialog.pp .so-in').length);
    await click('dialog.pp .so-tile .sh-small:not(.is-state)'); await wait(3500);
    log('toast:', await page.evaluate(() => document.querySelector('dialog.pp [role=status].fixed')?.textContent ?? ''));
    log('filmography Add: in-picks', before, '->', await page.evaluate(() => document.querySelectorAll('dialog.pp .so-in').length));
    // Share from filmography
    await click('dialog.pp .so-tile:not([data-have]) .so-ico'); await page.waitForSelector('dialog.sh-sheet[open]', { timeout: 20000 }); await shot('5-person-share');
    await page.keyboard.press('Escape'); await wait(500); log('Esc in picker: top', await top());
    // details with cast photos
    await click('dialog.pp .so-tile:not([data-have]) .so-open'); await page.waitForSelector('[role=dialog][aria-modal] [data-close]', { timeout: 20000 }); await wait(2500); await page.evaluate(() => [...document.querySelectorAll('[role=dialog][aria-modal] h3')].find((h) => h.textContent === 'Cast')?.scrollIntoView({ block: 'center' })); await shot('6-details-cast');
    // cast name -> nested person page
    await page.evaluate(() => { const b = [...document.querySelectorAll('[role=dialog][aria-modal] button')].find((e) => e.querySelector('img') && e.textContent.trim()); b?.click(); });
    await page.waitForSelector('dialog.pp dialog.pp[open]', { timeout: 20000 }); await wait(2500); await shot('7-nested-person');
    log('nested top:', await top(), 'dialogs', await dlgs());
    await page.keyboard.press('Escape'); await wait(500); log('Esc 1 (nested person): top', await top(), 'details open', await page.evaluate(() => !!document.querySelector('[role=dialog][aria-modal] [data-close]')), 'focus', await active());
    await page.keyboard.press('Escape'); await wait(800); log('Esc 2 (details): top', await top(), 'details open', await page.evaluate(() => !!document.querySelector('[role=dialog][aria-modal] [data-close]')));
    await page.keyboard.press('Escape'); await wait(500); log('Esc 3 (person page): top', await top(), 'focus', await active());
    await page.keyboard.press('Escape'); await wait(500); log('Esc 4 (search): dialogs', await dlgs(), 'focus', await active());
    // details outside search: browse -> open a movie -> cast name
    await click('.gn-tile'); await page.waitForSelector('.bs-head'); await wait(800);
    await click('.bs-card'); await page.waitForSelector('[role=dialog][aria-modal] [data-close]'); await wait(2500); await shot('8-outside-details');
    await page.evaluate(() => { const b = [...document.querySelectorAll('[role=dialog][aria-modal] ul button')][0]; b?.click(); });
    await page.waitForSelector('dialog.pp[open]', { timeout: 20000 }); await wait(1500); await shot('9-outside-person');
    await page.keyboard.press('Escape'); await wait(500); log('outside Esc 1: top', await top(), 'details open', await page.evaluate(() => !!document.querySelector('[role=dialog][aria-modal] [data-close]')), 'focus', await active());
    await page.keyboard.press('Escape'); await wait(900); log('outside Esc 2: details open', await page.evaluate(() => !!document.querySelector('[role=dialog][aria-modal] [data-close]')));
    await page.close();
  }
  await browser.close();
} catch (e) { console.error(e); process.exitCode = 1; } finally { stop(); }
