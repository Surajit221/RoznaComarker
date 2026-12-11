'use strict';
// Real-browser QA of "Delete Account" (Bug 2), against the real backend code in-process with an in-memory database (like the other qa-*.cjs).
// No provider, email or other network call is made: any non-local fetch throws; Firebase Admin is not configured here, so the server's
// Firebase step fails and is noted (the account is refused by the server either way). Synthetic people only.
//   1. A student at 360 and 1280: Profile > Security > Delete Account; the dialog explains what happens; Delete stays disabled until DELETE
//      is typed; deleting signs out to the login page's "deleted" notice; the account is removed, the work is kept.
//   2. A teacher with active classes and a renewing subscription at 360 and 1280: the dialog shows the counts and no way to delete.
//   node scripts/qa-self-delete.cjs [outputDir]   (needs the backend next to this repo, or QA_BACKEND, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const BACKEND = path.resolve(process.env.QA_BACKEND || path.join(__dirname, '../../backend'));
const FRONT_PORT = 4416;
Object.assign(process.env, { JWT_SECRET: 'self-delete-qa', NODE_ENV: 'test', FRONTEND_URL: `http://localhost:${FRONT_PORT}`,
  UPLOAD_BASE_PATH: `uploads/self-delete-qa-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000',
  AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000', SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000' });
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
const Submission = need('src/models/Submission'), AdminAuditLog = need('src/models/AdminAuditLog');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/self-delete-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const VIEWPORTS = [{ name: '360', width: 360, height: 740, hasTouch: true }, { name: '1280', width: 1280, height: 900 }];
setTimeout(() => { console.error('qa-self-delete: watchdog (10 min), stopping'); process.exit(2); }, 10 * 60 * 1000).unref();
const report = { flows: [], failures: [], notes: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KNOWN_CALL = /GET \/api\/(subscription\/me|credits\/wallet)[^ ]* 500/;
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet/i;
function step(flow, name, ok, detail) { flow.steps.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) }); if (!ok) report.failures.push(`${flow.name}: ${name}`); }

(async () => {
  fs.mkdirSync(out, { recursive: true });
  await connectInMemoryMongo(); await seedTestPlans();
  const people = {};
  for (const viewport of VIEWPORTS) {
    const teacher = await User.create({ firebaseUid: crypto.randomUUID(), email: `t-${viewport.name}@example.com`, role: 'teacher', displayName: `Teacher ${viewport.name}`,
      stripeSubscriptionId: `sub_${viewport.name}`, stripeSubscriptionStatus: 'active', stripeCancelAtPeriodEnd: false });
    const student = await User.create({ firebaseUid: crypto.randomUUID(), email: `s-${viewport.name}@example.com`, role: 'student', displayName: `Student ${viewport.name}` });
    const klass = await Class.create({ name: `Class ${viewport.name}`, teacher: teacher._id, joinCode: `SDQ${viewport.name}` });
    await Class.create({ name: `Second ${viewport.name}`, teacher: teacher._id, joinCode: `SDR${viewport.name}` });
    const assignment = await Assignment.create({ title: 'My town', class: klass._id, teacher: teacher._id, qrToken: `qr-${crypto.randomUUID()}`, resourceType: 'essay' });
    const submission = await Submission.create({ class: klass._id, assignment: assignment._id, student: student._id, status: 'submitted', submittedAt: new Date() });
    people[viewport.name] = { teacher, student, submission,
      teacherToken: signTestJwt({ id: teacher._id, role: 'teacher', firebaseUid: teacher.firebaseUid }),
      studentToken: signTestJwt({ id: student._id, role: 'student', firebaseUid: student.firebaseUid }) };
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
  const dialogText = page => page.evaluate(() => document.querySelector('[data-delete-account-dialog]')?.innerText || '');
  const finish = async (flow, opened) => {
    step(flow, 'no console errors', !opened.seen.console.length, opened.seen.console);
    if (opened.seen.calls.length) report.notes.push(`${flow.name} failed calls: ${[...new Set(opened.seen.calls)].join(', ')}`);
    await opened.context.close();
  };
  /** Opens the Security tab and the Delete Account dialog (clicking again until it opens: the page may still be loading). */
  async function openDialog(page) {
    await waitFor(async () => {
      if (await page.evaluate(() => Boolean([...document.querySelectorAll('[data-delete-account]')].find(b => b.getClientRects().length)))) return true;
      await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.getClientRects().length && /security/i.test(b.textContent || ''))?.click());
      await sleep(500);
      return false;
    });
    await page.evaluate(() => [...document.querySelectorAll('[data-delete-account]')].find(b => b.getClientRects().length)?.scrollIntoView({ block: 'center' }));
    return page;
  }

  // ---- 1. A student deletes their account ----
  for (const viewport of VIEWPORTS) {
    const p = people[viewport.name];
    const flow = { name: `student deletes ${viewport.name}`, steps: [] }; report.flows.push(flow);
    const opened = await open(viewport, p.studentToken, '/student/my-profile');
    const { page } = opened;
    await openDialog(page);
    const zone = await page.evaluate(() => [...document.querySelectorAll('[data-delete-account]')].find(b => b.getClientRects().length)?.closest('div')?.innerText || '');
    step(flow, 'the Danger Zone no longer says the deletion is permanent', !/permanent/i.test(zone) && /kept/i.test(zone), zone);
    await shot(page, `student-danger-zone-${viewport.name}`);
    await page.evaluate(() => [...document.querySelectorAll('[data-delete-account]')].find(b => b.getClientRects().length)?.click());
    const shown = await waitFor(async () => (await dialogText(page)).includes('Type DELETE to confirm'));
    const text = await dialogText(page);
    step(flow, 'the dialog says what happens', shown && text.includes('signed out on every device') && text.includes("kept for your teacher's records")
      && text.includes('administrator can restore it'), text);
    step(flow, 'focus is in the dialog', await page.evaluate(() => Boolean(document.activeElement?.closest('[data-delete-account-dialog]'))));
    const disabled = () => page.evaluate(() => document.querySelector('[data-delete-confirm]')?.disabled);
    step(flow, 'Delete is disabled before typing', await disabled());
    await page.type('#delete-account-confirm', 'delete');
    step(flow, 'lowercase "delete" keeps it disabled', await disabled());
    await page.$eval('#delete-account-confirm', el => { el.value = ''; el.dispatchEvent(new Event('input')); });
    await page.type('#delete-account-confirm', 'DELETE');
    await sleep(300);
    step(flow, 'DELETE enables it', (await disabled()) === false);
    step(flow, 'no horizontal overflow with the dialog open', (await overflow(page)) <= 1, await overflow(page));
    await shot(page, `student-dialog-typed-${viewport.name}`);
    step(flow, 'nothing was sent before confirming', !opened.seen.posts.some(x => x === '/api/users/me/deletion'));
    await page.click('[data-delete-confirm]');
    const atLogin = await waitFor(async () => page.url().includes('/login') && Boolean(await page.$('[data-account-deleted]')), 30000);
    step(flow, 'signed out to the login page', atLogin, page.url().replace(base, ''));
    const notice = await page.evaluate(() => document.querySelector('[data-account-deleted]')?.innerText || '');
    step(flow, 'the login page says the account was deleted', notice.includes('Your account has been deleted and you have been signed out.'), notice);
    step(flow, 'the stored session is gone', await page.evaluate(() => !localStorage.getItem('backend_jwt')));
    await sleep(500);
    await shot(page, `student-login-deleted-${viewport.name}`);
    const doc = await User.findById(p.student._id).lean();
    step(flow, 'the account is removed (soft)', doc.accountStatus === 'removed' && doc.isActive === false, { accountStatus: doc.accountStatus, isActive: doc.isActive });
    step(flow, 'the submission is kept', Boolean(await Submission.exists({ _id: p.submission._id })));
    const audit = await AdminAuditLog.findOne({ targetId: String(p.student._id) }).lean();
    step(flow, 'one audit entry by the owner', audit?.action === 'USER_SELF_REMOVED' && String(audit.adminUserId) === String(p.student._id), audit && { action: audit.action, note: audit.note });
    if (audit?.note) report.notes.push(`student ${viewport.name}: audit note "${audit.note}" (Firebase Admin is not configured in this QA)`);
    step(flow, 'no horizontal overflow on the login page', (await overflow(page)) <= 1, await overflow(page));
    await finish(flow, opened);
  }

  // ---- 2. A teacher with active classes and a renewing subscription is refused with the counts ----
  for (const viewport of VIEWPORTS) {
    const p = people[viewport.name];
    const flow = { name: `teacher blocked ${viewport.name}`, steps: [] }; report.flows.push(flow);
    const opened = await open(viewport, p.teacherToken, '/teacher/my-profile');
    const { page } = opened;
    await openDialog(page);
    step(flow, 'the Delete Account button is on the page (also on the phone layout)',
      await page.evaluate(() => Boolean([...document.querySelectorAll('[data-delete-account]')].find(b => b.getClientRects().length))));
    await shot(page, `teacher-danger-zone-${viewport.name}`);
    await page.evaluate(() => [...document.querySelectorAll('[data-delete-account]')].find(b => b.getClientRects().length)?.click());
    const shown = await waitFor(async () => (await dialogText(page)).includes('cannot be deleted yet'));
    const text = await dialogText(page);
    step(flow, 'the dialog says it cannot be deleted yet', shown, text);
    step(flow, 'it gives the class count and what to do', text.includes('You have 2 active classes. Archive them on My Classes first.'));
    step(flow, 'it names the renewing subscription', text.includes('Your subscription still renews. Cancel it first'));
    step(flow, 'there is no way to delete', await page.evaluate(() => !document.querySelector('#delete-account-confirm') && !document.querySelector('[data-delete-confirm]')));
    step(flow, 'no horizontal overflow', (await overflow(page)) <= 1, await overflow(page));
    await sleep(400);
    await shot(page, `teacher-blocked-${viewport.name}`);
    await page.evaluate(() => [...document.querySelectorAll('[data-delete-account-dialog] button')].find(b => b.textContent.trim() === 'Close')?.click());
    await sleep(500);
    step(flow, 'Close returns focus to the Delete Account button', await page.evaluate(() => document.activeElement?.hasAttribute('data-delete-account')));
    step(flow, 'nothing was sent', !opened.seen.posts.some(x => x === '/api/users/me/deletion'));
    const doc = await User.findById(p.teacher._id).lean();
    step(flow, 'the teacher account is unchanged', doc.isActive !== false && !doc.accountStatus, { accountStatus: doc.accountStatus, isActive: doc.isActive });
    await finish(flow, opened);
  }

  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ flows: report.flows.length, failures: report.failures, notes: report.notes }, null, 2));
  await browser.close(); apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  await mongoose.disconnect().catch(() => {});
  fs.rmSync(path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH), { recursive: true, force: true });
  process.exit(report.failures.length ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
