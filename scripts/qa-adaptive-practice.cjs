'use strict';
// Real-browser QA of adaptive practice after a failure, against the real backend code in-process with an in-memory database (like the
// other qa-*.cjs). The AI provider is a stub that answers as Gemini did in production: HTTP 400 "too many states" for a schema with length
// or count limits. Any other non-local call throws. Synthetic people and made-up text only.
//   Student page: created (the press that failed in production), failed, stale assessment, stuck (polling stops), stuck for an hour.
//   Teacher panel: failed, failed then re-assessed, stale assessment.   At 360 and 1280.
//   node scripts/qa-adaptive-practice.cjs [outputDir]   (needs the backend next to this repo, or QA_BACKEND, and npm run build:prod, or QA_BUILD)
//   QA_BEFORE=1 only takes the pictures (for a build and backend without the fix); nothing is asserted.
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(process.env.QA_BACKEND || path.join(__dirname, '../../backend'));
const BEFORE = process.env.QA_BEFORE === '1';
const FRONT_PORT = 4421;
for (const key of Object.keys(process.env)) if (/^(AI_|ASSESSMENT_|ADAPTIVE_|GEMINI|OPENROUTER)/.test(key)) delete process.env[key];
Object.assign(process.env, { JWT_SECRET: 'adaptive-practice-qa', NODE_ENV: 'test', FRONTEND_URL: `http://localhost:${FRONT_PORT}`, OPENROUTER_API_KEY: 'stub-key',
  UPLOAD_BASE_PATH: `uploads/adaptive-practice-qa-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000', AI_USER_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000',
  AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000', COARSE_IP_RATE_LIMIT_MAX: '1000000' });
globalThis.jest = { fn: impl => { const fn = (...args) => impl(...args); return fn; }, mock: () => {} };

let providerDown = false, providerCalls = 0;
const question = type => ({ questionType: type, task: type === 'fill_blank' ? 'The team ___ ready.' : type === 'mcq' ? 'Choose the correct sentence.' : 'Write the sentence again with the correct verb.',
  tip: 'Match the verb with the subject.', checklist: ['The verb matches the subject.', 'The sentence is complete.'], modelAnswer: 'The team is ready.', explanation: '',
  options: type === 'mcq' ? [{ id: 'A', text: 'The team are ready.' }, { id: 'B', text: 'The team is ready.' }] : [], correctOptionId: type === 'mcq' ? 'B' : '',
  acceptedAnswers: type === 'fill_blank' ? ['is'] : [], caseSensitive: false });
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (['127.0.0.1', 'localhost'].includes(host)) return localFetch(url, init);
  if (host !== 'openrouter.ai') throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  providerCalls += 1;
  const body = JSON.parse(init.body), schema = JSON.stringify(body.response_format?.json_schema?.schema || {});
  if (providerDown) return new Response(JSON.stringify({ error: { code: 503, message: 'stub' } }), { status: 503 });
  if (/"(minLength|maxLength|minItems|maxItems)":/.test(schema)) return new Response(JSON.stringify({ error: { code: 400, message: 'too many states for serving' } }), { status: 400 });
  const targets = JSON.parse(body.messages[1].content.match(/Targets: (\[.*?\])\nEvidence/s)[1]);
  const pick = (t, i) => { const type = ['mcq', 'fill_blank', 'open_response'][i]; return question(t.allowedQuestionTypes.includes(type) ? type : 'open_response'); };
  const content = JSON.stringify({ activities: targets.map(t => ({ targetId: t.targetId, skillId: t.skillId, category: t.category, title: `Practice: ${t.category}`,
    description: 'One focused step.', evidenceId: 'e1', difficulty: 'developing', questions: Array.from({ length: t.questionCount }, (_, i) => pick(t, i)) })) });
  return new Response(JSON.stringify({ model: body.model, choices: [{ finish_reason: 'stop', message: { content } }], usage: {} }), { status: 200 });
};

const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { signTestJwt } = need('tests/helpers/auth');
const { seedAnnotationFixture } = need('tests/helpers/annotationFixture');
const File = need('src/models/File'), Submission = need('src/models/Submission'), Feedback = need('src/models/SubmissionFeedback'), Session = need('src/models/AdaptivePracticeSession');
const service = need('src/services/adaptivePractice.service');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/adaptive-practice-qa'));
const build = path.resolve(process.env.QA_BUILD || path.join(__dirname, '../dist/rozna-comarker-fe/browser'));
const VIEWPORTS = [{ name: '360', width: 360, height: 740, hasTouch: true }, { name: '1280', width: 1280, height: 900 }];
setTimeout(() => { console.error('qa-adaptive-practice: watchdog (15 min), stopping'); process.exit(2); }, 15 * 60 * 1000).unref();
const report = { flows: [], failures: [], notes: [], consoleErrors: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KNOWN_CALL = /GET \/api\/(subscription\/me|credits\/wallet)[^ ]* 500/;
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet/i;
function step(flow, name, ok, detail) { flow.steps.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) }); if (!ok && !BEFORE) report.failures.push(`${flow.name}: ${name}`); }

const RETRY = "We couldn't create your practice just now. Please wait a minute and try again.";
const STALE = 'Your teacher needs to update this assessment before practice can be created.';
const PANEL = { failed: 'The student tried to create practice, but it failed. They can try again from their page.',
  reassessed: 'The last attempt failed. The assessment has changed since, so the student can create new practice.',
  stale: 'The assessment is out of date. Re-evaluate it so the student can create practice.' };

(async () => {
  fs.mkdirSync(out, { recursive: true });
  await connectInMemoryMongo(); await seedTestPlans();
  const fixture = await seedAnnotationFixture({ uploadRoot: path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH) });
  // The stored name the app serves (a uuid), as in qa-student-flows.cjs.
  const stored = '00000000-0000-4000-8000-0000000000f1.png', folder = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH, 'submissions');
  fs.renameSync(path.join(folder, `${fixture.IDS.fileRegistered}.png`), path.join(folder, stored));
  await File.updateOne({ _id: fixture.IDS.fileRegistered }, { $set: { filename: stored, path: `${process.env.UPLOAD_BASE_PATH}/submissions/${stored}`, url: `/uploads/submissions/${stored}` } });
  await Submission.updateOne({ _id: fixture.IDS.registered }, { $set: { fileUrl: `/uploads/submissions/${stored}`, fileUrls: [`/uploads/submissions/${stored}`] } });
  const { assignment: A, class: C, registered: SUB } = fixture.IDS;
  const token = (user, role) => signTestJwt({ id: user._id, role, firebaseUid: user.firebaseUid });
  const student = { jwt: token(fixture.student, 'student'), url: `/student/my-classes/detail/my-submissions/${A}?classId=${C}`, panel: 'app-adaptive-writing-studio' };
  const teacher = { jwt: token(fixture.teacher, 'teacher'), url: `/teacher/my-classes/detail/student-submissions/${fixture.student._id}?classId=${C}&assignmentId=${A}&submissionId=${SUB}`, panel: 'app-adaptive-practice-progress' };
  const original = { submission: await Submission.findById(SUB).select('evaluationStatus').lean(), feedback: await Feedback.findOne({ submissionId: SUB }).select('evaluationPolicyHash').lean() };
  const set = {
    none: async () => { providerDown = false; await Session.deleteMany({ submissionId: SUB });
      await Submission.collection.updateOne({ _id: original.submission._id }, { $set: { evaluationStatus: original.submission.evaluationStatus } });
      await Feedback.collection.updateOne({ _id: original.feedback._id }, { $set: { evaluationPolicyHash: original.feedback.evaluationPolicyHash } }); },
    failed: async () => { await set.none(); providerDown = true; await service.generateSession(SUB, fixture.student._id).catch(() => {}); },
    stale: async () => { await set.failed(); await Submission.collection.updateOne({ _id: original.submission._id }, { $set: { evaluationStatus: 'stale' } }); },
    reassessed: async () => { await set.failed(); await Feedback.collection.updateOne({ _id: original.feedback._id }, { $set: { evaluationPolicyHash: 'changed-settings' } }); },
    stuck: async ageMs => { await set.failed(); providerDown = false; await Session.collection.updateOne({ submissionId: original.submission._id },
      { $set: { status: 'generating', updatedAt: new Date(Date.now() - ageMs) }, $unset: { 'generation.errorCode': '', 'generation.errorMessage': '' } }); }
  };

  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });

  async function open(viewport, who) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: viewport.width, height: viewport.height, hasTouch: Boolean(viewport.hasTouch), isMobile: Boolean(viewport.hasTouch) });
    await page.evaluateOnNewDocument(jwt => { localStorage.setItem('backend_jwt', jwt); }, who.jwt);
    const seen = { console: [], calls: [], practice: 0 };
    page.on('console', msg => { if (msg.type() !== 'error') return; const text = msg.text().replace(/[a-f0-9]{24}/g, '<id>').slice(0, 220); report.consoleErrors.push(text); if (!KNOWN_CONSOLE.test(text)) seen.console.push(text); });
    page.on('pageerror', error => seen.console.push(`pageerror: ${String(error.message).slice(0, 220)}`));
    await page.setRequestInterception(true);
    page.on('request', req => {
      const target = new URL(req.url());
      if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
      return req.abort();
    });
    page.on('response', res => {
      const target = new URL(res.url()), line = `${res.request().method()} ${target.pathname.replace(/[a-f0-9]{24}/g, ':id')} ${res.status()}`;
      if (target.pathname.startsWith('/api/adaptive-practice/')) seen.practice += 1;
      if (target.pathname.startsWith('/api/') && res.status() >= 400 && !KNOWN_CALL.test(line)) seen.calls.push(line);
    });
    await page.bringToFront();
    await page.goto(`http://localhost:${FRONT_PORT}${who.url}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    return { page, context, seen, who };
  }
  const waitFor = async (fn, timeout = 40000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await fn().catch(() => false)) return true; await sleep(250); } return false; };
  const panelText = s => s.page.evaluate(sel => [...document.querySelectorAll(sel)].find(e => e.getClientRects().length)?.innerText.replace(/\s+/g, ' ') || '', s.who.panel);
  const settled = async s => { const ok = await waitFor(async () => s.seen.practice > 0 && !/Loading|will be available after/.test(await panelText(s))); await sleep(700); return ok; };
  const errorBox = s => s.page.evaluate(() => { const box = document.querySelector('app-adaptive-writing-studio .error-panel'); return box ? { text: box.querySelector('p').innerText.trim(), button: box.querySelector('button')?.innerText.trim() || null } : null; });
  const press = (s, label) => s.page.evaluate(text => { const b = [...document.querySelectorAll('app-adaptive-writing-studio button')].find(x => x.innerText.trim() === text && !x.disabled); b?.click(); return Boolean(b); }, label);
  const shot = async (s, name) => {
    await s.page.evaluate(sel => [...document.querySelectorAll(sel)].find(e => e.getClientRects().length)?.scrollIntoView({ block: 'start' }), s.who.panel); await sleep(500);
    const handle = (await s.page.evaluateHandle(sel => [...document.querySelectorAll(sel)].find(e => e.getClientRects().length), s.who.panel)).asElement();
    if (handle) await handle.screenshot({ path: path.join(out, `${name}.png`) }); else report.notes.push(`${name}: panel not found`);
  };
  async function flow(name, viewport, who, run) {
    const f = { name: `${name}-${viewport.name}`, steps: [] }; report.flows.push(f);
    const s = await open(viewport, who);
    step(f, 'the panel is shown', await settled(s), (await panelText(s)).slice(0, 120));
    await run(f, s);
    step(f, 'no sideways scroll', await s.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 0);
    step(f, 'no unexpected console error', !s.seen.console.length, s.seen.console);
    if (s.seen.calls.length) report.notes.push(`${f.name} failed calls: ${[...new Set(s.seen.calls)].join(', ')}`);
    await s.context.close();
  }

  try {
    for (const viewport of VIEWPORTS) {
      await set.none();
      await flow('student-create', viewport, student, async (f, s) => {
        step(f, 'Generate can be pressed', await press(s, 'Generate Adaptive Practice'));
        step(f, 'practice tasks appear', await waitFor(async () => /Recommended Practice/i.test(await panelText(s)) || Boolean(await errorBox(s)), 20000) && /Recommended Practice/i.test(await panelText(s)), await errorBox(s));
        await shot(s, `student-create-${viewport.name}`);
      });
      await set.failed();
      await flow('student-failed', viewport, student, async (f, s) => {
        const box = await errorBox(s); step(f, 'retry sentence and Try Again', box?.text === RETRY && box?.button === 'Try Again', box);
        await shot(s, `student-failed-${viewport.name}`);
        await press(s, 'Try Again'); await sleep(1500);
        const again = await errorBox(s); step(f, 'still failing: the same sentence after a press', again?.text === RETRY && again?.button === 'Try Again', again);
        providerDown = false; await press(s, 'Try Again');
        step(f, 'provider back: Try Again creates tasks', await waitFor(async () => /Recommended Practice/i.test(await panelText(s)), 15000));
      });
      await set.stale();
      await flow('student-stale', viewport, student, async (f, s) => {
        const box = await errorBox(s); step(f, 'says the teacher must act, no Try Again', box?.text === STALE && !box?.button, box);
        await shot(s, `student-stale-${viewport.name}`);
      });
      await set.stuck(0);
      await flow('student-stuck', viewport, student, async (f, s) => {
        step(f, 'waits first', /Preparing your practice|Creating personalized/.test(await panelText(s)), (await panelText(s)).slice(-160));
        await waitFor(async () => Boolean(await errorBox(s)), 80000);
        const box = await errorBox(s); step(f, 'polling stopped: retry sentence and Try Again', box?.text === RETRY && box?.button === 'Try Again', box);
        await shot(s, `student-stuck-${viewport.name}`);
        await Session.collection.updateOne({ submissionId: original.submission._id }, { $set: { updatedAt: new Date(Date.now() - 121000) } });   // a minute later
        await press(s, 'Try Again');
        step(f, 'Try Again creates tasks', await waitFor(async () => /Recommended Practice/i.test(await panelText(s)), 15000));
        step(f, 'still one session', (await Session.countDocuments({ submissionId: SUB })) === 1);
      });
      await set.stuck(60 * 60 * 1000);
      await flow('student-stuck-hour', viewport, student, async (f, s) => {
        const box = await errorBox(s); step(f, 'on load: retry sentence and Try Again', box?.text === RETRY && box?.button === 'Try Again', box);
      });
      for (const [name, prepare, sentence] of [['failed', set.failed, PANEL.failed], ['reassessed', set.reassessed, PANEL.reassessed], ['stale', set.stale, PANEL.stale]]) {
        await prepare();
        await flow(`teacher-${name}`, viewport, teacher, async (f, s) => {
          const notices = await s.page.evaluate(() => [...document.querySelectorAll('app-adaptive-practice-progress .message, app-adaptive-practice-progress .source-warning')].filter(e => e.getClientRects().length).map(e => e.innerText.trim()));
          step(f, 'exactly one notice, the true one', notices.length === 1 && notices[0] === sentence, notices);
          await shot(s, `teacher-${name}-${viewport.name}`);
        });
      }
    }
  } finally {
    await browser.close(); await new Promise(r => site.close(r)); await new Promise(r => apiServer.close(r)); await disconnectInMemoryMongo();
    fs.rmSync(path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH), { recursive: true, force: true });
  }
  report.consoleErrors = [...new Set(report.consoleErrors)];
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  const steps = report.flows.flatMap(f => f.steps);
  for (const f of report.flows) for (const s of f.steps) if (!s.ok || BEFORE) console.log(`${s.ok ? 'ok  ' : 'FAIL'} ${f.name}: ${s.name}${s.detail === undefined ? '' : ` :: ${JSON.stringify(s.detail)}`}`);
  console.log(`${steps.length} steps, ${report.failures.length} failures, ${providerCalls} stub provider calls`); for (const n of report.notes) console.log('note', n);
  console.log('console errors:', report.consoleErrors);
  process.exit(report.failures.length ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
