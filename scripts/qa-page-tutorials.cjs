'use strict';
// Real-browser QA of the floating "Tutorial" button, on a production build, against the real backend code in-process with an in-memory
// database and synthetic people. Any request that is not local is answered empty or refused.
//   node scripts/qa-page-tutorials.cjs [outputDir] [reviewBuildDir]     (needs the backend next to this repo, and npm run build:prod)
// reviewBuildDir: a separate build whose two review-page tutorials are published; only then is the review page's menu checked.
// It serves the build twice: with the headers of the backend repo's Nginx template (X-Frame-Options: DENY), and with the real `serve -s`.
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { spawn } = require('child_process');
const BACKEND = path.resolve(__dirname, '../../backend');
const FRONT_PORT = 4421;
Object.assign(process.env, { JWT_SECRET: 'page-tutorials-qa', NODE_ENV: 'test', GUEST_SUBMISSION_ENABLED: 'true', FRONTEND_URL: `http://localhost:${FRONT_PORT}`, UPLOAD_BASE_PATH: `uploads/page-tutorials-qa-${process.pid}` });
for (const name of ['SENSITIVE', 'AUTH_READ', 'AUTH_WRITE', 'SSE_TOKEN', 'COARSE_IP', 'BASELINE', 'ANNOTATION']) process.env[`${name}_RATE_LIMIT_MAX`] = '1000000';
const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { signTestJwt } = need('tests/helpers/auth');
const { seedAnnotationFixture } = need('tests/helpers/annotationFixture');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/page-tutorials-qa'));
const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const reviewBuild = process.argv[3] ? path.resolve(process.argv[3]) : null;
const report = { failures: [], console: {}, failedCalls: {} };
const sleep = ms => new Promise(r => setTimeout(r, ms));
function check(name, ok, detail) { if (!ok) report.failures.push(name); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail !== undefined ? `  ${JSON.stringify(detail)}` : ''}`); }
setTimeout(() => { console.error('qa-page-tutorials: watchdog (12 min), stopping'); process.exit(2); }, 12 * 60 * 1000).unref();

const SIZES = { desktop: [1440, 900], laptop: [1280, 640], tablet: [820, 1180], phone: [390, 844], 'phone-360': [360, 740], 'small-phone': [320, 568], 'phone-sideways': [844, 390] };
const source = fs.readFileSync(path.resolve(__dirname, '../src/app/components/teacher/page-tutorial/page-tutorials.ts'), 'utf8');
const FILES = [...source.matchAll(/file: '([^']+)',\s+sha256: '([0-9a-f]{64})', published: (true|false)/g)].map(m => ({ file: m[1], sha256: m[2], published: m[3] === 'true' }));

(async () => {
  fs.mkdirSync(out, { recursive: true });
  // 1. The build and its stamp step left every file as supplied, and nothing unpublished is in it.
  check('the source lists four tutorials', FILES.length === 4, FILES.length);
  const built = fs.readdirSync(path.join(build, 'tutorials')).sort();
  check('the build holds exactly the published files', JSON.stringify(built) === JSON.stringify(FILES.filter(f => f.published).map(f => f.file).sort()), built);
  check('index.html is stamped (the stamp step ran on this build)', fs.readFileSync(path.join(build, 'index.html'), 'utf8').includes('name="app-release"'));
  for (const f of FILES.filter(x => x.published)) check(`byte for byte in the build: ${f.file}`, createHash('sha256').update(fs.readFileSync(path.join(build, 'tutorials', f.file))).digest('hex') === f.sha256);
  const scripts = fs.readdirSync(build).filter(n => n.endsWith('.js'));
  check('no script bundle contains a tutorial', !scripts.some(n => fs.readFileSync(path.join(build, n), 'utf8').includes('data:audio/mp4')));

  await connectInMemoryMongo(); await seedTestPlans();
  const f = await seedAnnotationFixture({ uploadRoot });
  const token = (user, role) => signTestJwt({ id: user._id, role, firebaseUid: user.firebaseUid });
  const teacher = token(f.teacher, 'teacher'), student = token(f.student, 'student');
  const PAGES = { classes: '/teacher/my-classes', detail: `/teacher/my-classes/detail/${f.IDS.class}`,
    review: `/teacher/my-classes/detail/student-submissions/${f.student._id}?classId=${f.IDS.class}&assignmentId=${f.IDS.assignment}&submissionId=${f.IDS.registered}` };
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0);

  const template = fs.readFileSync(path.join(BACKEND, 'deploy/nginx/rozna-comarker.conf.example'), 'utf8').split('# BACKEND HTTPS')[0];
  const headers = [...template.matchAll(/^add_header (\S+) (["'])(.*)\2 always;/gm)].map(m => [m[1], m[3]]);
  check('the Nginx template refuses framing (what this feature has to work with)', headers.some(([k, v]) => k === 'X-Frame-Options' && v === 'DENY'));
  async function nginxLike(dir, { reportOnlyPolicy = false } = {}) {
    const site = express();
    site.use((_req, res, next) => { for (const [k, v] of headers) if (reportOnlyPolicy || k !== 'Content-Security-Policy-Report-Only') res.setHeader(k, v); next(); });
    site.use(express.static(dir)); site.get(/.*/, (_req, res) => res.sendFile(path.join(dir, 'index.html')));
    const server = await listen(site, FRONT_PORT);
    return () => new Promise(r => { server.close(r); server.closeAllConnections(); });
  }
  async function realServe(dir) {
    const main = path.resolve(__dirname, '../node_modules/serve/build/main.js');
    const child = spawn(process.execPath, [main, '-s', dir, '-l', String(FRONT_PORT)], { env: { ...process.env, NO_UPDATE_CHECK: '1' }, stdio: 'ignore' });
    for (let i = 0; i < 100; i++) { if (await fetch(`http://localhost:${FRONT_PORT}/`).then(r => r.ok, () => false)) break; await sleep(100); }
    return () => new Promise(r => { child.on('exit', r); child.kill(); });
  }

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  console.log(`browser ${await browser.version()}`);
  async function open(label, jwt, url, ready, [width, height]) {
    const context = await browser.createBrowserContext(), page = await context.newPage();
    await page.setViewport({ width, height, hasTouch: width < 1025, isMobile: width < 1025 });
    if (jwt) await page.evaluateOnNewDocument(t => { if (location.protocol.startsWith('http')) localStorage.setItem('backend_jwt', t); }, jwt);
    const seen = { tutorials: [], messages: report.console[label] = [] }; report.failedCalls[label] = [];
    page.on('console', m => { if (['error', 'warn'].includes(m.type())) seen.messages.push(`${m.type()}: ${m.text().replace(/[a-f0-9]{24}/g, '<id>').slice(0, 220)}`); });
    page.on('pageerror', e => seen.messages.push(`pageerror: ${String(e.message).slice(0, 220)}`));
    page.on('response', r => { if (r.status() >= 400) report.failedCalls[label].push(`${new URL(r.url()).pathname.replace(/[a-f0-9]{24}/g, ':id')} ${r.status()}`); });
    await page.setRequestInterception(true);
    page.on('request', req => {
      const target = new URL(req.url());
      if (target.pathname.startsWith('/tutorials/')) seen.tutorials.push(target.pathname + target.search);
      if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) return req.continue({ url: `http://127.0.0.1:${apiServer.address().port}${target.pathname}${target.search}` });
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      // Poppins is not available offline: Verdana stands in for it. It is wider, so what fits here fits in Poppins.
      const font = target.hostname === 'fonts.googleapis.com' ? [400, 700].map(w => `@font-face{font-family:Poppins;font-weight:${w};src:local('Verdana${w === 700 ? ' Bold' : ''}')}`).join('') : '';
      return req.resourceType() === 'stylesheet' ? req.respond({ status: 200, contentType: 'text/css', headers: { 'Access-Control-Allow-Origin': '*' }, body: font }) : req.abort();
    });
    await page.goto(`http://localhost:${FRONT_PORT}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector(ready, { timeout: 60000 });
    return { page, context, seen };
  }
  const BUTTON = '[data-tutorial-button]', DIALOG = '[data-tutorial-dialog]';
  const shown = page => page.$eval(BUTTON, el => el.getClientRects().length > 0).catch(() => false);
  const clickText = (page, text) => page.waitForFunction(t => { const b = [...document.querySelectorAll('button')].find(x => x.offsetParent && x.textContent.trim() === t && !x.disabled); b?.click(); return Boolean(b); }, { timeout: 30000 }, text);

  /** The button: on screen, the page not wider than the screen, and at the end of the page no control left under it. */
  async function placement(page, name) {
    const result = await page.evaluate(async sel => {
      const button = document.querySelector(sel).getBoundingClientRect(), main = document.querySelector('main');
      const under = () => [...document.querySelectorAll('button, a[href], input, select, textarea')].filter(el => !el.closest('app-page-tutorial') && el.checkVisibility({ visibilityProperty: true })).filter(el => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.left < button.right && r.right > button.left && r.top < button.bottom && r.bottom > button.top;
      }).map(el => `${el.tagName} ${(el.getAttribute('aria-label') || el.textContent).trim().slice(0, 40)}`);
      const create = [...document.querySelectorAll('button')].find(b => b.getClientRects().length && /^Create (A )?New Class$/.test(b.textContent.trim()))?.getBoundingClientRect();
      const atTop = create && { x: Math.round(create.left), right: Math.round(create.right), top: Math.round(create.top), bottom: Math.round(create.bottom) };
      const overlap = Boolean(create && create.left < button.right && create.right > button.left && create.top < button.bottom && create.bottom > button.top);
      main.scrollTo(0, main.scrollHeight); window.scrollTo(0, document.documentElement.scrollHeight); await new Promise(requestAnimationFrame);
      const atEnd = under(); main.scrollTo(0, 0); window.scrollTo(0, 0);
      return { overlap, hasCreate: Boolean(create), create: atTop, box: [button.left, button.top, button.right, button.bottom].map(Math.round), atEnd,
        onScreen: button.left >= 0 && button.top >= 0 && button.right <= innerWidth && button.bottom <= innerHeight, wider: document.documentElement.scrollWidth - innerWidth, height: button.height };
    }, BUTTON);
    check(`${name}: button on screen, 44px, no sideways scroll, nothing under it at the page end`, result.onScreen && result.wider <= 0 && result.height >= 44 && !result.atEnd.length, result);
    return result;
  }
  /** Open, see Play without scrolling, hear it run, close. `how`: escape (in the player), x, backdrop. */
  async function playAndClose(page, name, how) {
    const handle = await page.waitForSelector('[data-tutorial-frame]', { timeout: 30000 });
    const frame = await handle.contentFrame();
    await frame.waitForSelector('#play', { timeout: 20000 });
    const fit = await frame.evaluate(() => { const p = document.querySelector('#controls').getBoundingClientRect(), s = document.querySelector('#wrap').getBoundingClientRect();
      return { scroll: document.documentElement.scrollHeight - innerHeight, controls: [p.left, p.top, p.right, p.bottom].map(Math.round), view: [innerWidth, innerHeight], stage: [Math.round(s.width), Math.round(s.height)], origin: self.origin }; });
    const place = await page.evaluate(() => { const r = document.querySelector('[data-tutorial-frame]').getBoundingClientRect(), x = document.querySelector('[data-tutorial-close]').getBoundingClientRect(), hint = document.querySelector('.page-tutorial__rotate');
      return { inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + .5 && r.bottom <= innerHeight + .5 && x.right <= innerWidth && x.top >= 0, hint: hint.getClientRects().length > 0, frame: [r.left, r.top, r.right, r.bottom].map(Math.round) }; });
    check(`${name}: Play and all controls visible without scrolling`, fit.scroll <= 0 && fit.controls[0] >= 0 && fit.controls[2] <= fit.view[0] && fit.controls[3] <= fit.view[1] && place.inside, { fit, place });
    check(`${name}: the player has no access to the site (opaque origin)`, fit.origin === 'null', fit.origin);
    await page.screenshot({ path: path.join(out, `${name.replace(/[^\w-]+/g, '_')}.png`) });
    const client = frame.client, players = [];
    await client.send('Media.enable').catch(() => {}); client.on('Media.playerEventsAdded', e => players.push(...e.events.map(x => x.value)));
    await (await frame.$('#play')).click();
    const before = await frame.evaluate(() => document.querySelector('#vo').currentTime);
    await frame.waitForFunction(t => { const v = document.querySelector('#vo'); return !v.paused && !v.muted && v.currentTime > t + .6; }, { timeout: 15000 }, before);
    const audio = await frame.evaluate(() => { const v = document.querySelector('#vo'); return { error: v.error?.code ?? null, bytes: v.webkitAudioDecodedByteCount, volume: v.volume }; });
    check(`${name}: the voiceover plays (time runs, sound is decoded)`, audio.error === null && audio.bytes > 0 && audio.volume === 1, audio);
    const gone = new Promise(resolve => page.on('framedetached', fr => fr === frame && resolve(true)));
    if (how === 'escape') await page.keyboard.press('Escape'); // the focus is in the player, after the click on Play
    else if (how === 'x') await page.click('[data-tutorial-close]');
    else await page.mouse.click(3, 3);
    const closed = await Promise.race([gone, sleep(5000)]);
    const after = await page.evaluate(([b, d]) => ({ open: document.querySelector(d).open, frames: document.querySelectorAll('[data-tutorial-frame]').length, focus: document.activeElement === document.querySelector(b), scroll: document.documentElement.style.overflow }), [BUTTON, DIALOG]);
    check(`${name}: closing (${how}) ends the player and returns focus`, closed === true && !after.open && after.frames === 0 && after.focus && after.scroll !== 'hidden' && page.frames().length === 1, { closed, after });
    return { fit, place };
  }
  // What the fixtures lack (a subscription, switched-off features, the essay's image file) fails on every page with or without a tutorial. Such a
  // line counts as known only while there is a failed /api or /uploads answer for it; anything else in the console is a problem.
  const realProblems = label => {
    let known = report.failedCalls[label].filter(c => /^\/(api|uploads)\//.test(c)).length;
    return report.console[label].filter(m => /^error: Failed to load resource/.test(m) ? --known < 0 : !/^error: \[(getMySubscription|TEACHER FILE LOAD ERROR)\]/.test(m));
  };

  // 2. The production build behind the Nginx template's headers.
  let stop = await nginxLike(build);
  const ways = ['escape', 'x', 'backdrop'];
  let turn = 0;
  for (const [size, dims] of Object.entries(SIZES)) {
    const label = `classes-${size}`, { page, context, seen } = await open(label, teacher, PAGES.classes, BUTTON, dims);
    await page.waitForFunction(() => /Create (A )?New Class/.test(document.querySelector('main').innerText) && document.querySelector('app-my-classes-card'), { timeout: 30000 });
    const spot = await placement(page, label);
    check(`${label}: clear of "Create New Class"`, spot.hasCreate && !spot.overlap, spot);
    check(`${label}: no tutorial asked for before the click`, seen.tutorials.length === 0, seen.tutorials);
    await page.screenshot({ path: path.join(out, `${label}-button.png`) });
    await page.click(BUTTON);
    const full = dims[0] < 768 || dims[1] <= 500, how = full ? ways[turn++ % 2] : ways[turn++ % 3];
    const { place, fit } = await playAndClose(page, label, how);
    check(`${label}: rotate hint ${dims[0] < 601 ? 'shown' : 'not shown'}`, place.hint === (dims[0] < 601));
    console.log(`      stage ${fit.stage.join('x')} on ${dims.join('x')}; button ${spot.box.join()}; create ${JSON.stringify(spot.create)}`);
    check(`${label}: one request, with the content hash`, seen.tutorials.length === 1 && seen.tutorials[0] === '/tutorials/rubrilo-create-class-tutorial.html.txt?v=1027f5c03e52', seen.tutorials);
    await page.emulateMediaType('print'); check(`${label}: not on paper`, !(await shown(page))); await page.emulateMediaType(null);
    check(`${label}: no console problem`, !realProblems(label).length, realProblems(label));
    await context.close();
  }
  for (const size of ['desktop', 'phone']) {
    const label = `detail-${size}`, { page, context } = await open(label, teacher, PAGES.detail, BUTTON, SIZES[size]);
    await page.waitForFunction(() => /View Submissions?/i.test(document.querySelector('main').innerText), { timeout: 30000 });
    await sleep(800); await placement(page, label);
    await page.screenshot({ path: path.join(out, `${label}-button.png`) });
    await page.click(BUTTON); await playAndClose(page, label, size === 'desktop' ? 'backdrop' : 'escape');
    // Real dialogs of the page: the button is away while each is open, and back after it.
    const texts = await page.$$eval('main button', bs => bs.filter(b => b.offsetParent && !b.disabled).map(b => b.textContent.trim().replace(/\s+/g, ' ')).filter(Boolean));
    const openers = [...new Set(texts.filter(t => /^(View Submissions?|Invite Students?|Share This Class|.*QR.*|(Create|Add).*Assignment|Tools|Learning Tools)$/i.test(t)))];
    const overlays = () => page.evaluate(() => document.querySelectorAll('dialog[open], [aria-modal="true"]:not(dialog), .fixed.inset-0').length);
    let tried = 0;
    for (const text of openers) {
      await clickText(page, text); await sleep(700);
      if (!(await overlays())) continue;
      tried++;
      check(`${label}: no button while "${text}" is open`, !(await shown(page)));
      await page.screenshot({ path: path.join(out, `${label}-dialog-${tried}.png`) });
      await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForSelector(BUTTON, { timeout: 60000 }); await sleep(1200);
    }
    check(`${label}: at least two real dialogs were tried`, tried >= 2, { openers, texts });
    check(`${label}: no console problem`, !realProblems(label).length, realProblems(label));
    await context.close();
  }
  // Where it must never be. The review page has none while its two files are not published.
  const reviewOff = FILES.filter(x => !x.published).length === 2;
  const nowhere = [['teacher dashboard', teacher, '/teacher/dashboard', 'app-dashboard-layout main'], ['teacher reports', teacher, '/teacher/reports', 'app-dashboard-layout main'],
    ['student classes', student, '/student/my-classes', 'app-dashboard-layout main'], ['student on a teacher address', student, PAGES.classes, 'app-dashboard-layout main'],
    ['landing', null, '/', 'app-landing-page'], ['login', null, '/login', 'form'], ['signed out on a teacher address', null, PAGES.classes, 'form'], ['guest result link', null, `/guest/results/${f.IDS.guest}`, 'app-root main, app-root section, app-root h1']];
  if (reviewOff) nowhere.push(['review page (files not published)', teacher, PAGES.review, '[data-preview-open]']);
  for (const [name, jwt, url, ready] of nowhere) {
    const { page, context, seen } = await open(`none-${name}`, jwt, url, ready, SIZES.desktop);
    await sleep(1200);
    check(`no button: ${name}`, !(await page.$('app-page-tutorial')) && !seen.tutorials.length);
    await context.close();
  }
  await stop();

  // 3. The real `serve -s` host, and the template's report-only policy.
  stop = await realServe(build);
  { const { page, context } = await open('serve', teacher, PAGES.classes, BUTTON, SIZES.desktop); await page.click(BUTTON); await playAndClose(page, 'real serve -s', 'x');
    const got = await page.evaluate(async () => { const r = await fetch('/tutorials/rubrilo-create-class-tutorial.html.txt?v=1027f5c03e52'); const b = await crypto.subtle.digest('SHA-256', await r.arrayBuffer()); return { redirected: r.redirected, sha: [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('') }; });
    check('real serve -s: the file arrives byte for byte, no redirect', !got.redirected && got.sha === FILES.find(x => x.file.includes('create-class')).sha256, got); await context.close(); }
  await stop();
  stop = await nginxLike(build, { reportOnlyPolicy: true });
  { const { page, context } = await open('report-only-policy', teacher, PAGES.classes, BUTTON, SIZES.desktop); await page.click(BUTTON); await playAndClose(page, 'report-only policy', 'escape'); await context.close(); }
  await stop();

  // 4. The review page's menu and the student preview, on the separate build.
  if (reviewBuild) {
    stop = await nginxLike(reviewBuild);
    for (const size of ['desktop', 'phone']) {
      const label = `review-${size}`, { page, context, seen } = await open(label, teacher, PAGES.review, BUTTON, SIZES[size]);
      await page.waitForSelector('[data-preview-open]', { timeout: 60000 }); await sleep(2500);
      await placement(page, label);
      for (const [index, how] of [[0, 'escape'], [1, 'x']]) {
        await page.click(BUTTON); await page.waitForSelector('[data-tutorial-item]');
        const items = await page.$$eval('[data-tutorial-item]', els => els.map(e => { const r = e.getBoundingClientRect(); return { text: e.textContent.trim(), ok: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.height >= 44 }; }));
        check(`${label}: menu with both, on screen`, items.length === 2 && items.every(i => i.ok) && items[0].text === 'Review a submission' && items[1].text === 'Edit corrections', items);
        await (await page.$$('[data-tutorial-item]'))[index].click();
        await playAndClose(page, `${label}-${index ? 'edit' : 'review'}`, how);
      }
      check(`${label}: two requests`, seen.tutorials.length === 2, seen.tutorials);
      await page.evaluate(() => document.querySelector('[data-preview-open]').click());
      await page.waitForSelector('dialog.preview[open]'); await sleep(800);
      check(`${label}: no button over the student preview`, !(await shown(page)) && await page.$$eval('app-page-tutorial', els => els.length) === 1);
      await page.click('[data-preview-close]'); await sleep(300);
      check(`${label}: back after the preview`, await shown(page));
      check(`${label}: no console problem`, !realProblems(label).length, realProblems(label));
      await context.close();
    }
    await stop();
  }
  await browser.close(); apiServer.close(); apiServer.closeAllConnections();
  await disconnectInMemoryMongo(); fs.rmSync(uploadRoot, { recursive: true, force: true });
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
  const all = {}; for (const list of Object.values(report.console)) for (const m of list) { const key = m.replace(/blob:\S+/, 'blob:…').replace(/sha256-\S+/, 'sha256-…').slice(0, 170); all[key] = (all[key] || 0) + 1; }
  console.log('console, all pages:', JSON.stringify(all, null, 1));
  console.log('failed calls:', JSON.stringify([...new Set(Object.values(report.failedCalls).flat())]));
  console.log(report.failures.length ? `${report.failures.length} FAILED` : 'ALL PASSED');
  process.exit(report.failures.length ? 1 : 0);
})().catch(error => { console.error(`qa-page-tutorials failed: ${error?.stack || error}`); fs.rmSync(uploadRoot, { recursive: true, force: true }); process.exit(1); });
