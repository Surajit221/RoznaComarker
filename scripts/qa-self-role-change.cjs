'use strict';
// Real-browser QA of "Change my role" (self-service student <-> teacher), against the real backend code in-process with an in-memory
// database (like the other qa-*.cjs). No provider, email or other network call is made: any non-local fetch throws. Synthetic people only.
//   1. A student with no data at 360 and 1280: Profile > Security > Account type > Change my role; the dialog explains what happens;
//      confirming signs out to the login page's notice; the account is a teacher (same email), set up as at sign-up, audited; the old
//      session is refused; a new sign-in opens the teacher profile.
//   2. A student with a joined class and submitted work changes to teacher and back (signing in again each time): the class and the work are
//      there again, nothing was deleted.
//   3. A teacher with an active class: the dialog says the classes pause; after the change new members are refused and the members still
//      read; after changing back the class is there and takes members again.
//   4. A teacher with a renewing subscription and an institution role is refused, with how to fix each, and no way to change.
//   node scripts/qa-self-role-change.cjs [outputDir]   (needs the backend next to this repo, or QA_BACKEND, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const BACKEND = path.resolve(process.env.QA_BACKEND || path.join(__dirname, '../../backend'));
const FRONT_PORT = 4417;
Object.assign(process.env, { JWT_SECRET: 'self-role-change-qa', NODE_ENV: 'test', FRONTEND_URL: `http://localhost:${FRONT_PORT}`,
  UPLOAD_BASE_PATH: `uploads/self-role-change-qa-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000',
  AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000', SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000',
  BONUS_REWARD_ONBOARDING_ENABLED: 'true', BONUS_REWARD_ONBOARDING_AMOUNT: '5' });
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
const mongoose = need('node_modules/mongoose');
const User = need('src/models/user.model'), Class = need('src/models/class.model'), Assignment = need('src/models/assignment.model');
const Submission = need('src/models/Submission'), AdminAuditLog = need('src/models/AdminAuditLog'), Membership = need('src/models/membership.model');
const InstitutionMember = need('src/models/InstitutionMember');
const CreditWallet = need('src/models/CreditWallet'), BonusRewardGrant = need('src/models/BonusRewardGrant');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/self-role-change-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const VIEWPORTS = [{ name: '360', width: 360, height: 740, hasTouch: true }, { name: '1280', width: 1280, height: 900 }];
setTimeout(() => { console.error('qa-self-role-change: watchdog (10 min), stopping'); process.exit(2); }, 10 * 60 * 1000).unref();
const report = { flows: [], failures: [], notes: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KNOWN_CALL = /GET \/api\/(subscription\/me|credits\/wallet)[^ ]* 500/;
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet/i;
function step(flow, name, ok, detail) { flow.steps.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) }); if (!ok) report.failures.push(`${flow.name}: ${name}`); }

const TO_TEACHER = 'You will see the teacher pages. Classes you joined and your submitted work are not shown while you are a teacher.';
const TO_STUDENT = 'You will see the student pages. You cannot open your classes or use your plan and credits while you are a student.';
const PAUSE = 'Your classes will not accept new work or new students.';
const REMOVED = /data|removed|deleted|kept|free plan|change back later|contact an administrator|no classes or submissions/i;

(async () => {
  fs.mkdirSync(out, { recursive: true });
  await connectInMemoryMongo(); await seedTestPlans();
  const people = {};
  for (const viewport of VIEWPORTS) {
    const owner = await User.create({ firebaseUid: crypto.randomUUID(), email: `owner-${viewport.name}@example.com`, role: 'teacher', displayName: `Owner ${viewport.name}` });
    const fresh = await User.create({ firebaseUid: crypto.randomUUID(), email: `new-${viewport.name}@example.com`, role: 'student', displayName: `New Student ${viewport.name}` });
    const busy = await User.create({ firebaseUid: crypto.randomUUID(), email: `busy-${viewport.name}@example.com`, role: 'student', displayName: `Busy Student ${viewport.name}` });
    const classOwner = await User.create({ firebaseUid: crypto.randomUUID(), email: `class-owner-${viewport.name}@example.com`, role: 'teacher', displayName: `Class Owner ${viewport.name}` });
    const teacher = await User.create({ firebaseUid: crypto.randomUUID(), email: `t-${viewport.name}@example.com`, role: 'teacher', displayName: `Teacher ${viewport.name}`,
      stripeSubscriptionId: `sub_${viewport.name}`, stripeSubscriptionStatus: 'active', stripeCancelAtPeriodEnd: false });
    const klass = await Class.create({ name: `Class ${viewport.name}`, teacher: owner._id, joinCode: `RCQ${viewport.name}` });
    await Class.create({ name: `Own ${viewport.name}`, teacher: teacher._id, joinCode: `RCO${viewport.name}` });
    await Class.create({ name: `Old ${viewport.name}`, teacher: teacher._id, joinCode: `RCA${viewport.name}`, status: 'archived' });
    const assignment = await Assignment.create({ title: 'My town', class: klass._id, teacher: owner._id, qrToken: `qr-${crypto.randomUUID()}`, resourceType: 'essay' });
    await Membership.create({ class: klass._id, student: busy._id, status: 'active' });
    const paused = await Class.create({ name: `Pause ${viewport.name}`, teacher: classOwner._id, joinCode: `RCP${viewport.name}` });
    await Membership.create({ class: paused._id, student: busy._id, status: 'active' });
    await InstitutionMember.create({ institutionId: teacher._id, userId: teacher._id, role: 'TEACHER', status: 'ACTIVE' });
    await Submission.create({ class: klass._id, assignment: assignment._id, student: busy._id, status: 'submitted', submittedAt: new Date() });
    const token = u => signTestJwt({ id: u._id, role: u.role, firebaseUid: u.firebaseUid });
    people[viewport.name] = { fresh, busy, teacher, classOwner, joinCode: paused.joinCode, freshToken: token(fresh), busyToken: token(busy), teacherToken: token(teacher) };
  }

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
    await page.evaluateOnNewDocument(jwt => { if (!sessionStorage.getItem('qa-signed')) { localStorage.setItem('backend_jwt', jwt); sessionStorage.setItem('qa-signed', '1'); } }, token);
    const seen = { console: [], calls: [], posts: [] };
    page.on('console', msg => { if (msg.type() === 'error' && !KNOWN_CONSOLE.test(msg.text())) seen.console.push(msg.text().replace(/[a-f0-9]{24}/g, '<id>').slice(0, 220)); });
    page.on('pageerror', error => seen.console.push(`pageerror: ${String(error.message).slice(0, 220)}`));
    await page.setRequestInterception(true);
    page.on('request', req => {
      const target = new URL(req.url());
      if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) {
        if (req.method() === 'POST') seen.posts.push(target.pathname);
        return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
      }
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
      return req.abort();
    });
    page.on('response', res => {
      const target = new URL(res.url());
      const line = `${res.request().method()} ${target.pathname.replace(/[a-f0-9]{24}/g, ':id')} ${res.status()}`;
      if (target.pathname.startsWith('/api/') && res.status() >= 400 && !KNOWN_CALL.test(line)) seen.calls.push(line);
    });
    await page.bringToFront();
    await page.goto(`${base}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    return { page, context, seen };
  }
  const waitFor = async (fn, timeout = 30000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await fn().catch(() => false)) return true; await sleep(250); } return false; };
  const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const shot = (page, name) => page.screenshot({ path: path.join(out, `${name}.png`) });
  const dialogText = page => page.evaluate(() => document.querySelector('[data-change-role-dialog]')?.innerText || '');
  const finish = async (flow, opened) => {
    step(flow, 'no console errors', !opened.seen.console.length, opened.seen.console);
    if (opened.seen.calls.length) report.notes.push(`${flow.name} failed calls: ${[...new Set(opened.seen.calls)].join(', ')}`);
    await opened.context.close();
  };
  /** Opens the Security tab and scrolls to the Change my role button (clicking again until it shows: the page may still be loading). */
  async function toButton(page) {
    const found = await waitFor(async () => {
      if (await page.evaluate(() => Boolean([...document.querySelectorAll('[data-change-role]')].find(b => b.getClientRects().length)))) return true;
      await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.getClientRects().length && /security/i.test(b.textContent || ''))?.click());
      await sleep(500);
      return false;
    });
    await page.evaluate(() => [...document.querySelectorAll('[data-change-role]')].find(b => b.getClientRects().length)?.scrollIntoView({ block: 'center' }));
    await sleep(300);
    return found;
  }
  const sectionText = page => page.evaluate(() => [...document.querySelectorAll('[data-role-section]')].find(s => s.getClientRects().length)?.innerText || '');
  const clickTrigger = page => page.evaluate(() => [...document.querySelectorAll('[data-change-role]')].find(b => b.getClientRects().length)?.click());

  // ---- 1. A student with no data becomes a teacher ----
  for (const viewport of VIEWPORTS) {
    const p = people[viewport.name];
    const flow = { name: `student to teacher ${viewport.name}`, steps: [] }; report.flows.push(flow);
    const opened = await open(viewport, p.freshToken, '/student/my-profile');
    const { page } = opened;
    step(flow, 'the Change my role button is on the profile (Security area)', await toButton(page));
    const section = await sectionText(page);
    step(flow, 'the Account type box says the current role', section.includes('Your account is a student account.'), section);
    await shot(page, `student-account-type-${viewport.name}`);
    await clickTrigger(page);
    const shown = await waitFor(async () => (await dialogText(page)).includes('Change to teacher'));
    const text = await dialogText(page);
    step(flow, 'the dialog explains what happens', shown && text.includes('Change your role to teacher?') && text.includes(TO_TEACHER)
      && text.includes('You will be signed out. Sign in again to continue as a teacher.'), text);
    step(flow, 'no promise about data and no removed sentence', !REMOVED.test(text), text);
    step(flow, 'focus is in the dialog', await page.evaluate(() => Boolean(document.activeElement?.closest('[data-change-role-dialog]'))));
    step(flow, 'no horizontal overflow with the dialog open', (await overflow(page)) <= 1, await overflow(page));
    step(flow, 'nothing was sent before confirming', !opened.seen.posts.includes('/api/users/me/role-change'));
    await sleep(400);
    await shot(page, `student-dialog-${viewport.name}`);
    // Two quick clicks: one request.
    await page.evaluate(() => { const b = document.querySelector('[data-change-role-confirm]'); b?.click(); b?.click(); });
    const atLogin = await waitFor(async () => page.url().includes('/login') && Boolean(await page.$('[data-role-changed]')), 30000);
    step(flow, 'signed out to the login page', atLogin, page.url().replace(base, ''));
    const notice = await page.evaluate(() => document.querySelector('[data-role-changed]')?.innerText || '');
    step(flow, 'the login page asks to sign in again', notice.includes('Your role has been changed and you have been signed out.'), notice);
    step(flow, 'the stored session is gone', await page.evaluate(() => !localStorage.getItem('backend_jwt')));
    step(flow, 'one change request was sent (double click)', opened.seen.posts.filter(x => x === '/api/users/me/role-change').length === 1,
      opened.seen.posts.filter(x => x === '/api/users/me/role-change').length);
    step(flow, 'no horizontal overflow on the login page', (await overflow(page)) <= 1, await overflow(page));
    await sleep(500);
    await shot(page, `student-login-role-changed-${viewport.name}`);
    const doc = await User.findById(p.fresh._id).lean();
    step(flow, 'the same account is now a teacher', doc.role === 'teacher' && doc.email === p.fresh.email && doc.firebaseUid === p.fresh.firebaseUid, { role: doc.role });
    step(flow, 'teacher setup as at sign-up: plan, wallet, one bonus', Boolean(doc.plan) && Boolean(await CreditWallet.exists({ userId: doc._id }))
      && (await BonusRewardGrant.countDocuments({ userId: doc._id, eventType: 'ONBOARDING_COMPLETION' })) === 1);
    const audit = await AdminAuditLog.find({ targetId: String(doc._id) }).lean();
    step(flow, 'one audit entry by the owner (old and new role)', audit.length === 1 && audit[0].action === 'USER_ROLE_CHANGED_SELF'
      && String(audit[0].adminUserId) === String(doc._id) && audit[0].before?.role === 'student' && audit[0].after?.role === 'teacher');
    const stale = await localFetch(`${apiBase}/api/users/me`, { headers: { Authorization: `Bearer ${p.freshToken}` } });
    step(flow, 'the old session is refused', stale.status === 401, stale.status);
    await finish(flow, opened);

    // Signing in again (a new token) opens the teacher profile with the teacher role.
    const again = { name: `signed in again as teacher ${viewport.name}`, steps: [] }; report.flows.push(again);
    await sleep(1100);
    const reopened = await open(viewport, signTestJwt({ id: doc._id, role: 'teacher', firebaseUid: doc.firebaseUid }), '/teacher/my-profile');
    step(again, 'the teacher profile opens', await toButton(reopened.page));
    const teacherSection = await sectionText(reopened.page);
    step(again, 'it says the account is a teacher', teacherSection.includes('Your account is a teacher account.'), teacherSection);
    step(again, 'still on the teacher page', reopened.page.url().includes('/teacher/my-profile'), reopened.page.url().replace(base, ''));
    await shot(reopened.page, `teacher-profile-after-change-${viewport.name}`);
    await finish(again, reopened);
  }

  const sign = async user => { await sleep(1100); const doc = await User.findById(user._id).lean(); return signTestJwt({ id: doc._id, role: doc.role, firebaseUid: doc.firebaseUid }); };
  const call = async (token, url, body) => { const res = await localFetch(`${apiBase}${url}`, { method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json().catch(() => ({})) }; };
  const counts = async () => JSON.stringify(Object.fromEntries(await Promise.all([User, Class, Assignment, Membership, Submission].map(async m => [m.modelName, await m.countDocuments()]))));
  /** One change in the browser: profile, dialog (its text is checked), confirm, login notice. Returns the new session's token. */
  async function changeInBrowser(viewport, user, token, from, name, checkText) {
    const to = from === 'student' ? 'teacher' : 'student';
    const flow = { name: `${name} ${viewport.name}`, steps: [] }; report.flows.push(flow);
    const opened = await open(viewport, token, `/${from}/my-profile`);
    const { page } = opened;
    step(flow, 'the Change my role button is on the profile', await toButton(page));
    const section = await sectionText(page);
    step(flow, 'the Account type text has no untrue condition', !REMOVED.test(section), section);
    await clickTrigger(page);
    const shown = await waitFor(async () => (await dialogText(page)).includes(`Change to ${to}`));
    const text = await dialogText(page);
    step(flow, 'the dialog says what changes', shown && checkText(text) && text.includes(`Sign in again to continue as a ${to}.`), text);
    step(flow, 'no promise about data and no removed sentence', !REMOVED.test(text), text);
    step(flow, 'no horizontal overflow', (await overflow(page)) <= 1, await overflow(page));
    await sleep(400);
    await shot(page, `${name.replace(/ /g, '-')}-${viewport.name}`);
    await page.evaluate(() => document.querySelector('[data-change-role-confirm]')?.click());
    step(flow, 'signed out to the login page', await waitFor(async () => page.url().includes('/login') && Boolean(await page.$('[data-role-changed]'))), page.url().replace(base, ''));
    step(flow, `the account is a ${to}`, (await User.findById(user._id).lean()).role === to);
    step(flow, 'the old session is refused', (await call(token, '/api/users/me')).status === 401);
    await finish(flow, opened);
    return { token: await sign(user), flow };
  }

  // ---- 2. A student with a class and submitted work: to teacher and back ----
  for (const viewport of VIEWPORTS) {
    const p = people[viewport.name], before = await counts();
    const mine = async token => [(await call(token, '/api/memberships/mine')), (await call(token, '/api/submissions/my'))].map(r => r.status === 200 ? r.body.data.length : r.status);
    const first = JSON.stringify(await mine(p.busyToken));
    const teacher = await changeInBrowser(viewport, p.busy, p.busyToken, 'student', 'busy student to teacher', text => text.includes(TO_TEACHER));
    step(teacher.flow, 'student pages answer 403 to the new session', JSON.stringify(await mine(teacher.token)) === '[403,403]', await mine(teacher.token));
    const back = await changeInBrowser(viewport, p.busy, teacher.token, 'teacher', 'busy student back', text => text.includes(TO_STUDENT) && !text.includes(PAUSE));
    step(back.flow, 'the classes and the work are there again', JSON.stringify(await mine(back.token)) === first && first === '[2,1]', { first, now: await mine(back.token) });
    step(back.flow, 'nothing was deleted', await counts() === before, { before, after: await counts() });
  }

  // ---- 3. A teacher with an active class: paused, then open again ----
  for (const viewport of VIEWPORTS) {
    const p = people[viewport.name], before = await counts();
    const student = await changeInBrowser(viewport, p.classOwner, await sign(p.classOwner), 'teacher', 'teacher with a class to student', text => text.includes(`${TO_STUDENT} ${PAUSE}`));
    const other = await User.create({ firebaseUid: crypto.randomUUID(), email: `joiner-${viewport.name}@example.com`, role: 'student', displayName: 'Joiner' });
    const joiner = await sign(other);
    const refused = await call(joiner, '/api/memberships/join', { joinCode: p.joinCode });
    step(student.flow, 'a new student cannot join the paused class', refused.status === 403 && refused.body.code === 'TEACHER_ACCOUNT_INACTIVE', refused.body);
    step(student.flow, 'the owner cannot join it either', (await call(student.token, '/api/memberships/join', { joinCode: p.joinCode })).body.code === 'OWN_CLASS');
    step(student.flow, 'its members still see it', (await call(await sign(p.busy), '/api/memberships/mine')).body.data?.length === 2);
    const back = await changeInBrowser(viewport, p.classOwner, student.token, 'student', 'teacher with a class back', text => text.includes(TO_TEACHER));
    step(back.flow, 'the class is there again', (await call(back.token, '/api/classes/mine')).body.data?.length === 1);
    step(back.flow, 'it takes new members again', (await call(joiner, '/api/memberships/join', { joinCode: p.joinCode })).status === 200);
    await Membership.deleteOne({ student: other._id }); await User.deleteOne({ _id: other._id });
    step(back.flow, 'nothing was deleted', await counts() === before, { before, after: await counts() });
  }

  // ---- 4. Refused: a renewing subscription and an institution role ----
  for (const viewport of VIEWPORTS) {
    const p = people[viewport.name];
    const flow = { name: `teacher with a subscription refused ${viewport.name}`, steps: [] }; report.flows.push(flow);
    const opened = await open(viewport, p.teacherToken, '/teacher/my-profile');
    const { page } = opened;
    step(flow, 'the Change my role button is on the profile', await toButton(page));
    await shot(page, `teacher-account-type-${viewport.name}`);
    await clickTrigger(page);
    const shown = await waitFor(async () => (await dialogText(page)).includes('You cannot change your role to student yet:'));
    const text = await dialogText(page);
    step(flow, 'the dialog says what to fix', shown && text.includes('Turn off renewal first on the Account & Plan page.')
      && text.includes('Ask your institution administrator to remove you first.'), text);
    step(flow, 'it does not mention classes or submissions', !/class|submission/i.test(text), text);
    step(flow, 'there is no way to change', await page.evaluate(() => !document.querySelector('[data-change-role-confirm]')));
    step(flow, 'no horizontal overflow', (await overflow(page)) <= 1, await overflow(page));
    await sleep(400);
    await shot(page, `teacher-refused-${viewport.name}`);
    await page.evaluate(() => [...document.querySelectorAll('[data-change-role-dialog] button')].find(b => b.textContent.trim() === 'Close')?.click());
    await sleep(500);
    step(flow, 'Close returns focus to the Change my role button', await page.evaluate(() => document.activeElement?.hasAttribute('data-change-role')));
    step(flow, 'nothing was sent', !opened.seen.posts.includes('/api/users/me/role-change'));
    step(flow, 'the role is unchanged', (await User.findById(p.teacher._id).lean()).role === 'teacher');
    await finish(flow, opened);
  }

  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  const steps = report.flows.reduce((n, f) => n + f.steps.length, 0);
  console.log(JSON.stringify({ flows: report.flows.length, steps, failures: report.failures, notes: report.notes }, null, 2));
  await browser.close(); apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  await mongoose.disconnect().catch(() => {});
  fs.rmSync(path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH), { recursive: true, force: true });
  process.exit(report.failures.length ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
