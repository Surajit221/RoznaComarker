'use strict';
// Real-browser QA of the teacher's submission pages: the student's name between Previous and Next (essay and speaking), and on the essay page
// the status and buttons of "Submit Comment to Student" and "Submit Improved Writing to Student", with what the student and the guest then
// see. The real backend in-process with an in-memory database, synthetic people only. No network: any non-local fetch or socket throws,
// the improved writing model's reply is made here (the model's address is never contacted), the AI comment draft is answered in the browser.
//   node scripts/qa-teacher-submission-status.cjs [outputDir]                  (needs the backend next to this repo, and npm run build:prod)
//   node scripts/qa-teacher-submission-status.cjs pixels <buildDir> <outDir>   full-page screenshots of the essay page without the parts this
//                                                                              change is about; `qa-essay-header-pixels.cjs compare` compares
//                                                                              two builds (its header screenshots check the bar itself)
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(__dirname, '../../backend');
const FRONT_PORT = 4416;
const PIXELS = process.argv[2] === 'pixels';
Object.assign(process.env, { JWT_SECRET: 'submission-status-qa', NODE_ENV: 'test', OPENROUTER_API_KEY: 'test-key-never-sent', AUDIO_STT_ENABLED: 'true',
  FRONTEND_URL: `http://localhost:${FRONT_PORT}`, GUEST_SUBMISSION_ENABLED: 'true', IMPROVED_WRITING_MODEL_ENABLED: 'true', SIMILARITY_ENABLED: 'false',
  UPLOAD_BASE_PATH: `uploads/submission-status-qa-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000',
  AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000', SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000',
  WRITING_MODEL_RATE_LIMIT_MAX: '100000', WRITING_MODEL_AI_RATE_LIMIT_MAX: '100000' });
const IMPROVED = 'I go to the park every day. I ate an apple, but I did not like it. She goes home, and she is really tired after the long walk.';
const localFetch = globalThis.fetch;
let modelCalls = 0;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (host === 'openrouter.ai') {
    modelCalls++;
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ model: 'anthropic/claude-haiku-5.5',
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ modelAnswer: IMPROVED }) } }], usage: { prompt_tokens: 100, completion_tokens: 300 } }) };
  }
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};
const net = require('net');
const realConnect = net.Socket.prototype.connect;
let blockedSockets = 0;
net.Socket.prototype.connect = function connect(...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = first && typeof first === 'object' ? first.host : typeof args[1] === 'string' ? args[1] : undefined;
  if (host && !['127.0.0.1', 'localhost', '::1', '::'].includes(host)) { blockedSockets++; throw new Error('REAL_NETWORK_CALL_BLOCKED (socket)'); }
  return realConnect.apply(this, args);
};
globalThis.jest = { fn: impl => { const fn = (...args) => impl(...args); fn.bodies = []; return fn; }, mock: () => {} };
setTimeout(() => { console.error('qa-teacher-submission-status: watchdog (30 min), stopping'); process.exit(2); }, 30 * 60 * 1000).unref();

const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const email = need('src/services/email.service');
for (const name of Object.keys(email)) if (/^send/.test(name) && typeof email[name] === 'function') email[name] = async () => ({ success: true });
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { signTestJwt } = need('tests/helpers/auth');
const { seedAnnotationFixture } = need('tests/helpers/annotationFixture');
const User = need('src/models/user.model'), Submission = need('src/models/Submission'), SubmissionFeedback = need('src/models/SubmissionFeedback');
const Assignment = need('src/models/assignment.model'), SubmissionWritingModel = need('src/models/SubmissionWritingModel');

const out = path.resolve((PIXELS ? process.argv[4] : process.argv[2]) || path.join(__dirname, '../../output/teacher-submission-status-qa'));
const build = PIXELS ? path.resolve(process.argv[3]) : path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const VIEWPORTS = [{ name: '1280', width: 1280, height: 900 }, { name: '900', width: 900, height: 1100 },
  { name: '390', width: 390, height: 844, hasTouch: true }, { name: '320', width: 320, height: 700, hasTouch: true }];
const LONG = 'Maximiliana Featherstonehaugh de la Santisima Trinidad Montgomery Fitzgerald Cholmondeley Beauchamp';
const report = { checks: 0, failures: [], consoleErrors: {}, failedCalls: {}, screenshots: 0 };
const check = (name, ok, detail = '') => { report.checks++; if (!ok) report.failures.push(`${name}${detail === '' ? '' : ` :: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); };
const count = (map, key) => { map[key] = (map[key] || 0) + 1; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
  await connectInMemoryMongo(); await seedTestPlans();
  const fixture = await seedAnnotationFixture({ uploadRoot });
  const { IDS } = fixture;
  await Promise.all([SubmissionWritingModel.createIndexes(), need('src/models/CreditTransaction').createIndexes()]);
  const credit = need('src/services/credit.service');
  const { wallet } = await credit.getOrCreateWallet(fixture.teacher._id);
  await need('src/models/CreditWallet').updateOne({ _id: wallet._id }, { $set: { purchasedCredits: 50 } });
  const tokenOf = user => signTestJwt({ id: user._id, role: user.role, firebaseUid: user.firebaseUid });
  const teacherToken = tokenOf(fixture.teacher), studentToken = tokenOf(fixture.student);

  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--font-render-hinting=none'] });

  /** net: null, or 'drop' (the next save never arrives), 'lose' (it arrives, its answer does not), 'refuse' (429), 'noread' (drop, and no read works). */
  async function openPage(viewport, url, token, selector, audience) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    const state = { net: null, saves: [], aiDrafts: 0, leaks: [], dialogs: [], accept: true };
    await page.setViewport({ width: viewport.width, height: viewport.height, hasTouch: Boolean(viewport.hasTouch) });
    if (token) await page.evaluateOnNewDocument(jwt => { localStorage.setItem('backend_jwt', jwt); }, token);
    page.on('dialog', dialog => { state.dialogs.push(dialog.message()); (state.accept ? dialog.accept() : dialog.dismiss()).catch(() => {}); });
    await page.setRequestInterception(true);
    page.on('request', req => {
      const target = new URL(req.url()), method = req.method();
      const cors = { 'Access-Control-Allow-Origin': `http://localhost:${FRONT_PORT}`, 'Access-Control-Allow-Credentials': 'true' };
      const save = (method === 'PATCH' && target.pathname.endsWith('/teacher-comments')) || (method === 'PUT' && target.pathname.endsWith('/writing-model/teacher'));
      if (method === 'POST' && target.pathname.endsWith('/teacher-comments/ai-draft')) {
        state.aiDrafts++;
        return req.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ success: true, data: { comment: 'Stubbed AI comment.' } }) });
      }
      if (save) {
        state.saves.push(JSON.parse(req.postData()));
        if (state.net === 'drop' || state.net === 'noread') return req.abort('connectionreset');
        if (state.net === 'refuse') return req.respond({ status: 429, headers: cors, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'WRITING_MODEL_RATE_LIMITED', message: 'Too many saves' }) });
        if (state.net === 'lose') {
          const headers = { 'Content-Type': 'application/json', Authorization: req.headers().authorization };
          return localFetch(`${apiBase}${target.pathname}`, { method, headers, body: req.postData() }).then(() => req.abort('connectionreset'));
        }
      }
      if (state.net === 'noread' && method === 'GET' && (/\/api\/feedback\/[a-f\d]{24}$/.test(target.pathname) || target.pathname.endsWith('/writing-model/teacher'))) return req.abort('connectionreset');
      if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
      return req.abort();
    });
    page.on('response', async res => {
      if (!res.url().includes('/api/')) return;
      const line = `${audience} ${res.request().method()} ${new URL(res.url()).pathname.replace(/[a-f\d]{24}/g, ':id')} ${res.status()}`;
      if (res.status() >= 400) count(report.failedCalls, line);
      if (audience === 'teacher') return;
      const body = await res.text().catch(() => '');
      for (const field of ['teacherCommentStatus', 'teacherStudentName', 'typedName', 'teacherCommentsRevision', 'teacherCommentsRequests', 'teacherCommentsDraftNumber', 'secondDraftBlocked', 'releaseRule']) {
        if (body.includes(`"${field}"`)) state.leaks.push(`${line} ${field}`);
      }
    });
    page.on('console', message => { if (message.type() === 'error') count(report.consoleErrors, `${audience}: ${message.text().replace(/[a-f\d]{24}/g, ':id').slice(0, 170)}`); });
    page.on('pageerror', error => count(report.consoleErrors, `${audience} pageerror: ${String(error.message).slice(0, 170)}`));
    await page.goto(`http://localhost:${FRONT_PORT}${url}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForSelector(selector, { timeout: 60000 });
    return { page, state, close: () => context.close() };
  }
  const essayUrl = who => `/teacher/my-classes/detail/student-submissions/${who === 'guest' ? 'guest' : fixture.student._id}?classId=${IDS.class}&assignmentId=${IDS.assignment}&submissionId=${IDS[who]}`;
  const studentUrl = `/student/my-classes/detail/my-submissions/${IDS.assignment}?classId=${IDS.class}`;
  const guestUrl = `/guest/results/${IDS.guest}#${fixture.guestToken}`;

  // ---- Pixel mode: the essay page without the changed parts ----
  if (PIXELS) {
    const boxes = {};
    for (const who of ['registered', 'guest']) for (const viewport of [...VIEWPORTS, { name: '768', width: 768, height: 1024 }]) {
      const { page, close } = await openPage(viewport, essayUrl(who), teacherToken, '.teacher-comments-editor textarea', 'teacher');
      await sleep(3000);
      await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}'
        + 'app-writing-model-editor,.teacher-comments-editor{display:none!important}.submission-student-identity{visibility:hidden!important}'
        + (who === 'guest' ? '.submission-navigation{display:none!important}' : '') });
      await sleep(400);
      boxes[`${who}-${viewport.name}`] = await page.evaluate(() => ({ height: document.documentElement.scrollHeight, width: document.documentElement.scrollWidth }));
      await page.screenshot({ path: path.join(out, `page-${who}-${viewport.name}.png`), fullPage: true });
      await close();
    }
    fs.writeFileSync(path.join(out, 'boxes.json'), JSON.stringify(boxes, null, 2));
    console.log(`captured ${Object.keys(boxes).length} full pages into ${out}`);
    await browser.close(); apiServer.close(); site.close(); await disconnectInMemoryMongo();
    fs.rmSync(uploadRoot, { recursive: true, force: true });
    process.exit(0);
  }

  // ---- Helpers ----
  const C = '.teacher-comments-editor', W = '[data-writing-model-editor]';
  const text = (page, selector) => page.$eval(selector, el => (el.textContent || '').replace(/\s+/g, ' ').trim()).catch(() => null);
  const until = async (read, ok, ms = 15000) => { const end = Date.now() + ms; let value; do { value = await read(); if (ok(value)) return value; await sleep(100); } while (Date.now() < end); return value; };
  const says = async (name, page, selector, expected) => { const value = await until(() => text(page, selector), v => (v || '').includes(expected)); check(name, (value || '').includes(expected), { expected, value }); };
  const gone = async (name, page, selector) => check(name, await until(async () => !(await page.$(selector)), Boolean));
  const button = { comment: `${C} .teacher-comments-editor__actions button`, writing: '[data-wm-submit]' };
  const off = (page, selector) => page.$eval(selector, el => el.getAttribute('aria-disabled') === 'true');
  const isOff = async (name, page, selector, expected) => check(name, (await until(() => off(page, selector), v => v === expected)) === expected);
  const click = async (page, selector) => { await page.$eval(selector, el => el.scrollIntoView({ block: 'center' })); await page.click(selector); };
  const write = async (page, selector, value) => {
    await page.$eval(selector, el => { el.scrollIntoView({ block: 'center' }); el.focus(); el.select(); });
    await page.keyboard.press('Backspace');
    if (value) await page.keyboard.type(value);
  };
  const shot = async (page, name, selector) => {
    if (selector) await page.$eval(selector, el => el.scrollIntoView({ block: 'center' }));
    await sleep(350);
    await page.screenshot({ path: path.join(out, `${name}.png`) }); report.screenshots++;
  };
  const fits = async (name, page) => {
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(`${name}: no horizontal overflow`, wide <= 0, wide);
    const small = await page.evaluate(() => [...document.querySelectorAll('.teacher-comments-editor button, .wm button')].filter(b => !b.closest('dialog') && b.offsetParent
      && (b.getBoundingClientRect().height < 40 || b.scrollWidth > b.clientWidth + 1)).map(b => b.textContent.trim()));
    check(`${name}: buttons are at least 40px high and their labels fit`, !small.length, small);
  };
  const closeAlert = async (name, page, title) => {
    await says(name, page, '.swal2-popup:not(.swal2-toast) .swal2-title', title);
    await page.click('.swal2-popup:not(.swal2-toast) .swal2-confirm').catch(() => {});
    await page.waitForFunction(() => !document.querySelector('.swal2-popup:not(.swal2-toast)'), { timeout: 10000 }).catch(() => {});
  };
  const navigate = (page, label) => page.evaluate(t => [...document.querySelectorAll('.submission-navigation > button')].find(b => b.textContent.trim() === t)?.click(), label);
  const studentSees = async (viewport, who) => {
    const opened = await openPage(viewport, who === 'guest' ? guestUrl : studentUrl, who === 'guest' ? null : studentToken, 'textarea[readonly]', who);
    await sleep(2500);
    const seen = await opened.page.evaluate(() => ({ comment: [...document.querySelectorAll('textarea[readonly]')].map(t => t.value).filter(Boolean).join('|'),
      writing: document.querySelector('[data-writing-model-card] .wm-card__text')?.textContent.trim() ?? null,
      words: document.body.innerText }));
    check(`${viewport.name} ${who} page: none of the teacher's fields in any answer`, !opened.state.leaks.length, opened.state.leaks);
    check(`${viewport.name} ${who} page: none of the teacher's status words`, !/Submitted to student|Not submitted|Changes not submitted|Remove Comment from Student|Name not provided/.test(seen.words));
    return { ...seen, page: opened.page, close: opened.close };
  };
  const reset = async () => {
    await SubmissionWritingModel.deleteMany({});
    await User.updateOne({ _id: fixture.student._id }, { $set: { displayName: 'Ana Lima' } });
    await Submission.updateMany({ _id: { $in: [IDS.registered, IDS.guest] } }, { $set: { draftNumber: 1 }, $unset: { teacherUpload: 1 } });
    await Submission.updateOne({ _id: IDS.guest }, { $set: { 'guest.displayName': 'Gia Guest' } });
    await Assignment.updateOne({ _id: IDS.assignment }, { $set: { allowResubmission: true, allowGuestSubmission: true } });
    await SubmissionFeedback.collection.updateMany({}, { $set: { teacherComments: 'Teacher review complete.' },
      $unset: { teacherCommentsUpdatedAt: 1, teacherCommentsUpdatedBy: 1, teacherCommentsDraftNumber: 1, teacherCommentsRevision: 1, teacherCommentsRequests: 1 } });
  };

  // ---- Speaking names: one recording per case ----
  const { seedSpeaking } = need('tests/helpers/speakingFixtures');
  const speaking = await seedSpeaking();
  const { readyRecording } = need('tests/helpers/speakingAssessmentFixtures');
  const { TEXTS } = need('tests/fixtures/audio/speakingBenchmark.cjs');
  const recording = async () => (await readyRecording(speaking, TEXTS.MEDIUM, { seconds: 48 })).submission._id;
  const speakingGuest = await recording();
  await Submission.collection.updateOne({ _id: speakingGuest }, { $set: { submissionMode: 'guest', guest: { displayName: 'Gia Speaker', normalizedEmail: 'gia.speaker@example.com',
    accessHash: 'f'.repeat(64), expiresAt: new Date('2099-01-01T00:00:00Z') } }, $unset: { student: 1 } });
  const speakingRegistered = await recording();
  const speakingToken = tokenOf(speaking.teacher.user);

  for (const viewport of VIEWPORTS) {
    const v = viewport.name;
    await reset();

    // ---- 1. Names ----
    const rect = page => page.evaluate(() => { const line = document.querySelector('[data-student-name]'), bar = document.querySelector('.submission-navigation'), r = line.getBoundingClientRect(), b = bar.getBoundingClientRect();
      const bs = [...bar.querySelectorAll(':scope > button')].map(x => x.getBoundingClientRect());
      return { text: line.textContent.trim(), inside: r.left >= b.left - 1 && r.right <= b.right + 1 && line.scrollWidth <= line.clientWidth + 1,
        apart: bs.every(x => x.right <= r.left + 1 || x.left >= r.right - 1 || x.bottom <= r.top + 1 || x.top >= r.bottom - 1),
        identity: document.querySelector('.submission-student-identity').innerText.replace(/\s+/g, ' ').trim(), page: document.documentElement.scrollWidth - document.documentElement.clientWidth }; });
    const nameCase = async (name, url, token, expected, extra = () => true) => {
      const t = await openPage(viewport, url, token, '[data-student-name]', 'teacher');
      await until(() => text(t.page, '[data-student-name]'), value => Boolean(value));
      const r = await rect(t.page);
      check(`${v} name, ${name}`, r.text === expected && r.inside && r.apart && r.page <= 0 && extra(r), r);
      await shot(t.page, `name-${name.replace(/\W+/g, '-')}-${v}`, '.submission-navigation');
      await t.close();
    };
    await nameCase('essay registered', essayUrl('registered'), teacherToken, 'Ana Lima', r => !r.identity.includes('@'));
    await nameCase('essay guest', essayUrl('guest'), teacherToken, 'Gia Guest', r => r.identity.includes('guest.student@example.com'));
    await User.updateOne({ _id: fixture.student._id }, { $set: { displayName: LONG } });
    await nameCase('essay long', essayUrl('registered'), teacherToken, LONG);
    await User.updateOne({ _id: fixture.student._id }, { $set: { displayName: 'student@example.com' } });
    await nameCase('essay missing', essayUrl('registered'), teacherToken, 'Name not provided', r => r.identity.includes('student@example.com'));
    await Submission.collection.updateOne({ _id: IDS.guest }, { $set: { teacherUpload: { uploadedBy: fixture.teacher._id, typedName: 'Typed By Teacher' } } });
    await nameCase('essay teacher upload', essayUrl('guest'), teacherToken, 'Typed By Teacher');
    await reset();
    const speakingUrl = id => `/teacher/my-classes/detail/speaking-submission/${id}?classId=${speaking.klass._id}`;
    for (const [name, stored, expected] of [['speaking registered', 'Ana Lima', 'Ana Lima'], ['speaking long', LONG, LONG], ['speaking missing', '', 'Name not provided']]) {
      await User.collection.updateOne({ _id: speaking.student.user._id }, { $set: { displayName: stored } });
      await nameCase(name, speakingUrl(speakingRegistered), speakingToken, expected, r => r.identity.includes('@') === (expected === 'Name not provided'));
    }
    await Submission.collection.updateOne({ _id: speakingGuest }, { $unset: { teacherUpload: 1 } });
    await nameCase('speaking guest', speakingUrl(speakingGuest), speakingToken, 'Gia Speaker', r => r.identity.includes('gia.speaker@example.com'));
    await Submission.collection.updateOne({ _id: speakingGuest }, { $set: { teacherUpload: { uploadedBy: speaking.teacher.user._id, typedName: 'Typed For Speaking' } } });
    await nameCase('speaking teacher upload', speakingUrl(speakingGuest), speakingToken, 'Typed For Speaking');

    // ---- 2. The comment ----
    const t = await openPage(viewport, essayUrl('registered'), teacherToken, `${C} [data-submit-state]`, 'teacher');
    const { page, state } = t;
    const box = `${C} textarea`;
    await says(`${v} comment: an old one without a date`, page, `${C} [data-submit-state]`, 'Available to student. Submission date not recorded.');
    await isOff(`${v} comment: an old one can be submitted unchanged`, page, button.comment, false);
    await shot(page, `comment-undated-${v}`, C);
    await click(page, button.comment);
    await says(`${v} comment: submitted with its date and draft`, page, `${C} [data-submit-state]`, 'for draft 1');
    check(`${v} comment: revision 0 and a request id were sent`, state.saves.length === 1 && state.saves[0].revision === 0 && /^[\w.:-]{1,64}$/.test(state.saves[0].requestId), state.saves.map(s => Object.keys(s)));
    await isOff(`${v} comment: disabled after submitting`, page, button.comment, true);
    await fits(`${v} comment submitted`, page);
    await shot(page, `comment-submitted-${v}`, C);

    // Keyboard: the disabled button has focus, its reason is linked, Enter does nothing.
    await page.focus(box); await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => { const b = document.activeElement; return { label: b.textContent.trim(), reason: document.getElementById(b.getAttribute('aria-describedby'))?.textContent.trim(),
      outline: getComputedStyle(b).outlineStyle }; });
    check(`${v} comment: Tab reaches the disabled button and its reason`, focused.label === 'Submit Comment to Student' && /already submitted/.test(focused.reason || '') && focused.outline !== 'none', focused);
    await page.keyboard.press('Enter'); await sleep(300);
    check(`${v} comment: Enter on it does nothing`, state.saves.length === 1);
    const live = await page.$eval(`${C} [data-submit-status]`, el => [el.getAttribute('role'), el.getAttribute('aria-live')].join());
    check(`${v} comment: the status is announced politely`, live === 'status,polite', live);

    const firstDate = await text(page, `${C} [data-submit-state]`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    check(`${v} comment: the same status after a reload`, (await until(() => text(page, `${C} [data-submit-state]`), x => x === firstDate)) === firstDate);
    await write(page, box, 'Edited comment.');
    await says(`${v} comment: edited`, page, `${C} [data-submit-pending]`, 'Changes not submitted yet');
    await isOff(`${v} comment: edited, enabled`, page, button.comment, false);
    await shot(page, `comment-edited-${v}`, C);
    await write(page, box, 'Teacher review complete.');
    await isOff(`${v} comment: changed back, disabled`, page, button.comment, true);
    await write(page, box, '');
    await says(`${v} comment: emptied, points to Remove`, page, `${C} [data-submit-reason]`, 'Remove Comment from Student');
    await shot(page, `comment-emptied-${v}`, C);

    // AI draft (asks before replacing nothing: the box is empty), then Next: the question, and no carry-over.
    await click(page, `${C} .teacher-comment-ai-draft`);
    check(`${v} comment: the AI draft is in the box`, (await until(() => page.$eval(box, el => el.value), x => x === 'Stubbed AI comment.')) === 'Stubbed AI comment.', await page.$eval(box, el => el.value));
    await isOff(`${v} comment: an AI draft can be submitted`, page, button.comment, false);
    state.accept = false;
    const before = await text(page, '[data-student-name]');
    const back = await page.evaluate(() => { const [prev, next] = document.querySelectorAll('.submission-navigation > button'); return next.disabled ? [prev.textContent.trim(), next.textContent.trim()] : [next.textContent.trim(), prev.textContent.trim()]; });
    await navigate(page, back[0]); await sleep(700);
    check(`${v} comment: leaving asks, Cancel stays with the text`, state.dialogs.length === 1 && /comment/.test(state.dialogs[0]) && (await text(page, '[data-student-name]')) === before
      && (await page.$eval(box, el => el.value)) === 'Stubbed AI comment.', state.dialogs);
    state.accept = true;
    await navigate(page, back[0]);
    await says(`${v} comment: the guest is open`, page, '[data-student-name]', 'Gia Guest');
    await says(`${v} comment: the guest has their own status`, page, `${C} [data-submit-state]`, 'Available to student.');
    await gone(`${v} comment: nothing unsaved for the guest`, page, `${C} [data-submit-pending]`);

    // The guest's comment: a double click saves once; the guest sees it.
    const savesBefore = state.saves.length;
    await write(page, box, 'For the guest.');
    await isOff(`${v} guest comment: enabled`, page, button.comment, false);
    await page.$eval(button.comment, el => { el.click(); el.click(); });
    await says(`${v} guest comment: submitted`, page, `${C} [data-submit-state]`, 'Submitted to student on');
    check(`${v} guest comment: a double click saves once`, state.saves.length === savesBefore + 1, state.saves.length - savesBefore);
    await navigate(page, back[1]);
    await says(`${v} comment: back to the student`, page, '[data-student-name]', 'Ana Lima');
    check(`${v} comment: the student's own status again`, (await until(() => text(page, `${C} [data-submit-state]`), x => x === firstDate)) === firstDate);
    check(`${v} comment: the student's own text again`, (await until(() => page.$eval(box, el => el.value), x => x === 'Teacher review complete.')) === 'Teacher review complete.');

    // Failures: refused, never arrived, answer lost, nothing can be read.
    await write(page, box, 'Second version.');
    state.net = 'refuse'; await click(page, button.comment);
    await closeAlert(`${v} comment refused: the error`, page, 'Failed to save feedback');
    check(`${v} comment refused: no new status, the text stays`, (await text(page, `${C} [data-submit-state]`)) === firstDate && (await page.$eval(box, el => el.value)) === 'Second version.');
    state.net = 'drop'; await click(page, button.comment);
    await closeAlert(`${v} comment never arrived: says so`, page, 'We couldn\'t confirm this');
    check(`${v} comment never arrived: no new status`, (await text(page, `${C} [data-submit-state]`)) === firstDate);
    state.net = 'noread'; await click(page, button.comment);
    await closeAlert(`${v} comment, server not reachable: says so`, page, 'We couldn\'t confirm this');
    await says(`${v} comment, server not reachable: not confirmed`, page, `${C} [data-submit-pending]`, 'We couldn\'t confirm your last change');
    await shot(page, `comment-unconfirmed-${v}`, C);
    state.net = 'lose'; await click(page, button.comment);
    check(`${v} comment, answer lost: the check finds it`, (await until(() => text(page, `${C} [data-submit-state]`), x => x !== firstDate && /^✓ Submitted to student on/.test(x || ''))) !== firstDate);
    await gone(`${v} comment, answer lost: nothing left to submit`, page, `${C} [data-submit-pending]`);
    const tries = state.saves.slice(-4);
    check(`${v} comment: all four tries were the same request`, new Set(tries.map(s => s.requestId)).size === 1 && new Set(tries.map(s => s.revision)).size === 1, tries.map(s => s.revision));
    check(`${v} comment: saved once`, (await SubmissionFeedback.findOne({ submissionId: IDS.registered }).select('+teacherCommentsRevision').lean()).teacherCommentsRevision === 2);
    state.net = null;

    // Two tabs.
    const other = await openPage(viewport, essayUrl('registered'), teacherToken, `${C} [data-submit-state]`, 'teacher');
    await says(`${v} other tab: submitted`, other.page, `${C} [data-submit-state]`, 'Submitted to student on');
    await page.bringToFront(); await write(page, box, 'From the first tab.');
    await other.page.bringToFront(); await write(other.page, box, 'From the other tab.'); await click(other.page, button.comment);
    await gone(`${v} other tab: saved`, other.page, `${C} [data-submit-pending]`);
    await page.bringToFront(); await click(page, button.comment);
    await closeAlert(`${v} two tabs: the conflict is said`, page, 'The comment has changed');
    check(`${v} two tabs: the typed text stays and the other comment is kept`, (await page.$eval(box, el => el.value)) === 'From the first tab.'
      && (await SubmissionFeedback.findOne({ submissionId: IDS.registered }).lean()).teacherComments === 'From the other tab.');
    await says(`${v} two tabs: still to submit`, page, `${C} [data-submit-pending]`, 'Changes not submitted yet');
    await click(page, button.comment);
    await gone(`${v} two tabs: submitting again works`, page, `${C} [data-submit-pending]`);
    await other.close(); await page.bringToFront();
    let seen = await studentSees(viewport, 'registered');
    check(`${v} student: sees the submitted comment`, seen.comment === 'From the first tab.', seen.comment);
    await seen.close();
    seen = await studentSees(viewport, 'guest');
    check(`${v} guest: sees their own comment, not the student's`, seen.comment === 'For the guest.', seen.comment);
    await seen.close();

    // Remove, by keyboard.
    await page.bringToFront();
    await page.waitForFunction(() => !document.querySelector('.swal2-toast'), { timeout: 15000 }).catch(() => {});
    await page.focus('[data-comment-remove]'); await page.keyboard.press('Enter');
    await page.waitForSelector(`${C} dialog[open]`);
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-confirm-cancel'), { timeout: 5000 }).catch(() => {});
    check(`${v} remove: the question starts on Cancel`, await page.evaluate(() => document.activeElement.hasAttribute('data-confirm-cancel')));
    await shot(page, `remove-question-${v}`);
    await page.keyboard.press('Escape'); await sleep(300);
    check(`${v} remove: Escape changes nothing, the focus returns`, await page.evaluate(() => document.activeElement.hasAttribute('data-comment-remove'))
      && (await SubmissionFeedback.findOne({ submissionId: IDS.registered }).lean()).teacherComments === 'From the first tab.');
    await page.keyboard.press('Enter'); await page.waitForSelector(`${C} dialog[open] [data-confirm-ok]`);
    await page.focus(`${C} [data-confirm-ok]`); await page.keyboard.press('Enter');
    await says(`${v} remove: last saved empty`, page, `${C} [data-submit-state]`, 'Last saved empty on');
    await gone(`${v} remove: the button is gone`, page, '[data-comment-remove]');
    check(`${v} remove: the focus is in the empty box`, await until(() => page.evaluate(s => document.activeElement === document.querySelector(s) && document.activeElement.value === '', box), Boolean, 5000));
    await shot(page, `comment-removed-${v}`, C);
    seen = await studentSees(viewport, 'registered');
    check(`${v} student: the removed comment is gone`, seen.comment === '', seen.comment);
    await seen.close();
    await t.close();

    // A comment the student's page does not show: marking failed and the teacher did not change the result.
    const originalS = await Submission.findById(IDS.registered).select('evaluationStatus').lean();
    const originalF = await SubmissionFeedback.findOne({ submissionId: IDS.registered }).lean();
    await SubmissionFeedback.collection.updateOne({ _id: originalF._id }, { $set: { teacherComments: 'Hidden while failed.', teacherCommentsUpdatedAt: new Date(), overriddenByTeacher: false, evaluationStatus: 'failed' } });
    await Submission.collection.updateOne({ _id: IDS.registered }, { $set: { evaluationStatus: 'failed' } });
    const failed = await openPage(viewport, essayUrl('registered'), teacherToken, `${C} [data-submit-state]`, 'teacher');
    await says(`${v} failed marking: submitted, but not shown yet`, failed.page, `${C} [data-submit-state]`, 'The student\'s page is not showing it yet.');
    await shot(failed.page, `comment-not-shown-${v}`, C);
    await failed.close();
    const hiddenPage = await openPage(viewport, studentUrl, studentToken, 'main', 'registered');
    await sleep(2500);
    check(`${v} failed marking: the student's page really does not show it`, !(await hiddenPage.page.evaluate(() => [...document.querySelectorAll('textarea')].some(x => x.value.includes('Hidden while failed')) || document.body.innerText.includes('Hidden while failed'))));
    await hiddenPage.close();
    await SubmissionFeedback.collection.updateOne({ _id: originalF._id }, { $set: { overriddenByTeacher: originalF.overriddenByTeacher, evaluationStatus: originalF.evaluationStatus } });
    await Submission.collection.updateOne({ _id: IDS.registered }, { $set: { evaluationStatus: originalS.evaluationStatus } });

    // ---- 3. Improved writing ----
    const w = await openPage(viewport, essayUrl('registered'), teacherToken, `${W} [data-submit-state]`, 'teacher');
    const wp = w.page, area = '#wm-text', line = `${W} [data-submit-state]`, pending = `${W} [data-submit-pending]`;
    const rule = async value => { await wp.$eval('#wm-rule', el => el.scrollIntoView({ block: 'center' })); await wp.select('#wm-rule', value); };
    await says(`${v} writing: nothing yet`, wp, line, 'Not submitted');
    await isOff(`${v} writing: nothing yet, disabled`, wp, button.writing, true);
    await wp.focus('[data-wm-save-draft]'); await wp.keyboard.press('Tab');
    const wf = await wp.evaluate(() => ({ is: document.activeElement.hasAttribute('data-wm-submit'), reason: document.getElementById(document.activeElement.getAttribute('aria-describedby'))?.textContent.trim() }));
    check(`${v} writing: Tab reaches the disabled button and its reason`, wf.is && /Write or generate/.test(wf.reason || ''), wf);
    await shot(wp, `writing-empty-${v}`, button.writing);
    const callsBefore = modelCalls;
    await click(wp, '[data-wm-generate]'); await wp.waitForSelector(`${W} dialog[open] [data-confirm-ok]`); await click(wp, `${W} [data-confirm-ok]`);
    check(`${v} writing: the (stubbed) AI draft is in the box`, (await until(() => wp.$eval(area, el => el.value), x => x === IMPROVED, 30000)) === IMPROVED && modelCalls === callsBefore + 1, modelCalls - callsBefore);
    await says(`${v} writing: a draft is not submitted`, wp, line, 'Not submitted');
    await isOff(`${v} writing: a generated draft can be submitted`, wp, button.writing, false);
    seen = await studentSees(viewport, 'registered');
    check(`${v} student: does not see the draft`, seen.writing === null, seen.writing);
    await seen.close(); await wp.bringToFront();
    await wp.$eval(button.writing, el => { el.click(); el.click(); });
    await says(`${v} writing: submitted and visible`, wp, line, 'The student can see it now.');
    check(`${v} writing: a double click submits once`, w.state.saves.length === 1, w.state.saves.length);
    await isOff(`${v} writing: disabled after submitting`, wp, button.writing, true);
    await fits(`${v} writing submitted`, wp);
    await shot(wp, `writing-submitted-${v}`, button.writing);
    seen = await studentSees(viewport, 'registered');
    check(`${v} student: sees the submitted writing`, seen.writing === IMPROVED, seen.writing);
    await shot(seen.page, `student-writing-${v}`, '[data-writing-model-card]');
    await seen.close();
    seen = await studentSees(viewport, 'guest');
    check(`${v} guest: does not see the student's writing`, seen.writing === null, seen.writing);
    await seen.close(); await wp.bringToFront();

    const wDate = await text(wp, line);
    await write(wp, area, 'A newer version.'); await click(wp, '[data-wm-save-draft]');
    await says(`${v} writing: the saved draft is hidden`, wp, '[data-wm-notice]', 'Saved as a draft');
    await wp.reload({ waitUntil: 'domcontentloaded' });
    await says(`${v} writing: after a reload, changes are not submitted`, wp, pending, 'Changes not submitted yet. The student still sees the version submitted on');
    check(`${v} writing: after a reload, the same status`, (await text(wp, line)) === wDate);
    await shot(wp, `writing-changed-${v}`, button.writing);
    await write(wp, area, '');
    await says(`${v} writing: emptying does not take it back`, wp, `${W} [data-submit-reason]`, 'does not take back');
    await write(wp, area, IMPROVED);
    await isOff(`${v} writing: changed back, disabled`, wp, button.writing, true);
    await rule('afterRevision');
    await says(`${v} writing: only the option changed`, wp, pending, 'Release option not submitted yet');
    await says(`${v} writing: warns that it will be hidden`, wp, `${W} [data-submit-warning]`, 'hides the writing this student can see now');
    await shot(wp, `writing-option-${v}`, button.writing);
    await click(wp, button.writing);
    await says(`${v} writing: approved and hidden`, wp, line, 'Hidden until the student\'s second draft.');
    await shot(wp, `writing-waiting-${v}`, button.writing);
    seen = await studentSees(viewport, 'registered');
    check(`${v} student: no longer sees it`, seen.writing === null, seen.writing);
    await seen.close();
    await Assignment.updateOne({ _id: IDS.assignment }, { $set: { allowResubmission: false } });
    await wp.bringToFront(); await wp.reload({ waitUntil: 'domcontentloaded' });
    await says(`${v} writing: warns when no second draft is possible`, wp, `${W} [data-submit-warning]`, 'this assignment does not allow another draft');
    await fits(`${v} writing with a warning`, wp);
    await shot(wp, `writing-blocked-${v}`, button.writing);
    await Assignment.updateOne({ _id: IDS.assignment }, { $set: { allowResubmission: true } });
    await Submission.updateOne({ _id: IDS.registered }, { $set: { draftNumber: 2 } });
    await wp.reload({ waitUntil: 'domcontentloaded' });
    await says(`${v} writing: second draft, approved and visible`, wp, line, 'The student can see it now.');
    check(`${v} writing: second draft says "Approved on"`, /^✓ Approved on/.test(await text(wp, line)), await text(wp, line));
    seen = await studentSees(viewport, 'registered');
    check(`${v} student: sees it on the second draft`, seen.writing === IMPROVED, seen.writing);
    await seen.close(); await wp.bringToFront();

    // Failures and the lost answer.
    const approved = await text(wp, line);
    await write(wp, area, 'Third version.');
    const from = w.state.saves.length;
    w.state.net = 'drop'; await click(wp, button.writing);
    await says(`${v} writing never arrived: says so`, wp, `${W} [data-wm-error]`, 'We couldn\'t confirm this');
    check(`${v} writing never arrived: the error has the focus, no new status, the text stays`, await wp.evaluate(() => document.activeElement.hasAttribute('data-wm-error'))
      && (await text(wp, line)) === approved && (await wp.$eval(area, el => el.value)) === 'Third version.');
    w.state.net = 'noread'; await click(wp, button.writing);
    await says(`${v} writing, server not reachable: not confirmed`, wp, pending, 'We couldn\'t confirm your last change');
    await shot(wp, `writing-unconfirmed-${v}`, button.writing);
    w.state.net = 'lose'; await click(wp, button.writing);
    await gone(`${v} writing, answer lost: the check finds it`, wp, pending);
    check(`${v} writing: all tries were the same request`, new Set(w.state.saves.slice(from).map(s => s.requestId)).size === 1 && w.state.saves.length === from + 3, w.state.saves.length - from);
    check(`${v} writing: the new text is submitted`, (await SubmissionWritingModel.findOne({ submission: IDS.registered }).lean() || await SubmissionWritingModel.findOne({}).lean())?.published?.text === 'Third version.');
    w.state.net = null;
    await navigate(wp, back[0]);
    await says(`${v} writing: the guest is open`, wp, '[data-student-name]', 'Gia Guest');
    await says(`${v} writing: the guest has their own status`, wp, line, 'Not submitted');
    check(`${v} writing: the guest's box is empty`, (await wp.$eval(area, el => el.value)) === '');
    await write(wp, area, 'Writing for the guest.'); await click(wp, button.writing);
    await says(`${v} writing: submitted to the guest`, wp, line, 'The student can see it now.');
    seen = await studentSees(viewport, 'guest');
    check(`${v} guest: sees their own writing`, seen.writing === 'Writing for the guest.', seen.writing);
    await seen.close();
    await w.close();

    // ---- 4. Loading fails ----
    const broken = await browser.createBrowserContext();
    const bp = await broken.newPage();
    await bp.setViewport({ width: viewport.width, height: viewport.height });
    await bp.evaluateOnNewDocument(jwt => { localStorage.setItem('backend_jwt', jwt); }, teacherToken);
    await bp.setRequestInterception(true);
    bp.on('request', req => {
      const target = new URL(req.url());
      if (req.method() === 'GET' && (/\/api\/feedback\/[a-f\d]{24}$/.test(target.pathname) || target.pathname.endsWith('/writing-model/teacher'))) return req.abort('connectionreset');
      if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      return req.abort();
    });
    await bp.goto(`http://localhost:${FRONT_PORT}${essayUrl('registered')}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await bp.waitForSelector(`${C} [data-submit-state]`, { timeout: 60000 });
    await says(`${v} failed load: the comment status is unavailable`, bp, `${C} [data-submit-state]`, 'Status unavailable');
    await says(`${v} failed load: the writing status is unavailable`, bp, 'app-writing-model-editor [data-submit-state]', 'Status unavailable');
    check(`${v} failed load: never "Not submitted"`, !(await bp.evaluate(() => document.body.innerText.includes('Not submitted'))));
    await isOff(`${v} failed load: Submit is off`, bp, button.comment, true);
    await shot(bp, `failed-load-${v}`, C);
    await broken.close();
    console.log(`${v}: done, ${report.failures.length} failure(s) so far`);
  }

  check('no connection left this machine', blockedSockets === 0, blockedSockets);
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await browser.close(); apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  fs.rmSync(uploadRoot, { recursive: true, force: true });
  process.exit(report.failures.length ? 1 : 0);
})().catch(error => { console.error(`qa-teacher-submission-status failed: ${error?.stack || error}\n${JSON.stringify(report, null, 2)}`); process.exit(1); });
