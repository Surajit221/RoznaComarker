'use strict';
// Real-browser QA of "Hide error suggestions from students", against the real backend code in-process with an in-memory database (like the
// other qa-*.cjs). No provider, AI, email or other network call is made (any non-local fetch throws; the speaking model reply is a fixture).
// Synthetic people and texts only.
//   1. The teacher's Create Assignment dialog at 360 and 1280: the setting is in the Student access area of the Writing and the Speaking
//      form, off, labelled, keyboard reachable, with no horizontal overflow.
//   2. The writing student page and the writing guest page, setting off then on, at 360 and 1280: off = corrections arrive and no note;
//      on = every response the page received has no suggestedText and no correction list, the note is shown, the score is the same.
//   3. The speaking student page, setting on, at 360 and 1280: the note replaces the statistics and the corrections; the result is still shown.
//   node scripts/qa-hide-suggestions.cjs [outputDir]     (needs the backend next to this repo, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(__dirname, '../../backend');
const FRONT_PORT = 4414;
Object.assign(process.env, { JWT_SECRET: 'hide-suggestions-qa', NODE_ENV: 'test', AUDIO_STT_ENABLED: 'true', OPENROUTER_API_KEY: '',
  FRONTEND_URL: `http://localhost:${FRONT_PORT}`, GUEST_SUBMISSION_ENABLED: 'true', UPLOAD_BASE_PATH: `uploads/hide-suggestions-qa-${process.pid}`,
  SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000', AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000',
  SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000' });
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};
globalThis.jest = { fn: impl => { const fn = (...args) => impl(...args); return fn; }, mock: () => {} };

const need = name => require(path.join(BACKEND, name));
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
const Assignment = need('src/models/assignment.model'), AudioRecording = need('src/models/AudioRecording');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/hide-suggestions-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const VIEWPORTS = [{ name: '360', width: 360, height: 740, hasTouch: true }, { name: '1280', width: 1280, height: 900 }];
setTimeout(() => { console.error('qa-hide-suggestions: watchdog (15 min), stopping'); process.exit(2); }, 15 * 60 * 1000).unref();
const report = { flows: [], failures: [], notes: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KNOWN_CALL = /GET \/api\/(subscription\/me|credits\/wallet)[^ ]* 500/;
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet/i;
const NOTE = 'Error suggestions hidden by your teacher';
function step(flow, name, ok, detail) { flow.steps.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) }); if (!ok) report.failures.push(`${flow.name}: ${name}`); }

