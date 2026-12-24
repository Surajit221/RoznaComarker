'use strict';
// Real-browser QA of "Take photo" in the teacher's "Upload student work" dialog (Pages step), against the real backend code in-process with an
// in-memory database, at 360, 768 and 1280 px. A browser that can open a camera from a file input is EMULATED (the `capture` property is added to
// HTMLInputElement before the page loads, the viewport is a touch screen); the camera itself is replaced by Puppeteer's file chooser, which hands
// the input an invented JPEG photo (one with EXIF orientation 6, stored sideways). Desktop Chrome as it is (no `capture`): no button.
// The page check of each photo (/teacher-uploads/image-preflight) is answered here with "ready", so no reader or AI code runs. No network.
//   node scripts/qa-take-photo.cjs [outputDir]     (needs the backend next to this repo, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(__dirname, '../../backend');
const FRONT_PORT = 4411;
// Nothing real: drop every key-like variable inherited from the shell (names only are looked at), and make the backend's dotenv load
// nothing, so a backend/.env (real keys) is never read. As in scripts/phone-take-photo.cjs.
const KEY_LIKE = /KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|MONGO|DATABASE|_URI$|_DSN$|SMTP|MAIL|STRIPE|PAYPAL|OPENAI|OPENROUTER|ANTHROPIC|GEMINI|GOOGLE|FIREBASE|VISION|AWS_|AZURE|SENTRY|WEBHOOK/i;
for (const name of Object.keys(process.env)) if (KEY_LIKE.test(name)) delete process.env[name];
const dotenvPath = require.resolve('dotenv', { paths: [BACKEND] });
require.cache[dotenvPath] = { id: dotenvPath, filename: dotenvPath, loaded: true, exports: { config: () => ({ parsed: {} }), parse: () => ({}) } };
Object.assign(process.env, { JWT_SECRET: 'take-photo-qa', NODE_ENV: 'test', FRONTEND_URL: `http://localhost:${FRONT_PORT}`,
  UPLOAD_BASE_PATH: `uploads/take-photo-qa-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000', AUTH_WRITE_RATE_LIMIT_MAX: '100000',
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

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/take-photo-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const WIDTHS = [{ width: 360, height: 780 }, { width: 768, height: 1024 }, { width: 1280, height: 900 }];
// Known and unrelated: the fixture users have no subscription record (CLAUDE.md); Similarity and audio are off here (SIMILARITY_ENABLED,
// AUDIO_STT_ENABLED unset), and every route under them then answers 404 by design.
const KNOWN_CALL = /GET \/api\/(subscription\/me[^ ]* 500|similarity\/notice 404|audio\/config 404)/;
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet/i;
const READY = { success: true, data: { ready: true, checks: [], basicChecksPassed: true, sourceReadRequired: true, sourceReadStatus: 'PASSED', canSubmit: true } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const report = { checks: [], console: [], calls: [] };
const check = (name, pass, detail) => { report.checks.push({ name, ok: Boolean(pass), detail }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${pass ? '' : ` ${JSON.stringify(detail)}`}`); };

