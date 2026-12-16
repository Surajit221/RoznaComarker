'use strict';
// Account switch without a page reload: nothing the previous account loaded may reach the next one (class lists, header credits,
// dashboards, live notifications), in the same tab, after a sign-up, after an expired session, between two students and across two tabs.
//   node scripts/qa-account-switch.cjs <buildDir> <outDir>
// Prints a report of named checks (also <outDir>/report.json) and exits 1 when one fails. Screenshots at 1280 and 360 px in <outDir>.
// Real backend code in-process with an in-memory database and made-up people. Firebase's sign-in REST calls are answered locally and
// POST /api/auth/login is stubbed (it needs Firebase Admin): it finds or creates the user by Firebase uid like verifyFirebaseToken.
// Every other non-local request is aborted; any non-local fetch from the backend throws.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const BACKEND = path.resolve(__dirname, '../../backend');
const [buildArg, outArg] = process.argv.slice(2);
if (!buildArg || !outArg) { console.error('usage: node scripts/qa-account-switch.cjs <buildDir> <outDir>'); process.exit(2); }
const BUILD = path.resolve(buildArg), OUT = path.resolve(outArg);
const FRONT_PORT = 4434;
const HOLD_MS = 2000; // B's /users/me, /credits/wallet and /subscription/me are held this long, so a header still showing A's values is visible
Object.assign(process.env, { JWT_SECRET: 'qa-account-switch', NODE_ENV: 'test', FRONTEND_URL: `http://localhost:${FRONT_PORT}`,
  UPLOAD_BASE_PATH: `uploads/qa-account-switch-${process.pid}` });
