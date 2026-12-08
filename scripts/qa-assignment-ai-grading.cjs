'use strict';
// Real-browser QA of per-assignment AI grading settings, against the real backend code in-process with an in-memory database (as
// qa-create-dialog-close.cjs). No network call leaves the machine; synthetic data only.
// At 1280 px (modal) and 360 px (bottom sheet), as a Pro and a non-Pro (Free) teacher: create, edit and duplicate Writing and Speaking
// assignments through the UI, with the stored settings read back from the database; the "AI: ..." card labels; the profile page has no AI tab.
// A student and a guest open their pages while every API response is captured: none may contain the settings (a teacher response is the
// positive control). Screenshots, console errors and failed calls for each.
//   node scripts/qa-assignment-ai-grading.cjs [outputDir]     (needs the backend next to this repo, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(__dirname, '../../backend');
const FRONT_PORT = 4412;
Object.assign(process.env, { JWT_SECRET: 'ai-grading-qa', NODE_ENV: 'test', AUDIO_STT_ENABLED: 'true', FRONTEND_URL: `http://localhost:${FRONT_PORT}`,
  GUEST_SUBMISSION_ENABLED: 'true', UPLOAD_BASE_PATH: `uploads/ai-grading-qa-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000',
  AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000', SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000' });
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};

const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer'), mongoose = need('node_modules/mongoose');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { seedSpeaking } = need('tests/helpers/speakingFixtures');
const { signTestJwt } = need('tests/helpers/auth');
const User = need('src/models/user.model'), Class = need('src/models/class.model'), Membership = need('src/models/membership.model');
const Assignment = need('src/models/assignment.model'), Plan = need('src/models/Plan');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/assignment-ai-grading-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const VIEWPORTS = [{ name: '1280', width: 1280, height: 900 }, { name: '360', width: 360, height: 780 }];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KNOWN_CALL = /GET \/api\/(subscription\/me|credits\/wallet)[^ ]* 500/;
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet/i;
const LEAK = /aiGrading|strictness|grammarSpelling|coherenceLogic|factChecking|aiConfig/;
const settings = (strictness, grammarSpelling = true, coherenceLogic = true) => ({ strictness, checks: { grammarSpelling, coherenceLogic, factChecking: false } });
const report = { checks: [], screenshots: [], failures: [], console: [], failedCalls: [], knownConsole: [] };

(async () => {
  fs.mkdirSync(out, { recursive: true });
  await connectInMemoryMongo(); await seedTestPlans();
  const proPlan = await Plan.create({ name: 'Pro', slug: 'pro_monthly', price: 20, isActive: true, limits: { classes: 100, assignments: 1000, students: 1000, submissions: 10000 } });
  // Pro teacher: the speaking fixture (its essay and speaking assignment have no stored settings yet, as before the migration).
  const f = await seedSpeaking();
  await User.updateOne({ _id: f.teacher.user._id }, { $set: { plan: proPlan._id } });
  await Assignment.updateMany({ class: f.klass._id }, { $set: { allowGuestSubmission: true } });
  // Free teacher: an essay with custom settings saved earlier (e.g. while on Pro), and a speaking assignment with the defaults.
  const freeUser = await User.create({ firebaseUid: 'qa-free-teacher', email: 'free-teacher@example.test', role: 'teacher', displayName: 'Free Teacher' });
  const freeClass = await Class.create({ name: 'Free 7A', teacher: freeUser._id, joinCode: `Q${new mongoose.Types.ObjectId().toString().slice(-7)}` });
  await Membership.create({ student: f.student.user._id, class: freeClass._id, status: 'active' });
  const qr = () => `qa-${new mongoose.Types.ObjectId()}`;
  const deadline = new Date(Date.now() + 7 * 86400000);
  await Assignment.create({ title: 'Free custom essay', writingType: 'Narrative', resourceType: 'essay', class: freeClass._id, teacher: freeUser._id, deadline, qrToken: qr(),
    instructions: 'Write about a journey you remember.', aiGrading: settings('strict', true, false) });
  await Assignment.create({ title: 'Free speaking', writingType: 'speaking', resourceType: 'speaking', class: freeClass._id, teacher: freeUser._id, deadline, qrToken: qr(),
    instructions: 'Talk about your favourite place.', speaking: { maxRecordingSeconds: null, rubricRef: null }, aiGrading: settings('balanced') });
  const teachers = {
    pro: { label: 'pro', token: f.teacher.token, classId: String(f.klass._id), user: f.teacher.user },
    free: { label: 'free', token: signTestJwt({ id: freeUser._id, role: 'teacher', firebaseUid: freeUser.firebaseUid }), classId: String(freeClass._id), user: freeUser }
  };

  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const base = `http://localhost:${FRONT_PORT}`;

  async function open(viewport, token, url, who) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: viewport.width, height: viewport.height });
    if (token) await page.evaluateOnNewDocument(jwt => { localStorage.setItem('backend_jwt', jwt); }, token);
    // QA only: Boxicons (a CDN font) is blocked here; the icons are not part of what is checked.
    const seen = { bodies: [], who };
    page.on('console', msg => {
      if (msg.type() !== 'error') return;
      const text = msg.text().replace(/[a-f0-9]{24}/g, '<id>').slice(0, 220);
      (KNOWN_CONSOLE.test(text) ? report.knownConsole : report.console).push(`${who}@${viewport.name}: ${text}`);
    });
    page.on('pageerror', error => report.console.push(`${who}@${viewport.name}: pageerror: ${String(error.message).slice(0, 220)}`));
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
      if (!target.pathname.startsWith('/api/')) return;
      const line = `${res.request().method()} ${target.pathname.replace(/[a-f0-9]{24}/g, ':id')} ${res.status()}`;
      if (res.status() >= 400 && !KNOWN_CALL.test(line)) report.failedCalls.push(`${who}@${viewport.name}: ${line}`);
      try { seen.bodies.push({ line, body: await res.text() }); } catch { /* no body (redirect, aborted) */ }
    });
    await page.goto(`${base}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.evaluate(() => {
      window.__vis = sel => [...document.querySelectorAll(sel)].find(e => e.offsetParent !== null || e.getClientRects().length > 0) || null;
    }).catch(() => {});
    return { page, context, seen };
  }
  const helpers = page => page.evaluate(() => {
    window.__vis = sel => [...document.querySelectorAll(sel)].find(e => e.offsetParent !== null || e.getClientRects().length > 0) || null;
  });
  const waitFor = async (fn, timeout = 20000) => { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await fn()) return true; } catch { /* navigating */ } await sleep(150); } return false; };
  const shot = async (page, name, viewport, full = false) => {
    const file = `${name}-${viewport.name}.png`;
    await page.screenshot({ path: path.join(out, file), fullPage: full });
    report.screenshots.push(file);
  };
  const check = (viewport, name, ok, detail) => {
    report.checks.push({ viewport: viewport.name, name, ok: Boolean(ok), detail });
    if (!ok) report.failures.push(`${name}@${viewport.name}`);
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}@${viewport.name}${ok ? '' : ` :: ${JSON.stringify(detail)}`}`);
  };
  const stored = async title => (await Assignment.findOne({ title }).sort({ createdAt: -1 }).lean())?.aiGrading ?? null;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  const loadClass = async page => { await helpers(page); return waitFor(() => page.evaluate(() => document.querySelectorAll('.teacher-assignment-card').length > 0), 40000); };
  const openCreate = async (page, kind) => {
    await page.evaluate(() => [...document.querySelectorAll('button')].find(b => ['Create Assignment', '+ Assignment'].includes(b.textContent.trim()) && b.offsetParent !== null)?.click());
    await waitFor(() => page.evaluate(() => !!window.__vis('.lt-choice-card')));
    await page.evaluate(k => window.__vis(`[data-choice="${k}"]`)?.click(), kind);
    return waitFor(() => page.evaluate(k => !!window.__vis(k === 'speaking' ? 'app-speaking-assignment-form input' : 'app-assignment-form input'), kind));
  };
  const cardAction = (page, title, action) => page.evaluate((t, a) => {
    const card = [...document.querySelectorAll('.teacher-assignment-card')].find(c => c.offsetParent !== null && c.textContent.includes(t));
    const button = card && [...card.querySelectorAll('button')].find(b => b.textContent.replace(/\s+/g, ' ').trim() === a);
    if (!button) return false; button.click(); return true;
  }, title, action);
  const setField = (page, selector, value) => page.evaluate((s, v) => {
    const el = window.__vis(s); if (!el) return false;
    el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); el.dispatchEvent(new Event('blur'));
    return true;
  }, selector, value);
  const formSel = kind => (kind === 'speaking' ? 'app-speaking-assignment-form' : 'app-assignment-form');
  const aiReady = (page, kind) => waitFor(() => page.evaluate(s => {
    const status = window.__vis(`${s} [data-ai-grading-status]`);
    return !!status && !status.textContent.includes('Checking');
  }, formSel(kind)));
  const aiState = (page, kind) => page.evaluate(s => {
    const root = window.__vis(`${s} [data-ai-grading]`); if (!root) return null;
    const radio = v => root.querySelector(`input[data-strictness="${v}"]`), box = c => root.querySelector(`input[data-check="${c}"]`);
    return { strictness: ['friendly', 'balanced', 'strict'].find(v => radio(v)?.checked) ?? null, locked: !!radio('strict')?.disabled,
      grammar: box('grammarSpelling')?.checked, coherence: box('coherenceLogic')?.checked, fact: box('factChecking')?.checked, factDisabled: box('factChecking')?.disabled,
      status: root.querySelector('[data-ai-grading-status]')?.textContent.replace(/\s+/g, ' ').trim(), comingSoon: root.textContent.includes('Coming soon'),
      pro: root.textContent.includes('PRO') };
  }, formSel(kind));
  const pickStrictness = (page, kind, value) => page.evaluate((s, v) => { window.__vis(`${s} input[data-strictness="${v}"]`)?.closest('label')?.click(); }, formSel(kind), value);
  const toggleCheck = (page, kind, check) => page.evaluate((s, c) => { window.__vis(`${s} input[data-check="${c}"]`)?.click(); }, formSel(kind), check);
  const scrollToAi = (page, kind) => page.evaluate(s => window.__vis(`${s} [data-ai-grading]`)?.scrollIntoView({ block: 'start' }), formSel(kind));
  const submitForm = async (page, kind, method) => {
    const response = page.waitForResponse(r => r.request().method() === method && /\/api\/assignments(\/[a-f0-9]{24})?$/.test(new URL(r.url()).pathname), { timeout: 30000 });
    await page.evaluate(s => window.__vis(`${s} button[type="submit"]`)?.click(), formSel(kind));
    const res = await response; return { status: res.status(), body: await res.json().catch(() => null) };
  };
  const fillWriting = async (page, title) => {
    await setField(page, 'app-assignment-form input[formcontrolname="className"]', title);
    await setField(page, 'app-assignment-form select[formcontrolname="writingType"]', 'Narrative');
    await setField(page, 'app-assignment-form input[formcontrolname="startDate"]', '2099-08-11');
    await setField(page, 'app-assignment-form textarea[formcontrolname="message"]', 'Write about a day you will never forget.');
  };
  const fillSpeaking = async (page, title) => {
    await setField(page, 'app-speaking-assignment-form #speaking-title', title);
    await setField(page, 'app-speaking-assignment-form #speaking-deadline', '2099-08-11');
    await setField(page, 'app-speaking-assignment-form #speaking-description', 'Describe your neighbourhood for two minutes.');
  };
  const labels = page => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.teacher-assignment-card')].filter(c => c.offsetParent !== null).map(c =>
    [c.querySelector('h3,h4,.font-bold')?.textContent?.trim() || c.textContent.trim().slice(0, 30), c.querySelector('[data-ai-grading-label]')?.textContent?.trim() ?? null])));

  for (const viewport of VIEWPORTS) {
    for (const t of [teachers.pro, teachers.free]) {
      const pro = t.label === 'pro';
      const tag = `${t.label}-${viewport.name}`;
      const who = `${t.label}-teacher`;
      const W = `Writing ${tag}`, S = `Speaking ${tag}`;
      // 1. Create Writing.
      let { page, context, seen } = await open(viewport, t.token, `/teacher/my-classes/detail/${t.classId}`, who);
      try {
        check(viewport, `${who}: class page loads`, await loadClass(page), {});
        await sleep(600);
        await shot(page, `${t.label}-cards-before`, viewport, true);
        check(viewport, `${who}: create Writing opens the form with the AI Grading section`, await openCreate(page, 'writing') && await aiReady(page, 'writing'), {});
        await fillWriting(page, W);
        let state = await aiState(page, 'writing');
        check(viewport, `${who}: new Writing shows the defaults (Balanced, grammar on, coherence on, fact checking off and coming soon, PRO badge)`,
          state && state.strictness === 'balanced' && state.grammar && state.coherence && state.fact === false && state.factDisabled && state.comingSoon && state.pro, state);
        if (pro) {
          await pickStrictness(page, 'writing', 'strict'); await toggleCheck(page, 'writing', 'grammarSpelling');
          state = await aiState(page, 'writing');
          check(viewport, `${who}: Pro can choose Strict and turn grammar off`, state.strictness === 'strict' && state.grammar === false && !state.locked, state);
        } else {
          await pickStrictness(page, 'writing', 'strict'); await toggleCheck(page, 'writing', 'grammarSpelling');
          state = await aiState(page, 'writing');
          check(viewport, `${who}: non-Pro sees the section locked with the Pro message; clicks change nothing`,
            state.locked && state.strictness === 'balanced' && state.grammar === true && /needs the Pro plan/.test(state.status), state);
        }
        await scrollToAi(page, 'writing'); await sleep(300);
        await shot(page, `${t.label}-create-writing-ai-section`, viewport);
        const saved = await submitForm(page, 'writing', 'POST');
        const expectWriting = pro ? settings('strict', false, true) : settings('balanced');
        check(viewport, `${who}: Writing created (200) with ${pro ? 'Strict, grammar off' : 'the defaults'} stored`, saved.status === 200 && same(await stored(W), expectWriting),
          { status: saved.status, stored: await stored(W) });
      } finally { await context.close(); }

      // 2. Create Speaking.
      ({ page, context, seen } = await open(viewport, t.token, `/teacher/my-classes/detail/${t.classId}`, who));
      try {
        await loadClass(page);
        check(viewport, `${who}: create Speaking opens the form with the AI Grading section`, await openCreate(page, 'speaking') && await aiReady(page, 'speaking'), {});
        await fillSpeaking(page, S);
        if (pro) { await pickStrictness(page, 'speaking', 'friendly'); await toggleCheck(page, 'speaking', 'coherenceLogic'); }
        const state = await aiState(page, 'speaking');
        check(viewport, `${who}: Speaking form ${pro ? 'takes Friendly, coherence off' : 'is locked at the defaults'}`,
          pro ? state.strictness === 'friendly' && state.coherence === false && !state.locked : state.locked && state.strictness === 'balanced', state);
        await scrollToAi(page, 'speaking'); await sleep(300);
        await shot(page, `${t.label}-create-speaking-ai-section`, viewport);
        const saved = await submitForm(page, 'speaking', 'POST');
        const expectSpeaking = pro ? settings('friendly', true, false) : settings('balanced');
        check(viewport, `${who}: Speaking created (200) with the expected settings stored`, saved.status === 200 && same(await stored(S), expectSpeaking),
          { status: saved.status, stored: await stored(S) });
      } finally { await context.close(); }

      // 3. Edit Writing and Speaking.
      ({ page, context, seen } = await open(viewport, t.token, `/teacher/my-classes/detail/${t.classId}`, who));
      try {
        await loadClass(page); await sleep(400);
        const essayTitle = pro ? W : 'Free custom essay';
        check(viewport, `${who}: Edit opens "${essayTitle}"`, await cardAction(page, essayTitle, 'Edit') && await aiReady(page, 'writing'), {});
        let state = await aiState(page, 'writing');
        const before = await stored(essayTitle);
        if (pro) {
          check(viewport, `${who}: edit form shows the saved settings (Strict, grammar off)`, state.strictness === 'strict' && state.grammar === false && !state.locked, state);
          await pickStrictness(page, 'writing', 'friendly'); await toggleCheck(page, 'writing', 'grammarSpelling');
        } else {
          check(viewport, `${who}: non-Pro edit of an essay with custom settings shows them (Strict, coherence off), locked`,
            state.strictness === 'strict' && state.coherence === false && state.locked, state);
          await setField(page, 'app-assignment-form textarea[formcontrolname="message"]', `Write about a journey you remember (${viewport.name}).`);
        }
        await scrollToAi(page, 'writing'); await sleep(300);
        await shot(page, `${t.label}-edit-writing-ai-section`, viewport);
        let saved = await submitForm(page, 'writing', 'PATCH');
        const sentAi = saved.status === 200;
        check(viewport, pro ? `${who}: Writing edit saves Friendly, grammar on` : `${who}: non-Pro edit of other fields saves (200); the custom settings are kept`,
          sentAi && same(await stored(essayTitle), pro ? settings('friendly') : before), { status: saved.status, stored: await stored(essayTitle), before });
        await context.close();

        ({ page, context, seen } = await open(viewport, t.token, `/teacher/my-classes/detail/${t.classId}`, who));
        await loadClass(page); await sleep(400);
        const speakingTitle = pro ? S : 'Free speaking';
        check(viewport, `${who}: Edit opens "${speakingTitle}"`, await cardAction(page, speakingTitle, 'Edit') && await aiReady(page, 'speaking'), {});
        state = await aiState(page, 'speaking');
        const speakingBefore = await stored(speakingTitle);
        if (pro) { await pickStrictness(page, 'speaking', 'strict'); }
        else {
          check(viewport, `${who}: non-Pro Speaking edit is locked`, state.locked, state);
          await setField(page, 'app-speaking-assignment-form #speaking-description', `Talk about your favourite place (${viewport.name}).`);
        }
        await scrollToAi(page, 'speaking'); await sleep(300);
        await shot(page, `${t.label}-edit-speaking-ai-section`, viewport);
        saved = await submitForm(page, 'speaking', 'PATCH');
        check(viewport, pro ? `${who}: Speaking edit saves Strict (coherence stays off)` : `${who}: non-Pro Speaking edit saves; settings unchanged`,
          saved.status === 200 && same(await stored(speakingTitle), pro ? settings('strict', true, false) : speakingBefore), { status: saved.status, stored: await stored(speakingTitle) });
      } finally { await context.close(); }

      // 4. Duplicate Writing and Speaking (same class), then the card labels.
      for (const [kind, title] of [['writing', pro ? W : 'Free custom essay'], ['speaking', pro ? S : 'Free speaking']]) {
        ({ page, context, seen } = await open(viewport, t.token, `/teacher/my-classes/detail/${t.classId}`, who));
        try {
          await loadClass(page); await sleep(400);
          const source = await stored(title);
          const opened = await cardAction(page, title, 'Duplicate') && await waitFor(() => page.evaluate(() => !!window.__vis('#duplicate-title')));
          const copyTitle = `Copy ${kind} ${tag}`;
          await setField(page, '#duplicate-title', copyTitle);
          await sleep(500);
          const response = page.waitForResponse(r => r.request().method() === 'POST' && /\/duplicate$/.test(new URL(r.url()).pathname), { timeout: 30000 });
          await page.evaluate(() => window.__vis('app-duplicate-assignment-form button[type="submit"], button.create')?.click());
          const res = await response;
          await sleep(800);
          await shot(page, `${t.label}-after-duplicate-${kind}`, viewport);
          check(viewport, `${who}: duplicating ${kind} "${title}" (${pro ? 'Pro' : 'non-Pro'}) keeps its settings`,
            opened && res.status() === 200 && same(await stored(copyTitle), source), { status: res.status(), copy: await stored(copyTitle), source });
        } finally { await context.close(); }
      }

      ({ page, context, seen } = await open(viewport, t.token, `/teacher/my-classes/detail/${t.classId}`, who));
      try {
        await loadClass(page); await sleep(800);
        const got = await labels(page);
        await shot(page, `${t.label}-cards-after`, viewport, true);
        const expected = pro
          ? { [W]: 'AI: Friendly', [S]: 'AI: Strict', 'River essay': 'AI: Balanced', 'Describe your town': 'AI: Balanced' }
          : { 'Free custom essay': 'AI: Strict', 'Free speaking': 'AI: Balanced', [W]: 'AI: Balanced', [S]: 'AI: Balanced' };
        const text = await page.evaluate(() => document.body.innerText);
        const ok = Object.entries(expected).every(([title, label]) => Object.entries(got).some(([k, v]) => k.includes(title) && v === label));
        check(viewport, `${who}: cards show "AI: <strictness>" on Writing and Speaking`, ok && /AI: /.test(text), { got, expected });
        const lines = await page.evaluate(() => [...document.querySelectorAll('[data-ai-grading-label]')].filter(e => e.offsetParent !== null)
          .map(e => ({ text: e.textContent.trim(), rects: e.getClientRects().length, height: Math.round(e.getBoundingClientRect().height) })));
        check(viewport, `${who}: every AI label is one line (no wrap)`, lines.length > 0 && lines.every(l => l.rects === 1 && l.height < 30), lines);
        const firstCard = await page.$('.teacher-assignment-card');
        if (firstCard) {
          await firstCard.scrollIntoView();
          const file = `${t.label}-first-card-${viewport.name}.png`;
          await firstCard.screenshot({ path: path.join(out, file) });
          report.screenshots.push(file);
        }
        const teacherBodies = seen.bodies.filter(b => /\/api\/assignments\/class\//.test(b.line));
        check(viewport, `${who}: positive control: the teacher class list carries aiGrading`, teacherBodies.some(b => /"aiGrading"/.test(b.body)), teacherBodies.map(b => b.line));
      } finally { await context.close(); }

      // 5. Profile: no AI Intelligence tab.
      ({ page, context, seen } = await open(viewport, t.token, '/teacher/my-profile', who));
      try {
        await waitFor(() => page.evaluate(() => /General|Classroom/.test(document.body.innerText)), 30000);
        await sleep(800);
        const text = await page.evaluate(() => document.body.innerText);
        await shot(page, `${t.label}-profile`, viewport, true);
        check(viewport, `${who}: profile has General/Classroom/Security but no AI Intelligence tab or AI form`,
          /Classroom/.test(text) && !/AI Intelligence|AI Grading Intelligence|Update AI Logic|Save AI Config/.test(text)
          && !(await page.evaluate(() => !!document.querySelector('[formcontrolname="strictness"]'))), { sample: text.slice(0, 300) });
      } finally { await context.close(); }
    }

    // 6. Student and guest pages: no AI grading data in any API response.
    const essay = await Assignment.findOne({ title: 'River essay' }).lean(), speaking = await Assignment.findOne({ title: 'Describe your town' }).lean();
    for (const [who, token, url, ready] of [
      ['student', f.student.token, `/student/my-classes/detail/${teachers.pro.classId}`, /River essay|Describe your town/],
      ['student', f.student.token, `/student/assignments/qr/${essay.qrToken}`, /River essay/],
      ['student', f.student.token, `/student/my-classes/detail/${teachers.free.classId}`, /Free custom essay|Free speaking/],
      ['guest', null, `/student/assignments/qr/${essay.qrToken}`, /River essay/],
      ['guest', null, `/student/assignments/qr/${speaking.qrToken}/speaking`, /Describe your town/]
    ]) {
      const { page, context, seen } = await open(viewport, token, url, who);
      try {
        const loaded = await waitFor(() => page.evaluate(r => new RegExp(r).test(document.body.innerText), ready.source), 40000);
        await sleep(1500);
        const name = `${who}-${url.split('/').filter(Boolean).slice(-2).join('-').replace(/[a-f0-9]{24}|qa-[a-f0-9]+/g, 'id')}`;
        await shot(page, name, viewport, true);
        // GET /api/users/me is the caller's own user record: it carries that user's own aiConfig (the schema defaults for a student), as on the
        // base commit. Reported separately; it must never carry aiGrading or another user's data.
        const own = seen.bodies.filter(b => b.line.startsWith('GET /api/users/me '));
        for (const b of own) { const parsed = JSON.parse(b.body)?.data || {}; report.ownProfileAiConfig = { who, aiConfig: parsed.aiConfig ?? null, role: parsed.role }; }
        check(viewport, `${who}: own /api/users/me has no aiGrading (its own aiConfig is reported separately)`, own.every(b => !/aiGrading/.test(b.body)), own.map(b => b.line));
        const leaks = seen.bodies.filter(b => !b.line.startsWith('GET /api/users/me ') && LEAK.test(b.body)).map(b => b.line);
        check(viewport, `${who} ${url.replace(/[a-f0-9]{24}|qa-[a-f0-9]+/g, ':id')}: page loads; ${seen.bodies.length} API responses, none with AI grading data`,
          loaded && seen.bodies.length > 0 && leaks.length === 0, { loaded, responses: seen.bodies.map(b => b.line), leaks });
      } finally { await context.close(); }
    }
  }

  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`\n${report.checks.filter(c => c.ok).length}/${report.checks.length} checks passed; screenshots: ${report.screenshots.length}`);
  console.log('console errors:', report.console.length ? report.console : 'none');
  console.log('known console (not from this work):', [...new Set(report.knownConsole.map(l => l.replace(/^[^:]+: /, '')))].slice(0, 10));
  console.log('own profile aiConfig seen by a signed-in student (GET /api/users/me):', JSON.stringify(report.ownProfileAiConfig ?? null));
  console.log('failed API calls:', report.failedCalls.length ? [...new Set(report.failedCalls)] : 'none');
  await browser.close(); apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  fs.rmSync(path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH), { recursive: true, force: true });
  process.exit(report.failures.length ? 1 : 0);
})().catch(error => { console.error(error); process.exit(2); });
