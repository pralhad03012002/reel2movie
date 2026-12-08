// Harness: emulators + seed + vite + Chrome screenshots. Creators strip + creator view. Run: node creators-shots.mjs [outDir]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const REPO = new URL('../../../', import.meta.url).pathname.replace(/\/$/, ''); // repo root
const OUT = process.argv[2] ?? new URL('./shots/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const kids = [];
const run = (cmd, args, cwd, env = {}) => { const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, detached: true }); kids.push(p); return p; };
const until = (p, re, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout waiting for ' + re)), ms); const on = (d) => { process.stdout.write(d); if (re.test(String(d))) { clearTimeout(t); res(); } }; p.stdout.on('data', on); p.stderr.on('data', on); });
const stop = () => kids.forEach((p) => { try { process.kill(-p.pid); } catch {} });
process.on('exit', stop);

try {
  const em = run('npx', ['--yes', 'firebase-tools@15.37.0', 'emulators:exec', '--only', 'auth,firestore', '--project', 'demo-reelpicks', 'node app/dev/seed.mjs && sleep 900'], REPO);
  await until(em, /seeded:/, 300000);
  // TMDB proxy (local wrangler, port 8787). Needs proxy/.dev.vars with TMDB_KEY=..., DEV=1, DEV_SKIP_AUTH=1 (git-ignored).
  const proxy = run('npx', ['wrangler', 'dev', '--local', '--port', '8787'], REPO + '/proxy');
  await until(proxy, /Ready on/, 120000);
  const vite = run('npx', ['vite', '--port', '5199', '--strictPort'], REPO + '/app', { VITE_EMULATORS: '1' });
  await until(vite, /Local:/, 60000);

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
    const shot = async (name) => { await new Promise((r) => setTimeout(r, 900)); await page.screenshot({ path: `${OUT}/${tag}-${name}.png` }); };
    const click = (sel, text) => page.evaluate((sel, text) => { const el = [...document.querySelectorAll(sel)].find((e) => !text || e.textContent.includes(text)); if (!el) throw new Error('no ' + sel + text); el.click(); }, sel, text);
    const down = () => page.evaluate(() => document.querySelectorAll('*').forEach((e) => { if (e.scrollHeight > e.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = 1e5; }));
    await page.waitForSelector('.cs-chip');
    await shot('1-creators-strip');
    await click('.cs-chip'); await page.waitForSelector('.ph'); await shot('2-creator-view');
    await click('.bs-trigger:not(.bs-genre)'); await shot('3-filter-popover');
    await page.keyboard.press('Escape');
    await click('.ph-clear'); await page.waitForSelector('.bs-gtitle'); await shot('4-cleared');
    await page.close();
  }
  await browser.close();
} catch (e) { console.error(e); process.exitCode = 1; } finally { stop(); }