for (const name of ['SENSITIVE', 'AUTH_READ', 'AUTH_WRITE', 'SSE_TOKEN', 'COARSE_IP', 'BASELINE']) process.env[`${name}_RATE_LIMIT_MAX`] = '1000000';
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};
globalThis.jest = { fn: impl => (...args) => (impl ? impl(...args) : undefined), mock: () => {} };
const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer'), jwt = need('node_modules/jsonwebtoken');
const logger = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof logger[level] === 'function') logger[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { signTestJwt } = need('tests/helpers/auth');
const { publishToUser } = need('src/services/notificationRealtime.service');
const User = need('src/models/user.model'), Class = need('src/models/class.model'), Assignment = need('src/models/assignment.model');
const Submission = need('src/models/Submission'), Membership = need('src/models/membership.model'), CreditWallet = need('src/models/CreditWallet');
setTimeout(() => { console.error('qa-account-switch: watchdog (15 min), stopping'); process.exit(2); }, 15 * 60 * 1000).unref();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const b64u = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const report = { checks: [], info: {}, console: {} };
const check = (scenario, name, pass, detail) => report.checks.push({ scenario, name, pass: Boolean(pass), ...(detail === undefined ? {} : { detail }) });

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  await connectInMemoryMongo(); await seedTestPlans();
  const firebaseUsers = new Map(); // email -> { uid, email, verified }
  const label = new Map(); // backend user id -> label
  const person = async (email, role, name) => {
    const user = await User.create({ firebaseUid: `fb-${crypto.randomUUID().slice(0, 8)}`, email, role, displayName: name });
    firebaseUsers.set(email, { uid: user.firebaseUid, email, verified: true }); label.set(String(user._id), name);
    return user;
  };
  const A = await person('teacher-a@example.test', 'teacher', 'Teacher Alpha');
  const start = new Date();
  await CreditWallet.create({ userId: A._id, monthlyCredits: 500, monthlyCreditsUsed: 13, bonusCredits: 0, billingCycleStart: start,
    billingCycleEnd: new Date(Date.now() + 20 * 86400000), lastCreditReset: start });
  const S1 = await person('student-one@example.test', 'student', 'Student One');
  await person('student-two@example.test', 'student', 'Student Two');
  for (const [i, name] of ['ZZALPHA-CLASS-ONE', 'ZZALPHA-CLASS-TWO'].entries()) {
    const klass = await Class.create({ name, teacher: A._id, joinCode: `QS${i}${crypto.randomBytes(3).toString('hex')}`.toUpperCase() });
    const assignment = await Assignment.create({ title: `ZZALPHA-ASSIGNMENT-${i}`, class: klass._id, teacher: A._id, qrToken: `qr-${crypto.randomUUID()}`, resourceType: 'essay' });
    await Membership.create({ class: klass._id, student: S1._id, status: 'active' });
    await Submission.create({ class: klass._id, assignment: assignment._id, student: S1._id, status: 'submitted', submittedAt: new Date() });
  }

  const frontend = express();
  frontend.use(express.static(BUILD));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(BUILD, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0); const frontServer = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`, base = `http://localhost:${FRONT_PORT}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });

  const byUid = uid => [...firebaseUsers.values()].find(user => user.uid === uid);
  const claims = token => { try { return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString()); } catch { return null; } };
  function idToken(user) {
    const now = Math.floor(Date.now() / 1000);
    return `${b64u({ alg: 'RS256', typ: 'JWT', kid: 'local' })}.${b64u({ iss: 'https://securetoken.google.com/local', aud: 'local', auth_time: now,
      user_id: user.uid, sub: user.uid, iat: now, exp: now + 3600, email: user.email, email_verified: user.verified,
      firebase: { identities: { email: [user.email] }, sign_in_provider: 'password' } })}.c2ln`;
  }
  const who = header => { const c = claims(String(header || '').replace(/^Bearer /, '')); return c ? (label.get(String(c.id)) || 'firebase') : 'none'; };

  /** Answers one page's requests: Firebase REST locally, the API through the in-process backend, everything else aborted. */
  async function route(page, scenario) {
    const errors = report.console[scenario] = report.console[scenario] || [];
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text().slice(0, 200)); });
    page.on('pageerror', error => errors.push(`pageerror ${String(error.message).slice(0, 200)}`));
    await page.setRequestInterception(true);
    page.on('request', async req => {
      const url = new URL(req.url());
      const cors = { 'Access-Control-Allow-Origin': req.headers().origin || base, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
      const json = (status, body) => req.respond({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
      if (req.method() === 'OPTIONS' && !url.pathname.startsWith('/api/')) return req.respond({ status: 204, headers: cors, body: '' });
      if (url.hostname === 'identitytoolkit.googleapis.com') {
        const body = JSON.parse(req.postData() || '{}'), op = url.pathname.split(':').pop();
        if (op === 'signInWithPassword') {
          const user = firebaseUsers.get(body.email);
          if (!user) return json(400, { error: { code: 400, message: 'INVALID_LOGIN_CREDENTIALS' } });
          return json(200, { kind: 'identitytoolkit#VerifyPasswordResponse', localId: user.uid, email: user.email, displayName: '', idToken: idToken(user), registered: true, refreshToken: `rt.${user.uid}`, expiresIn: '3600' });
        }
        if (op === 'signUp') {
          if (firebaseUsers.has(body.email)) return json(400, { error: { code: 400, message: 'EMAIL_EXISTS' } });
          const user = { uid: `fb-new-${crypto.randomUUID().slice(0, 8)}`, email: body.email, verified: false };
          firebaseUsers.set(user.email, user);
          return json(200, { kind: 'identitytoolkit#SignupNewUserResponse', localId: user.uid, email: user.email, idToken: idToken(user), refreshToken: `rt.${user.uid}`, expiresIn: '3600' });
        }
        if (op === 'sendOobCode') return json(200, { kind: 'identitytoolkit#GetOobConfirmationCodeResponse', email: body.email || '' });
        if (op === 'lookup') {
          const user = byUid(claims(body.idToken)?.sub);
          if (!user) return json(400, { error: { code: 400, message: 'INVALID_ID_TOKEN' } });
          const now = String(Date.now());
          return json(200, { kind: 'identitytoolkit#GetAccountInfoResponse', users: [{ localId: user.uid, email: user.email, emailVerified: user.verified, passwordUpdatedAt: Date.now(),
            providerUserInfo: [{ providerId: 'password', federatedId: user.email, email: user.email, rawId: user.email }], validSince: '0', lastLoginAt: now, createdAt: now, lastRefreshAt: new Date().toISOString() }] });
        }
        return json(200, {});
      }
      if (url.hostname === 'securetoken.googleapis.com') {
        const user = byUid((new URLSearchParams(req.postData() || '').get('refresh_token') || '').replace(/^rt\./, ''));
        if (!user) return json(400, { error: { message: 'INVALID_REFRESH_TOKEN' } });
        const token = idToken(user);
        return json(200, { access_token: token, expires_in: '3600', token_type: 'Bearer', refresh_token: `rt.${user.uid}`, id_token: token, user_id: user.uid, project_id: 'local' });
      }
      if (url.pathname.startsWith('/api/')) {
        if (url.pathname === '/api/auth/login' && req.method() === 'POST') {
          const firebaseUser = byUid(claims(String(req.headers().authorization || '').replace(/^Bearer /, ''))?.sub);
          if (!firebaseUser) return json(401, { success: false, code: 'AUTH_INVALID' });
          let user = await User.findOne({ firebaseUid: firebaseUser.uid });
          if (!user) { user = await User.create({ firebaseUid: firebaseUser.uid, email: firebaseUser.email }); label.set(String(user._id), firebaseUser.email); }
          return json(200, { success: true, token: signTestJwt({ id: user._id, firebaseUid: user.firebaseUid, role: user.role }), user: { id: user._id, email: user.email, role: user.role } });
        }
        const caller = who(req.headers().authorization);
        if (caller !== 'Teacher Alpha' && caller !== 'none' && /^\/api\/(users\/me|credits\/wallet|subscription\/me)$/.test(url.pathname)) await sleep(HOLD_MS);
        return req.continue({ url: `${apiBase}${url.pathname}${url.search}` });
      }
      if (['127.0.0.1', 'localhost'].includes(url.hostname) || ['data:', 'blob:'].includes(url.protocol)) return req.continue();
      if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
      return req.abort();
    });
  }
  async function openPage(context, scenario) {
    const page = await context.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await route(page, scenario);
    return page;
  }
  const waitFor = async (fn, timeout = 30000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await fn().catch(() => false)) return true; await sleep(100); } return false; };
  const at = page => { const u = new URL(page.url()); return u.protocol === 'about:' ? 'about:blank' : u.pathname + u.search; };
  const cards = page => page.evaluate(() => [...new Set([...document.querySelectorAll('.teacher-class-card')].filter(e => e.getClientRects().length)
    .map(e => e.innerText.replace(/\s+/g, ' ').trim().slice(0, 60)))]);
  const bodyHas = (page, text) => page.evaluate(t => document.body.innerText.includes(t), text);
  const creditsShown = page => page.evaluate(() => (document.body.innerText.match(/(\d+) credits left/) || [])[1] || null);
  const notice = page => page.evaluate(() => { const n = document.querySelector('[data-account-changed-notice]'); return n && n.getClientRects().length ? n.innerText.replace(/\s+/g, ' ').trim() : null; });
  async function shots(page, name) {
    await page.screenshot({ path: path.join(OUT, `${name}-1280.png`) });
    await page.setViewport({ width: 360, height: 780 }); await sleep(400);
    await page.screenshot({ path: path.join(OUT, `${name}-360.png`) });
    await page.setViewport({ width: 1280, height: 900 }); await sleep(200);
  }
  const nav = (page, name) => page.evaluate(n => document.querySelector(`a.nav-link[aria-label="${n}"]`)?.click(), name);
  const settle = page => waitFor(async () => (await cards(page)).length > 0, 6000).then(() => sleep(800));
  async function fill(page, email) {
    await waitFor(async () => Boolean(await page.$('input[formcontrolname="email"]')));
    await page.click('input[formcontrolname="email"]', { clickCount: 3 }); await page.type('input[formcontrolname="email"]', email);
    await page.click('input[formcontrolname="password"]', { clickCount: 3 }); await page.type('input[formcontrolname="password"]', 'made-up-pass-123');
  }
  async function signIn(page, email, landing) {
    if (!at(page).startsWith('/login')) await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded' });
    await fill(page, email); await page.click('button[type="submit"].login-primary');
    return waitFor(async () => at(page).startsWith(landing));
  }
  async function chooseTeacher(page) {
    if (!(await waitFor(async () => at(page).startsWith('/select-role') && Boolean(await page.$('.role-card'))))) return `no role choice (${at(page)})`;
    await page.evaluate(() => [...document.querySelectorAll('.role-card')].find(b => /teacher/i.test(b.textContent || ''))?.click());
    await waitFor(async () => page.evaluate(() => !document.querySelector('.continue-button')?.disabled));
    await page.click('.continue-button');
    return (await waitFor(async () => at(page).startsWith('/teacher/my-classes'))) ? 'ok' : `landed ${at(page)}`;
  }
  async function signOut(page) {
    await page.evaluate(() => document.querySelector('img[alt="User profile"]')?.parentElement?.click());
    const item = () => [...document.querySelectorAll('div')].find(d => d.textContent?.trim() === 'Sign out' && d.getClientRects().length);
    await waitFor(async () => page.evaluate(`(${item})() !== undefined`));
    await page.evaluate(`(${item})()?.click()`);
    return waitFor(async () => at(page).startsWith('/login'));
  }
  /** Teacher A: My Classes, then a class page (starts the live notification stream), then My Classes again. */
  async function teacherASession(page, scenario) {
    check(scenario, 'A signs in', await signIn(page, A.email, '/teacher/my-classes'));
    await settle(page); await sleep(1200);
    const aView = { cards: await cards(page), credits: await creditsShown(page) };
    report.info[`${scenario}: A's view`] = aView;
    await page.evaluate(() => document.querySelector('.teacher-class-card')?.click());
    await waitFor(async () => bodyHas(page, 'ZZALPHA-ASSIGNMENT'), 15000); await sleep(1200);
    await nav(page, 'My Classes'); await settle(page);
    return aView;
  }
  /** B just landed: A's classes, name and credits must not show, now, after B's own data arrives, after F5 and after Back. */
  async function teacherBChecks(page, scenario, aView) {
    const shown = async () => ({ cards: await cards(page), alpha: await bodyHas(page, 'Teacher Alpha'), credits: await creditsShown(page) });
    const now = await shown();
    await shots(page, `${scenario.replace(/ /g, '-')}-B-landed`);
    check(scenario, "B's My Classes right after landing shows none of A's classes", !now.cards.some(c => c.includes('ZZALPHA')), now.cards);
    check(scenario, "header right after landing does not show A's credits", now.credits === null || now.credits !== aView.credits, { A: aView.credits, shown: now.credits });
    check(scenario, "A's name is not shown", !now.alpha);
    await sleep(3000);
    const later = await shown();
    check(scenario, "after 3 s: no A class, A's credits or name", !later.cards.some(c => c.includes('ZZALPHA')) && later.credits !== aView.credits && !later.alpha, later);
    await nav(page, 'Dashboard'); await sleep(2000); await nav(page, 'My Classes'); await sleep(2000);
    check(scenario, "Dashboard then My Classes again: none of A's classes", !(await cards(page)).some(c => c.includes('ZZALPHA')));
    publishToUser({ userId: A._id, event: 'notification', payload: { _id: 'zz-note-1', type: 'assignment_submitted', title: 'ZZALPHA-LIVE-NOTE for A only', message: 'made-up', createdAt: new Date().toISOString(), data: {} } });
    await page.evaluate(() => { history.pushState({}, '', '/teacher/my-notification'); dispatchEvent(new PopStateEvent('popstate')); }); await sleep(2500);
    check(scenario, "a live notification sent to A does not reach B's page", !(await bodyHas(page, 'ZZALPHA-LIVE-NOTE')));
    await nav(page, 'My Classes'); await sleep(1500);
    await page.reload({ waitUntil: 'domcontentloaded' }); await sleep(4500);
    const reloaded = await shown();
    check(scenario, 'after F5: still B, nothing of A', at(page).startsWith('/teacher') && !reloaded.cards.some(c => c.includes('ZZALPHA')) && !reloaded.alpha, { url: at(page), ...reloaded });
    await page.goBack().catch(() => null); await sleep(2500);
    const back = await shown();
    check(scenario, 'after Back: nothing of A', !back.cards.some(c => c.includes('ZZALPHA')) && !back.alpha, { url: at(page), ...back });
  }

  // 1. Same tab: A signs out, B signs in with email (new account, chooses Teacher).
  {
    const scenario = 'same tab sign-in'; const context = await browser.createBrowserContext(); const page = await openPage(context, scenario);
    const aView = await teacherASession(page, scenario);
    await shots(page, `${scenario.replace(/ /g, '-')}-A`);
    check(scenario, 'A signs out', await signOut(page));
    firebaseUsers.set('teacher-b-signin@example.test', { uid: 'fb-b-signin', email: 'teacher-b-signin@example.test', verified: true });
    await signIn(page, 'teacher-b-signin@example.test', '/select-role');
    check(scenario, 'B chooses Teacher', (await chooseTeacher(page)) === 'ok');
    await teacherBChecks(page, scenario, aView);
    await context.close();
  }

  // 2. Same tab: A signs out, B signs up with email, verifies, chooses Teacher.
  {
    const scenario = 'same tab sign-up'; const context = await browser.createBrowserContext(); const page = await openPage(context, scenario);
    const aView = await teacherASession(page, scenario);
    check(scenario, 'A signs out', await signOut(page));
    await fill(page, 'teacher-b-signup@example.test');
    await page.click('button.signup-action');
    check(scenario, 'B reaches email verification', await waitFor(async () => at(page).startsWith('/verify-email')));
    firebaseUsers.get('teacher-b-signup@example.test').verified = true; // the made-up person opens the verification link
    await page.evaluate(() => document.querySelector('button.primary')?.click());
    check(scenario, 'B chooses Teacher', (await chooseTeacher(page)) === 'ok');
    await teacherBChecks(page, scenario, aView);
    await context.close();
  }

  // 3. Sign-up while signed in: the sign-up page sends a signed-in person back to their own pages (unchanged). Then A's session expires
  // in the open tab and B signs in from the login page: nothing of A's may show.
  {
    const scenario = 'sign-up while signed in'; const context = await browser.createBrowserContext(); const page = await openPage(context, scenario);
    await teacherASession(page, scenario);
    await page.goto(`${base}/register`, { waitUntil: 'domcontentloaded' }); await sleep(3500);
    report.info['typed /register while A is signed in lands on'] = at(page);
    check(scenario, 'a signed-in teacher typing /register is sent to their own My Classes, not a sign-up form', at(page).startsWith('/teacher/my-classes'), at(page));
    await settle(page);
    const expired = jwt.sign({ id: String(A._id), firebaseUid: A.firebaseUid, role: 'teacher', iat: Math.floor(Date.now() / 1000) - 7200, exp: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET);
    await page.evaluate(token => localStorage.setItem('backend_jwt', token), expired);
    await nav(page, 'Dashboard'); await sleep(2500);
    if (!at(page).startsWith('/login')) { await page.evaluate(() => { history.pushState({}, '', '/login'); dispatchEvent(new PopStateEvent('popstate')); }); await sleep(2000); }
    firebaseUsers.set('teacher-b-expired@example.test', { uid: 'fb-b-expired', email: 'teacher-b-expired@example.test', verified: true });
    await signIn(page, 'teacher-b-expired@example.test', '/select-role');
    check(scenario, 'B chooses Teacher', (await chooseTeacher(page)) === 'ok');
    await settle(page);
    const shown = await cards(page);
    await shots(page, 'expired-session-B-landed');
    check(scenario, "after A's session expired, B's My Classes shows none of A's classes", !shown.some(c => c.includes('ZZALPHA')), shown);
    await context.close();
  }

  // 4. Two tabs: tab 1 is A on My Classes with text typed in the search box; tab 2 signs out and signs in as B.
  {
    const scenario = 'two tabs'; const context = await browser.createBrowserContext();
    const tab1 = await openPage(context, scenario);
    await teacherASession(tab1, scenario);
    await tab1.click('input[placeholder="Search Your Class"]'); await tab1.type('input[placeholder="Search Your Class"]', 'ZZALPHA unsaved words');
    const tab2 = await openPage(context, scenario);
    await tab2.goto(`${base}/teacher/my-classes`, { waitUntil: 'domcontentloaded' }); await settle(tab2);
    check(scenario, 'tab 2 signs A out', await signOut(tab2));
    firebaseUsers.set('teacher-b-tab@example.test', { uid: 'fb-b-tab', email: 'teacher-b-tab@example.test', verified: true });
    await signIn(tab2, 'teacher-b-tab@example.test', '/select-role');
    check(scenario, 'tab 2: B chooses Teacher', (await chooseTeacher(tab2)) === 'ok');
    await tab1.bringToFront(); await sleep(1000);
    const shownNotice = await notice(tab1);
    report.info['two tabs: notice text'] = shownNotice;
    check(scenario, 'tab 1 says the account changed in another tab and offers Reload', Boolean(shownNotice) && /another tab/i.test(shownNotice) && /Reload/.test(shownNotice));
    const typed = await tab1.$eval('input[placeholder="Search Your Class"]', input => input.value).catch(() => null);
    check(scenario, 'tab 1 keeps the typed text until Reload', typed === 'ZZALPHA unsaved words', typed);
    await shots(tab1, 'two-tabs-tab1-notice');
    await nav(tab1, 'Dashboard'); await sleep(2000); await nav(tab1, 'My Classes'); await sleep(2500);
    const cached = await cards(tab1);
    check(scenario, "tab 1 opening My Classes again does not show A's cached classes", !cached.some(c => c.includes('ZZALPHA')), cached);
    const reloadButton = await tab1.$('[data-account-changed-notice] button');
    if (reloadButton) {
      await Promise.all([tab1.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => null), reloadButton.click()]);
      await sleep(4000);
      check(scenario, 'after Reload tab 1 is B: no notice, none of A\'s classes', !(await notice(tab1)) && !(await cards(tab1)).some(c => c.includes('ZZALPHA')));
    } else check(scenario, 'after Reload tab 1 is B: no notice, none of A\'s classes', false, 'no Reload button');
    await context.close();
  }

  // 5. Two students in one tab: student one (in two classes) signs out, student two (no classes) signs in.
  {
    const scenario = 'two students'; const context = await browser.createBrowserContext(); const page = await openPage(context, scenario);
    check(scenario, 'student one signs in', await signIn(page, 'student-one@example.test', '/student/my-classes'));
    check(scenario, "student one sees their classes", await waitFor(async () => bodyHas(page, 'ZZALPHA-CLASS-ONE'), 10000));
    await shots(page, 'two-students-one');
    check(scenario, 'student one signs out', await signOut(page));
    check(scenario, 'student two signs in', await signIn(page, 'student-two@example.test', '/student/my-classes'));
    await sleep(1500);
    await shots(page, 'two-students-two-landed');
    check(scenario, "student two's My Classes shows none of student one's classes", !(await bodyHas(page, 'ZZALPHA-CLASS')));
    await page.evaluate(() => { history.pushState({}, '', '/student/dashboard'); dispatchEvent(new PopStateEvent('popstate')); }); await sleep(3000);
    check(scenario, "student two's dashboard shows none of student one's classes or work", !(await bodyHas(page, 'ZZALPHA')));
    await context.close();
  }

  report.failed = report.checks.filter(c => !c.pass).length;
  for (const [scenario, errors] of Object.entries(report.console)) report.console[scenario] = [...new Set(errors)];
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  for (const c of report.checks) console.log(`${c.pass ? 'PASS' : 'FAIL'}  [${c.scenario}] ${c.name}${c.pass || c.detail === undefined ? '' : `  ${JSON.stringify(c.detail)}`}`);
  console.log(`${report.checks.length - report.failed}/${report.checks.length} checks passed; report and screenshots in ${OUT}`);
  await browser.close(); frontServer.close(); apiServer.close(); await disconnectInMemoryMongo();
  process.exit(report.failed ? 1 : 0);
})().catch(async error => {
  console.error('qa-account-switch: FAILED', error);
  try { fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2)); } catch { /* the error above is the report */ }
  process.exit(1);
});
