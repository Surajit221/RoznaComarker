'use strict';
// An expired or ended session in a real browser: the person is signed out once and sent to sign in with a message; typed input stays
// on screen with a Sign in notice; the same account comes back to its page and another account goes to its own start page. A wrong
// password, a 403 and a guest page never sign anyone out.
//   node scripts/qa-session-expiry.cjs <buildDir> <outDir>
// Prints named checks (also <outDir>/report.json) and exits 1 when one fails. Screenshots at 1280 and 360 px in <outDir>.
// Real backend code in-process with an in-memory database and the shared annotation fixture's made-up people (example.com). Firebase's
// sign-in REST calls are answered locally and POST /api/auth/login is stubbed (it needs Firebase Admin). Every other non-local request
// is aborted; any non-local fetch from the backend throws. Expired tokens are signed with this script's own test secret.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const BACKEND = path.resolve(__dirname, '../../backend');
const [buildArg, outArg] = process.argv.slice(2);
if (!buildArg || !outArg) { console.error('usage: node scripts/qa-session-expiry.cjs <buildDir> <outDir>'); process.exit(2); }
const BUILD = path.resolve(buildArg), OUT = path.resolve(outArg);
const FRONT_PORT = 4436;
const SECRET = 'qa-session-expiry';
const PASSWORD = 'made-up-pass-123';
Object.assign(process.env, { JWT_SECRET: SECRET, NODE_ENV: 'test', FRONTEND_URL: `http://localhost:${FRONT_PORT}`, GUEST_SUBMISSION_ENABLED: 'true',
  UPLOAD_BASE_PATH: `uploads/qa-session-expiry-${process.pid}` });
