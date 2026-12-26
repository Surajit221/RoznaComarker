'use strict';
// Real-browser QA of "Take photo" for every essay upload: the student's class page, the guest page (QR link) and the free try (/try), against
// the real backend code in-process with an in-memory database (invented users and pages, no network).
//   Phone (390 px): a browser that opens the camera app from a file input is EMULATED (the `capture` property is added before the page loads,
//     the screen is a touch screen, `(pointer: coarse)` matches); the camera app is Puppeteer's file chooser, which hands the input an invented
//     JPEG page.
//   Computer (1280 px): Chrome's fake camera (--use-fake-device-for-media-stream, permission granted by --use-fake-ui-for-media-stream).
//     Blocked access and "no camera" are made by replacing getUserMedia / enumerateDevices before the page loads.
// The page checks (…/image-preflight) are answered "ready" here and /api/trial/status says "available", so no reader or AI code runs.
//   node scripts/qa-camera-upload.cjs [outputDir]     (needs the backend next to this repo, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(__dirname, '../../backend');
const FRONT_PORT = 4412;
// Nothing real: drop every key-like variable inherited from the shell (names only are looked at), and make the backend's dotenv load
// nothing, so a backend/.env (real keys) is never read. As in scripts/qa-take-photo.cjs.
const KEY_LIKE = /KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|MONGO|DATABASE|_URI$|_DSN$|SMTP|MAIL|STRIPE|PAYPAL|OPENAI|OPENROUTER|ANTHROPIC|GEMINI|GOOGLE|FIREBASE|VISION|AWS_|AZURE|SENTRY|WEBHOOK/i;
for (const name of Object.keys(process.env)) if (KEY_LIKE.test(name)) delete process.env[name];
const dotenvPath = require.resolve('dotenv', { paths: [BACKEND] });
require.cache[dotenvPath] = { id: dotenvPath, filename: dotenvPath, loaded: true, exports: { config: () => ({ parsed: {} }), parse: () => ({}) } };
Object.assign(process.env, { JWT_SECRET: 'camera-upload-qa', NODE_ENV: 'test', GUEST_SUBMISSION_ENABLED: 'true', FRONTEND_URL: `http://localhost:${FRONT_PORT}`,
  UPLOAD_BASE_PATH: `uploads/camera-upload-qa-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000', AUTH_WRITE_RATE_LIMIT_MAX: '100000',
  BASELINE_RATE_LIMIT_MAX: '1000000', SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000' });
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};
globalThis.jest = { fn: impl => { const fn = (...args) => impl(...args); return fn; } };
const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer'), sharp = need('node_modules/sharp');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { seedSpeaking } = need('tests/helpers/speakingFixtures');
const Assignment = need('src/models/assignment.model');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/camera-upload-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const PHONE = { width: 390, height: 844 }, COMPUTER = { width: 1280, height: 900 };
// Known and unrelated: the fixture users have no subscription record (CLAUDE.md); Similarity and audio are off here, and their routes answer 404
// (the student page asks for its speaking assignment's recording status: GET /api/speaking/:id/my, page code not changed by this work).
const KNOWN_CALL = /GET \/api\/(subscription\/me[^ ]* 500|similarity\/notice 404|audio\/config 404|credits\/wallet 500|speaking\/:id\/my 404)/;
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet/i;
const READY = { success: true, data: { ready: true, checks: [], basicChecksPassed: true, sourceReadRequired: true, sourceReadStatus: 'PASSED', canSubmit: true } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const report = { checks: [], console: [], calls: [] };
const check = (name, pass, detail) => { report.checks.push({ name, ok: Boolean(pass), detail }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${pass ? '' : ` ${JSON.stringify(detail)}`}`); };

