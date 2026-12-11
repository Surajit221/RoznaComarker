'use strict';
// Real-browser QA of sign-up with an email that is already in use, against the real backend code in-process with an in-memory database
// (like the other qa-*.cjs). Firebase is not called: its sign-up request is answered here with EMAIL_EXISTS, exactly what Firebase answers
// for an email it already has (also a removed account, whose Firebase user is only disabled). Every other non-local request is blocked.
// Synthetic people only. At 360 and 1280:
//   - the email of an account deleted by its owner, and of one removed by an admin: "This email belongs to a deleted account..."
//   - the email of an active and of a suspended account: "An account already exists for this email..." (nothing more is revealed)
//   node scripts/qa-deleted-email-signup.cjs [outputDir]   (needs the backend next to this repo, or QA_BACKEND, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(process.env.QA_BACKEND || path.join(__dirname, '../../backend'));
const FRONT_PORT = 4418;
Object.assign(process.env, { JWT_SECRET: 'deleted-email-qa', NODE_ENV: 'test', FRONTEND_URL: `http://localhost:${FRONT_PORT}`,
  UPLOAD_BASE_PATH: `uploads/deleted-email-qa-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000',
  AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000', COARSE_IP_RATE_LIMIT_MAX: '1000000' });
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};

const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const mongoose = need('node_modules/mongoose');
const User = need('src/models/user.model');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/deleted-email-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const VIEWPORTS = [{ name: '360', width: 360, height: 740, hasTouch: true }, { name: '1280', width: 1280, height: 900 }];
setTimeout(() => { console.error('qa-deleted-email-signup: watchdog (10 min), stopping'); process.exit(2); }, 10 * 60 * 1000).unref();
const report = { flows: [], failures: [], notes: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons/i;
const DELETED = 'This email belongs to a deleted account. Contact your administrator to restore it.';
const EXISTS = 'An account already exists for this email. Try logging in instead.';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
function step(flow, name, ok, detail) { flow.steps.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) }); if (!ok) report.failures.push(`${flow.name}: ${name}`); }

(async () => {
  fs.mkdirSync(out, { recursive: true });
  await connectInMemoryMongo();
  await User.create([
    { firebaseUid: 'qa-active', email: 'active.person@example.com', role: 'student' },
    { firebaseUid: 'qa-suspended', email: 'paused.person@example.com', role: 'teacher', accountStatus: 'suspended', isActive: false },
    { firebaseUid: 'qa-self-deleted', email: 'gone.self@example.com', role: 'student', accountStatus: 'removed', isActive: false },
    { firebaseUid: 'qa-admin-removed', email: 'gone.admin@example.com', role: 'teacher', accountStatus: 'removed', isActive: false }
  ]);
  const before = JSON.stringify(await User.find().sort({ email: 1 }).lean());

  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const base = `http://localhost:${FRONT_PORT}`;

  async function open(viewport) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: viewport.width, height: viewport.height, hasTouch: Boolean(viewport.hasTouch), isMobile: Boolean(viewport.hasTouch) });
    const seen = { console: [], checks: [], signUps: 0 };
    page.on('console', msg => { if (msg.type() === 'error' && !KNOWN_CONSOLE.test(msg.text())) seen.console.push(msg.text().slice(0, 220)); });
    page.on('pageerror', error => seen.console.push(`pageerror: ${String(error.message).slice(0, 220)}`));
    await page.setRequestInterception(true);
    page.on('request', req => {
      const target = new URL(req.url());
      if (target.hostname === 'identitytoolkit.googleapis.com' && target.pathname.endsWith('accounts:signUp')) {
        if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS, body: '' });
        seen.signUps += 1;
        return req.respond({ status: 400, contentType: 'application/json', headers: CORS,
          body: JSON.stringify({ error: { code: 400, message: 'EMAIL_EXISTS', errors: [{ message: 'EMAIL_EXISTS', domain: 'global', reason: 'invalid' }] } }) });
      }
      if (target.pathname.startsWith('/api/')) {
        if (target.pathname === '/api/auth/signup-email-status' && req.method() === 'POST') seen.checks.push(JSON.parse(req.postData() || '{}').email);
        return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
      }
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
      return req.abort();
    });
    await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    return { page, context, seen };
  }
  const waitFor = async (fn, timeout = 30000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await fn().catch(() => false)) return true; await sleep(250); } return false; };
  const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const popup = page => page.evaluate(() => {
    const el = document.querySelector('.swal2-popup');
    return el ? { title: el.querySelector('.swal2-title')?.textContent?.trim() || '', text: el.querySelector('.swal2-html-container')?.textContent?.trim() || '' } : null;
  });

  const cases = [
    { who: 'owner-deleted account', email: 'gone.self@example.com', title: 'Signup failed', text: DELETED, shot: 'deleted-self' },
    { who: 'admin-removed account', email: 'gone.admin@example.com', title: 'Signup failed', text: DELETED, shot: 'deleted-admin' },
    { who: 'active account', email: 'active.person@example.com', title: 'Signup failed', text: EXISTS, shot: 'active' },
    { who: 'suspended account', email: 'paused.person@example.com', title: 'Signup failed', text: EXISTS, shot: 'suspended' }
  ];
  for (const viewport of VIEWPORTS) {
    for (const c of cases) {
      const flow = { name: `sign-up with the email of an ${c.who} ${viewport.name}`, steps: [] }; report.flows.push(flow);
      const { page, context, seen } = await open(viewport);
      await page.waitForSelector('input[formcontrolname="email"]', { timeout: 30000 });
      await page.type('input[formcontrolname="email"]', c.email);
      await page.type('input[formcontrolname="password"]', 'Secret123!');
      await page.evaluate(() => document.querySelector('.signup-action')?.scrollIntoView({ block: 'center' }));
      await page.click('.signup-action');
      const shown = await waitFor(async () => Boolean(await popup(page)));
      await sleep(600);   // the popup's opening animation
      const got = await popup(page);
      step(flow, 'Firebase was asked once (answered EMAIL_EXISTS here)', seen.signUps === 1, seen.signUps);
      step(flow, `the popup is titled "${c.title}"`, shown && got?.title === c.title, got);
      step(flow, 'the popup gives the right message', got?.text === c.text, got);
      step(flow, 'the removed-account check was asked once, with the typed email', seen.checks.length === 1 && seen.checks[0] === c.email, seen.checks);
      step(flow, 'no horizontal overflow', (await overflow(page)) <= 1, await overflow(page));
      await page.screenshot({ path: path.join(out, `signup-${c.shot}-${viewport.name}.png`) });
      step(flow, 'no console errors', !seen.console.length, seen.console);
      await context.close();
    }
  }
  const after = JSON.stringify(await User.find().sort({ email: 1 }).lean());
  const flow = { name: 'nothing changed', steps: [] }; report.flows.push(flow);
  step(flow, 'no account was created or changed', before === after);

  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  const steps = report.flows.reduce((n, f) => n + f.steps.length, 0);
  console.log(JSON.stringify({ flows: report.flows.length, steps, failures: report.failures, notes: report.notes }, null, 2));
  await browser.close(); apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  await mongoose.disconnect().catch(() => {});
  fs.rmSync(path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH), { recursive: true, force: true });
  process.exit(report.failures.length ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