/** Where a JSON body still carries correction or suggestion data. */
function leaks(body, at = '$', found = []) {
  if (Array.isArray(body)) {
    if (/\.(corrections|writingCorrections|relatedCorrectionIds)$/.test(at) && body.length) found.push(`${at} (${body.length})`);
    body.forEach((v, i) => leaks(v, `${at}[${i}]`, found));
  } else if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body)) { if (k === 'suggestedText') found.push(`${at}.${k}`); leaks(v, `${at}.${k}`, found); }
  }
  return found;
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
  await connectInMemoryMongo(); await seedTestPlans(); await AudioRecording.createIndexes();
  const fixture = await seedAnnotationFixture({ uploadRoot });
  const W = { C: fixture.IDS.class, A: fixture.IDS.assignment };
  const studentToken = signTestJwt({ id: fixture.student._id, role: 'student', firebaseUid: fixture.student.firebaseUid });

  // Speaking: one ready recording with corrections, assessed with a fixture model reply (no network).
  const f = await seedSpeaking();
  await h.personalCredits(f.teacher.user, 50);
  const spoken = await Assignment.create({ title: 'Describe a place you love', writingType: 'speaking', resourceType: 'speaking', class: f.klass._id,
    teacher: f.teacher.user._id, deadline: new Date(Date.now() + 7 * 86400000), qrToken: rid(), instructions: 'Speak about a place you love for two minutes.',
    speaking: { maxRecordingSeconds: 180, rubricRef: null } });
  const TEXT = 'My town is next to a wide river and there are many old bridges. Last year the council builded a new library near the station. '
    + 'It have a small market and the streets are busy with bicycles in the morning. In the evening families sit outside and talk with their neighbours.';
  const made = await h.readyRecording({ ...f, assignment: spoken }, TEXT, { seconds: 60 });
  await assessment.enqueueAssessment(made.recording._id);
  const run = await assessment.runSpeakingAssessment(made.recording._id, { env: h.TEST_ENV, fetchImpl: h.fakeOpenRouter(h.output({ level: 'Good',
    corrections: [{ category: 'GRAMMAR', symbol: 'VF', quotedText: 'builded', occurrence: 1, suggestedText: 'built', message: 'Built is the past form of build.' },
      { category: 'GRAMMAR', symbol: 'AGR', quotedText: 'It have', occurrence: 1, suggestedText: 'It has', message: 'Use has with it.' }] })) });
  report.notes.push(`speaking assessment: ${run.status}`);

  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const base = `http://localhost:${FRONT_PORT}`;

  async function open(viewport, token, url) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: viewport.width, height: viewport.height, hasTouch: Boolean(viewport.hasTouch), isMobile: Boolean(viewport.hasTouch) });
    if (token) await page.evaluateOnNewDocument(jwt => { localStorage.setItem('backend_jwt', jwt); }, token);
    const seen = { console: [], calls: [], bodies: [] };
    page.on('console', msg => { if (msg.type() === 'error' && !KNOWN_CONSOLE.test(msg.text())) seen.console.push(msg.text().replace(/[a-f0-9]{24}/g, '<id>').slice(0, 220)); });
    page.on('pageerror', error => seen.console.push(`pageerror: ${String(error.message).slice(0, 220)}`));
    await page.setRequestInterception(true);
    page.on('request', req => {
      const target = new URL(req.url());
      if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
      return req.abort();
    });
    page.on('response', async res => {
      const target = new URL(res.url());
      const route = target.pathname.replace(/[a-f0-9]{24}/g, ':id');
      const line = `${res.request().method()} ${route} ${res.status()}`;
      if (target.pathname.startsWith('/api/') && res.status() >= 400 && !KNOWN_CALL.test(line)) seen.calls.push(line);
      if (target.pathname.startsWith('/api/') && /json/.test(res.headers()['content-type'] || '')) {
        try { seen.bodies.push({ route, body: await res.json() }); } catch { /* a body that is not read here (redirect, stream) */ }
      }
    });
    // Headless Chrome draws frames only for the page in front; the sheets finish their step changes on a frame.
    await page.bringToFront();
    await page.goto(`${base}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    return { page, context, seen };
  }
  const waitFor = async (fn, timeout = 40000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await fn().catch(() => false)) return true; await sleep(250); } return false; };
  const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const finish = async (flow, opened) => {
    step(flow, 'no console errors', !opened.seen.console.length, opened.seen.console);
    if (opened.seen.calls.length) report.notes.push(`${flow.name} failed calls: ${[...new Set(opened.seen.calls)].join(', ')}`);
    await opened.context.close();
  };

  // ---- 1. The setting in the Create Assignment dialog (Writing and Speaking) ----
  for (const viewport of VIEWPORTS) {
    for (const kind of ['writing', 'speaking']) {
      const flow = { name: `create form ${kind} ${viewport.name}`, steps: [] }; report.flows.push(flow);
      const opened = await open(viewport, f.teacher.token, `/teacher/my-classes/detail/${f.klass._id}`);
      const { page } = opened;
      await waitFor(() => page.evaluate(() => [...document.querySelectorAll('button')].some(b => ['Create Assignment', '+ Assignment'].includes(b.textContent.trim()) && b.offsetParent !== null)));
      // The button can be on the page before the class has loaded; click again until the type choice opens.
      const choiceOpen = () => page.evaluate(() => Boolean([...document.querySelectorAll('.lt-choice-card')].find(e => e.offsetParent !== null)));
      await waitFor(async () => {
        if (await choiceOpen()) return true;
        await page.evaluate(() => [...document.querySelectorAll('button')].find(b => ['Create Assignment', '+ Assignment'].includes(b.textContent.trim()) && b.offsetParent !== null)?.click());
        await sleep(750);
        return choiceOpen();
      });
      const host = kind === 'speaking' ? 'app-speaking-assignment-form' : 'app-assignment-form:not(.hidden)';
      // The type choice can take a moment to accept clicks: click again until the form is shown.
      const formShown = () => page.evaluate(h => Boolean([...document.querySelectorAll(`${h} fieldset.assignment-settings`)].find(e => e.offsetParent !== null)), host);
      await waitFor(async () => {
        if (await formShown()) return true;
        await page.evaluate(k => [...document.querySelectorAll(`[data-choice="${k}"]`)].find(e => e.offsetParent !== null)?.click(), kind);
        await sleep(750);
        return formShown();
      });
      const sel = `${host} fieldset.assignment-settings input[formcontrolname="hideSuggestionsFromStudents"]`;
      const found = await waitFor(() => page.evaluate(s => Boolean([...document.querySelectorAll(s)].find(e => e.offsetParent !== null)), sel), 20000);
      step(flow, 'the setting is in the Student access area', found);
      if (found) {
        const state = await page.evaluate(s => {
          const box = [...document.querySelectorAll(s)].find(e => e.offsetParent !== null);
          const label = box.closest('label');
          return { checked: box.checked, legend: box.closest('fieldset').querySelector('legend')?.textContent.trim(), label: label.querySelector('strong')?.textContent.trim(),
            help: label.querySelector('small')?.textContent.trim() };
        }, sel);
        step(flow, 'off by default, labelled, with its explanation', !state.checked && state.legend === 'Student access' && state.label === 'Hide error suggestions from students'
          && /not the marked errors or the suggested corrections/.test(state.help || ''), state);
        // Keyboard: focus the checkbox and press Space.
        await page.evaluate(s => [...document.querySelectorAll(s)].find(e => e.offsetParent !== null).focus(), sel);
        await page.keyboard.press('Space');
        const toggled = await page.evaluate(s => [...document.querySelectorAll(s)].find(e => e.offsetParent !== null).checked, sel);
        step(flow, 'Space toggles it', toggled === true);
        await page.evaluate(s => [...document.querySelectorAll(s)].find(e => e.offsetParent !== null).closest('fieldset').scrollIntoView({ block: 'center' }), sel);
        await sleep(300);
      }
      step(flow, 'no horizontal overflow', (await overflow(page)) <= 1, await overflow(page));
      await page.screenshot({ path: path.join(out, `create-${kind}-${viewport.name}.png`) });
      await finish(flow, opened);
    }
  }

  // ---- 2. Writing: the student and the guest, setting off then on ----
  // Every overallScore any response carried (feedback, corrections, results), as one sorted list.
  const scoreOf = bodies => {
    const found = new Set();
    const walk = v => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 'overallScore' && x != null) found.add(String(x)); walk(x); } };
    bodies.forEach(b => walk(b.body));
    return [...found].sort().join(',') || null;
  };
  const scores = {};
  for (const hidden of [false, true]) {
    await Assignment.updateOne({ _id: W.A }, { $set: { hideSuggestionsFromStudents: hidden } });
    for (const viewport of VIEWPORTS) {
      for (const [who, token, url] of [['student', studentToken, `/student/my-classes/detail/my-submissions/${W.A}?classId=${W.C}`],
        ['guest', null, `/guest/results/${fixture.IDS.guest}#${fixture.guestToken}`]]) {
        const flow = { name: `writing ${who} ${viewport.name} setting ${hidden ? 'on' : 'off'}`, steps: [] }; report.flows.push(flow);
        const opened = await open(viewport, token, url);
        const { page, seen } = opened;
        await waitFor(() => Promise.resolve(seen.bodies.some(b => /ocr-corrections$/.test(b.route))), 40000);
        await sleep(3000);
        const corrections = seen.bodies.filter(b => /ocr-corrections$/.test(b.route)).map(b => (b.body?.data?.corrections || []).length);
        const found = seen.bodies.flatMap(b => leaks(b.body).map(where => `${b.route} ${where}`));
        const note = await page.evaluate(n => { const el = document.querySelector('[data-suggestions-hidden]'); return el && el.offsetParent !== null ? el.textContent.includes(n) : false; }, NOTE);
        if (hidden) {
          step(flow, 'no response carries a suggestion or a correction list', !found.length, found.slice(0, 10));
          step(flow, 'the note is shown', note);
          step(flow, 'the corrections response says suggestionsHidden', seen.bodies.some(b => /ocr-corrections$/.test(b.route) && b.body?.data?.suggestionsHidden === true));
        } else {
          step(flow, 'corrections arrive (positive control)', corrections.some(n => n > 0), corrections);
          step(flow, 'no note', !note);
        }
        scores[`${who}-${viewport.name}-${hidden}`] = scoreOf(seen.bodies);
        step(flow, 'no horizontal overflow', (await overflow(page)) <= 1, await overflow(page));
        if (hidden) await page.evaluate(() => document.querySelector('[data-suggestions-hidden]')?.scrollIntoView({ block: 'center' }));
        await sleep(300);
        await page.screenshot({ path: path.join(out, `writing-${who}-${viewport.name}-${hidden ? 'on' : 'off'}.png`) });
        await finish(flow, opened);
      }
    }
  }
  {
    const flow = { name: 'writing score with the setting off and on', steps: [] }; report.flows.push(flow);
    const same = ["student", "guest"].every(who => VIEWPORTS.every(v => scores[`${who}-${v.name}-false`] !== null && scores[`${who}-${v.name}-false`] === scores[`${who}-${v.name}-true`]));
    step(flow, 'the score the page received is identical', same, scores);
  }
  await Assignment.updateOne({ _id: W.A }, { $set: { hideSuggestionsFromStudents: false } });

  // ---- 3. Speaking: the student, setting on ----
  await Assignment.updateOne({ _id: spoken._id }, { $set: { hideSuggestionsFromStudents: true } });
  for (const viewport of VIEWPORTS) {
    const flow = { name: `speaking student ${viewport.name} setting on`, steps: [] }; report.flows.push(flow);
    const opened = await open(viewport, f.student.token, `/student/my-classes/detail/my-speaking/${spoken._id}?classId=${f.klass._id}`);
    const { page, seen } = opened;
    const shown = await waitFor(() => page.evaluate(() => Boolean(document.querySelector('app-speaking-transcript'))), 40000);
    step(flow, 'the result is shown', shown);
    const state = await page.evaluate(n => ({ note: (document.querySelector('app-speaking-transcript [data-suggestions-hidden]')?.textContent || '').includes(n),
      statistics: document.querySelectorAll('app-speaking-transcript [data-statistic]').length, corrections: Boolean(document.querySelector('[data-speaking-corrections]')),
      result: Boolean(document.querySelector('app-speaking-result-view')) }), NOTE);
    step(flow, 'the note replaces the statistics and the corrections; the result view stays', state.note && !state.statistics && !state.corrections && state.result, state);
    const found = seen.bodies.flatMap(b => leaks(b.body).map(where => `${b.route} ${where}`));
    step(flow, 'no response carries a suggestion or a correction list', !found.length, found.slice(0, 10));
    step(flow, 'no horizontal overflow', (await overflow(page)) <= 1, await overflow(page));
    await page.evaluate(() => document.querySelector('app-speaking-transcript [data-suggestions-hidden]')?.scrollIntoView({ block: 'center' }));
    await sleep(300);
    await page.screenshot({ path: path.join(out, `speaking-student-${viewport.name}-on.png`) });
    await finish(flow, opened);
  }

  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
  apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  fs.rmSync(uploadRoot, { recursive: true, force: true });
  process.exitCode = report.failures.length ? 1 : 0;
})().catch(error => { console.error(`qa-hide-suggestions failed: ${error?.stack || error}`); process.exit(1); });