for (const name of ['SENSITIVE', 'AUTH_READ', 'AUTH_WRITE', 'SSE_TOKEN', 'COARSE_IP', 'BASELINE', 'ANNOTATION']) process.env[`${name}_RATE_LIMIT_MAX`] = '1000000';
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};
const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer'), jwt = need('node_modules/jsonwebtoken');
const logger = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof logger[level] === 'function') logger[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { seedAnnotationFixture } = need('tests/helpers/annotationFixture');
const User = need('src/models/user.model'), Submission = need('src/models/Submission'), File = need('src/models/File');
setTimeout(() => { console.error('qa-session-expiry: watchdog (15 min), stopping'); process.exit(2); }, 15 * 60 * 1000).unref();
const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const b64u = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const seconds = () => Math.floor(Date.now() / 1000);
const EXPIRED = 'Your session has expired. Please sign in again.';
const SIGN_IN_QUESTION = 'Signing in again leaves this page. What you typed here is not saved, so copy anything you need first. Continue?';
const TYPED = 'Made-up comment that is not saved yet.';
const report = { checks: [], info: {}, console: {}, unauthorized: {} };
const check = (scenario, name, pass, detail) => report.checks.push({ scenario, name, pass: Boolean(pass), ...(detail === undefined ? {} : { detail }) });

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  await connectInMemoryMongo(); await seedTestPlans();
  const fixture = await seedAnnotationFixture({ uploadRoot });
  // The server only serves UUID-named stored files; the shared fixture's names are not.
  for (const [fileId, submissionId, stored] of [[fixture.IDS.fileRegistered, fixture.IDS.registered, '00000000-0000-4000-8000-0000000000f1.png']]) {
    fs.renameSync(path.join(uploadRoot, 'submissions', `${fileId}.png`), path.join(uploadRoot, 'submissions', stored));
    await File.updateOne({ _id: fileId }, { $set: { filename: stored, path: `${path.basename(uploadRoot)}/submissions/${stored}`, url: `/uploads/submissions/${stored}` } });
    await Submission.updateOne({ _id: submissionId }, { $set: { fileUrl: `/uploads/submissions/${stored}`, fileUrls: [`/uploads/submissions/${stored}`] } });
  }
  const teacher = await User.findById(fixture.IDS.teacher), other = await User.findById(fixture.IDS.otherTeacher), student = await User.findById(fixture.IDS.student);
  const firebaseUsers = new Map([teacher, other, student].map(u => [u.email, { uid: u.firebaseUid, email: u.email, verified: true }]));
  const tokenFor = (user, ttl = 3600) => jwt.sign({ id: String(user._id), firebaseUid: user.firebaseUid, role: user.role }, SECRET,
    { expiresIn: ttl, subject: String(user._id), jwtid: crypto.randomUUID() });
  const expiredFor = user => jwt.sign({ id: String(user._id), firebaseUid: user.firebaseUid, role: user.role, iat: seconds() - 7200, exp: seconds() - 60 }, SECRET);
  const submissionPath = `/teacher/my-classes/detail/student-submissions/${student._id}?classId=${fixture.IDS.class}&assignmentId=${fixture.IDS.assignment}&submissionId=${fixture.IDS.registered}`;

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
    const now = seconds();
    return `${b64u({ alg: 'RS256', typ: 'JWT', kid: 'local' })}.${b64u({ iss: 'https://securetoken.google.com/local', aud: 'local', auth_time: now,
      user_id: user.uid, sub: user.uid, iat: now, exp: now + 3600, email: user.email, email_verified: user.verified,
      firebase: { identities: { email: [user.email] }, sign_in_provider: 'password' } })}.c2ln`;
  }

  /** One tab: Firebase REST answered locally, the API through the in-process backend, everything else aborted. */
  async function openTab(scenario, { token = null, url, refuse403 = null } = {}) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    const errors = report.console[scenario] = report.console[scenario] || [];
    const unauthorized = report.unauthorized[scenario] = [];
    const dialogs = [];
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text().replace(/[a-f0-9]{24}/g, ':id').slice(0, 200)); });
    page.on('pageerror', error => errors.push(`pageerror ${String(error.message).slice(0, 200)}`));
    page.on('dialog', async dialog => { dialogs.push({ type: dialog.type(), message: dialog.message() }); await dialog.accept(); });
    page.on('response', res => { const u = new URL(res.url()); if (res.status() === 401 && u.pathname.startsWith('/api/')) unauthorized.push(`${res.request().method()} ${u.pathname.replace(/[a-f0-9]{24}/g, ':id')}`); });
    // Seeds the session once per tab (sessionStorage survives reloads of this tab), and logs every in-app address change.
    await page.evaluateOnNewDocument(seed => {
      if (seed && !sessionStorage.getItem('qa_seeded')) { localStorage.setItem('backend_jwt', seed); sessionStorage.setItem('qa_seeded', '1'); }
      const log = window.__qaNav = [];
      for (const key of ['pushState', 'replaceState']) {
        const original = history[key];
        history[key] = function (...args) { log.push(String(args[2] || '')); return original.apply(this, args); };
      }
    }, token);
    await page.setRequestInterception(true);
    page.on('request', async req => {
      const u = new URL(req.url());
      const cors = { 'Access-Control-Allow-Origin': req.headers().origin || base, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
      const json = (status, body) => req.respond({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
      if (req.method() === 'OPTIONS' && !u.pathname.startsWith('/api/')) return req.respond({ status: 204, headers: cors, body: '' });
      if (u.hostname === 'identitytoolkit.googleapis.com') {
        const body = JSON.parse(req.postData() || '{}'), op = u.pathname.split(':').pop();
        if (op === 'signInWithPassword') {
          const user = firebaseUsers.get(body.email);
          if (!user || body.password !== PASSWORD) return json(400, { error: { code: 400, message: 'INVALID_LOGIN_CREDENTIALS' } });
          return json(200, { kind: 'identitytoolkit#VerifyPasswordResponse', localId: user.uid, email: user.email, displayName: '', idToken: idToken(user), registered: true, refreshToken: `rt.${user.uid}`, expiresIn: '3600' });
        }
        if (op === 'lookup') {
          const user = byUid(claims(body.idToken)?.sub);
          if (!user) return json(400, { error: { code: 400, message: 'INVALID_ID_TOKEN' } });
          const now = String(Date.now());
          return json(200, { kind: 'identitytoolkit#GetAccountInfoResponse', users: [{ localId: user.uid, email: user.email, emailVerified: user.verified, passwordUpdatedAt: Date.now(),
            providerUserInfo: [{ providerId: 'password', federatedId: user.email, email: user.email, rawId: user.email }], validSince: '0', lastLoginAt: now, createdAt: now, lastRefreshAt: new Date().toISOString() }] });
        }
        return json(200, {});
      }
      if (u.hostname === 'securetoken.googleapis.com') {
        const user = byUid((new URLSearchParams(req.postData() || '').get('refresh_token') || '').replace(/^rt\./, ''));
        if (!user) return json(400, { error: { message: 'INVALID_REFRESH_TOKEN' } });
        const t = idToken(user);
        return json(200, { access_token: t, expires_in: '3600', token_type: 'Bearer', refresh_token: `rt.${user.uid}`, id_token: t, user_id: user.uid, project_id: 'local' });
      }
      if (u.pathname.startsWith('/api/')) {
        if (u.pathname === '/api/auth/login' && req.method() === 'POST') {
          const firebaseUser = byUid(claims(String(req.headers().authorization || '').replace(/^Bearer /, ''))?.sub);
          const user = firebaseUser && await User.findOne({ firebaseUid: firebaseUser.uid });
          if (!user) return json(401, { success: false, code: 'AUTH_INVALID' });
          return json(200, { success: true, token: tokenFor(user), user: { id: user._id, email: user.email, role: user.role } });
        }
        if (refuse403 && refuse403.test(u.pathname) && req.method() === 'GET') return json(403, { success: false, code: 'FORBIDDEN', message: 'Not allowed' });
        return req.continue({ url: `${apiBase}${u.pathname}${u.search}` });
      }
      if (['127.0.0.1', 'localhost'].includes(u.hostname) || ['data:', 'blob:'].includes(u.protocol)) return req.continue();
      if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
      return req.abort();
    });
    if (url) await page.goto(`${base}${url}`, { waitUntil: 'domcontentloaded' });
    return { context, page, dialogs, unauthorized };
  }
  const waitFor = async (fn, timeout = 30000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await fn().catch(() => false)) return true; await sleep(150); } return false; };
  const at = page => { const u = new URL(page.url()); return u.pathname + u.search; };
  const bodyHas = (page, text) => page.evaluate(t => document.body.innerText.includes(t), text);
  const storedToken = page => page.evaluate(() => localStorage.getItem('backend_jwt'));
  const setToken = (page, token) => page.evaluate(t => localStorage.setItem('backend_jwt', t), token);
  const loginTrips = page => page.evaluate(() => (window.__qaNav || []).filter(u => u.startsWith('/login')).length);
  const visibleText = (page, selector) => page.evaluate(s => { const e = document.querySelector(s); return e && e.getClientRects().length ? e.innerText.replace(/\s+/g, ' ').trim() : null; }, selector);
  const nav = (page, name) => page.evaluate(n => { const link = document.querySelector(`a.nav-link[aria-label="${n}"]`); if (link) { link.click(); return true; } return false; }, name);
  async function shots(page, name) {
    await page.screenshot({ path: path.join(OUT, `${name}-1280.png`) });
    await page.setViewport({ width: 360, height: 780 }); await sleep(500);
    await page.screenshot({ path: path.join(OUT, `${name}-360.png`) });
    await page.setViewport({ width: 1280, height: 900 }); await sleep(200);
  }
  async function signInWith(page, email, password = PASSWORD) {
    await waitFor(async () => Boolean(await page.$('input[formcontrolname="email"]')));
    await page.click('input[formcontrolname="email"]', { clickCount: 3 }); await page.type('input[formcontrolname="email"]', email);
    await page.click('input[formcontrolname="password"]', { clickCount: 3 }); await page.type('input[formcontrolname="password"]', password);
    await page.click('button[type="submit"].login-primary');
  }
  /** A page change inside the signed-in layout: the layout's guard does not run again, the new page's calls go out. */
  async function expireAndChangePage(scenario, user, startUrl, readyText, target) {
    const { context, page, unauthorized } = await openTab(scenario, { token: tokenFor(user), url: startUrl });
    check(scenario, `signed in on ${startUrl}`, await waitFor(async () => bodyHas(page, readyText), 30000));
    await sleep(1500);
    await setToken(page, expiredFor(user));
    const clicked = await nav(page, target);
    report.info[`${scenario}: nav link "${target}" found`] = clicked;
    await waitFor(async () => at(page).startsWith('/login'), 10000); await sleep(2000);
    const message = await visibleText(page, '[data-session-message]');
    report.info[`${scenario}: address after the expiry`] = at(page);
    report.info[`${scenario}: 401 answers`] = unauthorized.length;
    check(scenario, 'sent to the login page', at(page).startsWith('/login'), at(page));
    check(scenario, 'the login page says the session expired', message === EXPIRED, message);
    check(scenario, 'exactly one trip to the login page', (await loginTrips(page)) === 1, await loginTrips(page));
    check(scenario, `several calls failed together (${unauthorized.length} answered 401) and still one sign-out`, unauthorized.length >= 2 && (await loginTrips(page)) === 1, unauthorized);
    check(scenario, 'signed out: no token kept', (await storedToken(page)) === null);
    await shots(page, scenario.replace(/ /g, '-'));
    await context.close();
  }

  // 1 and 2. Expired token on a teacher page and on a student page (several calls fail together when the next page loads).
  await expireAndChangePage('teacher page', teacher, '/teacher/my-classes', 'My Classes', 'Dashboard');
  await expireAndChangePage('student page', student, '/student/my-classes', 'My Classes', 'Dashboard');

  // 3. Expired token with a typed comment: the page and the text stay, the notice offers Sign in; the same teacher comes back here.
  async function typedThenExpired(scenario) {
    const tab = await openTab(scenario, { token: tokenFor(teacher), url: submissionPath });
    const box = 'textarea[aria-label="Teacher comments to the student"]';
    check(scenario, 'the submission page with the comment box opens', await waitFor(async () => Boolean(await tab.page.$(box)), 40000));
    await sleep(1500);
    await tab.page.click(box); await tab.page.type(box, TYPED); await sleep(500);
    await setToken(tab.page, expiredFor(teacher));
    await tab.page.evaluate(() => window.dispatchEvent(new Event('focus'))); // the tab is used again after the expiry
    await sleep(2500);
    const shown = await visibleText(tab.page, '[data-session-ended-notice]');
    check(scenario, 'stays on the page', at(tab.page).startsWith('/teacher/my-classes/detail/student-submissions'), at(tab.page));
    check(scenario, 'the notice says the session expired and offers Sign in', shown === `${EXPIRED} Sign in`, shown);
    check(scenario, 'the typed comment is still on screen', String(await tab.page.$eval(box, e => e.value).catch(() => '')).includes(TYPED));
    check(scenario, 'signed out: no token kept', (await storedToken(tab.page)) === null);
    check(scenario, 'no trip to the login page yet', (await loginTrips(tab.page)) === 0);
    return tab;
  }
  {
    const scenario = 'typed comment'; const { context, page, dialogs } = await typedThenExpired(scenario);
    await shots(page, 'typed-comment-notice');
    const button = await page.$('[data-session-sign-in]');
    check(scenario, 'the notice has a Sign in button', Boolean(button));
    if (!button) { await context.close(); } else {
    await button.click();
    await waitFor(async () => at(page).startsWith('/login'), 8000); await sleep(1500);
    check(scenario, 'Sign in asks with the approved words', dialogs.some(d => d.type === 'confirm' && d.message === SIGN_IN_QUESTION), dialogs);
    check(scenario, 'then the login page says the session expired', (await visibleText(page, '[data-session-message]')) === EXPIRED);
    await shots(page, 'typed-comment-login');
    await signInWith(page, teacher.email);
    const back = await waitFor(async () => at(page).startsWith('/teacher/my-classes/detail/student-submissions'), 20000);
    check(scenario, 'the same teacher signs in again and comes back to the submission page', back, at(page));
    await sleep(2000);
    await shots(page, 'typed-comment-same-account-back');
    await context.close();
  } }
  {
    const scenario = 'another account after the expiry'; const { context, page } = await typedThenExpired(scenario);
    const button = await page.$('[data-session-sign-in]');
    if (!button) {
      check(scenario, "another teacher lands on its own start page, not the first teacher's page", false, 'no Sign in button');
      await shots(page, 'another-account-start-page');
    } else {
    await button.click();
    await waitFor(async () => at(page).startsWith('/login'), 8000); await sleep(1000);
    await signInWith(page, other.email);
    await waitFor(async () => at(page).startsWith('/teacher/') && !at(page).startsWith('/login'), 20000); await sleep(2500);
    check(scenario, "another teacher lands on its own start page, not the first teacher's page", at(page).startsWith('/teacher/my-classes') && !at(page).includes('student-submissions'), at(page));
    await shots(page, 'another-account-start-page');
    }
    await context.close();
  }

  // 4. No request at all: the token runs out while the page is open.
  {
    const scenario = 'no request (timer)'; const { context, page, unauthorized } = await openTab(scenario, { token: tokenFor(teacher, 12), url: '/teacher/my-classes' });
    check(scenario, 'signed in', await waitFor(async () => bodyHas(page, 'My Classes'), 30000));
    await waitFor(async () => at(page).startsWith('/login'), 25000); await sleep(1500);
    report.info[`${scenario}: 401 answers`] = unauthorized.length;
    check(scenario, 'sent to the login page when the time ran out', at(page).startsWith('/login'), at(page));
    check(scenario, 'the login page says the session expired', (await visibleText(page, '[data-session-message]')) === EXPIRED);
    await shots(page, 'no-request-timer');
    await context.close();
  }

  // 5. Wrong password on the login page: an error, no sign-out message.
  {
    const scenario = 'wrong password'; const { context, page } = await openTab(scenario, { url: '/login' });
    await signInWith(page, teacher.email, 'not-the-password');
    await sleep(3000);
    check(scenario, 'stays on the login page', at(page).startsWith('/login'), at(page));
    check(scenario, 'says the email or password is incorrect', await bodyHas(page, 'The email or password is incorrect.'));
    check(scenario, 'no session message', (await visibleText(page, '[data-session-message]')) === null);
    await shots(page, 'wrong-password');
    await context.close();
  }

  // 6. A 403 (a permission problem): still signed in, same page.
  {
    const scenario = 'a 403'; const { context, page } = await openTab(scenario, { token: tokenFor(teacher), url: '/teacher/dashboard', refuse403: /^\/api\/classes\/mine$/ });
    await waitFor(async () => bodyHas(page, 'Dashboard'), 30000);
    await nav(page, 'My Classes'); await sleep(3500);
    check(scenario, 'still on My Classes', at(page).startsWith('/teacher/my-classes'), at(page));
    check(scenario, 'still signed in (token kept)', Boolean(await storedToken(page)));
    check(scenario, 'no trip to the login page', (await loginTrips(page)) === 0);
    await shots(page, 'a-403');
    await context.close();
  }

  // 7. A guest page (its own link token) opened while signed in: nobody is signed out.
  {
    const scenario = 'guest page'; const { context, page } = await openTab(scenario, { token: tokenFor(teacher), url: `/guest/results/${fixture.IDS.guest}` });
    await sleep(5000);
    check(scenario, 'stays on the guest page', at(page).startsWith('/guest/results'), at(page));
    check(scenario, 'the teacher is still signed in (token kept)', Boolean(await storedToken(page)));
    check(scenario, 'no trip to the login page', (await loginTrips(page)) === 0);
    await shots(page, 'guest-page');
    await context.close();
  }

  report.failed = report.checks.filter(c => !c.pass).length;
  for (const [scenario, errors] of Object.entries(report.console)) report.console[scenario] = [...new Set(errors)];
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  for (const c of report.checks) console.log(`${c.pass ? 'PASS' : 'FAIL'}  [${c.scenario}] ${c.name}${c.pass || c.detail === undefined ? '' : `  ${JSON.stringify(c.detail)}`}`);
  console.log(`${report.checks.length - report.failed}/${report.checks.length} checks passed; report and screenshots in ${OUT}`);
  await browser.close(); frontServer.close(); apiServer.close(); await disconnectInMemoryMongo();
  fs.rmSync(uploadRoot, { recursive: true, force: true });
  process.exit(report.failed ? 1 : 0);
})().catch(async error => {
  console.error('qa-session-expiry: FAILED', error);
  try { fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2)); } catch { /* the error above is the report */ }
  try { fs.rmSync(uploadRoot, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(1);
});