(async () => {
  fs.mkdirSync(out, { recursive: true });
  // Invented pages: plain paper with lines, never a student's writing. The second is stored sideways with EXIF orientation 6 (as phones store photos).
  const page = (text, width, height) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fdfcf7"/>
    ${Array.from({ length: 12 }, (_, i) => `<line x1="40" x2="${width - 40}" y1="${120 + i * 60}" y2="${120 + i * 60}" stroke="#9cc3e6" stroke-width="2"/>`).join('')}
    <text x="60" y="100" font-size="40" fill="#1e3a8a">${text}</text></svg>`)).jpeg({ quality: 80 }).toBuffer();
  const upright = path.join(out, 'photo-upright.jpg'), sideways = path.join(out, 'photo-sideways-exif6.jpg'), pdf = path.join(out, 'pages.pdf');
  fs.writeFileSync(upright, await page('Page one (invented)', 900, 1200));
  // Stored 1200 x 900 (landscape) with orientation 6: shown upright it is 900 x 1200.
  fs.writeFileSync(sideways, await sharp(await page('Page two (invented)', 1200, 900)).withMetadata({ orientation: 6 }).jpeg().toBuffer());
  const { PDFDocument } = need('node_modules/pdf-lib');
  const doc = await PDFDocument.create(); doc.addPage([400, 500]); fs.writeFileSync(pdf, Buffer.from(await doc.save()));

  const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
  await connectInMemoryMongo(); await seedTestPlans();
  const f = await seedSpeaking();
  const essay = await Assignment.findById(f.essay._id).lean();
  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });

  async function open(viewport, camera) {
    const context = await browser.createBrowserContext();
    const tab = await context.newPage();
    await tab.setViewport({ ...viewport, isMobile: camera && viewport.width < 700, hasTouch: camera });
    await tab.evaluateOnNewDocument(jwt => { localStorage.setItem('backend_jwt', jwt); }, f.teacher.token);
    if (camera) await tab.evaluateOnNewDocument(() => { if (!('capture' in HTMLInputElement.prototype)) Object.defineProperty(HTMLInputElement.prototype, 'capture', { value: '', writable: true, configurable: true }); });
    const label = `${viewport.width}${camera ? ' camera' : ' desktop'}`;
    tab.on('console', msg => { if (msg.type() === 'error' && !KNOWN_CONSOLE.test(msg.text())) report.console.push(`${label}: ${msg.text().slice(0, 200)}`); });
    tab.on('pageerror', error => report.console.push(`${label}: pageerror ${String(error.message).slice(0, 200)}`));
    await tab.setRequestInterception(true);
    tab.on('request', req => {
      const target = new URL(req.url());
      if (target.pathname.endsWith('/teacher-uploads/image-preflight')) {
        const cors = { 'Access-Control-Allow-Origin': `http://localhost:${FRONT_PORT}`, 'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': req.headers()['access-control-request-headers'] || 'authorization, content-type' };
        if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: cors, body: '' });
        return req.respond({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(READY) });
      }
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
    await tab.goto(`http://localhost:${FRONT_PORT}/teacher/my-classes/detail/${f.klass._id}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await tab.waitForSelector(`[aria-label="Upload student work for ${essay.title}"]`, { visible: true, timeout: 60000 });
    await tab.click(`[aria-label="Upload student work for ${essay.title}"]`);
    await tab.waitForSelector('.upload-dialog .upload-student-row input', { visible: true });
    await tab.evaluate(() => {
      const [name, email] = document.querySelectorAll('.upload-dialog .upload-student-row input');
      for (const [input, value] of [[name, 'Dee Student'], [email, 'dee.student@example.com']]) { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }
    });
    await tab.evaluate(() => [...document.querySelectorAll('.upload-dialog button')].find(b => b.textContent.trim() === 'Next: add pages').click());
    await tab.waitForSelector('.upload-dialog app-upload-essay-form .essay-dropzone', { visible: true, timeout: 30000 });
    await sleep(400);
    return { tab, context, label };
  }
  const state = tab => tab.evaluate(() => {
    const form = document.querySelector('.upload-dialog app-upload-essay-form');
    const button = form.querySelector('[data-take-photo]');
    const camera = form.querySelector('input[capture]');
    const rows = [...form.querySelectorAll('[data-upload-list] > div')];
    const thumbs = rows.map(row => row.querySelector('img')).filter(Boolean).map(img => ({ w: img.naturalWidth, h: img.naturalHeight }));
    const drop = form.querySelector('.essay-dropzone').getBoundingClientRect(), box = button?.getBoundingClientRect();
    return { button: button && { text: button.textContent.trim(), disabled: button.disabled, top: box.top, dropBottom: drop.bottom, left: box.left, right: box.right },
      camera: camera && { accept: camera.accept, capture: camera.getAttribute('capture'), multiple: camera.multiple },
      pages: rows.map(row => row.querySelector('p.truncate')?.textContent.trim()), thumbs,
      crop: Boolean(document.querySelector('app-image-crop')), error: form.querySelector('.text-red-500')?.textContent.trim() ?? null,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  });
  const skipCrop = async tab => { await tab.evaluate(() => [...document.querySelectorAll('app-image-crop button')].find(x => x.textContent.trim() === 'Use full image')?.click()); await sleep(1500); };
  const shoot = async (tab, file) => {
    const [chooser] = await Promise.all([tab.waitForFileChooser({ timeout: 5000 }), tab.click('[data-take-photo]')]);
    const multiple = chooser.isMultiple();
    if (file) await chooser.accept([file]); else await chooser.cancel();
    await sleep(800);
    return multiple;
  };

  for (const viewport of WIDTHS) {
    const w = viewport.width;
    // Desktop Chrome as it is: no camera input, no button; the drop zone as before.
    {
      const { tab, context } = await open(viewport, false);
      const s = await state(tab);
      check(`${w} desktop: no "Take photo" and no camera input`, !s.button && !s.camera, s);
      await (await tab.$('.upload-dialog')).screenshot({ path: path.join(out, `desktop-pages-step-${w}.png`) });
      await context.close();
    }
    const { tab, context } = await open(viewport, true);
    let s = await state(tab);
    check(`${w} camera: "Take photo" below the drop zone, inside the screen, rear camera, one photo a time`, s.button?.text === 'Take photo' && !s.button.disabled
      && s.button.top >= s.button.dropBottom && s.button.left >= 0 && s.button.right <= w && s.camera?.accept === 'image/*' && s.camera.capture === 'environment'
      && !s.camera.multiple && s.overflow <= 0, s);
    await (await tab.$('.upload-dialog')).screenshot({ path: path.join(out, `camera-pages-step-${w}.png`) });
    // Cancelling the camera changes nothing.
    const multiple = await shoot(tab, null);
    s = await state(tab);
    check(`${w} camera: cancelling changes nothing (no page, no message, one photo per shot)`, s.pages.length === 0 && !s.error && !s.crop && multiple === false, s);
    // Photo 1, then photo 2 (stored sideways with EXIF 6): each is the next page, with the crop step as for a chosen image.
    await shoot(tab, upright);
    s = await state(tab);
    check(`${w} camera: the photo is page 1, and the crop step opens`, s.pages.length === 1 && s.crop, s);
    await skipCrop(tab);
    await shoot(tab, sideways);
    s = await state(tab);
    check(`${w} camera: the second photo is page 2; the sideways one shows upright (EXIF): ${JSON.stringify(s.thumbs)}`, s.pages.length === 2 && s.crop
      && s.thumbs.length === 2 && s.thumbs[1].h > s.thumbs[1].w, s);
    await skipCrop(tab);
    await (await tab.$('.upload-dialog')).screenshot({ path: path.join(out, `camera-two-photos-${w}.png`) });
    // Retake: remove page 1 and take it again; it is the last page now. A PDF through the drop zone's own input still works.
    await tab.evaluate(() => document.querySelector('.upload-dialog [data-upload-list] button[aria-label="Remove file"]').click());
    await sleep(300);
    await shoot(tab, upright); await skipCrop(tab);
    const [chooser] = await Promise.all([tab.waitForFileChooser({ timeout: 5000 }), tab.click('.upload-dialog .essay-dropzone')]);
    const browseAccept = await tab.evaluate(() => document.querySelector('.upload-dialog app-upload-essay-form input[type=file][multiple]:not([capture])').accept);
    await chooser.accept([pdf]); await sleep(800);
    s = await state(tab);
    check(`${w} camera: retake puts the photo last; the drop zone still browses (PDF too) as before`, s.pages.length === 3 && s.pages[2] === 'pages.pdf'
      && chooser.isMultiple() && browseAccept.includes('application/pdf'), { s, browseAccept });
    const next = await tab.evaluate(() => { const b = [...document.querySelectorAll('.upload-dialog button')].find(x => x.textContent.trim() === 'Next: review'); return b && !b.disabled; });
    check(`${w} camera: the photos pass the (answered) page check, so "Next: review" is enabled`, next, null);
    await (await tab.$('.upload-dialog')).screenshot({ path: path.join(out, `camera-retake-and-pdf-${w}.png`) });
    check(`${w} camera: no sideways scroll`, (await state(tab)).overflow <= 0, null);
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
