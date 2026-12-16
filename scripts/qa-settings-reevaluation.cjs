'use strict';
// Real-browser QA of "Re-evaluate with the new AI settings?", against the real backend code in-process with an in-memory database (as the other
// qa-*.cjs). No provider, AI, email or other network call is made: any non-local connection throws, and the AI step is replaced by one that
// waits and then fails (AI_CHAIN_EXHAUSTED), so a re-analysis can be photographed while it runs and after it failed. Made-up people and texts.
//   node scripts/qa-settings-reevaluation.cjs <buildDir> <outDir> [before|after]
//   At 360 and 1280 px:
//     01 the class page just after an edit that changed the essay's AI settings (after: the dialog; before: nothing asks)
//     02 the submissions view (after: the note and the "Older AI settings" chips)   03 its dialog (after only)
//     04 the essay teacher page (after: the note)   05 the speaking teacher page (after: the note)   06 the speaking dialog (after only)
//   "after" also: 07/08 the student page and the guest results page while each essay is re-analysed (pending), 09/10 after the re-analysis
//   failed (blocked), 11 the submissions view listing the failed essays, 12 the failed essay's teacher page (its existing "Retry marking").
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(__dirname, '../../backend');
const FRONT_PORT = 4418;
const [buildArg, outArg, phase = 'after'] = process.argv.slice(2);
Object.assign(process.env, { JWT_SECRET: 'settings-reevaluation-qa', NODE_ENV: 'test', AUDIO_STT_ENABLED: 'true', OPENROUTER_API_KEY: 'qa-not-a-real-key',
  FRONTEND_URL: `http://localhost:${FRONT_PORT}`, GUEST_SUBMISSION_ENABLED: 'true', UPLOAD_BASE_PATH: `uploads/settings-reevaluation-qa-${process.pid}` });
for (const name of ['SENSITIVE', 'AUTH_READ', 'AUTH_WRITE', 'SSE_TOKEN', 'COARSE_IP', 'BASELINE', 'AI_GENERATION', 'AI_USER', 'SETTINGS_REEVALUATION']) {
  process.env[`${name}_RATE_LIMIT_MAX`] = '1000000';
}
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};
const net = require('net'), connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guarded(...args) {
  const to = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = to && typeof to === 'object' ? to.host : typeof args[1] === 'string' ? args[1] : undefined;
  if (host && !['127.0.0.1', 'localhost', '::1', '::'].includes(host)) throw new Error('REAL_NETWORK_CALL_BLOCKED');
  return connect.apply(this, args);
};
// The speaking fixture helpers build their fake model reply with jest.fn (as qa-hide-suggestions.cjs).
globalThis.jest = { fn: impl => { const fn = (...args) => impl(...args); return fn; }, mock: () => {} };
setTimeout(() => { console.error('qa-settings-reevaluation: watchdog (20 min), stopping'); process.exit(2); }, 20 * 60 * 1000).unref();

const need = name => require(path.join(BACKEND, name));
// The AI step, replaced once the fixtures are seeded (the pipeline reads both modules at call time): it waits for the gate, then fails as an
// exhausted provider chain would.
let openGate; const gate = new Promise(resolve => { openGate = resolve; });
let analyzeCalls = 0;
const fail = () => { throw Object.assign(new Error('All providers failed'), { code: 'AI_CHAIN_EXHAUSTED' }); };
function replaceAiStep() {
  need('src/services/semanticCorrectionCoordinator.service').analyze = async () => { analyzeCalls++; await gate; fail(); };
  need('src/services/aiGateway.service').generate = async () => { await gate; fail(); };
}

const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { signTestJwt } = need('tests/helpers/auth');
const { seedAnnotationFixture } = need('tests/helpers/annotationFixture');
const { seedSpeaking, rid } = need('tests/helpers/speakingFixtures');
const h = need('tests/helpers/speakingAssessmentFixtures');
const assessment = need('src/services/audio/speakingAssessment.service');
const Assignment = need('src/models/assignment.model'), AudioRecording = need('src/models/AudioRecording'), Plan = need('src/models/Plan');
const User = need('src/models/user.model'), Submission = need('src/models/Submission'), Feedback = need('src/models/SubmissionFeedback');

