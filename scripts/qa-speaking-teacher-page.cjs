'use strict';
// Real-browser QA of the teacher's speaking page (the essay page's header and buttons), Re-evaluate, the student preview and the guest email
// change, against the real backend in-process with an in-memory database. Synthetic people only. No network: any non-local fetch throws, the
// model reply is a fake, and emails are captured here, never sent.
//   node scripts/qa-speaking-teacher-page.cjs [outputDir]      (needs the backend next to this repo, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(__dirname, '../../backend');
const FRONT_PORT = 4415;
Object.assign(process.env, { JWT_SECRET: 'speaking-teacher-page-qa', NODE_ENV: 'test', AUDIO_STT_ENABLED: 'true', OPENROUTER_API_KEY: '',
  FRONTEND_URL: `http://localhost:${FRONT_PORT}`, GUEST_SUBMISSION_ENABLED: 'true', RECOVERY_TEACHER_SENDS_PER_HOUR: '200', UPLOAD_BASE_PATH: `uploads/speaking-teacher-page-qa-${process.pid}`,
  SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000', AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000',
  SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000' });
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};
// And below fetch: no socket may leave this machine, whatever library opens it.
const net = require('net');
const realConnect = net.Socket.prototype.connect;
let blockedSockets = 0;
net.Socket.prototype.connect = function connect(...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = first && typeof first === 'object' ? first.host : typeof args[1] === 'string' ? args[1] : undefined;
  if (host && !['127.0.0.1', 'localhost', '::1', '::'].includes(host)) { blockedSockets++; throw new Error('REAL_NETWORK_CALL_BLOCKED (socket)'); }
  return realConnect.apply(this, args);
};
globalThis.jest = { fn: impl => { const fn = (...args) => impl(...args); return fn; } };
setTimeout(() => { console.error('qa-speaking-teacher-page: watchdog (30 min), stopping'); process.exit(2); }, 30 * 60 * 1000).unref();

const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
// Captured before the app loads: every email function answers without sending.
const mailbox = [];
const email = need('src/services/email.service');
for (const name of Object.keys(email)) if (/^send/.test(name) && typeof email[name] === 'function') email[name] = async message => { mailbox.push({ name, ...message }); return { success: true }; };
// A real teacher upload starts these: the handwriting run is only counted, the photo check always passes (both have their own tests).
let analysesAsked = 0;
need('src/services/assessmentRecovery.service').scheduleSubmissionAnalysis = () => { analysesAsked++; };
need('src/services/imagePreflight.service').evaluateImage = async () => ({ ready: true, checks: [] });
process.env.OCR_SOURCE_MODE = 'legacy';
// This run makes more email changes than one teacher may (20 in 15 minutes; that limit has its own backend test): raised here only.
const limits = need('src/middlewares/rateLimit.middleware');
const realUserLimiter = limits.createUserRateLimiter;
limits.createUserRateLimiter = options => realUserLimiter(options.reason === 'guest_email_change' ? { ...options, limit: 100000 } : options);
const samples = need('tests/helpers/audioSamples');
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { seedSpeaking, person, rid } = need('tests/helpers/speakingFixtures');
const h = need('tests/helpers/speakingAssessmentFixtures');
const { seedAnnotationFixture } = need('tests/helpers/annotationFixture');
const { signTestJwt } = need('tests/helpers/auth');
const { TEXTS } = need('tests/fixtures/audio/speakingBenchmark.cjs');
const assessment = need('src/services/audio/speakingAssessment.service');
const access = need('src/services/guestAccess.service');
const User = need('src/models/user.model'), Assignment = need('src/models/assignment.model'), AudioRecording = need('src/models/AudioRecording');
const Submission = need('src/models/Submission'), CreditWallet = need('src/models/CreditWallet'), SubmissionEmailChange = need('src/models/SubmissionEmailChange');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/speaking-teacher-page-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const VIEWPORTS = [{ name: '1280', width: 1280, height: 900 }, { name: '900', width: 900, height: 1100 },
  { name: '390', width: 390, height: 844, hasTouch: true }, { name: '320', width: 320, height: 700, hasTouch: true }];
const OLD = 'dee.typo@example.com';
const REMARKING = 'Your teacher asked for this recording to be marked again. The new result will be back shortly.';
const report = { checks: 0, failures: [], consoleErrors: {}, failedCalls: {}, screenshots: 0 };
const check = (name, ok, detail = '') => { report.checks++; if (!ok) report.failures.push(`${name}${detail === '' ? '' : ` :: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); };
const count = (map, key) => { map[key] = (map[key] || 0) + 1; };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6FYQAAAAASUVORK5CYII=', 'base64');
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
  await connectInMemoryMongo(); await seedTestPlans();
  await Promise.all([AudioRecording.createIndexes(), SubmissionEmailChange.init()]);

  // ---- Data: one class; three recordings per width (newest first: a guest's, the student's, another guest's) ----
  const f = await seedSpeaking();
  await User.updateOne({ _id: f.student.user._id }, { $set: { displayName: 'Ana Lima' } });
  await h.personalCredits(f.teacher.user, 100);
  const mark = async (recording, reply) => assessment.runSpeakingAssessment(recording._id, { env: h.TEST_ENV, fetchImpl: h.fakeOpenRouter(reply) });
  const worlds = {};
  for (const viewport of VIEWPORTS) {
    const assignment = await Assignment.create({ title: `Describe your town (${viewport.name})`, writingType: 'speaking', resourceType: 'speaking', class: f.klass._id,
      teacher: f.teacher.user._id, deadline: new Date(Date.now() + 7 * 86400000), qrToken: rid(), allowGuestSubmission: true, instructions: 'Talk about your town.',
      speaking: { maxRecordingSeconds: 180, rubricRef: null } });
    const at = { ...f, assignment };
    const make = async (minutesAgo, guest) => {
      const made = await h.readyRecording(at, TEXTS.MEDIUM, { seconds: 48 });
      const own = access.issueToken();
      await Submission.collection.updateOne({ _id: made.submission._id }, { $set: { submittedAt: new Date(Date.now() - minutesAgo * 60000),
        ...(guest ? { submissionMode: 'guest', qrToken: assignment.qrToken, guest: { displayName: guest.name, normalizedEmail: guest.email, accessHash: own.accessHash, expiresAt: own.expiresAt } } : {}) },
      ...(guest ? { $unset: { student: 1 } } : {}) });
      await assessment.enqueueAssessment(made.recording._id);
      const outcome = await mark(made.recording, h.output({ level: 'Developing' }));
      if (outcome.status !== 'completed') throw new Error(`seed not marked: ${outcome.status}`);
      return { id: String(made.submission._id), recording: made.recording, token: own.token };
    };
    const last = await make(30, { name: 'Eli Guest', email: `eli.${viewport.name}@example.com` });
    const guest = await make(10, { name: 'Dee Guest', email: OLD });
    const student = await make(20, null);
    worlds[viewport.name] = { assignment, guest, student, last };
  }
  // One student account outside the class per upload correction below.
  const outsiders = {};
  for (const kind of ['essay', 'speaking']) for (const viewport of VIEWPORTS) outsiders[`${kind}-${viewport.name}`] = (await person('student', `outside-${kind}-${viewport.name}`)).user.email;
  const fixture = await seedAnnotationFixture({ uploadRoot });
  const essayTeacher = await User.findById(fixture.IDS.teacher).lean();
  const essayToken = signTestJwt({ id: essayTeacher._id, role: 'teacher', firebaseUid: essayTeacher.firebaseUid });

  // ---- Servers and browser ----
  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--font-render-hinting=none'] });

  async function openPage(viewport, url, token, selector) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: viewport.width, height: viewport.height, hasTouch: Boolean(viewport.hasTouch) });
    if (token) await page.evaluateOnNewDocument(jwt => { localStorage.setItem('backend_jwt', jwt); }, token);
    await page.setRequestInterception(true);
    page.on('request', req => {
      const target = new URL(req.url());
      if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
      return req.abort();
    });
    const posts = [];
    page.on('request', req => { if (!['GET', 'OPTIONS'].includes(req.method()) && req.url().includes('/api/')) posts.push(`${req.method()} ${new URL(req.url()).pathname}`); });
    page.on('response', res => { if (res.status() >= 400 && res.url().includes('/api/')) count(report.failedCalls, `${res.request().method()} ${new URL(res.url()).pathname.replace(/[a-f\d]{24}/g, ':id')} ${res.status()}`); });
    page.on('console', message => { if (message.type() === 'error') count(report.consoleErrors, message.text().replace(/[a-f\d]{24}/g, ':id').slice(0, 160)); });
    page.on('pageerror', error => count(report.consoleErrors, `pageerror: ${String(error.message).slice(0, 160)}`));
    await page.goto(`http://localhost:${FRONT_PORT}${url}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForSelector(selector, { timeout: 60000 });
    return { page, posts, close: () => context.close() };
  }
  const waitText = (page, selector, text) => page.waitForFunction((s, t) => [...document.querySelectorAll(s)].some(el => (el.textContent || '').includes(t)), { timeout: 30000 }, selector, text);
  const textOf = (page, selector) => page.$eval(selector, el => (el.textContent || '').replace(/\s+/g, ' ').trim()).catch(() => null);
  const shot = async (page, name) => { await page.screenshot({ path: path.join(out, `${name}.png`) }); report.screenshots++; };
  const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const clickText = (page, selector, text) => page.evaluate((s, t) => { const el = [...document.querySelectorAll(s)].find(b => b.textContent.trim() === t); if (!el) return false; el.click(); return true; }, selector, text);
  // The header's shape (styles that define the look), to compare the speaking page with the essay page.
  const look = page => page.evaluate(() => {
    const pick = (el, names) => el && Object.fromEntries(names.map(n => [n, getComputedStyle(el)[n]]));
    const q = s => document.querySelector(s);
    const button = label => [...document.querySelectorAll('.submission-page-actions button')].find(b => !b.closest('dialog') && b.textContent.trim() === label);
    const buttonStyle = ['backgroundColor', 'color', 'fontSize', 'fontWeight', 'borderTopLeftRadius', 'paddingTop', 'paddingLeft', 'minHeight'];
    return { title: q('.submission-page-header h1').textContent.trim(), titleStyle: pick(q('.submission-page-header h1'), ['fontSize', 'lineHeight', 'fontWeight', 'color']),
      header: pick(q('.submission-page-header'), ['display', 'flexDirection', 'justifyContent', 'alignItems', 'gap']),
      actions: pick(q('.submission-page-actions'), ['display', 'flexWrap', 'gap', 'justifyContent']),
      nav: pick(q('.submission-navigation'), ['display', 'flexDirection', 'flexWrap', 'backgroundColor', 'borderTopLeftRadius', 'paddingTop', 'paddingLeft', 'gap']),
      preview: pick(button('Student preview'), buttonStyle), recovery: pick(button('Send recovery link'), buttonStyle), viewAll: pick(button('View All Submission'), buttonStyle),
      back: pick(button('Back to class'), buttonStyle),
      order: [...document.querySelectorAll('.submission-page-actions button')].filter(b => !b.closest('dialog')).map(b => b.textContent.trim()) };
  });

  for (const viewport of VIEWPORTS) {
    const v = viewport.name, w = worlds[v];
    const url = id => `/teacher/my-classes/detail/speaking-submission/${id}?classId=${f.klass._id}`;

    // ---- 1. Parity with the essay page, for a guest (both pages at the same width) ----
    const essay = await openPage(viewport, `/teacher/my-classes/detail/student-submissions/guest?classId=${fixture.IDS.class}&assignmentId=${fixture.IDS.assignment}&submissionId=${fixture.IDS.guest}`,
      essayToken, 'app-guest-email-edit [data-email-edit]');
    await waitText(essay.page, '.submission-page-actions button', 'Send recovery link');
    await sleep(800);
    const essayLook = await look(essay.page);
    await shot(essay.page, `essay-guest-${v}`);
    check(`${v} essay: no horizontal overflow`, (await overflow(essay.page)) <= 0, await overflow(essay.page));

    const t = await openPage(viewport, url(w.guest.id), f.teacher.token, '[data-reevaluate]');
    const { page } = t;
    await waitText(page, '.submission-page-actions button', 'Send recovery link');
    await sleep(800);
    const speakingLook = await look(page);
    check(`${v} header and buttons look the same as on the essay page`, JSON.stringify(speakingLook) === JSON.stringify(essayLook), { speakingLook, essayLook });
    check(`${v} no horizontal overflow`, (await overflow(page)) <= 0, await overflow(page));
    const small = await page.evaluate(() => [...document.querySelectorAll('main button')].filter(b => !b.closest('dialog') && b.offsetParent && b.getBoundingClientRect().height < 40).map(b => `${b.textContent.trim()} ${Math.round(b.getBoundingClientRect().height)}px`));
    check(`${v} buttons are at least 40px high`, small.length === 0, small);
    await shot(page, `speaking-guest-${v}`);

    // ---- 1b. View All Submission: the assignment's recordings; choosing one opens it ----
    await clickText(page, '.submission-page-actions button', 'View All Submission');
    await page.waitForFunction(() => document.querySelectorAll('app-dialog-view-submissions .submission-action-button').length > 0, { timeout: 30000 });
    await sleep(500);
    const all = await page.evaluate(() => { const d = document.querySelector('app-dialog-view-submissions'), panel = d.closest('.bg-white').getBoundingClientRect();
      return { text: d.innerText.replace(/\s+/g, ' '), rows: d.querySelectorAll('.submission-action-button').length, fits: panel.left >= 0 && panel.right <= innerWidth && panel.bottom <= innerHeight + 1,
        inner: d.scrollWidth - d.clientWidth }; });
    check(`${v} View All: the three recordings of this assignment`, all.rows === 3 && ['Dee Guest', 'Ana Lima', 'Eli Guest'].every(n => all.text.includes(n)), all);
    check(`${v} View All: fits the screen, nothing cut off`, all.fits && all.inner <= 0, all);
    await shot(page, `view-all-${v}`);
    await page.evaluate(() => { const row = [...document.querySelectorAll('app-dialog-view-submissions .submission-action-button')].find(b => b.closest('.rounded-xl').innerText.includes('Ana Lima')); row.click(); });
    await waitText(page, '.submission-student-identity', 'Ana Lima');
    check(`${v} View All: choosing a recording opens it and closes the dialog`, page.url().includes(w.student.id) && !(await page.$('app-dialog-view-submissions')), page.url());
    await page.goBack(); await waitText(page, '.submission-student-identity', OLD);
    await page.waitForFunction(() => !document.querySelectorAll('.submission-navigation > button')[1].disabled, { timeout: 10000 });

    // ---- 1c. The preview of a guest's recording: the note about the guest page ----
    await page.click('[data-preview-open]');
    await page.waitForSelector('app-student-speaking-submission-page app-speaking-result-view', { timeout: 30000 });
    await sleep(500);
    const note = await page.evaluate(() => { const el = document.querySelector('[data-preview-guest-note]'); const r = el?.getBoundingClientRect(); return { text: el?.textContent.trim(), shown: Boolean(r && r.width && r.right <= innerWidth) }; });
    check(`${v} guest preview: the note is shown`, note.text === 'Guests see the same result on their guest page.' && note.shown, note);
    await shot(page, `preview-guest-note-${v}`);
    await page.click('[data-preview-close]');
    await page.waitForFunction(() => !document.querySelector('dialog.preview').open);

    // ---- 2. Previous / Next over this assignment, disabled at the ends ----
    const nav = () => page.evaluate(() => [...document.querySelectorAll('.submission-navigation > button')].map(b => b.disabled));
    check(`${v} first: Previous disabled, Next enabled`, JSON.stringify(await nav()) === '[true,false]', await nav());
    await clickText(page, '.submission-navigation > button', 'Next');
    await waitText(page, '.submission-student-identity', 'Ana Lima');
    check(`${v} Next opens the next recording's address`, page.url().includes(w.student.id), page.url());
    check(`${v} registered: no Edit email, no recovery link`, !(await page.$('app-guest-email-edit')) && !(await page.$('app-guest-recovery-link-action')));
    await clickText(page, '.submission-navigation > button', 'Next');
    await waitText(page, '.submission-student-identity', `eli.${v}@example.com`);
    await page.waitForFunction(() => document.querySelectorAll('.submission-navigation > button')[1].disabled, { timeout: 10000 });
    check(`${v} last: Previous enabled, Next disabled`, JSON.stringify(await nav()) === '[false,true]', await nav());
    await page.goBack(); await waitText(page, '.submission-student-identity', 'Ana Lima');
    check(`${v} browser Back returns to the recording before`, page.url().includes(w.student.id), page.url());

    // ---- 3. Student preview: the student's page, nothing to act with, Escape and focus ----
    const before = t.posts.length;
    await page.focus('[data-preview-open]'); await page.keyboard.press('Enter');
    await page.waitForSelector('app-student-speaking-submission-page app-speaking-result-view', { timeout: 30000 });
    await sleep(600);
    check(`${v} preview of a student: no guest note`, !(await page.$('[data-preview-guest-note]')));
    const previewButtons = await page.$$eval('app-student-speaking-submission-page button', list => list.map(b => b.textContent.trim()));
    check(`${v} preview: no student actions`, !previewButtons.some(b => /Upload|Replace|Retry|Back To Class|Start practice/i.test(b)), previewButtons);
    check(`${v} preview: no overflow`, (await page.$eval('.preview__body', el => el.scrollWidth - el.clientWidth)) <= 0);
    await shot(page, `preview-${v}`);
    for (let i = 0; i < 25; i++) await page.keyboard.press('Tab');
    check(`${v} preview: Tab stays inside`, await page.evaluate(() => Boolean(document.activeElement.closest('dialog.preview'))));
    await page.keyboard.press('Escape'); await sleep(200);
    check(`${v} preview: Escape closes, focus returns`, await page.evaluate(() => !document.querySelector('dialog.preview').open && document.activeElement.hasAttribute('data-preview-open')));
    check(`${v} preview: nothing written`, t.posts.length === before, t.posts.slice(before));

    // ---- 4. Re-evaluate, by keyboard, with the stubbed model ----
    const credits = async () => (await CreditWallet.findOne({ userId: f.teacher.user._id }).lean()).purchasedCredits;
    const creditsBefore = await credits();
    const scoreBefore = await textOf(page, 'app-speaking-result-view');
    await page.focus('[data-reevaluate]'); await page.keyboard.press('Enter');
    await page.waitForSelector('[data-reevaluate-confirm] dialog[open]');
    await sleep(300);
    check(`${v} re-evaluate: the cost is stated`, (await textOf(page, '[data-reevaluate-confirm] dialog'))?.includes('1 Assessment Credit'));
    await shot(page, `reevaluate-confirm-${v}`);
    await page.keyboard.press('Escape'); await sleep(200);
    check(`${v} re-evaluate: Escape cancels, focus returns`, await page.evaluate(() => document.activeElement.hasAttribute('data-reevaluate')) && !t.posts.some(p => p.endsWith('/reevaluate')));
    await page.keyboard.press('Enter'); await page.waitForSelector('[data-reevaluate-confirm] dialog[open] [data-confirm-ok]');
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-confirm-ok'), { timeout: 5000 });
    await page.keyboard.press('Enter');
    await waitText(page, '[data-recording-status]', 'Marking the recording again');
    check(`${v} re-evaluate: focus on the status`, await page.evaluate(() => document.activeElement.hasAttribute('data-recording-status')));
    check(`${v} re-evaluate: nothing charged yet`, (await credits()) === creditsBefore);
    const studentPage = await openPage(viewport, `/student/my-classes/detail/my-speaking/${w.assignment._id}?classId=${f.klass._id}`, f.student.token, 'app-student-speaking-submission-page');
    await waitText(studentPage.page, 'app-student-speaking-submission-page app-analysis-progress', REMARKING);
    await sleep(400);
    check(`${v} student page: the re-marking text, no result, no Replace`, !(await studentPage.page.$('app-speaking-result-view'))
      && !(await studentPage.page.$$eval('app-student-speaking-submission-page button', list => list.some(b => /Replace|Retry/.test(b.textContent)))));
    check(`${v} student page: no overflow`, (await overflow(studentPage.page)) <= 0);
    await shot(studentPage.page, `student-remarking-${v}`);
    const studentSees = await studentPage.page.evaluate(async (api, id, jwt) => (await (await fetch(`${api}/api/speaking/submissions/${id}/result`, { headers: { Authorization: `Bearer ${jwt}` } })).json()).data, `http://localhost:${FRONT_PORT}`, w.student.id, f.student.token);
    check(`${v} re-evaluate: the student's answer is "being marked again", no result`, studentSees?.state === 'assessing' && /marked again/.test(studentSees.message || '') && studentSees.result === null, studentSees?.state);
    const outcome = await mark(w.student.recording, h.output({ level: 'Excellent' }));
    check(`${v} re-evaluate: the new run completed`, outcome.status === 'completed', outcome);
    await waitText(page, '[data-recording-status]', 'This recording has been marked.');
    await studentPage.page.bringToFront();
    await studentPage.page.waitForSelector('app-speaking-result-view', { timeout: 30000 });
    check(`${v} student page: the new result appears by itself`, !(await textOf(studentPage.page, 'app-student-speaking-submission-page')).includes(REMARKING));
    await studentPage.close(); await page.bringToFront();
    await page.waitForSelector('[data-reevaluate]');
    check(`${v} re-evaluate: the new result replaced the old one`, (await textOf(page, 'app-speaking-result-view')) !== scoreBefore);
    check(`${v} re-evaluate: one credit`, (await credits()) === creditsBefore - 1, `${creditsBefore} -> ${await credits()}`);
    check(`${v} re-evaluate: one request`, t.posts.filter(p => p.endsWith('/reevaluate')).length === 1);

    // ---- 4b. The guest's own page while their recording is marked again ----
    await clickText(page, '.submission-navigation > button', 'Previous');
    await waitText(page, '.submission-student-identity', OLD);
    await page.waitForSelector('[data-reevaluate]');
    await page.click('[data-reevaluate]');
    await page.waitForSelector('[data-reevaluate-confirm] dialog[open] [data-confirm-ok]');
    await page.click('[data-reevaluate-confirm] [data-confirm-ok]');
    await waitText(page, '[data-recording-status]', 'Marking the recording again');
    const guestWaiting = await openPage(viewport, `/guest/speaking/${w.guest.id}#${w.guest.token}`, null, 'app-analysis-progress');
    await waitText(guestWaiting.page, 'app-analysis-progress', REMARKING);
    await sleep(400);
    check(`${v} guest page: the re-marking text, no result`, !(await guestWaiting.page.$('app-speaking-result-view')));
    check(`${v} guest page: no overflow`, (await overflow(guestWaiting.page)) <= 0);
    await shot(guestWaiting.page, `guest-remarking-${v}`);
    check(`${v} guest: the new run completed`, (await mark(w.guest.recording, h.output({ level: 'Good' }))).status === 'completed');
    await guestWaiting.page.waitForSelector('app-speaking-result-view', { timeout: 30000 });
    check(`${v} guest page: the new result appears by itself`, !(await textOf(guestWaiting.page, 'main')).includes(REMARKING));
    await guestWaiting.close(); await page.bringToFront();
    await waitText(page, '[data-recording-status]', 'This recording has been marked.');

    // ---- 5. The guest's email: old link refused, new link opens, nothing to the old address ----
    await waitText(page, '.submission-student-identity', OLD);
    const guestStatus = token => localFetch(`${apiBase}/api/guest/speaking/submissions/${w.guest.id}`, { headers: { 'X-Guest-Token': token } }).then(r => r.status);
    check(`${v} email: the old link works before`, (await guestStatus(w.guest.token)) === 200);
    mailbox.length = 0;
    await page.focus('[data-email-edit]'); await page.keyboard.press('Enter');
    await page.waitForSelector('[data-email-input]');
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-email-input'), { timeout: 5000 });
    const form = await textOf(page, 'dialog.email-dialog');
    check(`${v} email: the current address is masked`, form.includes('d***@example.com') && !form.includes(OLD), form);
    check(`${v} email: Change email is off`, await page.$eval('[data-email-next]', b => b.disabled));
    check(`${v} email: the box is ticked`, await page.$eval('[data-email-send]', b => b.checked));
    const fresh = `dee.fixed.${v}@example.com`;
    await page.keyboard.type(fresh);
    await shot(page, `email-form-${v}`);
    const fits = await page.$eval('dialog.email-dialog', el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth && r.top >= 0 && r.bottom <= innerHeight; });
    check(`${v} email: the dialog fits the screen`, fits);
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-email-confirmation]');
    check(`${v} email: nothing sent before the confirmation`, !t.posts.some(p => p.startsWith('PATCH')) && mailbox.length === 0);
    await shot(page, `email-confirm-${v}`);
    await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
    check(`${v} email: Tab reaches "Yes, change it"`, await page.evaluate(() => document.activeElement.hasAttribute('data-email-confirm')));
    await page.keyboard.press('Enter');
    await waitText(page, '[data-email-notice]', 'A new link was sent to d***@example.com');
    check(`${v} email: the page shows the new address, focus is back`, (await textOf(page, '.submission-student-identity')).includes(fresh)
      && await page.evaluate(() => document.activeElement.hasAttribute('data-email-edit')));
    if (viewport.width < 768) {
      const left = await page.evaluate(() => ['.submission-student-identity > p:nth-of-type(2)', '[data-email-edit]', '[data-email-notice]'].map(q => {
        const range = document.createRange(); range.selectNodeContents(document.querySelector(q)); return Math.round(range.getBoundingClientRect().left); }));
      check(`${v} email: address, Edit email and notice share one left edge`, Math.max(...left) - Math.min(...left) <= 1, left);
    }
    check(`${v} email: no overflow with the notice`, (await overflow(page)) <= 0);
    await shot(page, `email-done-${v}`);
    check(`${v} email: the old link is refused`, (await guestStatus(w.guest.token)) === 404,   // the speaking guest routes answer every refused link with the same 404
      await guestStatus(w.guest.token));
    check(`${v} email: one email, to the new address only`, mailbox.length === 1 && mailbox[0].to === fresh, mailbox.map(m => m.name));
    const link = new URL(mailbox[0]?.link || 'http://localhost/');
    const guestPage = await openPage(viewport, `${link.pathname}${link.hash}`, null, 'app-speaking-result-view');
    check(`${v} email: the new link opens the guest's result`, Boolean(await guestPage.page.$('app-speaking-result-view')));
    await guestPage.close();
    check(`${v} email: the audit has no address`, !JSON.stringify(await SubmissionEmailChange.find({ submissionId: w.guest.id }).lean()).includes('@'));

    // ---- 6. The same control on the essay page ----
    await essay.page.focus('[data-email-edit]'); await essay.page.keyboard.press('Enter');
    await essay.page.waitForSelector('[data-email-input]');
    await essay.page.type('[data-email-input]', `essay.fixed.${v}@example.com`);
    await essay.page.keyboard.press('Enter');
    await essay.page.waitForSelector('[data-email-confirm]', { timeout: 8000 }).catch(async error => {
      await shot(essay.page, `essay-email-stuck-${v}`);
      report.failures.push(`${v} essay email: no confirmation :: ${JSON.stringify(await essay.page.evaluate(() => ({ dialog: document.querySelector('dialog.email-dialog')?.open,
        text: document.querySelector('dialog.email-dialog')?.innerText, value: document.querySelector('[data-email-input]')?.value, focus: document.activeElement?.outerHTML.slice(0, 200) })))}`);
      throw error;
    });
    await essay.page.click('[data-email-confirm]');
    await waitText(essay.page, '[data-email-notice]', 'Email address changed');
    check(`${v} essay email: the new address is shown`, (await textOf(essay.page, '.submission-student-identity')).includes(`essay.fixed.${v}@example.com`), await textOf(essay.page, '.submission-student-identity'));
    check(`${v} essay email: no overflow`, (await overflow(essay.page)) <= 0);
    await shot(essay.page, `essay-email-done-${v}`);
    await essay.close(); await t.close();

    // ---- 7. Work the teacher uploads for a student (the real upload routes), for each kind of address ----
    for (const kind of ['essay', 'speaking']) {
      const target = await Assignment.create({ title: `Uploads ${kind} ${v}`, writingType: kind, resourceType: kind, class: f.klass._id, teacher: f.teacher.user._id,
        deadline: new Date(Date.now() + 7 * 86400000), qrToken: rid(), instructions: 'Your answer.', ...(kind === 'speaking' ? { speaking: { maxRecordingSeconds: 180, rubricRef: null } } : {}) });
      for (const [label, address, expected] of [['no account', `sam.leee.${kind}.${v}@example.com`, 'guest'], ['class member', f.student.user.email, 'registered'],
        ['account outside the class', f.otherStudent.user.email, 'guest']]) {
        const form = new FormData();
        for (const [k, value] of Object.entries({ name: 'Sam Lee', email: address, requestKey: rid(), batchId: 'batch-qa-0001' })) form.append(k, value);
        if (kind === 'essay') form.append('files', new Blob([PNG], { type: 'image/png' }), 'page.png'); else form.append('audio', new Blob([samples.wav(8)], { type: 'audio/wav' }), 'answer.wav');
        const saved = await localFetch(`${apiBase}/api/${kind === 'essay' ? '' : 'speaking/'}assignments/${target._id}/teacher-uploads`, { method: 'POST', headers: { Authorization: `Bearer ${f.teacher.token}` }, body: form });
        const id = (await saved.json()).data?.item?.submissionId;
        const name = `${v} ${kind} upload, ${label}`;
        check(`${name}: saved`, saved.ok && Boolean(id), saved.status);
        if (!id) continue;
        check(`${name}: a ${expected} submission`, (await Submission.findById(id).lean()).submissionMode === expected);
        if (kind === 'essay') {
          // The stored image address is this test server's own: the page asks it without the sign-in (401 in the log). Signed in, it is served.
          const image = new URL((await Submission.findById(id).lean()).fileUrls[0], apiBase);
          const served = await localFetch(`${apiBase}${image.pathname}`, { headers: { Authorization: `Bearer ${f.teacher.token}` } });
          check(`${name}: the teacher can open the uploaded image`, served.status === 200, served.status);
        }
        const where = kind === 'speaking' ? url(id) : `/teacher/my-classes/detail/student-submissions/${expected === 'guest' ? 'guest' : f.student.user._id}?classId=${f.klass._id}&assignmentId=${target._id}&submissionId=${id}`;
        const up = await openPage(viewport, where, f.teacher.token, '.submission-navigation');
        if (expected === 'registered') {
          await up.page.waitForFunction(() => /ID:\s*[a-f\d]{24}/.test(document.querySelector('.submission-student-identity').innerText), { timeout: 30000 });
          check(`${name}: no Edit email`, !(await up.page.$('app-guest-email-edit')));
        } else {
          await waitText(up.page, '.submission-student-identity', address);
          await up.page.waitForSelector('[data-email-edit]', { timeout: 30000 });
          mailbox.length = 0;
          await up.page.focus('[data-email-edit]'); await up.page.keyboard.press('Enter');
          await up.page.waitForSelector('[data-email-input]');
          const right = `sam.lee.${kind}.${label.startsWith('no') ? 'a' : 'c'}.${v}@example.com`;
          await up.page.type('[data-email-input]', right); await up.page.keyboard.press('Enter');
          await up.page.waitForSelector('[data-email-confirm]'); await up.page.click('[data-email-confirm]');
          await waitText(up.page, '[data-email-notice]', 'A new link was sent');
          check(`${name}: Edit email corrects it, one email to the new address`, mailbox.length === 1 && mailbox[0].to === right && (await textOf(up.page, '.submission-student-identity')).includes(right));
          if (label.startsWith('no')) {
            // the student's real address: a class member's is refused with the true text; an account's outside the class is accepted
            const change = async to => {
              await up.page.focus('[data-email-edit]'); await up.page.keyboard.press('Enter');
              await up.page.waitForSelector('[data-email-input]');
              await up.page.type('[data-email-input]', to); await up.page.keyboard.press('Enter');
              await up.page.waitForSelector('[data-email-confirm]'); await up.page.click('[data-email-confirm]');
            };
            await change(f.student.user.email);
            await waitText(up.page, 'dialog.email-dialog [role=alert]', 'This address belongs to a student in this class. This work is saved as a guest submission, so it cannot be changed to their address.');
            check(`${name}: a class member's address is refused, nothing is sent`, mailbox.length === 1 && !(await textOf(up.page, 'dialog.email-dialog')).includes('sign in'));
            check(`${name}: the refusal fits the screen`, await up.page.$eval('dialog.email-dialog', el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth; }));
            await shot(up.page, `upload-${kind}-member-refused-${v}`);
            await up.page.click('[data-email-cancel]');
            mailbox.length = 0;
            const outsider = outsiders[`${kind}-${v}`];
            await change(outsider);
            await waitText(up.page, '[data-email-notice]', 'A new link was sent');
            const stored = await Submission.findById(id).select('+guest.normalizedEmail').lean();
            check(`${name}: an account outside the class is accepted; still a guest submission, one email`, mailbox.length === 1 && mailbox[0].to === outsider
              && stored.submissionMode === 'guest' && !stored.student && stored.guest.normalizedEmail === outsider, stored.submissionMode);
            const opened = await openPage(viewport, `${new URL(mailbox[0].link).pathname}${new URL(mailbox[0].link).hash}`, null, kind === 'speaking' ? 'app-analysis-progress' : 'app-root *');
            check(`${name}: its new link opens the work`, (await localFetch(`${apiBase}/api/guest/${kind === 'speaking' ? `speaking/submissions/${id}` : `submissions/${id}/presentation`}`,
              { headers: { 'X-Guest-Token': new URL(mailbox[0].link).hash.slice(1) } })).status === 200);
            await opened.close();
            await shot(up.page, `upload-${kind}-outside-accepted-${v}`);
          }
        }
        await up.close();
      }
    }
    console.log(`${v}: done, ${report.failures.length} failure(s) so far`);
  }

  check('teacher essay uploads asked for the (stubbed) analysis, once each', analysesAsked === VIEWPORTS.length * 3, analysesAsked);
  check('no connection left this machine', blockedSockets === 0, blockedSockets);
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await browser.close(); apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  fs.rmSync(uploadRoot, { recursive: true, force: true });
  process.exit(report.failures.length ? 1 : 0);
})().catch(error => { console.error(`qa-speaking-teacher-page failed: ${error?.stack || error}\n${JSON.stringify(report, null, 2)}`); process.exit(1); });
