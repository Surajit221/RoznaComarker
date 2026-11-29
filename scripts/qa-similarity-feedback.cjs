'use strict';
// Real-browser QA of the similarity client feedback (wt25), against the real backend code in-process with an in-memory database, like the
// other qa-*.cjs. SIMILARITY_PROVIDER=stub: no provider, AI, email or other network call is ever made (any non-local fetch throws).
// Synthetic people and essays only (the annotation fixture).
//   1. Teacher panel (1280 and 390 px): after Check similarity, the "Show percentage to the student" switch is on, labelled and described;
//      the transcribed-essay note; switching it off and on through the real backend; no horizontal overflow; screenshots.
//   2. The student's result page and the guest's result page (1280 and 390 px): the card "Similarity: N%." with the teacher's number, and
//      no card once the teacher hides it.
//   3. The upload freeze after the crop step (student resubmission screen, 1280 and 390 px): the page image check is answered in the browser
//      with delays (basic, then handwriting), so the real steps can be watched: a modal dialog (rest of the page inert), the steps, focus
//      inside, Escape ignored, a click outside does nothing, the dialog closes when the check passes; and an error (HTTP 500) shows Retry,
//      which runs the check again. Screenshots of each state.
//   node scripts/qa-similarity-feedback.cjs [outputDir]     (needs the backend next to this repo, and npm run build:prod)
const fs = require('fs');
const os = require('os');
const path = require('path');
const BACKEND = path.resolve(__dirname, '../../backend');
const FRONT_PORT = 4413;
Object.assign(process.env, { JWT_SECRET: 'similarity-feedback-qa', NODE_ENV: 'test', SIMILARITY_ENABLED: 'true', SIMILARITY_PROVIDER: 'stub',
  SIMILARITY_CHECKS_PER_SUBMISSION: '20', OPENROUTER_API_KEY: '', FRONTEND_URL: `http://localhost:${FRONT_PORT}`, GUEST_SUBMISSION_ENABLED: 'true',
  UPLOAD_BASE_PATH: `uploads/similarity-feedback-qa-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000',
  AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000', SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000',
  UPLOAD_USER_RATE_LIMIT_MAX: '100000', IMPROVED_WRITING_MODEL_ENABLED: 'true', TEACHER_EVALUATION_EDIT_ENABLED: 'true' });
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};
globalThis.jest = { fn: impl => { const fn = (...args) => impl(...args); fn.bodies = []; return fn; }, mock: () => {} };

const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer'), sharp = need('node_modules/sharp');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { signTestJwt } = need('tests/helpers/auth');
const { seedAnnotationFixture } = need('tests/helpers/annotationFixture');
const { startSimilarityWorker } = need('src/services/similarity/worker');
const User = need('src/models/user.model'), Assignment = need('src/models/assignment.model'), Submission = need('src/models/Submission');
const { NOTICE_VERSION } = need('src/services/similarity/policy');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/similarity-feedback-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const VIEWPORTS = [{ name: '1280', width: 1280, height: 900 }, { name: '390', width: 390, height: 844, hasTouch: true }];
setTimeout(() => { console.error('qa-similarity-feedback: watchdog (20 min), stopping'); process.exit(2); }, 20 * 60 * 1000).unref();
const report = { flows: [], failures: [], notes: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Known and unrelated: the fixtures' subscription/wallet 500s, and the annotation fixture's page image that is not on disk for these routes
// (the guest media 404 and the teacher page's file load error). Reported in the notes, never hidden from the report.
const KNOWN_CALL = /GET \/api\/(subscription\/me|credits\/wallet)[^ ]* 500|GET \/api\/guest\/submissions\/:id\/media\/:id\/[^ ]+ 404/;
const KNOWN_CONSOLE = /TEACHER FILE LOAD ERROR|ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet/i;
const step = (flow, name, ok, detail) => { flow.steps.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) }); if (!ok) report.failures.push(`${flow.name}: ${name}`); };

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
  await connectInMemoryMongo(); await seedTestPlans();
  const fixture = await seedAnnotationFixture({ uploadRoot });
  const teacher = await User.findById(fixture.IDS.teacher).lean();
  const teacherToken = signTestJwt({ id: teacher._id, role: 'teacher', firebaseUid: teacher.firebaseUid });
  const studentToken = signTestJwt({ id: fixture.student._id, role: 'student', firebaseUid: fixture.student.firebaseUid });
  // The student and the guest saw the similarity notice (so the stub internet check runs), and a new essay assignment with no submission
  // yet for the upload screen (no resubmission confirm).
  await Submission.updateMany({ _id: { $in: [fixture.IDS.registered, fixture.IDS.guest] } }, { $set: { similarityNotice: { version: NOTICE_VERSION, acceptedAt: new Date() } } });
  const { _id: _a, createdAt: _c, updatedAt: _u, __v: _v, ...assignmentFields } = await Assignment.findById(fixture.IDS.assignment).lean();
  const uploadAssignment = await Assignment.create({ ...assignmentFields, title: 'QA upload essay', qrToken: `qa-upload-${process.pid}` });
  report.notes.push('known fixture quirks filtered: subscription/wallet 500, guest media 404 and the teacher page file load error (the fixture image is not served for these routes)');
  const worker = startSimilarityWorker({ intervalMs: 500 });
  // A synthetic page photo (white paper with grey lines) for the upload screen.
  const photo = path.join(os.tmpdir(), `qa-page-${process.pid}.png`);
  const lines = Array.from({ length: 30 }, (_, i) => `<rect x="80" y="${120 + i * 45}" width="1040" height="6" fill="#555"/>`).join('');
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="1200" height="1600" fill="#fff"/>${lines}</svg>`)).png().toFile(photo);

  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const base = `http://localhost:${FRONT_PORT}`;
  const C = fixture.IDS.class, A = fixture.IDS.assignment;
  const teacherUrl = `/teacher/my-classes/detail/student-submissions/${fixture.student._id}?classId=${C}&assignmentId=${A}&submissionId=${fixture.IDS.registered}`;
  const studentResultUrl = `/student/my-classes/detail/my-submissions/${A}?classId=${C}`;
  const guestResultUrl = `/guest/results/${fixture.IDS.guest}#${fixture.guestToken}`;
  const uploadUrl = `/student/my-classes/detail/${C}?assignmentId=${uploadAssignment._id}`;

  /** preflight: null (the real backend) or { mode: 'pass' | 'fail', delays } (the image check answered in the browser). */
  async function open(viewport, token, url, preflight = null) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: viewport.width, height: viewport.height, hasTouch: Boolean(viewport.hasTouch) });
    if (token) await page.evaluateOnNewDocument(jwt => { localStorage.setItem('backend_jwt', jwt); }, token);
    const seen = { console: [], calls: [], preflight: 0 };
    page.on('console', msg => { if (msg.type() === 'error' && !KNOWN_CONSOLE.test(msg.text())) seen.console.push(msg.text().replace(/[a-f0-9]{24}/g, '<id>').slice(0, 220)); });
    page.on('pageerror', error => seen.console.push(`pageerror: ${String(error.message).slice(0, 220)}`));
    await page.setRequestInterception(true);
    page.on('request', req => {
      const target = new URL(req.url());
      if (preflight && target.pathname.endsWith('/image-preflight') && req.method() === 'POST') {
        // the build calls the API on its own origin: the answer made here needs the CORS headers the backend would send
        const cors = { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true' };
        const n = ++seen.preflight;
        const body = req.postData() || '';
        const phase = /name="phase"\r\n\r\nsource/.test(body) ? 'source' : 'basic';
        const reply = preflight.mode === 'fail' && n === 1 ? { status: 500, headers: cors, contentType: 'application/json', body: JSON.stringify({ success: false }) }
          : { status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ success: true, data: phase === 'basic'
            ? { ready: false, checks: [], basicChecksPassed: true, sourceReadRequired: true, sourceReadStatus: 'CHECKING' }
            : { ready: true, checks: [], basicChecksPassed: true, sourceReadRequired: true, sourceReadStatus: 'PASSED', canSubmit: true } }) };
        setTimeout(() => req.respond(reply).catch(() => {}), phase === 'basic' ? preflight.delays[0] : preflight.delays[1]);
        return undefined;
      }
      if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
      return req.abort();
    });
    page.on('response', res => {
      const target = new URL(res.url());
      const line = `${res.request().method()} ${target.pathname.replace(/[a-f0-9]{24}/g, ':id')} ${res.status()}`;
      if (target.pathname.startsWith('/api/') && res.status() >= 400 && !KNOWN_CALL.test(line) && !target.pathname.endsWith('/image-preflight')) seen.calls.push(line);
    });
    await page.goto(`${base}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    return { page, context, seen };
  }
  const waitFor = async (fn, timeout = 40000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await fn()) return true; await sleep(200); } return false; };
  const shoot = (name, page) => page.screenshot({ path: path.join(out, `${name}.png`), fullPage: false });
  const overflow = page => page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > document.documentElement.clientWidth + 1);
  const clean = (flow, name, seen) => step(flow, `${name}: no console errors and no failed API calls`, !seen.console.length && !seen.calls.length, { console: seen.console, calls: seen.calls });
  const panelText = page => page.evaluate(() => (document.querySelector('app-similarity-report section') || { innerText: '' }).innerText);
  async function openTeacherView(page) {
    await waitFor(async () => page.evaluate(() => Boolean(document.querySelector('[data-similarity-toggle]'))));
    await page.evaluate(() => { const b = document.querySelector('[data-similarity-toggle]'); if (b && b.getAttribute('aria-expanded') !== 'true') b.click(); });
    return waitFor(async () => page.evaluate(() => Boolean(document.querySelector('#similarity-view app-similarity-report section'))));
  }
  const cardText = page => page.evaluate(() => document.querySelector('[data-similarity-percent]')?.textContent?.replace(/\s+/g, ' ').trim() || null);

  // ---- 1. The teacher's switch and note ----
  let teacherPercent = null;
  {
    const flow = { name: 'teacher', steps: [] }; report.flows.push(flow);
    for (const viewport of VIEWPORTS) {
      const { page, context, seen } = await open(viewport, teacherToken, teacherUrl);
      step(flow, `${viewport.name}: similarity view opened`, await openTeacherView(page));
      if (!(await panelText(page)).includes('of the essay matches other text')) {
        await page.evaluate(() => [...document.querySelectorAll('app-similarity-report button')].find(b => b.textContent.trim().startsWith('Check similarity') && !b.disabled)?.click());
      }
      step(flow, `${viewport.name}: report shown`, await waitFor(async () => (await panelText(page)).includes('of the essay matches other text')));
      const sw = await page.evaluate(() => {
        const input = document.getElementById('sim-student-visible');
        if (!input) return null;
        const label = document.querySelector('label[for="sim-student-visible"]');
        const r = input.getBoundingClientRect(), lr = label.getBoundingClientRect();
        return { checked: input.checked, role: input.getAttribute('role'), label: label.textContent.trim(), hint: document.getElementById(input.getAttribute('aria-describedby'))?.textContent.trim(),
          visible: r.width > 0 && lr.width > 0, labelHeight: Math.round(lr.height) };
      });
      step(flow, `${viewport.name}: "Show percentage to the student" switch: on, role switch, labelled, described, visible`,
        sw && sw.checked && sw.role === 'switch' && sw.label === 'Show percentage to the student' && /only the overall percentage/.test(sw.hint) && sw.visible, sw);
      step(flow, `${viewport.name}: the transcribed-essay note`, (await panelText(page)).includes('Reading errors in the transcript can hide some internet matches.'));
      step(flow, `${viewport.name}: no horizontal overflow`, !(await overflow(page)));
      await page.evaluate(() => document.getElementById('sim-student-visible')?.scrollIntoView({ block: 'center' }));
      await sleep(300);
      await shoot(`teacher-switch-${viewport.name}`, page);
      if (viewport.name === '1280') {
        teacherPercent = await page.evaluate(() => document.querySelector('.overall__value')?.textContent?.trim());
        // wait until the switch can be used (the report is settled and nothing is being saved), then press it with the real mouse
        const clickSwitch = async () => {
          const ready = await waitFor(async () => page.evaluate(() => { const i = document.getElementById('sim-student-visible'); return Boolean(i && !i.disabled); }), 20000);
          if (ready) { await page.evaluate(() => document.getElementById('sim-student-visible').scrollIntoView({ block: 'center' })); await page.click('#sim-student-visible'); }
          return ready;
        };
        step(flow, 'the switch can be used', await clickSwitch());
        step(flow, 'switch off: saved and announced', await waitFor(async () => page.evaluate(() => !document.getElementById('sim-student-visible').checked
          && /hidden from the student/.test(document.querySelector('app-similarity-report [aria-live="polite"]')?.textContent || ''))));
        await clickSwitch();
        step(flow, 'switch on again: saved and announced', await waitFor(async () => page.evaluate(() => document.getElementById('sim-student-visible').checked
          && /now sees the overall percentage/.test(document.querySelector('app-similarity-report [aria-live="polite"]')?.textContent || ''))));
      }
      clean(flow, viewport.name, seen);
      await context.close();
    }
    report.notes.push(`teacher overall: ${teacherPercent}`);
  }

  // ---- 2. The student's and the guest's result pages ----
  {
    const flow = { name: 'student and guest', steps: [] }; report.flows.push(flow);
    // the guest's essay is checked by the teacher too (through the real service, like the button)
    const check = need('src/services/similarity/check.service');
    const asked = await check.requestCheck({ userId: teacher._id, submissionId: fixture.IDS.guest, requestId: 'qa-guest-check' }, { env: process.env });
    report.notes.push(`guest check requested: ${asked.ok}`);
    await waitFor(async () => (await need('src/models/SimilarityReport').findOne({ submissionId: fixture.IDS.guest }).lean())?.status === 'completed', 30000);
    for (const viewport of VIEWPORTS) {
      for (const [who, token, url] of [['student', studentToken, studentResultUrl], ['guest', null, guestResultUrl]]) {
        const { page, context, seen } = await open(viewport, token, url);
        const ok = await waitFor(async () => Boolean(await cardText(page)), 40000);
        const text = await cardText(page);
        step(flow, `${viewport.name} ${who}: the card shows the percentage only, in the agreed words`,
          ok && /^Similarity: \d{1,3}%\. The share of your writing that matches other texts\. Your teacher reviews it\.$/.test(text || ''), text);
        if (who === 'student') step(flow, `${viewport.name} student: the same number as the teacher's`, Boolean(teacherPercent) && text?.startsWith(`Similarity: ${teacherPercent}.`), { text, teacherPercent });
        step(flow, `${viewport.name} ${who}: no source, passage or provider on the page`, await page.evaluate(() => !document.querySelector('app-similarity-report')
          && !/Internet source|Match overview|copyscape|copyleaks/i.test(document.body.innerText)));
        step(flow, `${viewport.name} ${who}: no horizontal overflow`, !(await overflow(page)));
        await page.evaluate(() => document.querySelector('[data-similarity-percent]')?.scrollIntoView({ block: 'center' }));
        await sleep(300);
        await shoot(`${who}-card-${viewport.name}`, page);
        clean(flow, `${viewport.name} ${who}`, seen);
        await context.close();
      }
    }
    // hidden by the teacher: no card
    const SimilarityReport = need('src/models/SimilarityReport');
    await SimilarityReport.updateMany({}, { $set: { studentVisible: false } });
    for (const [who, token, url] of [['student', studentToken, studentResultUrl], ['guest', null, guestResultUrl]]) {
      const { page, context } = await open(VIEWPORTS[0], token, url);
      await waitFor(async () => page.evaluate(() => document.body.innerText.length > 400), 30000);
      await sleep(2500);
      step(flow, `hidden: no card for the ${who}`, (await cardText(page)) === null);
      await context.close();
    }
    await SimilarityReport.updateMany({}, { $set: { studentVisible: true } });
  }

  // ---- 3. The upload freeze after the crop step ----
  {
    const flow = { name: 'upload freeze', steps: [] }; report.flows.push(flow);
    const dialogState = page => page.evaluate(() => {
      const d = document.querySelector('dialog.upload-blocker');
      if (!d) return null;
      const r = d.getBoundingClientRect();
      return { open: d.open, modal: d.matches(':modal'), title: d.querySelector('#upload-blocker-title')?.textContent.trim() || '',
        steps: [...d.querySelectorAll('li')].map(li => `${li.textContent.replace(/\s+/g, ' ').trim()}${li.getAttribute('aria-current') === 'step' ? ' [current]' : ''}`),
        status: d.querySelector('[role="status"]')?.textContent.trim() || '', alert: d.querySelector('[role="alert"]')?.textContent.trim() || '',
        focusInside: d.contains(document.activeElement), inside: r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.top >= -0.5 && r.bottom <= innerHeight + 0.5,
        centred: Math.abs((r.left + r.right) / 2 - innerWidth / 2) <= 2 && Math.abs((r.top + r.bottom) / 2 - innerHeight / 2) <= 2 };
    });
    async function toCrop(page, flowName) {
      const input = await waitFor(async () => Boolean(await page.$('input[aria-label="Choose essay images"]')), 40000);
      step(flow, `${flowName}: upload screen`, input);
      if (!input) return false;
      const handle = await page.$('input[aria-label="Choose essay images"]');
      await handle.uploadFile(photo);
      const cropOpen = await waitFor(async () => page.evaluate(() => [...document.querySelectorAll('app-image-crop button')].some(b => b.textContent.trim() === 'Crop & Continue' && !b.disabled)), 20000);
      step(flow, `${flowName}: crop editor opened`, cropOpen);
      await sleep(600);
      return cropOpen;
    }
    const pressCrop = page => page.evaluate(() => [...document.querySelectorAll('app-image-crop button')].find(b => b.textContent.trim() === 'Crop & Continue')?.click());
    for (const viewport of VIEWPORTS) {
      const { page, context, seen } = await open(viewport, studentToken, uploadUrl, { mode: 'pass', delays: [2500, 3500] });
      if (await toCrop(page, viewport.name)) {
        await pressCrop(page);
        await waitFor(async () => (await dialogState(page))?.open, 5000);
        const uploading = await dialogState(page);
        step(flow, `${viewport.name}: frozen at once: a modal dialog with the steps (Uploading current), status, focus inside, fully on screen, centred`,
          uploading?.open && uploading.modal && uploading.steps[0] === 'Uploading [current]' && /Uploading your page/.test(uploading.status) && uploading.focusInside
          && uploading.inside && uploading.centred, uploading);
        await shoot(`upload-uploading-${viewport.name}`, page);
        await page.keyboard.press('Escape'); await sleep(200); await page.keyboard.press('Escape'); await sleep(300);
        step(flow, `${viewport.name}: Escape (twice) does not unfreeze`, (await dialogState(page))?.open);
        const outside = await page.evaluate(() => { const e = document.elementFromPoint(5, innerHeight - 5); return e ? e.closest('dialog.upload-blocker') !== null || e.tagName === 'HTML' : true; });
        step(flow, `${viewport.name}: the page behind cannot be reached (a point outside the dialog hits the backdrop, not the page)`, outside);
        const checking = await waitFor(async () => (await dialogState(page))?.steps?.[1] === 'Checking your page [current]', 8000);
        step(flow, `${viewport.name}: the second step (Checking your page) after the upload answers; Uploading marked done`, checking, await dialogState(page));
        await shoot(`upload-checking-${viewport.name}`, page);
        const closed = await waitFor(async () => (await dialogState(page))?.open === false, 10000);
        step(flow, `${viewport.name}: closed when the check passed; focus back on the page`, closed && await page.evaluate(() => !document.querySelector('dialog.upload-blocker').contains(document.activeElement)
          && document.activeElement !== document.body));
        step(flow, `${viewport.name}: two calls (basic, then handwriting), no double submit`, seen.preflight === 2, { calls: seen.preflight });
        await shoot(`upload-done-${viewport.name}`, page);
      }
      clean(flow, `${viewport.name} pass`, seen);
      await context.close();
    }
    {
      const { page, context, seen } = await open(VIEWPORTS[0], studentToken, uploadUrl, { mode: 'fail', delays: [800, 1200] });
      if (await toCrop(page, '1280 error')) {
        await pressCrop(page);
        const failed = await waitFor(async () => /could not be uploaded or checked/.test((await dialogState(page))?.alert || ''), 10000);
        const state = await dialogState(page);
        step(flow, '1280: an upload error: clear message (alert), Retry focused, still frozen', failed && state.open
          && await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Retry'), state);
        await shoot('upload-error-1280', page);
        await page.keyboard.press('Enter');
        const retried = await waitFor(async () => (await dialogState(page))?.open === false, 12000);
        step(flow, '1280: Retry (keyboard) runs the check again and closes when it passes', retried && seen.preflight === 3, { calls: seen.preflight });
      }
      seen.calls = seen.calls.filter(line => !/image-preflight/.test(line));
      clean(flow, '1280 error', seen);
      await context.close();
    }
  }

  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  worker.stop();
  await browser.close();
  apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  fs.rmSync(uploadRoot, { recursive: true, force: true });
  fs.rmSync(photo, { force: true });
  process.exitCode = report.failures.length ? 1 : 0;
})().catch(error => { console.error(`qa-similarity-feedback failed: ${error?.stack || error}`); process.exit(1); });
