'use strict';
// Real-browser QA of admin account management (suspend, unsuspend, remove, restore, teacher to student, history), against the real backend
// code in-process with an in-memory database (like the other qa-*.cjs). Firebase Admin is replaced by a recorder: no real account is
// touched and no network call leaves the machine. Synthetic people only. At 360 and 1280 px:
//   1. Admin > Accounts: role and status as text badges, icon buttons (tooltip, aria-label naming the account, 44px, red when destructive),
//      the tooltip on keyboard focus, filters, no horizontal overflow.
//   2. Suspend from the dialog (names the account, focus on Cancel, reason): the row says Suspended; Firebase disabled; the student's open
//      session is signed out at its next request and the login page says "This account is suspended or removed. Contact your administrator."
//   3. History dialog; unsuspend.
//   4. Remove (dialog names the account): the row leaves the list; the Removed filter shows it; restore.
//   5. Teacher to student while the teacher owns a class with work: the dialog shows the counts and offers only Close.
//   node scripts/qa-admin-accounts.cjs [outputDir]     (needs the backend next to this repo, or QA_BACKEND, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(process.env.QA_BACKEND || path.join(__dirname, '../../backend'));
const FRONT_PORT = 4416;
Object.assign(process.env, { JWT_SECRET: 'admin-accounts-qa', NODE_ENV: 'test', FRONTEND_URL: `http://localhost:${FRONT_PORT}`,
  UPLOAD_BASE_PATH: `uploads/admin-accounts-qa-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000',
  AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000', SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000' });
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};

// Firebase Admin: a recorder in place of the real module (loaded before the app).
const firebaseCalls = [];
const firebasePath = require.resolve(path.join(BACKEND, 'src/config/firebase'));
require.cache[firebasePath] = { id: firebasePath, filename: firebasePath, loaded: true, exports: { auth: () => ({
  updateUser: async (uid, change) => { firebaseCalls.push(['updateUser', uid, change.disabled]); return {}; },
  revokeRefreshTokens: async uid => { firebaseCalls.push(['revokeRefreshTokens', uid]); },
  verifyIdToken: async () => { throw Object.assign(new Error('not used in this QA'), { code: 'auth/argument-error' }); } }) } };

const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer'), jwt = need('node_modules/jsonwebtoken');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const User = need('src/models/user.model'), Class = need('src/models/class.model'), Membership = need('src/models/membership.model');
const Assignment = need('src/models/assignment.model'), Submission = need('src/models/Submission'), AdminAuditLog = need('src/models/AdminAuditLog');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/admin-accounts-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const VIEWPORTS = [{ name: '360', width: 360, height: 740, hasTouch: true }, { name: '1280', width: 1280, height: 900 }];
setTimeout(() => { console.error('qa-admin-accounts: watchdog (12 min), stopping'); process.exit(2); }, 12 * 60 * 1000).unref();
const report = { flows: [], failures: [], notes: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KNOWN_CALL = /GET \/api\/(subscription\/me|credits\/wallet)[^ ]* 500/;
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet|firebase/i;
const BLOCKED = 'This account is suspended or removed. Contact your administrator.';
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
  const assignment = await Assignment.create({ title: 'Weekend essay', writingType: 'essay', deadline: new Date(Date.now() + 86400000), class: klass._id, teacher: teacher._id, qrToken: 'qa-acc' });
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
    await page.bringToFront();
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
  const rows = page => page.evaluate(() => [...document.querySelectorAll('[data-account]')].map(r => ({ email: r.getAttribute('data-account'),
    role: r.querySelector('.role-badge')?.textContent.trim(), status: r.querySelector('.status-badge')?.textContent.trim(),
    actions: [...r.querySelectorAll('[data-action]')].map(b => b.getAttribute('data-action')) })));
  const search = async (page, q) => {
    await page.evaluate(() => { const i = document.querySelector('#account-search'); i.value = ''; i.dispatchEvent(new Event('input')); });
    await page.type('#account-search', q);
    await page.keyboard.press('Enter');
    await sleep(800);
    return rows(page);
  };
  const dialog = page => page.evaluate(() => {
    const el = document.querySelector('[role="alertdialog"], [role="dialog"][data-dialog]'); if (!el) return null;
    const r = el.getBoundingClientRect();
    return { title: el.querySelector('h2')?.textContent.trim(), text: el.innerText, focusCancel: Boolean(document.activeElement?.hasAttribute('data-cancel')),
      inside: r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5, modal: el.getAttribute('aria-modal'),
      confirmRed: Boolean(el.querySelector('[data-confirm].admin-btn-danger')), confirm: Boolean(el.querySelector('[data-confirm]')) };
  });
  const press = async (page, email, action) => {
    await page.evaluate((e, a) => document.querySelector(`[data-account="${e}"] [data-action="${a}"]`).click(), email, action);
    await waitFor(() => page.evaluate(() => Boolean(document.querySelector('[role="alertdialog"], [role="dialog"][data-dialog]'))), 15000);
    await sleep(400);
  };
  const confirm = async (page, reason) => {
    if (reason) { await page.click('#account-action-reason'); await page.type('#account-action-reason', reason); }
    await page.evaluate(() => { const b = document.querySelector('[data-confirm]'); b.click(); b.click(); });
    await waitFor(() => page.evaluate(() => !document.querySelector('[role="alertdialog"]')), 15000);
    await sleep(600);
    // The success message (an alert) is closed so the list is visible again.
    await page.evaluate(() => document.querySelector('.swal2-confirm, .swal2-close')?.click());
    await sleep(400);
  };

  for (const viewport of VIEWPORTS) {
    const student = students[viewport.name];
    // The student is signed in (a token from earlier) and on a student page.
    const studentFlow = { name: `student session ${viewport.name}`, steps: [] }; report.flows.push(studentFlow);
    const session = await open(viewport, token(student, 120), '/student/my-classes');
    await waitFor(() => session.page.evaluate(() => /Writing 7B/.test(document.body.innerText)));
    step(studentFlow, 'before: the student sees their class', await session.page.evaluate(() => /Writing 7B/.test(document.body.innerText)));

    // ---- 1. The list ----
    const flow = { name: `admin accounts ${viewport.name}`, steps: [] }; report.flows.push(flow);
    const opened = await open(viewport, token(admin), '/admin/accounts');
    const { page } = opened;
    step(flow, 'the account list loads', await waitFor(() => page.evaluate(() => document.querySelectorAll('[data-account]').length > 0)));
    await sleep(500);
    const all = await rows(page);
    const byEmail = Object.fromEntries(all.map(r => [r.email, r]));
    step(flow, 'role and status as text badges', all.every(r => /^Role: /.test(r.role) && /^Status: /.test(r.status)), all.map(r => [r.role, r.status]));
    step(flow, 'student: to teacher, suspend, remove, history; teacher: to student, suspend, remove, history; admin: history only',
      JSON.stringify(byEmail[student.email]?.actions) === JSON.stringify(['to-teacher', 'suspend', 'remove', 'history'])
      && JSON.stringify(byEmail['teacher@example.test']?.actions) === JSON.stringify(['to-student', 'suspend', 'remove', 'history'])
      && JSON.stringify(byEmail['admin@example.test']?.actions) === JSON.stringify(['history']), all.map(r => [r.email, r.actions]));
    const buttons = await page.evaluate(() => [...document.querySelectorAll('.icon-btn')].map(b => { const r = b.getBoundingClientRect();
      return { label: b.getAttribute('aria-label'), tooltip: b.getAttribute('data-tooltip'), w: r.width, h: r.height, icon: Boolean(b.querySelector('i.bx[aria-hidden="true"]')),
        danger: b.classList.contains('danger'), action: b.getAttribute('data-action'), color: getComputedStyle(b).color }; }));
    step(flow, 'every icon button: aria-label, tooltip, Boxicons icon, at least 44 x 44 px', buttons.length > 0 && buttons.every(b => b.label && b.tooltip && b.icon && b.w >= 44 && b.h >= 44),
      buttons.filter(b => !(b.label && b.tooltip && b.icon && b.w >= 44 && b.h >= 44)));
    step(flow, 'the aria-label names the account', buttons.filter(b => b.action && b.action !== 'history').every(b => /Ana Lima|Ms Rahman/.test(b.label))
      && buttons.filter(b => b.action === 'history').every(b => /^Show the history of /.test(b.label)), buttons.map(b => b.label));
    step(flow, 'destructive actions are red', buttons.filter(b => ['suspend', 'remove', 'to-student'].includes(b.action)).every(b => b.danger && b.color === 'rgb(185, 28, 28)')
      && buttons.filter(b => ['to-teacher', 'history'].includes(b.action)).every(b => !b.danger));
    step(flow, 'no horizontal overflow (list)', (await overflow(page)) <= 1, await overflow(page));
    await page.screenshot({ path: path.join(out, `accounts-${viewport.name}-list.png`), fullPage: true });
    // The tooltip and the focus ring on keyboard focus.
    await page.evaluate(e => document.querySelector(`[data-account="${e}"] [data-action="to-teacher"]`).focus(), student.email);
    await page.keyboard.press('Tab');
    await sleep(400);   // the tooltip fades in (.12 s)
    const focused = await page.evaluate(() => { const b = document.activeElement; const after = getComputedStyle(b, '::after');
      return { action: b.getAttribute('data-action'), tooltip: after.content, visible: after.opacity === '1' && after.visibility === 'visible', outline: getComputedStyle(b).outlineStyle }; });
    step(flow, 'keyboard focus: the tooltip shows and the focus ring is drawn', focused.action === 'suspend' && focused.tooltip === '"Suspend account"' && focused.visible && focused.outline === 'solid', focused);
    await page.screenshot({ path: path.join(out, `accounts-${viewport.name}-tooltip-focus.png`) });

    // ---- 2. Suspend ----
    await search(page, student.email);
    await press(page, student.email, 'suspend');
    const sd = await dialog(page);
    step(flow, 'suspend dialog: names the account, says what happens, focus on Cancel, red confirm, fits the screen',
      sd && sd.title === `Suspend Ana Lima ${viewport.name}?` && sd.text.includes(student.email) && sd.text.includes(BLOCKED) && sd.focusCancel && sd.modal === 'true' && sd.inside && sd.confirmRed, sd);
    step(flow, 'no horizontal overflow (dialog)', (await overflow(page)) <= 1, await overflow(page));
    await page.screenshot({ path: path.join(out, `accounts-${viewport.name}-suspend-dialog.png`) });
    await confirm(page, 'QA check');
    const suspended = await rows(page);
    step(flow, 'the row now says Suspended; unsuspend and remove are offered', suspended[0]?.status === 'Status: Suspended'
      && JSON.stringify(suspended[0]?.actions) === JSON.stringify(['unsuspend', 'remove', 'history']), suspended);
    const stored = await User.findById(student._id).lean();
    step(flow, 'database: suspended, inactive, sessions revoked; one audit entry with the reason; Firebase disabled and revoked',
      stored.accountStatus === 'suspended' && stored.isActive === false && Boolean(stored.sessionsRevokedAt)
      && (await AdminAuditLog.find({ targetId: String(student._id), action: 'USER_SUSPENDED' }).lean()).map(a => a.reason).join() === 'QA check'
      && firebaseCalls.some(c => c[0] === 'updateUser' && c[1] === student.firebaseUid && c[2] === true) && firebaseCalls.some(c => c[0] === 'revokeRefreshTokens' && c[1] === student.firebaseUid));
    await page.screenshot({ path: path.join(out, `accounts-${viewport.name}-suspended.png`) });

    // The student's open session: the next request is refused; signed out; the login page says why.
    await session.page.reload({ waitUntil: 'domcontentloaded' });
    const toLogin = await waitFor(() => session.page.evaluate(() => location.pathname.startsWith('/login')), 30000);
    const message = await waitFor(() => session.page.evaluate(m => document.querySelector('[data-account-blocked][role="alert"]')?.textContent.trim() === m, BLOCKED), 15000);
    const tokenLeft = await session.page.evaluate(() => localStorage.getItem('backend_jwt'));
    step(studentFlow, 'after suspend: signed out, on the login page, which says the account is suspended or removed', toLogin && message && !tokenLeft,
      { url: await session.page.evaluate(() => location.pathname + location.search), message, tokenLeft: Boolean(tokenLeft) });
    step(studentFlow, 'login page: no horizontal overflow', (await overflow(session.page)) <= 1, await overflow(session.page));
    await session.page.screenshot({ path: path.join(out, `student-${viewport.name}-signed-out-message.png`) });
    // The refused requests at that moment are the intended sign-out (403 ACCOUNT_INACTIVE): listed as notes with their cause.
    const expected = session.seen.console.filter(line => /HTTP error|403/.test(line));
    if (expected.length) report.notes.push(`${studentFlow.name}: console errors from the refused session (403 ACCOUNT_INACTIVE, intended sign-out): ${expected.join(' | ')}`);
    session.seen.console = session.seen.console.filter(line => !expected.includes(line));
    await finish(studentFlow, session, / 403$/);

    // ---- 3. History, then unsuspend ----
    await press(page, student.email, 'history');
    const hd = await dialog(page);
    step(flow, 'history dialog: the suspension, by whom, the reason', hd && hd.title === `History of Ana Lima ${viewport.name}` && /Suspended/.test(hd.text) && /by Admin One/.test(hd.text)
      && /Reason: QA check/.test(hd.text) && hd.focusCancel && hd.inside, hd);
    await page.screenshot({ path: path.join(out, `accounts-${viewport.name}-history.png`) });
    await page.keyboard.press('Escape'); await sleep(300);
    await press(page, student.email, 'unsuspend');
    await confirm(page);
    step(flow, 'unsuspended: Active again', (await rows(page))[0]?.status === 'Status: Active');

    // ---- 4. Remove and restore ----
    await press(page, student.email, 'remove');
    const rd = await dialog(page);
    step(flow, 'remove dialog: names the account, says nothing is deleted and how to restore, red confirm', rd && rd.title === `Remove Ana Lima ${viewport.name}?`
      && /Nothing is deleted/.test(rd.text) && /Removed filter/.test(rd.text) && rd.confirmRed && rd.focusCancel && rd.inside, rd);
    await page.screenshot({ path: path.join(out, `accounts-${viewport.name}-remove-dialog.png`) });
    await confirm(page);
    step(flow, 'removed: the row leaves the normal list', (await rows(page)).length === 0);
    await page.select('[data-filter-status]', 'removed'); await sleep(900);
    const removedList = await rows(page);
    step(flow, 'the Removed filter shows it, with Restore', removedList.length === 1 && removedList[0].status === 'Status: Removed' && removedList[0].actions[0] === 'restore', removedList);
    await page.screenshot({ path: path.join(out, `accounts-${viewport.name}-removed-filter.png`) });
    await press(page, student.email, 'restore');
    await confirm(page);
    await page.select('[data-filter-status]', ''); await sleep(900);
    step(flow, 'restored: back in the normal list, Active', (await search(page, student.email))[0]?.status === 'Status: Active');
    const fresh = await localFetch(`${apiBase}/api/users/me`, { headers: { Authorization: `Bearer ${token(await User.findById(student._id).lean())}` } });
    step(flow, 'restored: a new sign-in works (a session from before the suspension stays refused)', fresh.status === 200
      && (await localFetch(`${apiBase}/api/users/me`, { headers: { Authorization: `Bearer ${token(student, 120)}` } })).status === 401);

    // ---- 5. Teacher to student, blocked ----
    await search(page, 'teacher@example.test');
    await press(page, 'teacher@example.test', 'to-student');
    const td = await dialog(page);
    step(flow, 'teacher to student: blocked with the counts, only Close', td && /1 class\b/.test(td.text) && /1 assignment with student work/.test(td.text)
      && /0 institution roles/.test(td.text) && !td.confirm && td.inside, td);
    step(flow, 'no horizontal overflow (blocked dialog)', (await overflow(page)) <= 1, await overflow(page));
    await page.screenshot({ path: path.join(out, `accounts-${viewport.name}-to-student-blocked.png`) });
    await page.keyboard.press('Escape'); await sleep(300);
    step(flow, 'nothing changed for the teacher', (await User.findById(teacher._id).lean()).role === 'teacher');
    await finish(flow, opened);
  }

  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
  apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  fs.rmSync(uploadRoot, { recursive: true, force: true });
  process.exitCode = report.failures.length ? 1 : 0;
})().catch(error => { console.error(`qa-admin-accounts failed: ${error?.stack || error}`); process.exit(1); });
