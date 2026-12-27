'use strict';
// Real-browser QA of keeping a free try in an account (client request 2), on a phone-size screen (390 px), against the real backend code
// in-process with an in-memory database. Invented people, text and picture only; no network, no AI: the finished free tries are SEEDED
// (a session with its token hash, a complete trial submission and its photo), so the reader and the marking never run.
//   1. /try, signed out: the result's locks, buttons and notes say "Create a free account to keep this result".
//   2. A student signs in on the browser that made a try: nothing is kept by itself, a banner offers it; Keep lands on "Your free try" (photo
//      from the account), the browser key is let go, My Classes shows the card.
//   3. A teacher who pressed the account button on /try: the try is kept by itself, and the banner says so. Without a press the banner lasts.
//   4. Another account on a browser whose try was kept already: told so, the key is let go.
//   5. An expired try: not offered, the key is let go.
//   6. The owner deletes the kept try: asked first, then it is gone.
//   node scripts/qa-free-try-keep.cjs [outputDir]     (needs the backend next to this repo, and npm run build:prod)
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(__dirname, '../../backend');
const FRONT_PORT = 4413;
// Nothing real: drop every key-like variable inherited from the shell (names only are looked at), and make the backend's dotenv load
// nothing, so a backend/.env (real keys) is never read. As in scripts/qa-camera-upload.cjs.
const KEY_LIKE = /KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|MONGO|DATABASE|_URI$|_DSN$|SMTP|MAIL|STRIPE|PAYPAL|OPENAI|OPENROUTER|ANTHROPIC|GEMINI|GOOGLE|FIREBASE|VISION|AWS_|AZURE|SENTRY|WEBHOOK/i;
for (const name of Object.keys(process.env)) if (KEY_LIKE.test(name)) delete process.env[name];
const dotenvPath = require.resolve('dotenv', { paths: [BACKEND] });
require.cache[dotenvPath] = { id: dotenvPath, filename: dotenvPath, loaded: true, exports: { config: () => ({ parsed: {} }), parse: () => ({}) } };
Object.assign(process.env, { JWT_SECRET: 'free-try-keep-qa', NODE_ENV: 'test', FRONTEND_URL: `http://localhost:${FRONT_PORT}`,
  UPLOAD_BASE_PATH: `uploads/free-try-keep-qa-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000', AUTH_WRITE_RATE_LIMIT_MAX: '100000',
  BASELINE_RATE_LIMIT_MAX: '1000000', SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000', FREE_TRIAL_ENABLED: 'true' });
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};
globalThis.jest = { fn: impl => { const fn = (...args) => impl(...args); return fn; } };
const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer'), sharp = need('node_modules/sharp');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { classWithEssay, person } = need('tests/helpers/similarityFixtures');
const File = need('src/models/File'), Submission = need('src/models/Submission'), TrialSession = need('src/models/TrialSession');
const { visitorKey } = need('src/services/freeTrialSlots.service');
const { hash } = need('src/services/guestAccess.service');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/free-try-keep-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const PHONE = { width: 390, height: 844 };
// Known and unrelated: the fixture users have no subscription record (CLAUDE.md); Similarity and audio are off here (404).
const KNOWN_CALL = /GET \/api\/(subscription\/me[^ ]* 500|similarity\/notice 404|audio\/config 404|credits\/wallet 500)/;
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet/i;
const DAY = 86400000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const report = { checks: [], console: [], calls: [], expectedCalls: [] };
const check = (name, pass, detail) => { report.checks.push({ name, ok: Boolean(pass), detail }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${pass ? '' : ` ${JSON.stringify(detail)}`}`); };
// Invented text: 12 words are "marked" (no corrections here), 30 in all.
const TEXT = 'My weekend was quiet and I read two short books at home. Then I walked to the park with my brother and we fed the ducks there.';

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH), folder = path.join(uploadRoot, 'submissions');
  fs.mkdirSync(folder, { recursive: true });
  await connectInMemoryMongo(); await seedTestPlans();
  const demo = await classWithEssay({ label: 'demo' });
  process.env.FREE_TRIAL_ASSIGNMENT_ID = String(demo.assignment._id);
  const student = await person('student', 'qa-student'), teacher = await person('teacher', 'qa-teacher'), other = await person('student', 'qa-other');

  /** A finished free try made by a browser: { visitorId, token, submissionId }. */
  async function finishedTry({ expired = false } = {}) {
    const visitorId = crypto.randomBytes(16).toString('hex'), token = crypto.randomBytes(32).toString('base64url');
    const name = `f4ee7a1a-0000-0000-${crypto.randomBytes(2).toString('hex')}-${crypto.randomBytes(6).toString('hex')}.jpg`;
    const picture = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200"><rect width="100%" height="100%" fill="#fdfcf7"/>
      ${Array.from({ length: 14 }, (_, i) => `<line x1="40" x2="860" y1="${120 + i * 70}" y2="${120 + i * 70}" stroke="#9cc3e6" stroke-width="2"/>`).join('')}
      <text x="60" y="100" font-size="40" fill="#1e3a8a">Invented page</text></svg>`)).jpeg({ quality: 80 }).toBuffer();
    fs.writeFileSync(path.join(folder, name), picture);
    const file = await File.create({ originalName: 'essay.jpg', filename: name, path: path.join(folder, name), url: `/files/submissions/${name}`,
      uploadedBy: demo.teacher.user._id, role: 'teacher', type: 'submissions', sizeBytes: picture.length });
    const now = new Date();
    const submission = await Submission.create({ assignment: demo.assignment._id, class: demo.klass._id, submissionMode: 'guest', freeTrial: true,
      guest: { displayName: 'Free trial' }, file: file._id, files: [file._id], status: 'submitted', submittedAt: now, assessmentStatus: 'complete',
      trialWords: { total: 30, shown: 12 }, sourceTranscriptExact: TEXT.split(' ').slice(0, 12).join(' '), ocrPages: [{ pageNumber: 1, width: 900, height: 1200 }] });
    await TrialSession.create({ _id: visitorKey(visitorId), state: 'used', claimId: crypto.randomUUID(), claimedAt: now, tokenHash: hash(token),
      expiresAt: new Date(now.getTime() + (expired ? -DAY : 7 * DAY)), submissionId: submission._id, submittedAt: now, consentAccepted: true, consentAt: now,
      consentVersion: 'free-trial-2027-01-v3' });
    return { visitorId, token, submissionId: String(submission._id) };
  }

  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });

  /** A new phone browser (its own storage) holding a try's key, optionally signed in. Calls that a step expects to fail are listed in `expect`. */
  async function phone({ trial, jwt, pressed = false, expect = [] } = {}) {
    const context = await browser.createBrowserContext();
    const tab = await context.newPage();
    await tab.setViewport({ ...PHONE, isMobile: true, hasTouch: true });
    await tab.evaluateOnNewDocument((given, signedIn, press) => {
      if (sessionStorage.getItem('qa-seeded')) return; // only on the first load: later loads see what the app left
      sessionStorage.setItem('qa-seeded', '1');
      if (given) { localStorage.setItem('comarker:free-trial-visitor', given.visitorId); localStorage.setItem('comarker:free-trial-token', given.token); }
      if (press) localStorage.setItem('comarker:free-trial-keep-intent', JSON.stringify({ at: Date.now() }));
      if (signedIn) localStorage.setItem('backend_jwt', signedIn);
    }, trial || null, jwt || null, pressed);
    const label = `${PHONE.width}`;
    tab.on('console', msg => { if (msg.type() === 'error' && !KNOWN_CONSOLE.test(msg.text())) report.console.push(`${label}: ${msg.text().slice(0, 200)}`); });
    tab.on('pageerror', error => report.console.push(`${label}: pageerror ${String(error.message).slice(0, 200)}`));
    await tab.setRequestInterception(true);
    tab.on('request', req => {
      const target = new URL(req.url());
      const cors = { 'Access-Control-Allow-Origin': `http://localhost:${FRONT_PORT}`, 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': req.headers()['access-control-request-headers'] || 'authorization, content-type', 'Access-Control-Allow-Credentials': 'true' };
      if (target.pathname === '/api/trial/status') return req.method() === 'OPTIONS' ? req.respond({ status: 204, headers: cors, body: '' })
        : req.respond({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ success: true, data: { enabled: true, available: true } }) });
      if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
      return req.abort();
    });
    tab.on('response', res => {
      const target = new URL(res.url());
      const line = `${res.request().method()} ${target.pathname.replace(/[a-f0-9]{24}/g, ':id')} ${res.status()}`;
      if (!target.pathname.startsWith('/api/') || res.status() < 400 || KNOWN_CALL.test(line)) return;
      (expect.includes(line) ? report.expectedCalls : report.calls).push(`${label}: ${line}`);
    });
    return { tab, context, go: url => tab.goto(`http://localhost:${FRONT_PORT}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 }) };
  }
  const until = async (tab, fn, what, ms = 20000, arg) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await tab.evaluate(fn, arg).catch(() => false)) return true;
    return false;
  };
  const offered = tab => tab.evaluate(() => Boolean(document.querySelector('[data-keep-trial]')));
  const storage = tab => tab.evaluate(() => ({ token: localStorage.getItem('comarker:free-trial-token'), visitor: localStorage.getItem('comarker:free-trial-visitor'),
    pressed: localStorage.getItem('comarker:free-trial-keep-intent') }));
  const overflow = tab => tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const shot = (tab, name) => tab.screenshot({ path: path.join(out, `${name}.png`) });

  try {
    // 1. /try, signed out, with a finished try: the new wording.
    {
      const trial = await finishedTry();
      const { tab, context, go } = await phone({ trial });
      await go('/try');
      const ready = await until(tab, () => Boolean(document.querySelector('[data-trial-result] [data-locked-reason]')), 'result');
      const state = await tab.evaluate(() => ({ reasons: [...new Set([...document.querySelectorAll('[data-locked-reason]')].map(e => e.textContent.trim()))],
        note: document.querySelector('[data-trial-keep-note]')?.textContent.trim(), full: document.body.textContent.includes('view the full feedback'),
        moved: document.body.textContent.includes('not moved into an account') }));
      // The words lock is on the "Transcribed Text" card; the result opens on the photo.
      await tab.evaluate(() => document.querySelector('[data-trial-view-toggle]')?.click());
      await until(tab, () => Boolean(document.querySelector('[data-trial-locked-words]')), 'transcribed text');
      state.label = await tab.evaluate(() => [...document.querySelectorAll('[data-trial-locked-words] [data-locked-label]')].map(e => e.textContent.trim()));
      check('1 /try result shows', ready, null);
      check('1 every lock says "Create a free account to keep this result"', JSON.stringify(state.reasons) === JSON.stringify(['Create a free account to keep this result']), state.reasons);
      check('1 the note says how to keep it and when it is deleted otherwise', state.note === 'Press “Create a free account to keep this result”, then create an account or log in on this browser: your text, its picture and this result are saved in that account and stay until you delete them or delete your account. Otherwise they are deleted after 7 days.', state.note);
      check('1 no "view the full feedback" and no "not moved into an account"', !state.full && !state.moved, state);
      check('1 the words lock says "not marked in the free try"', (state.label || []).some(text => text === '+18 more words not marked in the free try'), state.label);
      check('1 no sideways scroll at 390 px', (await overflow(tab)) <= 0, await overflow(tab));
      await shot(tab, '1-try-transcribed-phone');
      await tab.evaluate(() => document.querySelector('[data-trial-view-toggle]')?.click());
      await sleep(500);
      await tab.evaluate(() => window.scrollTo(0, 0));
      await shot(tab, '1-try-result-phone');
      await tab.evaluate(() => document.querySelector('[data-trial-section="next"]')?.scrollIntoView());
      await shot(tab, '1-try-keep-note-phone');
      await context.close();
    }

    // 2. A student signs in on the browser that made the try: asked, keeps it.
    let studentTry;
    {
      studentTry = await finishedTry();
      const { tab, context, go } = await phone({ trial: studentTry, jwt: student.token });
      await go('/student/my-classes');
      const asked = await until(tab, () => Boolean(document.querySelector('[data-keep-trial-yes]')), 'banner');
      const words = await tab.evaluate(() => ({ title: document.querySelector('#keep-trial-title')?.textContent.trim(), text: document.querySelector('.keep-banner__text')?.textContent.trim(),
        buttons: [...document.querySelectorAll('[data-keep-trial] button')].map(b => ({ text: b.textContent.trim(), height: b.getBoundingClientRect().height })),
        width: document.querySelector('[data-keep-trial]').getBoundingClientRect().width }));
      check('2 the banner offers the try, and nothing is kept by itself', asked && !(await TrialSession.findById(visitorKey(studentTry.visitorId)).lean()).keptBy, null);
      check('2 the banner has the approved words', words.title === 'Keep your free try?' && words.text === 'A free try made on this browser is not in your account yet. Keep the essay, its picture and its result in your account: they stay until you delete them or delete your account. If you do not keep them, they are deleted 7 days after the try.', words);
      check('2 one button, "Keep in my account", 44 px tall', JSON.stringify(words.buttons.map(b => b.text)) === '["Keep in my account"]' && words.buttons.every(b => b.height >= 44), words);
      check('2 the banner fits the phone', words.width <= PHONE.width - 16, words.width);
      await shot(tab, '2-keep-banner-phone');
      await tab.evaluate(() => document.querySelector('[data-keep-trial-yes]').click());
      const landed = await until(tab, () => location.pathname === '/student/free-try' && Boolean(document.querySelector('[data-kept-intro]')), 'kept page');
      const photo = await until(tab, () => { const img = document.querySelector('app-correction-overlay img'); return Boolean(img && img.complete && img.naturalWidth > 0); }, 'photo');
      const page = await tab.evaluate(() => ({ h1: document.querySelector('[data-trial-result] h1')?.textContent.trim(), register: Boolean(document.querySelector('a[href="/register"]')),
        pdf: Boolean(document.querySelector('[data-trial-pdf-button]')), reasons: [...new Set([...document.querySelectorAll('[data-locked-reason]')].map(e => e.textContent.trim()))],
        intro: document.querySelector('[data-kept-intro]')?.textContent.replace(/\s+/g, ' ').trim() }));
      check('2 Keep opens "Your free try"', landed, null);
      check('2 the kept photo is loaded from the account', photo, null);
      check('2 the kept page offers no account and no PDF; locks say "Not part of the free try"', page.h1 === 'Your free try' && !page.register && !page.pdf
        && JSON.stringify(page.reasons) === '["Not part of the free try"]', page);
      check('2 the browser key is let go, the visitor number stays', (await storage(tab)).token === null && (await storage(tab)).visitor === studentTry.visitorId, await storage(tab));
      const saved = await TrialSession.findById(visitorKey(studentTry.visitorId)).lean();
      check('2 the server recorded the keep with the sentence version', String(saved.keptBy) === String(student.user._id) && saved.keepConsentVersion === 'free-trial-keep-2027-01-v2' && saved.keepMethod === 'banner', { keptBy: String(saved.keptBy), version: saved.keepConsentVersion, method: saved.keepMethod });
      check('2 no sideways scroll at 390 px', (await overflow(tab)) <= 0, await overflow(tab));
      await shot(tab, '2-kept-page-phone');
      await go('/student/my-classes');
      const card = await until(tab, () => Boolean(document.querySelector('[data-kept-trial-card]')), 'card');
      check('2 My Classes shows "Your free try" with its link, and no banner', card && !(await offered(tab))
        && (await tab.evaluate(() => document.querySelector('[data-kept-trial-link]')?.getAttribute('href'))) === '/student/free-try', null);
      await shot(tab, '2-my-classes-card-phone');
      await context.close();
    }

    // 3. A teacher: without a press the banner lasts; after the account button on /try the try is kept by itself.
    {
      const trial = await finishedTry();
      const first = await phone({ trial, jwt: teacher.token });
      await first.go('/teacher/my-classes');
      check('3 the banner offers it', await until(first.tab, () => Boolean(document.querySelector('[data-keep-trial-yes]')), 'banner'), null);
      await first.go('/teacher/dashboard');
      check('3 it is there again after a reload, also on the Dashboard', await until(first.tab, () => Boolean(document.querySelector('[data-keep-trial-yes]')), 'banner') && (await storage(first.tab)).token === trial.token, await storage(first.tab));
      await first.context.close();
      const second = await phone({ trial, jwt: teacher.token, pressed: true });
      await second.go('/teacher/my-classes');
      check('3 after the account button on /try it is kept by itself, and the banner says so', await until(second.tab, () => document.querySelector('[data-keep-trial]')?.getAttribute('data-keep-state') === 'kept', 'kept'), null);
      const saved = await TrialSession.findById(visitorKey(trial.visitorId)).lean();
      check('3 the server recorded the button', String(saved.keptBy) === String(teacher.user._id) && saved.keepMethod === 'account_button', saved.keepMethod);
      check('3 the key and the remembered press are let go', (await storage(second.tab)).token === null && (await storage(second.tab)).pressed === null, await storage(second.tab));
      await shot(second.tab, '3-kept-by-itself-phone');
      await second.tab.evaluate(() => document.querySelector('[data-keep-trial-open]').click());
      check('3 the banner opens /teacher/free-try', await until(second.tab, () => location.pathname === '/teacher/free-try' && Boolean(document.querySelector('[data-kept-intro]')), 'kept page'), null);
      await shot(second.tab, '3-teacher-kept-page-phone');
      await second.context.close();
    }

    // 4. Another account on a browser whose try is kept already (the key copied before it was let go).
    {
      const { tab, context, go } = await phone({ trial: studentTry, jwt: other.token, expect: ['POST /api/trial/keep 409'] });
      await go('/student/my-classes');
      await until(tab, () => Boolean(document.querySelector('[data-keep-trial-yes]')), 'banner');
      await tab.evaluate(() => document.querySelector('[data-keep-trial-yes]')?.click());
      const told = await until(tab, () => document.querySelector('[data-keep-trial-message]')?.textContent.trim() === 'This free try is already kept in another account.', 'message');
      check('4 another account is told the try is kept already', told, await tab.evaluate(() => document.querySelector('[data-keep-trial-message]')?.textContent));
      check('4 the message is an alert with a Close button', await tab.evaluate(() => document.querySelector('[data-keep-trial-message]')?.getAttribute('role') === 'alert'
        && Boolean(document.querySelector('[data-keep-trial-close]'))), null);
      check('4 the key is let go', (await storage(tab)).token === null, await storage(tab));
      await shot(tab, '4-already-kept-phone');
      check('4 nothing changed on the server', String((await TrialSession.findById(visitorKey(studentTry.visitorId)).lean()).keptBy) === String(student.user._id), null);
      await context.close();
    }

    // 5. An expired try: not asked, the key is let go.
    {
      const trial = await finishedTry({ expired: true });
      const { tab, context, go } = await phone({ trial, jwt: other.token, expect: ['GET /api/trial/result 409'] });
      await go('/student/my-classes');
      const forgotten = await until(tab, () => localStorage.getItem('comarker:free-trial-token') === null, 'forgotten');
      check('5 an expired try is not offered and its key is let go', forgotten && !(await offered(tab)), await storage(tab));
      await context.close();
    }

    // 6. The student deletes the kept try.
    {
      const { tab, context, go } = await phone({ jwt: student.token });
      await go('/student/free-try');
      await until(tab, () => Boolean(document.querySelector('[data-kept-delete]')), 'page');
      await tab.evaluate(() => document.querySelector('[data-kept-delete]').click());
      const asked = await until(tab, () => Boolean(document.querySelector('[data-kept-confirm][open]')), 'confirm');
      check('6 delete asks first, focus on Cancel', asked && await tab.evaluate(() => document.activeElement?.hasAttribute('data-kept-cancel')), null);
      await shot(tab, '6-delete-confirm-phone');
      await tab.evaluate(() => document.querySelector('[data-kept-confirm-delete]').click());
      const gone = await until(tab, () => Boolean(document.querySelector('[data-kept-none]')), 'none');
      check('6 deleted: the page says there is no free try and announces it', gone && await tab.evaluate(() => document.querySelector('[data-kept-notice]')?.textContent.trim() === 'Your free try was deleted.'), null);
      check('6 the submission and its file are gone on the server', !(await Submission.exists({ _id: studentTry.submissionId })), null);
      await shot(tab, '6-deleted-phone');
      await go('/student/my-classes');
      await sleep(2500);
      check('6 My Classes no longer shows the card', !(await tab.evaluate(() => Boolean(document.querySelector('[data-kept-trial-card]')))), null);
      await context.close();
    }
  } finally {
    await browser.close();
    apiServer.close(); site.close();
    await disconnectInMemoryMongo();
    fs.rmSync(uploadRoot, { recursive: true, force: true });
  }
  const failed = report.checks.filter(item => !item.ok);
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`\n${report.checks.length - failed.length} of ${report.checks.length} checks passed`);
  console.log('console errors:', report.console.length ? report.console : 'none');
  console.log('unexpected failed calls:', report.calls.length ? report.calls : 'none');
  console.log('expected refused calls:', report.expectedCalls.length ? report.expectedCalls : 'none');
  process.exit(failed.length || report.console.length || report.calls.length ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