(async () => {
  fs.mkdirSync(out, { recursive: true });
  // Invented pages: plain lined paper with a heading, never a student's writing. Two, because the upload drops an exact repeat of a file.
  const page = text => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200"><rect width="100%" height="100%" fill="#fdfcf7"/>
    ${Array.from({ length: 14 }, (_, i) => `<line x1="40" x2="860" y1="${120 + i * 70}" y2="${120 + i * 70}" stroke="#9cc3e6" stroke-width="2"/>`).join('')}
    <text x="60" y="100" font-size="40" fill="#1e3a8a">${text}</text></svg>`)).jpeg({ quality: 80 }).toBuffer();
  const photo = path.join(out, 'invented-page.jpg'), photo2 = path.join(out, 'invented-page-two.jpg');
  fs.writeFileSync(photo, await page('Invented page'));
  fs.writeFileSync(photo2, await page('Second invented page, longer heading'));

  const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
  await connectInMemoryMongo(); await seedTestPlans();
  const f = await seedSpeaking();
  await Assignment.updateOne({ _id: f.essay._id }, { $set: { allowGuestSubmission: true } });
  const essay = await Assignment.findById(f.essay._id).lean();
  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });

  /** kind: 'phone' (camera app emulated), 'webcam' (Chrome's fake camera), 'blocked' (access refused), 'none' (no camera at all). */
  async function open(kind, url, token) {
    const viewport = kind === 'phone' ? PHONE : COMPUTER;
    const context = await browser.createBrowserContext();
    const tab = await context.newPage();
    await tab.setViewport({ ...viewport, isMobile: kind === 'phone', hasTouch: kind === 'phone' });
    if (token) await tab.evaluateOnNewDocument(jwt => { localStorage.setItem('backend_jwt', jwt); }, token);
    if (kind === 'phone') await tab.evaluateOnNewDocument(() => {
      if (!('capture' in HTMLInputElement.prototype)) Object.defineProperty(HTMLInputElement.prototype, 'capture', { value: '', writable: true, configurable: true });
      const real = window.matchMedia.bind(window);
      window.matchMedia = query => (/pointer:\s*coarse/.test(query) ? { matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : real(query));
    });
    if (kind === 'blocked') await tab.evaluateOnNewDocument(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
    });
    if (kind === 'none') await tab.evaluateOnNewDocument(() => { navigator.mediaDevices.enumerateDevices = async () => []; });
    const label = `${viewport.width} ${kind} ${url.split('/').slice(0, 3).join('/')}`;
    tab.on('console', msg => { if (msg.type() === 'error' && !KNOWN_CONSOLE.test(msg.text())) report.console.push(`${label}: ${msg.text().slice(0, 200)}`); });
    tab.on('pageerror', error => report.console.push(`${label}: pageerror ${String(error.message).slice(0, 200)}`));
    await tab.setRequestInterception(true);
    tab.on('request', req => {
      const target = new URL(req.url());
      const cors = { 'Access-Control-Allow-Origin': `http://localhost:${FRONT_PORT}`, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': req.headers()['access-control-request-headers'] || 'authorization, content-type', 'Access-Control-Allow-Credentials': 'true' };
      const fake = body => (req.method() === 'OPTIONS' ? req.respond({ status: 204, headers: cors, body: '' })
        : req.respond({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) }));
      if (target.pathname.endsWith('/image-preflight')) return fake(READY);
      if (target.pathname === '/api/trial/status') return fake({ success: true, data: { enabled: true, available: true } });
      if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
      return req.abort();
    });
    tab.on('response', res => {
      const target = new URL(res.url());
      const line = `${res.request().method()} ${target.pathname.replace(/[a-f0-9]{24}/g, ':id')} ${res.status()}`;
      if (target.pathname.startsWith('/api/') && res.status() >= 400 && !KNOWN_CALL.test(line)) report.calls.push(`${label}: ${line}`);
    });
    await tab.goto(`http://localhost:${FRONT_PORT}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    return { tab, context };
  }

  // The visible upload form (the student page has a dialog for computers and a sheet for phones).
  const formState = tab => tab.evaluate(() => {
    const form = [...document.querySelectorAll('app-upload-essay-form')].find(el => el.getBoundingClientRect().height > 0);
    if (!form) return null;
    const button = form.querySelector('[data-take-photo]'), box = button?.getBoundingClientRect(), camera = form.querySelector('input[capture]');
    return { button: button && { text: button.textContent.trim(), disabled: button.disabled, left: box.left, right: box.right, height: box.height },
      camera: camera && { accept: camera.accept, capture: camera.getAttribute('capture'), multiple: camera.multiple },
      pages: [...form.querySelectorAll('[data-upload-list] p.truncate')].map(p => p.textContent.trim()),
      crop: Boolean(document.querySelector('app-image-crop')), dialog: Boolean(document.querySelector('app-camera-capture-dialog dialog[open]')),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  });
  const trialState = tab => tab.evaluate(() => {
    const button = document.querySelector('[data-trial-take-photo]'), box = button?.getBoundingClientRect(), camera = document.querySelector('input[capture]');
    return { button: button && { text: button.textContent.trim(), disabled: button.disabled, left: box.left, right: box.right, height: box.height },
      camera: camera && { accept: camera.accept, capture: camera.getAttribute('capture'), multiple: camera.multiple },
      chosen: document.querySelector('[data-trial-file]')?.textContent.trim() ?? null, crop: Boolean(document.querySelector('app-image-crop')),
      dialog: Boolean(document.querySelector('app-camera-capture-dialog dialog[open]')),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  });
  const skipCrop = async tab => { await tab.evaluate(() => [...document.querySelectorAll('app-image-crop button')].find(x => x.textContent.trim() === 'Use full image')?.click()); await sleep(1200); };
  const clickText = (tab, text) => tab.evaluate(label => {
    const button = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === label && b.getBoundingClientRect().height > 0);
    button?.click(); return Boolean(button);
  }, text);
  /** The camera app (phone): the file chooser the camera input opens. */
  async function shootPhone(tab, selector, file = photo) {
    const [chooser] = await Promise.all([tab.waitForFileChooser({ timeout: 5000 }), tab.click(selector)]);
    const multiple = chooser.isMultiple();
    await chooser.accept([file]); await sleep(1000);
    return multiple;
  }
  /** The webcam dialog (computer): Take photo, then Use photo. */
  async function shootWebcam(tab, selector, shot) {
    await tab.click(selector);
    await tab.waitForSelector('[data-camera-capture]', { visible: true, timeout: 15000 });
    await tab.waitForFunction(() => document.querySelector('app-camera-capture-dialog video')?.videoWidth > 0, { timeout: 15000 });
    const live = await tab.evaluate(() => ({ title: document.querySelector('#camera-dialog-title')?.textContent.trim(), focused: document.activeElement?.hasAttribute('data-camera-capture'),
      width: document.querySelector('app-camera-capture-dialog video').videoWidth }));
    if (shot) await tab.screenshot({ path: path.join(out, shot) });
    await tab.click('[data-camera-capture]');
    await tab.waitForSelector('[data-camera-use]', { visible: true, timeout: 5000 });
    const review = await tab.evaluate(() => ({ photo: Boolean(document.querySelector('[data-camera-photo]')), retake: Boolean(document.querySelector('[data-camera-retake]')) }));
    await tab.click('[data-camera-use]'); await sleep(1000);
    return { live, review };
  }

  const studentUrl = `/student/my-classes/detail/${f.klass._id}`, guestUrl = `/student/assignments/qr/${essay.qrToken}`;
  async function openStudentUpload(kind) {
    const opened = await open(kind, studentUrl, f.student.token);
    await opened.tab.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Upload Essay' && b.getBoundingClientRect().height > 0), { timeout: 60000 });
    await clickText(opened.tab, 'Upload Essay');
    await opened.tab.waitForFunction(() => [...document.querySelectorAll('app-upload-essay-form')].some(el => el.getBoundingClientRect().height > 0), { timeout: 30000 });
    await sleep(600);
    return opened;
  }
  async function openGuestUpload(kind) {
    const opened = await open(kind, guestUrl, null);
    await opened.tab.waitForSelector('#guest-name', { visible: true, timeout: 60000 });
    await opened.tab.type('#guest-name', 'Invented Guest'); await opened.tab.type('#guest-email', 'invented.guest@example.com');
    await opened.tab.evaluate(() => document.querySelector('form').requestSubmit());
    await opened.tab.waitForFunction(() => [...document.querySelectorAll('app-upload-essay-form')].some(el => el.getBoundingClientRect().height > 0), { timeout: 30000 });
    await sleep(600);
    return opened;
  }
  async function openTrial(kind) {
    const opened = await open(kind, '/try', null);
    await opened.tab.waitForSelector('[data-trial-form]', { visible: true, timeout: 60000 });
    await sleep(600);
    return opened;
  }
  const insideScreen = (button, width) => button && button.left >= 0 && button.right <= width && button.height >= 40;

  // ---- Phone (camera app) ----
  for (const [name, opener] of [['student class page', openStudentUpload], ['guest page', openGuestUpload]]) {
    const { tab, context } = await opener('phone');
    let s = await formState(tab);
    check(`phone ${name}: "Take photo" shown inside the screen; rear camera, one photo a time`, s?.button?.text === 'Take photo' && insideScreen(s.button, PHONE.width)
      && s.camera?.accept === 'image/*' && s.camera.capture === 'environment' && !s.camera.multiple && s.overflow <= 0, s);
    await tab.screenshot({ path: path.join(out, `phone-${name.replace(/ /g, '-')}.png`), fullPage: false });
    const multiple = await shootPhone(tab, '[data-take-photo]');
    s = await formState(tab);
    check(`phone ${name}: the photo is page 1 and the crop step opens`, multiple === false && s.pages.length === 1 && s.crop, s);
    await tab.screenshot({ path: path.join(out, `phone-${name.replace(/ /g, '-')}-crop.png`) });
    await skipCrop(tab);
    await shootPhone(tab, '[data-take-photo]', photo2); await skipCrop(tab);
    s = await formState(tab);
    check(`phone ${name}: a second photo is page 2; no sideways scroll`, s.pages.length === 2 && !s.crop && s.overflow <= 0, s);
    await context.close();
  }
  {
    const { tab, context } = await openTrial('phone');
    let s = await trialState(tab);
    check('phone /try: "Take photo" shown inside the screen; rear camera, one photo', s.button?.text === 'Take photo' && insideScreen(s.button, PHONE.width)
      && s.camera?.accept === 'image/*' && s.camera.capture === 'environment' && !s.camera.multiple && s.overflow <= 0, s);
    await tab.screenshot({ path: path.join(out, 'phone-try.png') });
    const multiple = await shootPhone(tab, '[data-trial-take-photo]');
    s = await trialState(tab);
    check('phone /try: the photo goes to the crop step; Take photo waits meanwhile', multiple === false && s.crop && s.button.disabled, s);
    await skipCrop(tab);
    s = await trialState(tab);
    check('phone /try: after the crop step the photo is the chosen file', /invented-page\.jpg/.test(s.chosen || '') && !s.button.disabled && s.overflow <= 0, s);
    await tab.screenshot({ path: path.join(out, 'phone-try-chosen.png') });
    await context.close();
  }

  // ---- Computer with a webcam (Chrome's fake camera) ----
  {
    const { tab, context } = await openStudentUpload('webcam');
    let s = await formState(tab);
    check('computer student page: "Take photo" shown (webcam found), no camera-app input', s?.button?.text === 'Take photo' && !s.camera, s);
    const { live, review } = await shootWebcam(tab, '[data-take-photo]', 'computer-webcam-dialog.png');
    check('computer: the webcam dialog opens with the live camera, Take photo focused', live.title === 'Take a photo of the page' && live.focused && live.width > 0, live);
    check('computer: after Take photo the dialog shows the photo with Use photo and Retake', review.photo && review.retake, review);
    s = await formState(tab);
    check('computer student page: Use photo closes the dialog; the photo is page 1 with the crop step', !s.dialog && s.pages.length === 1 && /^camera-photo-\d+\.jpg$/.test(s.pages[0]) && s.crop, s);
    await skipCrop(tab);
    await tab.screenshot({ path: path.join(out, 'computer-student-after-webcam.png') });
    await context.close();
  }
  {
    const { tab, context } = await openGuestUpload('webcam');
    await shootWebcam(tab, '[data-take-photo]'); await skipCrop(tab);
    const s = await formState(tab);
    check('computer guest page: the webcam photo is page 1', s.pages.length === 1 && /^camera-photo-/.test(s.pages[0]), s);
    await context.close();
  }
  {
    const { tab, context } = await openTrial('webcam');
    let s = await trialState(tab);
    check('computer /try: "Take photo" shown (webcam found), no camera-app input', s.button?.text === 'Take photo' && !s.camera, s);
    await shootWebcam(tab, '[data-trial-take-photo]');
    s = await trialState(tab);
    check('computer /try: the webcam photo goes to the crop step', !s.dialog && s.crop, s);
    await skipCrop(tab);
    s = await trialState(tab);
    check('computer /try: after the crop step the webcam photo is the chosen file', /camera-photo-\d+\.jpg/.test(s.chosen || ''), s);
    await context.close();
  }

  // ---- Computer: access blocked, and no camera ----
  {
    const { tab, context } = await openStudentUpload('blocked');
    await tab.click('[data-take-photo]');
    await tab.waitForSelector('[data-camera-error]', { visible: true, timeout: 10000 });
    const e = await tab.evaluate(() => ({ text: document.querySelector('[data-camera-error]').textContent.trim(), role: document.querySelector('[data-camera-error]').getAttribute('role'),
      retry: Boolean(document.querySelector('[data-camera-retry]')), focused: document.activeElement?.hasAttribute('data-camera-file') }));
    check('computer, camera blocked: the reason (an alert), Try again, and "Choose a file instead" focused', /Camera access is blocked/.test(e.text) && e.role === 'alert' && e.retry && e.focused, e);
    await tab.screenshot({ path: path.join(out, 'computer-camera-blocked.png') });
    const [chooser] = await Promise.all([tab.waitForFileChooser({ timeout: 5000 }), tab.click('[data-camera-file]')]);
    await chooser.accept([photo]); await sleep(1000);
    const s = await formState(tab);
    check('computer, camera blocked: "Choose a file instead" opens the file picker; the chosen file is page 1', !s.dialog && s.pages.length === 1 && s.crop, s);
    await context.close();
  }
  for (const [name, opener, state] of [['student page', openStudentUpload, formState], ['/try', openTrial, trialState]]) {
    const { tab, context } = await opener('none');
    await sleep(500);
    const s = await state(tab);
    check(`computer without a camera, ${name}: no "Take photo"`, s && !s.button && !s.camera, s);
    await context.close();
  }

  check('no console errors', report.console.length === 0, report.console);
  check('no failed API calls', report.calls.length === 0, report.calls);
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
  console.log(`${report.checks.filter(c => c.ok).length} of ${report.checks.length} checks passed`);
  await browser.close(); apiServer.close(); site.close();
  await disconnectInMemoryMongo(); fs.rmSync(uploadRoot, { recursive: true, force: true });
  process.exit(report.checks.every(c => c.ok) ? 0 : 1);
})().catch(error => { console.error(error); process.exit(1); });