const build = path.resolve(buildArg || path.join(__dirname, '../dist/rozna-comarker-fe/browser'));
const out = path.resolve(outArg || path.join(__dirname, '../../output/settings-reevaluation-qa'), phase);
const VIEWPORTS = [{ name: '360', width: 360, height: 780, hasTouch: true }, { name: '1280', width: 1280, height: 900 }]
  .filter(v => !process.env.QA_VIEWPORT || v.name === process.env.QA_VIEWPORT);
const KNOWN_CALL = /GET \/api\/(subscription\/me|credits\/wallet)[^ ]* 500/;
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet/i;
const report = { phase, build, screenshots: [], checks: [], failures: [], console: {}, calls: {}, notes: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const check = (name, ok, detail) => {
  report.checks.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) });
  if (!ok) report.failures.push(name);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` :: ${JSON.stringify(detail)}`}`);
};

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
  await connectInMemoryMongo(); await seedTestPlans(); await AudioRecording.createIndexes();

  // Essays: the annotation fixture (a registered student and a guest), ordinary AI results graded with the default settings.
  const fx = await seedAnnotationFixture({ uploadRoot });
  await Feedback.updateMany({}, { $set: { overriddenByTeacher: false } });
  await h.personalCredits(fx.teacher, 10);
  const pro = await Plan.findOne({ slug: 'pro_monthly' }) || await Plan.create({ name: 'Pro', slug: 'pro_monthly', price: 20, isActive: true,
    limits: { classes: 100, assignments: 1000, students: 1000, submissions: 10000 } });
  await User.updateOne({ _id: fx.teacher._id }, { $set: { plan: pro._id } });
  const teacherJwt = signTestJwt({ id: fx.teacher._id, firebaseUid: 'fixture-teacher', role: 'teacher' });
  const studentJwt = signTestJwt({ id: fx.student._id, firebaseUid: fx.student.firebaseUid, role: 'student' });
  const essay = await Assignment.findById(fx.IDS.assignment).lean();

  // Speaking: one recording marked with the default settings (a fixture model reply, no network), then the settings change to Strict.
  const f = await seedSpeaking();
  await h.personalCredits(f.teacher.user, 10);
  const spoken = await Assignment.create({ title: 'Describe a place you love', writingType: 'speaking', resourceType: 'speaking', class: f.klass._id,
    teacher: f.teacher.user._id, deadline: new Date(Date.now() + 7 * 86400000), qrToken: rid(), instructions: 'Speak about a place you love for two minutes.',
    speaking: { maxRecordingSeconds: 180, rubricRef: null } });
  const TEXT = 'My town is next to a wide river and there are many old bridges. Last year the council opened a new library near the station. '
    + 'There is a small market and the streets are busy with bicycles in the morning. In the evening families sit outside and talk with their neighbours.';
  const made = await h.readyRecording({ ...f, assignment: spoken }, TEXT, { seconds: 60 });
  await assessment.enqueueAssessment(made.recording._id);
  const run = await assessment.runSpeakingAssessment(made.recording._id, { env: h.TEST_ENV, fetchImpl: h.fakeOpenRouter(h.output({ level: 'Good', corrections: [] })) });
  report.notes.push(`speaking marking: ${run.status}`);
  console.log(`seeded (speaking marking: ${run.status})`);
  replaceAiStep();
  await Assignment.updateOne({ _id: spoken._id }, { $set: { aiGrading: { strictness: 'strict', checks: { grammarSpelling: true, coherenceLogic: true, factChecking: false } } } });

  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--font-render-hinting=none'] });
  const base = `http://localhost:${FRONT_PORT}`;

  async function open(viewport, token, url, label) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: viewport.width, height: viewport.height, hasTouch: Boolean(viewport.hasTouch), isMobile: Boolean(viewport.hasTouch) });
    if (token) await page.evaluateOnNewDocument(jwt => { localStorage.setItem('backend_jwt', jwt); }, token);
    await page.evaluateOnNewDocument(() => {
      window.__vis = sel => [...document.querySelectorAll(sel)].find(e => e.offsetParent !== null || e.getClientRects().length > 0) || null;
    });
    const key = `${label}-${viewport.name}`;
    report.console[key] = []; report.calls[key] = [];
    page.on('console', msg => { if (msg.type() === 'error' && !KNOWN_CONSOLE.test(msg.text())) report.console[key].push(msg.text().replace(/[a-f0-9]{24}/g, '<id>').slice(0, 220)); });
    page.on('pageerror', error => report.console[key].push(`pageerror: ${String(error.message).slice(0, 220)}`));
    await page.setRequestInterception(true);
    page.on('request', req => {
      const target = new URL(req.url());
      if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
      return req.abort();
    });
    page.on('response', res => {
      const target = new URL(res.url());
      const line = `${res.request().method()} ${target.pathname.replace(/[a-f0-9]{24}/g, ':id')} ${res.status()}`;
      if (target.pathname.startsWith('/api/') && res.status() >= 400 && !KNOWN_CALL.test(line)) report.calls[key].push(line);
    });
    await page.bringToFront();
    await page.goto(`${base}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    return { page, context };
  }
  const waitFor = async (fn, timeout = 30000) => { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await fn()) return true; } catch { /* navigating */ } await sleep(200); } return false; };
  const shot = async (page, name, viewport) => {
    await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' }).catch(() => {});
    await sleep(500);
    const file = `${name}-${viewport.name}.png`;
    await page.screenshot({ path: path.join(out, file) });
    report.screenshots.push(file);
  };
  const text = (page, selector) => page.evaluate(s => window.__vis(s)?.textContent.replace(/\s+/g, ' ').trim() ?? null, selector);
  const studentData = async () => JSON.stringify({ subs: await Submission.find({}).select('+teacherAnnotations').sort({ _id: 1 }).lean(),
    feedback: await Feedback.find({}).select('+teacherEvaluation').sort({ _id: 1 }).lean() });
  const classPage = id => `/teacher/my-classes/detail/${id}`;
  const essayPage = `/teacher/my-classes/detail/student-submissions/${fx.student._id}?classId=${fx.IDS.class}&assignmentId=${fx.IDS.assignment}&submissionId=${fx.IDS.registered}`;
  const speakingPage = `/teacher/my-classes/detail/speaking-submission/${made.submission._id}?classId=${f.klass._id}`;
  const cardsLoaded = page => waitFor(() => page.evaluate(() => document.querySelectorAll('.teacher-assignment-card').length > 0), 40000);
  const cardAction = (page, title, label) => page.evaluate((t, l) => {
    const card = [...document.querySelectorAll('.teacher-assignment-card')].find(c => c.offsetParent !== null && c.textContent.includes(t));
    const pattern = new RegExp(l);
    const button = card && [...card.querySelectorAll('button')].find(b => pattern.test(b.textContent.replace(/\s+/g, ' ').trim()));
    if (!button) return false; button.click(); return true;
  }, title, label.source);   // a RegExp does not cross into the page: its source does
  const openSubmissions = async (page, title) => {
    await cardsLoaded(page);
    const clicked = await waitFor(() => cardAction(page, title, /^View Submissions?$/), 20000);
    const loaded = await waitFor(() => page.evaluate(() => document.querySelectorAll('app-dialog-view-submissions [data-submission-row], app-dialog-view-submissions .submission-action-button').length > 0), 30000);
    return clicked && loaded;
  };

  for (const viewport of VIEWPORTS) {
    const v = viewport.name;
    // 01: edit the essay's AI settings and save (1280: Strict, 360: Friendly, so each save is a change).
    let { page, context } = await open(viewport, teacherJwt, classPage(fx.IDS.class), '01-after-save');
    await cardsLoaded(page);
    const editClicked = await waitFor(() => cardAction(page, essay.title, /^Edit$/), 20000);
    const formReady = editClicked && await waitFor(() => page.evaluate(() => { const s = window.__vis('app-assignment-form [data-ai-grading-status]'); return !!s && !s.textContent.includes('Checking'); }));
    check(`${v}: Edit opens the essay form`, formReady, formReady ? undefined : await page.evaluate(t => ({ clicked: null,
      cards: [...document.querySelectorAll('.teacher-assignment-card')].map(c => ({ visible: c.offsetParent !== null, title: c.textContent.includes(t), buttons: [...c.querySelectorAll('button')].map(b => b.textContent.replace(/\s+/g, ' ').trim()) })),
      forms: [...document.querySelectorAll('app-assignment-form')].map(f => ({ rects: f.getClientRects().length, status: f.querySelector('[data-ai-grading-status]')?.textContent.trim() ?? null })) }), essay.title).then(d => ({ ...d, clicked: editClicked })));
    // The fixture assignment has no writing type and a past deadline; the form asks for both before Update (as a teacher would fill them in).
    await page.evaluate(() => {
      const set = (selector, value) => { const el = window.__vis(selector); if (!el) return;
        el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); el.dispatchEvent(new Event('blur')); };
      set('app-assignment-form select[formcontrolname="writingType"]', 'Narrative');
      set('app-assignment-form input[formcontrolname="startDate"]', '2099-08-11');
    });
    const pick = v === '1280' ? 'strict' : 'friendly';
    await page.evaluate(value => window.__vis(`app-assignment-form input[data-strictness="${value}"]`)?.closest('label')?.click(), pick);
    const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && /\/api\/assignments\/[a-f0-9]{24}$/.test(new URL(r.url()).pathname), { timeout: 30000 })
      .catch(() => ({ status: () => 'no PATCH sent' }));
    await page.evaluate(() => window.__vis('app-assignment-form button[type="submit"]')?.click());
    const savedStatus = (await saved).status();
    check(`${v}: the edit saved`, savedStatus === 200, savedStatus === 200 ? undefined : { status: savedStatus, ...(await page.evaluate(() => {
      const form = window.__vis('app-assignment-form');
      return { invalid: [...(form?.querySelectorAll('.ng-invalid[formcontrolname]') || [])].map(e => e.getAttribute('formcontrolname')),
        submit: [...(form?.querySelectorAll('button[type=submit]') || [])].map(b => ({ text: b.textContent.trim(), disabled: b.disabled, visible: b.getClientRects().length > 0 })),
        errors: [...(form?.querySelectorAll('.text-red-500, [role=alert]') || [])].map(e => e.textContent.trim()).filter(Boolean).slice(0, 6) };
    })) });
    if (process.env.QA_STOP_AFTER_SAVE) process.exit(0);   // diagnosis only
    const stored = (await Assignment.findById(fx.IDS.assignment).lean()).aiGrading;
    check(`${v}: the new settings are stored (${pick})`, stored?.strictness === pick, stored);
    const dataAfterSave = await studentData();
    const asked = await waitFor(() => page.evaluate(() => !!document.querySelector('dialog[data-settings-reevaluation-dialog][open]')), phase === 'after' ? 15000 : 6000);
    await shot(page, '01-after-save', viewport);
    if (phase === 'after') {
      check(`${v}: after the save the dialog asks`, asked);
      check(`${v}: the dialog's question and counts`, /You changed the AI settings\. 2 submissions were evaluated with the old settings\. Re-evaluate them now\?/.test(await text(page, '[data-intro]') || ''),
        await text(page, '[data-intro]'));
      check(`${v}: the essay warning is shown before confirming`, /the student does not see a score/.test(await text(page, '[data-hidden-score-warning]') || ''));
      check(`${v}: focus starts on "Not now"`, await page.evaluate(() => document.activeElement?.hasAttribute('data-not-now')));
      const overflow = await page.evaluate(() => { const d = document.querySelector('dialog[data-settings-reevaluation-dialog] .sr-dialog__card'); return d ? d.scrollWidth - d.clientWidth : -1; });
      check(`${v}: no horizontal overflow in the dialog`, overflow === 0, overflow);
      await page.keyboard.press('Escape'); await sleep(400);
      check(`${v}: Escape ("Not now") closes it`, await page.evaluate(() => !document.querySelector('dialog[data-settings-reevaluation-dialog][open]')));
      check(`${v}: "Not now" wrote nothing to the students' results`, (await studentData()) === dataAfterSave);
    } else {
      check(`${v}: before: nothing asks after the save`, !asked);
    }
    await context.close();

    // 02/03: the submissions view on the class page.
    ({ page, context } = await open(viewport, teacherJwt, classPage(fx.IDS.class), '02-view'));
    check(`${v}: the submissions view opens`, await openSubmissions(page, essay.title));
    await sleep(800);
    await page.evaluate(() => document.querySelector('app-dialog-view-submissions')?.scrollIntoView({ block: 'start' }));
    await shot(page, '02-view-note', viewport);
    if (phase === 'after') {
      check(`${v}: the note names the count`, /2 submissions were evaluated with older AI settings\./.test(await text(page, '[data-settings-outdated]') || ''));
      check(`${v}: two rows carry "Older AI settings"`, await page.evaluate(() => [...document.querySelectorAll('[data-older-settings-chip]')].filter(e => e.getClientRects().length).length) === 2);
      await page.evaluate(() => window.__vis('[data-settings-reevaluate]')?.click());
      check(`${v}: "Re-evaluate with the current settings" opens the dialog`, await waitFor(() => page.evaluate(() => !!document.querySelector('dialog[data-settings-reevaluation-dialog][open]')), 5000));
      await shot(page, '03-view-dialog', viewport);
      await page.keyboard.press('Escape'); await sleep(300);
    }
    await context.close();

    // 04: the essay teacher page.
    ({ page, context } = await open(viewport, teacherJwt, essayPage, '04-essay-page'));
    await waitFor(() => page.evaluate(() => !!window.__vis('[data-generate-evaluation]')), 40000);
    if (phase === 'after') check(`${v}: the essay page note`, await waitFor(() => page.evaluate(() => !!window.__vis('[data-older-settings-note]')), 15000));
    else await sleep(3000);
    await page.evaluate(() => (window.__vis('[data-older-settings-note]') || window.__vis('[data-generate-evaluation]'))?.scrollIntoView({ block: 'center' }));
    await shot(page, '04-essay-page-note', viewport);
    await context.close();

    // 05/06: the speaking teacher page and the speaking dialog (no hidden-score warning: a failed re-mark puts the old result back).
    ({ page, context } = await open(viewport, f.teacher.token, speakingPage, '05-speaking-page'));
    await waitFor(() => page.evaluate(() => !!window.__vis('[data-reevaluate]')), 40000);
    if (phase === 'after') check(`${v}: the speaking page note`, await waitFor(() => page.evaluate(() => !!window.__vis('[data-older-settings-note]')), 15000));
    else await sleep(3000);
    await page.evaluate(() => (window.__vis('[data-older-settings-note]') || window.__vis('[data-reevaluate]'))?.scrollIntoView({ block: 'center' }));
    await shot(page, '05-speaking-page-note', viewport);
    await context.close();
    if (phase === 'after') {
      ({ page, context } = await open(viewport, f.teacher.token, classPage(f.klass._id), '06-speaking-dialog'));
      check(`${v}: the speaking submissions view opens`, await openSubmissions(page, spoken.title));
      await waitFor(() => page.evaluate(() => !!window.__vis('[data-settings-reevaluate]')), 10000);
      await page.evaluate(() => window.__vis('[data-settings-reevaluate]')?.click());
      check(`${v}: the speaking dialog opens`, await waitFor(() => page.evaluate(() => !!document.querySelector('dialog[data-settings-reevaluation-dialog][open]')), 5000));
      check(`${v}: no hidden-score warning for speaking`, await page.evaluate(() => !document.querySelector('[data-hidden-score-warning]')));
      await shot(page, '06-speaking-dialog', viewport);
      await context.close();
    }
  }

  if (phase === 'after') {
    // 07-12: start the essays' re-analysis (the teacher's "Re-evaluate all", through the real route); the AI step waits at the gate.
    const auth = { Authorization: `Bearer ${teacherJwt}`, 'Content-Type': 'application/json' };
    const summary = await (await localFetch(`${apiBase}/api/assignments/${fx.IDS.assignment}/evaluations/settings-summary`, { headers: auth })).json();
    const started = await localFetch(`${apiBase}/api/assignments/${fx.IDS.assignment}/evaluations/settings-reevaluate`, { method: 'POST', headers: auth,
      // Opening the teacher's essay page (04) marked that essay reviewed, so it is included here as the teacher would by ticking the option.
      body: JSON.stringify({ requestId: 'qaSettingsRun0001', settingsVersion: summary.data.settingsVersion, includeReviewed: true }) });
    const startedBody = await started.json().catch(() => null);
    report.notes.push(`summary before the run: ${JSON.stringify({ ...summary.data, outdatedSubmissionIds: undefined, needsRetrySubmissionIds: undefined })}`);
    check('the run started (202, 2 queued, reviewed included)', started.status === 202 && startedBody?.data?.queuedCount === 2, { status: started.status, body: startedBody });
    check('both essays reached the AI step', await waitFor(async () => analyzeCalls >= 2, 60000), analyzeCalls);
    const studentUrl = `/student/my-classes/detail/my-submissions/${fx.IDS.assignment}?classId=${fx.IDS.class}`;
    const guestUrl = `/guest/results/${fx.IDS.guest}#${fx.guestToken}`;
    for (const [state, label] of [['pending', '07-08'], ['blocked', '09-10']]) {
      if (state === 'blocked') {
        openGate();
        check('both runs ended', await waitFor(async () => (await Submission.find({}).select('correctionStatus semanticStatus evaluationStatus').lean())
          .every(s => s.correctionStatus !== 'processing' && !['pending', 'processing', 'retry_wait'].includes(s.semanticStatus) && !['pending', 'processing', 'stale'].includes(s.evaluationStatus)), 90000));
        await sleep(1500);
      }
      report.notes.push(`${state}: ${JSON.stringify(await Submission.find({}).select('correctionStatus semanticStatus evaluationStatus evaluationErrorCode').lean())}`);
      for (const viewport of VIEWPORTS) {
        for (const [who, token, url, n] of [['student', studentJwt, studentUrl, label.split('-')[0]], ['guest', null, guestUrl, label.split('-')[1]]]) {
          const { page, context } = await open(viewport, token, url, `${n}-${who}-${state}`);
          await waitFor(() => page.evaluate(() => document.body.innerText.length > 200), 30000);
          await sleep(4000);
          const visible = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 1500));
          report.notes.push(`${who} ${state} ${viewport.name}: ${visible}`);
          await shot(page, `${n}-${who}-${state}`, viewport);
          await context.close();
        }
      }
    }
    for (const viewport of VIEWPORTS) {
      let { page, context } = await open(viewport, teacherJwt, classPage(fx.IDS.class), '11-view-failed');
      check(`${viewport.name}: the submissions view opens after the failed run`, await openSubmissions(page, essay.title));
      check(`${viewport.name}: the failed essays are listed for retry`, await waitFor(async () => /2 submissions could not be marked\. Open each one to retry\./.test(await text(page, '[data-settings-retry]') || ''), 10000),
        await text(page, '[data-settings-retry]'));
      check(`${viewport.name}: each failed row says "Marking failed"`, await page.evaluate(() => [...document.querySelectorAll('[data-marking-failed-chip]')].filter(e => e.getClientRects().length).length) === 2);
      await page.evaluate(() => document.querySelector('app-dialog-view-submissions')?.scrollIntoView({ block: 'start' }));
      await shot(page, '11-view-failed', viewport);
      await context.close();
      ({ page, context } = await open(viewport, teacherJwt, essayPage, '12-essay-page-failed'));
      await waitFor(() => page.evaluate(() => !!window.__vis('[data-generate-evaluation]')), 40000);
      await sleep(3000);
      report.notes.push(`teacher essay page after failure ${viewport.name}: ${await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 1200))}`);
      await page.evaluate(() => window.__vis('[data-generate-evaluation]')?.scrollIntoView({ block: 'center' }));
      await shot(page, '12-essay-page-failed', viewport);
      await context.close();
    }
  }

  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
  console.log(`screenshots: ${report.screenshots.length}, failures: ${report.failures.length}`);
  for (const [key, list] of Object.entries(report.console)) if (list.length) console.log('console', key, JSON.stringify(list));
  for (const [key, list] of Object.entries(report.calls)) if (list.length) console.log('calls', key, JSON.stringify([...new Set(list)]));
  await browser.close(); site.close(); apiServer.close();
  await disconnectInMemoryMongo();
  fs.rmSync(uploadRoot, { recursive: true, force: true });
  process.exit(report.failures.length ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
