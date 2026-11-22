// Task 6 harness (share mode, picker, friends panel, end-to-end data flow). Run: node share.mjs [outDir]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const REPO = new URL('../../../', import.meta.url).pathname.replace(/\/$/, ''); // repo root
const OUT = process.argv[2] ?? new URL('./shots6/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const kids = [];
const run = (cmd, args, cwd, env = {}) => { const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, detached: true }); kids.push(p); return p; };
const until = (p, re, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout waiting for ' + re)), ms); const on = (d) => { process.stdout.write(d); if (re.test(String(d))) { clearTimeout(t); res(); } }; p.stdout.on('data', on); p.stderr.on('data', on); });
const stop = () => kids.forEach((p) => { try { process.kill(-p.pid); } catch {} });
process.on('exit', stop);

try {
  const em = run('npx', ['--yes', 'firebase-tools@15.37.0', 'emulators:exec', '--only', 'auth,firestore', '--project', 'demo-reelpicks', 'node app/dev/seed.mjs && sleep 900'], REPO);
  await until(em, /seeded:/, 300000);
  const vite = run('npx', ['vite', '--port', '5199', '--strictPort'], REPO + '/app', { VITE_EMULATORS: '1' });
  await until(vite, /Local:/, 60000);


  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const tokenOf = (uid) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ iss: 'x', sub: uid, uid, aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit', iat: 0, exp: 4e9 })}.`;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const checks = [];
  const ok = (name, cond, extra = '') => { checks.push([name, !!cond]); console.log(cond ? 'PASS' : 'FAIL', name, extra); if (!cond) process.exitCode = 1; };
  const rest = async (path) => { const r = await fetch(`http://127.0.0.1:8080/v1/projects/demo-reelpicks/databases/(default)/documents/${path}`, { headers: { Authorization: 'Bearer owner' } }); return r.status === 404 ? null : r.json(); };

  const open = async (uid, w, h, tag, path = '/') => {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 2 });
    page.on('pageerror', (e) => console.log('PAGEERROR', uid, e.message));
    page.on('console', (m) => m.type() !== 'debug' && !/WebSocket|ERR_CONN|vite|Download the React/.test(m.text()) && console.log('CONSOLE', uid, m.text()));
    await page.evaluateOnNewDocument(() => { window.__dl = []; for (const k of ['showModal', 'close']) { const o = HTMLDialogElement.prototype[k]; HTMLDialogElement.prototype[k] = function (...a) { window.__dl.push(k + ' ' + new Error().stack.split('\n').slice(2, 5).join('|')); return o.apply(this, a); }; } document.addEventListener('close', (e) => window.__dl.push('closeevent open=' + e.target.open), true); });
    await page.goto('http://localhost:5199' + path, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__rp);
    await page.evaluate((t) => window.__rp.signInWithCustomToken(window.__rp.auth, t), tokenOf(uid));
    const h$ = {
      page, ctx,
      shot: async (name) => { await sleep(900); await page.screenshot({ path: `${OUT}/${tag}-${name}.png` }); },
      click: (sel, text) => page.evaluate((sel, text) => { const el = [...document.querySelectorAll(sel)].find((e) => !text || e.textContent.includes(text)); if (!el) throw new Error('no ' + sel + ' ' + text); el.click(); }, sel, text),
      count: (sel) => page.evaluate((sel) => document.querySelectorAll(sel).length, sel),
      text: (sel) => page.evaluate((sel) => document.querySelector(sel)?.textContent ?? null, sel),
      cards: (ids) => page.evaluate((ids) => { const c = [...document.querySelectorAll('.bs-card')]; ids.forEach((i) => c[i].click()); return ids.map((i) => c[i].getAttribute('aria-label').split('.')[0].replace(/, \d{4}$/, '')); }, ids),
    };
    return h$;
  };

  // ---- non-mutating screenshots, both viewports
  for (const [tag, w, h] of [['desktop', 1280, 800], ['mobile', 390, 844]]) {
    const a = await open('alice', w, h, tag);
    const { page } = a;
    await page.waitForSelector('.gn-tile');
    await a.shot('1-genre-home-header');
    ok(`${tag}: share + friends buttons on genre home`, (await a.count('.sh-btn')) === 2);
    ok(`${tag}: pending badge shows 1`, (await a.text('.sh-dot')) === '1');
    await a.click('.sh-btn', 'Share'); // genre home Share -> All view in selection mode
    await page.waitForSelector('.bs-card');
    ok(`${tag}: genre home Share opens All view in selection mode`, (await a.text('.bs-gtitle')) === 'All genres' || (await a.count('.bs-root.is-selecting')) === 1, await a.text('.bs-gtitle'));
    await a.shot('2-selecting-empty');
    ok(`${tag}: every tile has outline+checkbox`, (await a.count('.bs-card')) === (await a.count('.bs-check')) && (await a.count('.bs-check')) > 8, String(await a.count('.bs-check')));
    ok(`${tag}: bar disabled at 0`, await page.evaluate(() => document.querySelector('.sh-bar .sh-primary').disabled));
    const titles = await a.cards([0, 2, 4]);
    await sleep(200);
    ok(`${tag}: 3 ticked, no details panel`, (await a.text('.sh-bar .sh-primary')) === 'Share recommendations (3)' && (await a.count('.bs-item[data-picked]')) >= 3 && (await a.count('[role=dialog]')) === 0);
    ok(`${tag}: bar label (3)`, (await a.text('.sh-bar .sh-primary')) === 'Share recommendations (3)');
    // keyboard: focus a tile, Space toggles, Enter toggles, still no dialog
    await page.evaluate(() => document.querySelectorAll('.bs-card')[1].focus());
    await page.keyboard.press('Space'); await sleep(100);
    ok(`${tag}: Space ticks focused tile`, (await a.text('.sh-bar .sh-primary')) === 'Share recommendations (4)');
    await page.keyboard.press('Enter'); await sleep(100);
    ok(`${tag}: Enter unticks, still no dialog`, (await a.text('.sh-bar .sh-primary')) === 'Share recommendations (3)' && (await a.count('.bs-item[data-picked]')) >= 3 && (await a.count('[role=dialog]')) === 0);
    await a.shot('3-selected-bar');
    ok(`${tag}: Share button has fixed aria-label + aria-pressed`, await page.evaluate(() => { const b = document.querySelector('[data-share]'); return b.getAttribute('aria-label') === 'Share recommendations' && b.getAttribute('aria-pressed') === 'true'; }));
    // hidden picks: switch the source filter, the count follows what is on screen, ticks come back
    await a.click('[role=tab]', 'Shared'); await sleep(500);
    const onScreen = await page.evaluate(() => new Set([...document.querySelectorAll('.bs-item[data-picked] .bs-card')].map((c) => c.getAttribute('aria-label'))).size);
    const barN = async () => Number((await a.text('.sh-bar .sh-primary')).match(/\((\d+)\)/)[1]);
    ok(`${tag}: count follows visible picks under Shared filter`, (await barN()) === onScreen, `${await barN()} vs ${onScreen}`);
    if (onScreen < 3) ok(`${tag}: hidden hint shown`, (await a.text('.sh-hint')).includes('hidden'), await a.text('.sh-hint'));
    await a.click('[role=tab]', 'All'); await sleep(500);
    ok(`${tag}: ticks reappear when filter is switched back`, (await barN()) === 3);
    // an open genre menu takes the first Esc, share mode stays
    await a.click('.bs-trigger.bs-genre'); await sleep(300);
    await page.keyboard.press('Escape'); await sleep(300);
    ok(`${tag}: Esc closes the genre menu without cancelling share mode`, (await a.count('.sh-bar')) === 1 && (await barN()) === 3);
    await a.click('.sh-bar .sh-primary');
    await sleep(800);
    console.log('DEBUG', await page.evaluate(() => JSON.stringify({ bar: document.querySelector('.sh-bar')?.outerHTML.slice(0, 300), dlg: !!document.querySelector('dialog'), expanded: document.querySelectorAll('[aria-expanded=true]').length, dl: window.__dl })));
    await page.waitForSelector('.sh-sheet');
    ok(`${tag}: picker is a modal <dialog> and the page does not scroll behind`, await page.evaluate(() => document.querySelector('dialog.sh-sheet')?.matches(':modal') && getComputedStyle(document.body).overflow === 'hidden'));
    await a.shot('4-picker');
    await page.click('.sh-list label'); await sleep(200);
    await a.shot('4b-picker-chosen');
    await page.keyboard.press('Escape'); await sleep(300);
    ok(`${tag}: focus returns to the bar's Share recommendations button`, await page.evaluate(() => document.activeElement?.matches('[data-next]')));
    ok(`${tag}: Esc closes picker, picks kept`, (await a.count('.sh-sheet')) === 0 && (await a.text('.sh-bar .sh-primary')) === 'Share recommendations (3)');
    await page.keyboard.press('Escape'); await sleep(300);
    ok(`${tag}: second Esc cancels share mode and clears`, (await a.count('.sh-bar')) === 0 && (await a.count('.bs-check')) === 0);
    await a.click('.bs-card'); await page.waitForSelector('[role=dialog]');
    ok(`${tag}: outside share mode a tile opens details`, true);
    await page.keyboard.press('Escape'); await sleep(500);
    await a.shot('5-browse-header');
    // Friends panel
    await a.click('.sh-btn', 'Friends'); await page.waitForSelector('.sh-sheet');
    await a.shot('6-friends-requests'); // pending request -> opens on Requests
    await a.click('[role=tab]', 'Find');
    await page.type('.sh-find input', 'ca');
    await page.waitForSelector('.sh-list li'); await sleep(300);
    await a.shot('7-friends-find');
    ok(`${tag}: search 'ca' lists carol (Add) and carmen (Accept), no email`, await page.evaluate(() => { const t = document.querySelector('.sh-sheet').innerText; return /@carol/.test(t) && /@carmen/.test(t) && /Add/.test(t) && /Accept/.test(t) && !/@[a-z]+\.[a-z]+|gmail|mail/i.test(t.replace(/@(carol|carmen|caleb)/g, '')); }));
    await a.click('[role=tab]', 'Friends');
    await a.shot('8-friends-list');
    await a.click('.sh-small', 'Unfriend'); await sleep(200);
    await a.shot('8b-friends-unfriend-confirm');
    await a.ctx.close();

    const c = await open('carol', w, h, tag);
    await c.page.waitForSelector('.gn-tile');
    await c.click('.sh-btn', 'Share'); await c.page.waitForSelector('.bs-card');
    await c.cards([0, 1]); await sleep(200);
    await c.click('.sh-bar .sh-primary'); await c.page.waitForSelector('.sh-sheet');
    await c.shot('9-picker-no-friends');
    ok(`${tag}: empty-friends picker explains + Find friends`, (await c.text('.sh-sheet')).includes('no friends') && (await c.count('.sh-foot .sh-primary')) === 1);
    await c.click('.sh-foot .sh-primary'); await c.page.waitForSelector('[role=tab]'); await sleep(300);
    ok(`${tag}: Find friends opens panel, selection kept`, (await c.count('.sh-tabs')) === 1);
    await c.page.keyboard.press('Escape'); await sleep(300);
    ok(`${tag}: selection survives panel`, (await c.text('.sh-bar .sh-primary')) === 'Share recommendations (2)');
    await c.ctx.close();
  }

  // ---- end to end (desktop, mutates the emulator)
  const alice = await open('alice', 1280, 800, 'e2e');
  await alice.page.waitForSelector('.gn-tile');
  await alice.click('.sh-btn', 'Share'); await alice.page.waitForSelector('.bs-card');
  const sent = await alice.cards([0, 3]);
  await alice.click('.sh-bar .sh-primary'); await alice.page.waitForSelector('.sh-sheet');
  await alice.page.evaluate(() => [...document.querySelectorAll('.sh-row')].find((r) => r.textContent.includes('@bob')).click());
  await alice.shot('1-alice-picked-bob');
  await alice.click('.sh-foot .sh-primary');
  await alice.page.waitForFunction(() => document.querySelector('[role=status]')?.textContent.includes('Sent'), { timeout: 15000 });
  const toast = await alice.text('[role=status]');
  ok('alice: toast', toast.startsWith('Sent 2 picks to @bob'), toast);
  ok('alice: focus returns to the header Share button', await alice.page.evaluate(() => document.activeElement?.matches('[data-share]')));
  ok('alice: toast visible with the dialog closed', await alice.page.evaluate(() => { const t = document.querySelector('[role=status]').getBoundingClientRect(); return t.height > 0 && !document.querySelector('dialog[open]'); }));
  ok('alice: picker closed, selection cleared', (await alice.count('.sh-sheet')) === 0 && (await alice.count('.bs-check')) === 0);
  await alice.shot('2-alice-sent-toast');
  const docs = (await rest('users/bob/shared'))?.documents ?? [];
  ok('REST: bob has exactly 2 shared docs', docs.length === 2, String(docs.length));
  const restTitles = docs.map((d) => d.fields.movie.mapValue.fields.title.stringValue).sort();
  ok('REST: titles match the ticked tiles', JSON.stringify(restTitles) === JSON.stringify([...sent].sort()), `${restTitles} vs ${sent}`);
  ok('REST: fromUsername alice, no email field', docs.every((d) => d.fields.fromUsername.stringValue === 'alice' && !JSON.stringify(d).includes('@')));

  // resend the same picks: idempotent, reported as not delivered
  await alice.click('.sh-btn', 'Share');
  await alice.cards([0, 3]);
  await alice.click('.sh-bar .sh-primary'); await alice.page.waitForSelector('.sh-sheet');
  await alice.page.evaluate(() => [...document.querySelectorAll('.sh-row')].find((r) => r.textContent.includes('@bob')).click());
  await alice.click('.sh-foot .sh-primary');
  await alice.page.waitForFunction(() => /Nothing new/.test(document.querySelector('[role=status]')?.textContent ?? ''), { timeout: 15000 });
  const t2 = await alice.text('[role=status]');
  ok('alice: resend says nothing new (not "Sent 0")', /^Nothing new to send to @bob \(already sent/.test(t2), t2);
  await alice.shot('2b-alice-resend-toast');
  ok('REST: still exactly 2 docs', ((await rest('users/bob/shared'))?.documents ?? []).length === 2);

  const bob = await open('bob', 1280, 800, 'e2e');
  await bob.page.waitForSelector('.gn-tile');
  await bob.shot('3-bob-genre-home');
  await bob.click('.gn-all, .gn-tile'); await bob.page.waitForSelector('.bs-card');
  const labels = await bob.page.evaluate(() => [...document.querySelectorAll('.bs-card')].map((c) => c.getAttribute('aria-label')));
  ok('bob: sees exactly 2 picks, both Shared · @alice', new Set(labels).size === 2 && labels.every((l) => l.includes('Shared · @alice')), JSON.stringify(labels));
  await bob.shot('4-bob-browse-shared');
  await bob.ctx.close();

  // alice finds carol and adds her
  await alice.click('.sh-btn', 'Friends'); await alice.page.waitForSelector('.sh-sheet');
  await alice.click('[role=tab]', 'Find');
  await alice.page.type('.sh-find input', 'car');
  await alice.page.waitForSelector('.sh-list li'); await sleep(300);
  await alice.page.evaluate(() => [...document.querySelectorAll('.sh-row')].find((r) => r.textContent.includes('@carol')).querySelector('button').click());
  await alice.page.waitForFunction(() => [...document.querySelectorAll('.sh-row')].find((r) => r.textContent.includes('@carol'))?.textContent.includes('Requested'), { timeout: 10000 });
  await alice.shot('5-alice-requested');
  ok('alice: carol row shows Requested (live state)', true);
  ok('REST: request doc users/carol/friendRequests/alice', !!(await rest('users/carol/friendRequests/alice')));
  await alice.click('[role=tab]', 'Requests'); await sleep(500);
  await alice.shot('5b-alice-requests-outgoing');
  ok('alice: outgoing request shows @carol', (await alice.text('.sh-sheet')).includes('@carol'));

  const carol = await open('carol', 1280, 800, 'e2e');
  await carol.page.waitForSelector('.gn-tile');
  await carol.click('.sh-btn', 'Friends'); await carol.page.waitForSelector('.sh-sheet');
  await carol.shot('6-carol-requests');
  await carol.page.evaluate(() => [...document.querySelectorAll('.sh-row')].find((r) => r.textContent.includes('@alice')).querySelectorAll('button')[1].click());
  await carol.page.waitForFunction(() => /No pending/.test(document.querySelector('.sh-sheet').innerText), { timeout: 10000 });
  await sleep(1500);
  ok('REST: friendship on both sides', !!(await rest('users/alice/friends/carol')) && !!(await rest('users/carol/friends/alice')));
  ok('REST: request consumed', !(await rest('users/carol/friendRequests/alice')));
  await carol.click('[role=tab]', 'Friends'); await sleep(500);
  await carol.shot('7-carol-friends');
  ok('carol: sees @alice in Friends', (await carol.text('.sh-sheet')).includes('@alice'));
  await carol.ctx.close();
  await sleep(800);
  await alice.shot('8-alice-after-accept'); // alice panel live-updates: carol now a friend
  await alice.click('[role=tab]', 'Find'); await sleep(600);
  ok('alice: Find shows carol as Friends live', await alice.page.evaluate(() => [...document.querySelectorAll('.sh-row')].find((r) => r.textContent.includes('@carol'))?.textContent.includes('Friends') ?? false));

  await browser.close();
  console.log(`\n${checks.filter((c) => c[1]).length}/${checks.length} checks passed`);
} catch (e) { console.error(e); process.exitCode = 1; } finally { stop(); }
