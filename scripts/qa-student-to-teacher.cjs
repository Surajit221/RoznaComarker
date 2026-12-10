'use strict';
// Real-browser QA of the admin "Change to teacher" (student account to teacher account), against the real backend code in-process with an
// in-memory database (like the other qa-*.cjs). No network call leaves the machine; synthetic people only.
// At 360 and 1280 px:
//   1. Admin > Accounts: search by name and by email, the role in words, "Change to teacher" only for the student, the confirmation (names
//      the user, says what will happen, focus on Cancel, fits the screen), confirm, the row now says Teacher; no overflow, no console errors.
//   2. The converted person's open student session: after the change the next page load signs them out (old token refused) and shows login.
//      "Signing in again" is simulated by storing the token /api/auth/login would issue (Firebase is not used here): teacher pages open,
//      a student page sends them to the teacher area.
//   3. A teacher opening /admin/accounts is sent away by the page guard; the API answers 403.
//   node scripts/qa-student-to-teacher.cjs [outputDir]     (needs the backend next to this repo, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(__dirname, '../../backend');
const FRONT_PORT = 4415;
Object.assign(process.env, { JWT_SECRET: 'student-to-teacher-qa', NODE_ENV: 'test', FRONTEND_URL: `http://localhost:${FRONT_PORT}`,
  UPLOAD_BASE_PATH: `uploads/student-to-teacher-qa-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000',
  AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000', SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000' });
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};

const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer'), jwt = need('node_modules/jsonwebtoken');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const User = need('src/models/user.model'), Class = need('src/models/class.model'), Membership = need('src/models/membership.model');
const Assignment = need('src/models/assignment.model'), Submission = need('src/models/Submission');
const AdminAuditLog = need('src/models/AdminAuditLog'), CreditWallet = need('src/models/CreditWallet');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/student-to-teacher-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const VIEWPORTS = [{ name: '360', width: 360, height: 740, hasTouch: true }, { name: '1280', width: 1280, height: 900 }];
setTimeout(() => { console.error('qa-student-to-teacher: watchdog (12 min), stopping'); process.exit(2); }, 12 * 60 * 1000).unref();
const report = { flows: [], failures: [], notes: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KNOWN_CALL = /GET \/api\/(subscription\/me|credits\/wallet)[^ ]* 500/;
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet|firebase/i;
function step(flow, name, ok, detail) { flow.steps.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) }); if (!ok) report.failures.push(`${flow.name}: ${name}`); }
const token = (user, secondsAgo = 0) => jwt.sign({ id: String(user._id), firebaseUid: user.firebaseUid, role: user.role, iat: Math.floor(Date.now() / 1000) - secondsAgo },
  process.env.JWT_SECRET, { expiresIn: '7d' });

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
  await connectInMemoryMongo(); await seedTestPlans();
  const admin = await User.create({ firebaseUid: 'qa-admin', email: 'admin@example.test', role: 'admin', displayName: 'Admin One' });
  const teacher = await User.create({ firebaseUid: 'qa-teacher', email: 'teacher@example.test', role: 'teacher', displayName: 'Ms Rahman' });
  const klass = await Class.create({ name: 'Writing 7B', teacher: teacher._id, joinCode: 'QA7B' });
  const assignment = await Assignment.create({ title: 'Weekend essay', writingType: 'essay', deadline: new Date(Date.now() + 86400000), class: klass._id, teacher: teacher._id, qrToken: 'qa-stt' });
  const students = {};
  for (const v of VIEWPORTS) {
    students[v.name] = await User.create({ firebaseUid: `qa-student-${v.name}`, email: `ana.lima.${v.name}@example.test`, role: 'student', displayName: `Ana Lima ${v.name}` });
    await Membership.create({ student: students[v.name]._id, class: klass._id, status: 'active' });
    await Submission.create({ student: students[v.name]._id, assignment: assignment._id, class: klass._id, status: 'submitted', submittedAt: new Date() });
  }

  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const base = `http://localhost:${FRONT_PORT}`;

  async function open(viewport, jwtValue, url) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: viewport.width, height: viewport.height, hasTouch: Boolean(viewport.hasTouch), isMobile: Boolean(viewport.hasTouch) });
    if (jwtValue) await page.evaluateOnNewDocument(value => { if (!sessionStorage.getItem('qa-seeded')) { localStorage.setItem('backend_jwt', value); sessionStorage.setItem('qa-seeded', '1'); } }, jwtValue);
    const seen = { console: [], calls: [] };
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
    page.on('response', res => {
      const target = new URL(res.url());
      const line = `${res.request().method()} ${target.pathname.replace(/[a-f0-9]{24}/g, ':id')} ${res.status()}`;
      if (target.pathname.startsWith('/api/') && res.status() >= 400 && !KNOWN_CALL.test(line)) seen.calls.push(line);
    });
    await page.goto(`${base}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    return { page, context, seen };
  }
  const waitFor = async (fn, timeout = 30000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await fn().catch(() => false)) return true; await sleep(250); } return false; };
  const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const finish = async (flow, opened, allowedCalls = /$^/) => {
    step(flow, 'no console errors', !opened.seen.console.length, opened.seen.console);
    const calls = [...new Set(opened.seen.calls)].filter(c => !allowedCalls.test(c));
    if (calls.length) report.notes.push(`${flow.name} failed calls: ${calls.join(', ')}`);
    await opened.context.close();
  };

  for (const viewport of VIEWPORTS) {
    const student = students[viewport.name];
    // ---- 2a. The student is signed in (a token from earlier) and on a student page ----
    const studentFlow = { name: `student session ${viewport.name}`, steps: [] }; report.flows.push(studentFlow);
    const session = await open(viewport, token(student, 120), '/student/my-classes');
    await waitFor(() => session.page.evaluate(() => /Writing 7B/.test(document.body.innerText)));
    step(studentFlow, 'before: the student sees their class', await session.page.evaluate(() => /Writing 7B/.test(document.body.innerText)));

    // ---- 1. Admin > Accounts ----
    const flow = { name: `admin accounts ${viewport.name}`, steps: [] }; report.flows.push(flow);
    const opened = await open(viewport, token(admin), '/admin/accounts');
    const { page } = opened;
    const listed = await waitFor(() => page.evaluate(() => document.querySelectorAll('[data-account]').length > 0));
    step(flow, 'the account list loads', listed);
    const search = async q => {
      await page.evaluate(() => { const i = document.querySelector('#account-search'); i.value = ''; i.dispatchEvent(new Event('input')); });
      await page.type('#account-search', q);
      await page.keyboard.press('Enter');
      await sleep(800);
      return page.evaluate(() => [...document.querySelectorAll('[data-account]')].map(r => ({ email: r.getAttribute('data-account'),
        role: r.querySelector('.role-badge')?.textContent.trim(), button: Boolean(r.querySelector('[data-change-to-teacher]')) })));
    };
    const byName = await search(`Ana Lima ${viewport.name}`);
    step(flow, 'search by name finds the student, role in words, with "Change to teacher"', byName.length === 1 && byName[0].role === 'Role: Student' && byName[0].button, byName);
    const byTeacher = await search('teacher@example.test');
    step(flow, 'a teacher account has no "Change to teacher"', byTeacher.length === 1 && byTeacher[0].role === 'Role: Teacher' && !byTeacher[0].button, byTeacher);
    const byAdmin = await search('admin@example.test');
    step(flow, 'an admin account has no "Change to teacher"', byAdmin.length === 1 && byAdmin[0].role === 'Role: Admin' && !byAdmin[0].button, byAdmin);
    const byEmail = await search(student.email);
    step(flow, 'search by email finds the student', byEmail.length === 1 && byEmail[0].email === student.email, byEmail);
    step(flow, 'no horizontal overflow (list)', (await overflow(page)) <= 1, await overflow(page));
    await page.screenshot({ path: path.join(out, `accounts-${viewport.name}-list.png`) });

    await page.click('[data-change-to-teacher]');
    const dialogOpen = await waitFor(() => page.evaluate(() => Boolean(document.querySelector('[role="alertdialog"]'))));
    step(flow, 'the confirmation opens', dialogOpen);
    const d = await page.evaluate(() => {
      const el = document.querySelector('[role="alertdialog"]'); const r = el.getBoundingClientRect();
      return { title: el.querySelector('h2').textContent.trim(), text: el.innerText, focus: document.activeElement?.hasAttribute('data-cancel'),
        inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, modal: el.getAttribute('aria-modal') };
    });
    step(flow, 'it names the user and says what will happen', d.title === `Change Ana Lima ${viewport.name} to a teacher?` && d.text.includes(student.email)
      && /same login, email and account ID/.test(d.text) && /signed out on every device/.test(d.text) && /1 class joined, 1 submission and 0 notifications/.test(d.text)
      && /no grade changes/.test(d.text), d);
    step(flow, 'focus starts on Cancel; modal; fits the screen', d.focus && d.modal === 'true' && d.inside, { focus: d.focus, inside: d.inside });
    await page.keyboard.press('Tab');
    const tabbed = await page.evaluate(() => document.activeElement?.hasAttribute('data-confirm'));
    await page.keyboard.press('Tab');
    const wrapped = await page.evaluate(() => document.activeElement?.hasAttribute('data-cancel'));
    step(flow, 'keyboard: Tab moves to the confirm button and stays inside the dialog', tabbed && wrapped, { tabbed, wrapped });
    await page.screenshot({ path: path.join(out, `accounts-${viewport.name}-confirm.png`) });
    await page.evaluate(() => { const b = document.querySelector('[data-confirm]'); b.click(); b.click(); });
    const closed = await waitFor(() => page.evaluate(() => !document.querySelector('[role="alertdialog"]')));
    step(flow, 'confirm closes the dialog', closed);
    await sleep(500);
    const after = await page.evaluate(() => [...document.querySelectorAll('[data-account]')].map(r => ({ role: r.querySelector('.role-badge')?.textContent.trim(), button: Boolean(r.querySelector('[data-change-to-teacher]')) })));
    step(flow, 'the row now says Teacher, no button', after.length === 1 && after[0].role === 'Role: Teacher' && !after[0].button, after);
    const dbUser = await User.findById(student._id).lean();
    step(flow, 'database: same id and email, role teacher; one audit record; a wallet', dbUser.role === 'teacher' && dbUser.email === student.email
      && await AdminAuditLog.countDocuments({ targetId: String(student._id) }) === 1 && await CreditWallet.countDocuments({ userId: student._id }) === 1);
    step(flow, 'no horizontal overflow (after)', (await overflow(page)) <= 1, await overflow(page));
    await page.screenshot({ path: path.join(out, `accounts-${viewport.name}-after.png`) });
    await finish(flow, opened);

    // ---- 2b. The student's open session after the change ----
    await session.page.reload({ waitUntil: 'domcontentloaded' });
    const toLogin = await waitFor(() => session.page.evaluate(() => location.pathname.startsWith('/login')), 30000);
    const tokenLeft = await session.page.evaluate(() => localStorage.getItem('backend_jwt'));
    step(studentFlow, 'after: the old token is refused; signed out and shown the login page', toLogin && !tokenLeft, { url: await session.page.evaluate(() => location.pathname), tokenLeft: Boolean(tokenLeft) });
    await session.page.screenshot({ path: path.join(out, `student-session-${viewport.name}-signed-out.png`) });
    // "Sign in again": the token /api/auth/login issues for this account now.
    const converted = await User.findById(student._id);
    await session.page.evaluate(value => localStorage.setItem('backend_jwt', value), token(converted));
    await session.page.goto(`${base}/student/my-classes`, { waitUntil: 'domcontentloaded' });
    const teacherArea = await waitFor(() => session.page.evaluate(() => location.pathname.startsWith('/teacher')), 30000);
    step(studentFlow, 'signed in again: a student page sends them to the teacher area', teacherArea, await session.page.evaluate(() => location.pathname));
    await waitFor(() => session.page.evaluate(() => /class/i.test(document.body.innerText)), 15000);
    await sleep(1500);
    step(studentFlow, 'teacher page: no horizontal overflow', (await overflow(session.page)) <= 1, await overflow(session.page));
    await session.page.screenshot({ path: path.join(out, `student-session-${viewport.name}-now-teacher.png`) });
    // The 401 of the old token on reload is the intended sign-out. The app's existing request logging prints one console error per
    // request refused at that moment (the same lines an expired token gives today): recorded as notes with their cause, not hidden.
    const expected = session.seen.console.filter(line => /^\[(getMeProfile|listMyNotifications|getUnreadCount)\] HTTP error/.test(line));
    if (expected.length) report.notes.push(`${studentFlow.name}: console errors from the refused old token (401 AUTH_EXPIRED, intended sign-out): ${expected.join(' | ')}`);
    session.seen.console = session.seen.console.filter(line => !expected.includes(line));
    await finish(studentFlow, session, / 401$/);
  }

  // ---- 3. Not an admin ----
  {
    const flow = { name: 'teacher opens admin accounts', steps: [] }; report.flows.push(flow);
    const opened = await open(VIEWPORTS[1], token(teacher), '/admin/accounts');
    await sleep(3000);
    const where = await opened.page.evaluate(() => location.pathname);
    step(flow, 'the page guard sends a teacher away', !where.startsWith('/admin'), where);
    const api = await localFetch(`${apiBase}/api/admin/users?q=ana`, { headers: { Authorization: `Bearer ${token(teacher)}` } });
    step(flow, 'the API answers 403', api.status === 403, api.status);
    await finish(flow, opened);
  }

  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
  apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  fs.rmSync(uploadRoot, { recursive: true, force: true });
  process.exitCode = report.failures.length ? 1 : 0;
})().catch(error => { console.error(`qa-student-to-teacher failed: ${error?.stack || error}`); process.exit(1); });
