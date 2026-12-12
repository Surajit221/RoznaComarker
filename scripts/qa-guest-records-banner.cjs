'use strict';
// Real-browser QA for feature/guest-records-banner, against the real backend code in-process with an in-memory database and synthetic data.
// SMTP is replaced by an in-memory capture (nothing is ever sent). At 360 px, 768 px and 1280 px, proves and screenshots:
//   1. The landing page strip under the nav (no horizontal overflow, clear of the nav and the heading, also with a message); hidden while
//      guest submission is off, for a logged-in visitor (never drawn, no status call), on other pages, and after the X (also on reload).
//   2. Clear messages for an invalid address, a rate limit and a network error; the same answer for a known and an unknown address.
//   3. The emailed link lists open work, "Closed by your teacher" rows (guest submission turned off, archived class: title, class and date
//      only, not clickable) and leaves deleted and revoked work out; the server still refuses the closed ones.
//   4. "Back to my submissions" on the essay and speaking guest result pages, also after a refresh; to /recover once the session expired.
//   5. One emailed link opens 3 times (default RECOVERY_LINK_MAX_USES).
//   node scripts/qa-guest-records-banner.cjs [outputDir]     (needs the backend next to this repo, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const BACKEND = path.resolve(__dirname, '../../backend');
const FRONT_PORT = 4433;
Object.assign(process.env, { JWT_SECRET: 'qa-guest-records-banner', NODE_ENV: 'test', GUEST_SUBMISSION_ENABLED: 'true', AUDIO_STT_ENABLED: 'true', FRONTEND_URL: `http://localhost:${FRONT_PORT}`,
  UPLOAD_BASE_PATH: `uploads/qa-guest-records-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000', AUTH_WRITE_RATE_LIMIT_MAX: '100000',
  BASELINE_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '100000', SMTP_USER: 'noreply@sender.example', SMTP_PASS: 'synthetic-only' });
for (const key of ['RECOVERY_LINK_MAX_USES', 'RECOVERY_LINK_TTL_HOURS']) delete process.env[key];   // the code defaults are what is checked
const need = name => require(path.join(BACKEND, name));
const mails = [];
const nodemailerPath = require.resolve(path.join(BACKEND, 'node_modules/nodemailer'));
require.cache[nodemailerPath] = { id: nodemailerPath, filename: nodemailerPath, loaded: true, exports: { createTransport: () => ({
  sendMail: async message => { mails.push(message); return { accepted: String(message.to).split(',').map(a => a.trim()), rejected: [], response: '250 2.0.0 Ok', messageId: `<qa-${mails.length}@sender.example>` }; },
  verify: async () => true, close: () => {} }) } };
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { signTestJwt } = need('tests/helpers/auth');
const { seedAnnotationFixture } = need('tests/helpers/annotationFixture');
const { seedSpeaking, makeAudioSubmission } = need('tests/helpers/speakingFixtures');
const [Submission, File, Assignment, Class, User, RecoveryEmailWindow] = ['Submission', 'File', 'assignment.model', 'class.model', 'user.model', 'RecoveryEmailWindow']
  .map(m => need(`src/models/${m}`));

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/qa-guest-records'));
const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` -- ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); };
const EMAIL = 'guest.student@example.com';
const DISMISSED_KEY = 'comarker:guest-strip-dismissed';
const BANNER_STATUS = '#guest-records-status';

(async () => {
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
  await connectInMemoryMongo(); await seedTestPlans();
  const fixture = await seedAnnotationFixture({ uploadRoot });
  for (const [fileId, submissionId, stored] of [[fixture.IDS.fileGuest, fixture.IDS.guest, '00000000-0000-4000-8000-0000000000f3.png']]) {
    fs.renameSync(path.join(uploadRoot, 'submissions', `${fileId}.png`), path.join(uploadRoot, 'submissions', stored));
    await File.updateOne({ _id: fileId }, { $set: { filename: stored, path: `${process.env.UPLOAD_BASE_PATH}/submissions/${stored}`, url: `/uploads/submissions/${stored}` } });
    await Submission.updateOne({ _id: submissionId }, { $set: { fileUrl: `/uploads/submissions/${stored}`, fileUrls: [`/uploads/submissions/${stored}`] } });
  }
  await Assignment.updateOne({ _id: fixture.IDS.assignment }, { $set: { title: 'My Summer Weekend', allowGuestSubmission: true } });
  const t2 = await User.create({ firebaseUid: 'qa-t2', email: 't2@example.com', role: 'teacher', displayName: 'Mr Lee' });
  const c2 = await Class.create({ name: 'Writing 8A', teacher: fixture.teacher._id, joinCode: 'QA-C2' });
  const c3 = await Class.create({ name: 'English Club', teacher: t2._id, joinCode: 'QA-C3' });
  const cArchived = await Class.create({ name: 'Year 7 (2025)', teacher: t2._id, joinCode: 'QA-C4' });
  const mk = (title, c, teacher, extra = {}) => Assignment.create({ title, class: c._id, teacher: teacher._id, instructions: 'Write.', qrToken: `qr-${crypto.randomUUID()}`, allowGuestSubmission: true, ...extra });
  const guestSub = (a, extra = {}) => Submission.create({ submissionMode: 'guest', assignment: a._id, class: a.class, status: 'submitted', assessmentStatus: 'processing',
    submittedAt: new Date(Date.now() - 86400000), guest: { displayName: 'Guest Student', normalizedEmail: EMAIL }, ...extra });
  await guestSub(await mk('Letter to a Friend', c3, t2));
  const aGuestOff = await mk('Guest access turned off later', c2, fixture.teacher);
  const closedGuestOff = await guestSub(aGuestOff);
  await Assignment.updateOne({ _id: aGuestOff._id }, { $set: { allowGuestSubmission: false } });
  const closedArchived = await guestSub(await mk('Holiday diary', cArchived, t2), { submittedAt: new Date('2025-06-10T10:00:00Z') });
  await Class.updateOne({ _id: cArchived._id }, { $set: { status: 'archived', archivedAt: new Date() } });
  await guestSub(await mk('Deleted assignment', c2, fixture.teacher, { isActive: false }));
  await guestSub(await mk('Revoked submission', c2, fixture.teacher), { 'guest.revokedAt': new Date() });
  // A guest recording in a speaking assignment open to guests (same address).
  const sp = await seedSpeaking();
  await Assignment.updateOne({ _id: sp.assignment._id }, { $set: { allowGuestSubmission: true } });
  const speaking = await makeAudioSubmission(sp, { mode: 'guest' });
  await Submission.updateOne({ _id: speaking.submission._id }, { $set: { 'guest.normalizedEmail': EMAIL } });

  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port, host) => new Promise((resolve, reject) => { const l = server.listen(port, host, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0, '127.0.0.1'), site = await listen(frontend, FRONT_PORT, '127.0.0.1');
  const api = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const base = `http://localhost:${FRONT_PORT}`;
  const consoleErrors = [];
  // fault: 'rate' answers the recovery request with 429, 'network' aborts it.
  async function open(url, viewport, label, { fault = null, jwt = null } = {}) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport(viewport);
    const statusCalls = [];
    page.on('request', r => { if (r.url().endsWith('/api/guest/status') && r.method() === 'GET') statusCalls.push(1); });
    // Notes whether the strip was ever in the page, even for one frame.
    await page.evaluateOnNewDocument(token => {
      if (token) localStorage.setItem('backend_jwt', token);
      new MutationObserver(() => { if (document.querySelector('[data-guest-records-banner]')) window.__stripSeen = true; }).observe(document, { childList: true, subtree: true });
    }, jwt);
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(`${label}: ${msg.text().slice(0, 200)}`); });
    page.on('pageerror', e => consoleErrors.push(`${label}: pageerror ${String(e.message).slice(0, 200)}`));
    await page.setRequestInterception(true);
    page.on('request', req => {
      const target = new URL(req.url());
      if (fault && target.pathname === '/api/recovery/request' && req.method() === 'POST') {
        if (fault === 'network') return req.abort('internetdisconnected');
        return req.respond({ status: 429, headers: { 'Retry-After': '95', 'Access-Control-Allow-Origin': base, 'Access-Control-Expose-Headers': 'Retry-After' },
          contentType: 'application/json', body: JSON.stringify({ success: false, message: 'Too many requests' }) });
      }
      if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) return req.continue({ url: `${api}${target.pathname}${target.search}` });
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
      return req.abort();
    });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    return { page, context, statusCalls };
  }
  const overflow = page => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  const statusText = page => page.$eval(BANNER_STATUS, e => e.textContent.replace(/\s+/g, ' ').trim());
  const waitStatus = page => page.waitForFunction(sel => document.querySelector(sel)?.textContent.trim().length > 0, { timeout: 15000 }, BANNER_STATUS);
  async function ask(page, email) {
    await page.$eval('#guest-records-email', el => { el.value = ''; });
    await page.type('#guest-records-email', email);
    await page.click('[data-guest-records-banner] button[type="submit"]');
  }
  const bannerShot = async (page, file) => {
    const box = await page.$('[data-guest-records-banner]');
    await box.screenshot({ path: path.join(out, file) });
  };
  let link = null;

  const geometry = page => page.evaluate(() => {
    const box = s => document.querySelector(s).getBoundingClientRect();
    const strip = box('[data-guest-records-banner]');
    return { navBottom: box('nav > div').bottom, top: strip.top, bottom: strip.bottom, height: strip.height, left: strip.left, right: strip.right, heading: box('#home h1').top, width: document.documentElement.clientWidth };
  });
  for (const vp of [{ name: '360', width: 360, height: 780 }, { name: '768', width: 768, height: 1024 }, { name: '1280', width: 1280, height: 900 }]) {
    console.log(`\n== ${vp.name} px`);
    await RecoveryEmailWindow.deleteMany({});
    // 1. The banner on the landing page.
    let { page, context } = await open(`${base}/`, vp, `landing-${vp.name}`);
    await page.waitForSelector('[data-guest-records-banner]', { timeout: 60000 }); await sleep(800);
    const place = await page.evaluate(() => {
      const banner = document.querySelector('[data-guest-records-banner]');
      return { text: banner.innerText.replace(/\s+/g, ' ').trim(), buttonHeight: banner.querySelector('button').getBoundingClientRect().height,
        inputHeight: banner.querySelector('input').getBoundingClientRect().height, labelled: Boolean(document.querySelector('label[for="guest-records-email"]')) };
    });
    const at = await geometry(page);
    check(`${vp.name}: slim full-width strip under the nav, above the heading, covering neither`, at.top >= at.navBottom && at.bottom <= at.heading && at.left === 0
      && at.right === at.width && at.height <= (vp.width >= 1024 ? 64 : 112), { ...at, text: place.text });
    check(`${vp.name}: email field labelled, touch targets >= 44px`, place.labelled && place.buttonHeight >= 44 && place.inputHeight >= 44, { button: place.buttonHeight, input: place.inputHeight });
    check(`${vp.name}: landing page has no horizontal overflow`, !(await overflow(page)));
    await page.screenshot({ path: path.join(out, `01-landing-${vp.name}.png`) });
    // Keyboard: Tab reaches the field, then the button.
    await page.focus('#guest-records-email'); await page.keyboard.press('Tab');
    check(`${vp.name}: keyboard reaches the button after the field`, await page.evaluate(() => document.activeElement?.closest('[data-guest-records-banner]') && document.activeElement.type === 'submit'));
    await page.keyboard.press('Tab');
    check(`${vp.name}: then the X, with a visible focus ring`, await page.evaluate(() => document.activeElement?.hasAttribute('data-dismiss') && getComputedStyle(document.activeElement).outlineStyle === 'solid'));

    // 2. Invalid address: a clear message and no request.
    const before = mails.length;
    let requests = 0; const count = r => { if (r.url().includes('/api/recovery/request') && r.method() === 'POST') requests++; };
    page.on('request', count);
    await ask(page, 'not-an-email'); await waitStatus(page);
    const invalid = await statusText(page);
    check(`${vp.name}: invalid email -> clear message, no request`, /valid email address/.test(invalid) && requests === 0, invalid);
    check(`${vp.name}: field marked invalid`, await page.$eval('#guest-records-email', e => e.getAttribute('aria-invalid') === 'true'));
    await bannerShot(page, `02-invalid-email-${vp.name}.png`);
    page.off('request', count);

    // 3. Known and unknown address: the same answer.
    const answers = {};
    for (const [who, email] of [['known', EMAIL], ['unknown', 'nobody.here@example.com']]) {
      await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' }); await page.waitForSelector('[data-guest-records-banner]');
      const res = page.waitForResponse(r => r.url().includes('/api/recovery/request') && r.request().method() === 'POST');
      await ask(page, email);
      const r = await res; await waitStatus(page); await sleep(400);
      answers[who] = { status: r.status(), body: await r.text(), shown: await statusText(page),
        button: (await page.$eval('[data-guest-records-banner] button', b => b.textContent.trim())).replace(/\d:\d\d/, 'm:ss') };
      await bannerShot(page, `03-answer-${who}-${vp.name}.png`);
      const withMessage = await geometry(page);
      check(`${vp.name}: the answer (${who}) fits above the heading, no horizontal overflow`, withMessage.bottom <= withMessage.heading && !(await overflow(page)), { bottom: withMessage.bottom, heading: withMessage.heading });
      if (who === 'known') await page.screenshot({ path: path.join(out, `03-landing-answer-${vp.name}.png`) });
    }
    check(`${vp.name}: same HTTP answer, same text and same countdown for a known and an unknown address`,
      answers.known.status === answers.unknown.status && answers.known.body === answers.unknown.body && answers.known.shown === answers.unknown.shown
        && answers.known.button === answers.unknown.button, answers.known.shown);
    await sleep(500);
    const mail = mails.slice(before).find(m => String(m.to).includes(EMAIL));
    check(`${vp.name}: one email, only to the known address`, mail && mails.slice(before).every(m => String(m.to).includes(EMAIL)), mail?.subject);
    // The X: hidden now and after a reload (no status call), only a date is stored, the focus goes to the heading; back after 7 days.
    await page.click('[data-dismiss]'); await sleep(200);
    const gone = await page.evaluate(key => ({ strip: Boolean(document.querySelector('[data-guest-records-banner]')), focus: document.activeElement?.tagName, saved: localStorage.getItem(key) }), DISMISSED_KEY);
    check(`${vp.name}: the X hides the strip, focus on the heading, only a date stored`, !gone.strip && gone.focus === 'H1' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(gone.saved), gone);
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForSelector('#home h1'); await sleep(1500);
    check(`${vp.name}: still hidden after a reload, never drawn`, !(await page.evaluate(() => window.__stripSeen)));
    await page.evaluate(key => localStorage.setItem(key, new Date(Date.now() - 8 * 86400000).toISOString()), DISMISSED_KEY);
    await page.reload({ waitUntil: 'domcontentloaded' });
    check(`${vp.name}: back after 7 days`, await page.waitForSelector('[data-guest-records-banner]:not(.is-checking)', { timeout: 15000 }).then(() => true, () => false));
    link = new URL(/href="([^"]*\/recover\/portal#[^"]+)"/.exec(mail.html)[1].replace(/&amp;/g, '&'));
    await context.close();

    // 4. Rate limit and network error.
    ({ page, context } = await open(`${base}/`, vp, `rate-${vp.name}`, { fault: 'rate' }));
    await page.waitForSelector('[data-guest-records-banner]', { timeout: 60000 });
    await ask(page, 'student@example.com'); await waitStatus(page); await sleep(300);
    const rate = await statusText(page), rateButton = await page.$eval('[data-guest-records-banner] button', b => ({ text: b.textContent.trim(), disabled: b.disabled }));
    check(`${vp.name}: rate limit -> wait message and countdown`, /Too many requests/.test(rate) && rateButton.disabled && /1:3\d/.test(rateButton.text), `${rate} | ${rateButton.text}`);
    await bannerShot(page, `04-rate-limit-${vp.name}.png`);
    await context.close();
    ({ page, context } = await open(`${base}/`, vp, `network-${vp.name}`, { fault: 'network' }));
    await page.waitForSelector('[data-guest-records-banner]', { timeout: 60000 });
    await ask(page, 'student@example.com'); await waitStatus(page); await sleep(300);
    const net = await statusText(page);
    check(`${vp.name}: network error -> honest message, button still usable`, /check your connection/.test(net)
      && !(await page.$eval('[data-guest-records-banner] button', b => b.disabled)), net);
    await bannerShot(page, `05-network-error-${vp.name}.png`);
    await context.close();

    // 5. The emailed link: the list.
    ({ page, context } = await open(`${base}${link.pathname}${link.hash}`, vp, `portal-${vp.name}`));
    await page.waitForSelector('.portal-list', { timeout: 60000 }); await sleep(800);
    const rows = await page.$$eval('.portal-item', items => items.map(i => ({ tag: i.tagName, text: i.innerText.replace(/\s+/g, ' ').trim() })));
    const closedRows = rows.filter(r => /Closed by your teacher/.test(r.text));
    check(`${vp.name}: list shows open work`, ['My Summer Weekend', 'Letter to a Friend', 'Describe your town'].every(t => rows.some(r => r.text.includes(t) && r.tag === 'BUTTON')), rows.map(r => r.text.slice(0, 50)));
    check(`${vp.name}: "Closed by your teacher" rows (guest off, archived class), not clickable, no status`, closedRows.length === 2
      && ['Guest access turned off later', 'Holiday diary'].every(t => closedRows.some(r => r.text.includes(t))) && closedRows.every(r => r.tag === 'DIV')
      && closedRows.every(r => !/Feedback ready|Being marked|Needs attention|score/i.test(r.text)), closedRows.map(r => r.text));
    check(`${vp.name}: deleted and revoked work stays hidden`, !rows.some(r => /Deleted assignment|Revoked submission/.test(r.text)));
    check(`${vp.name}: portal has no horizontal overflow`, !(await overflow(page)));
    await page.screenshot({ path: path.join(out, `06-portal-list-${vp.name}.png`), fullPage: true });
    // The server still refuses the closed submissions with this portal session.
    const session = await page.evaluate(() => JSON.parse(sessionStorage.getItem('comarker:recovery-session')).session);
    const refusals = [];
    for (const doc of [closedGuestOff, closedArchived]) {
      for (const suffix of ['', '/presentation', '/feedback']) {
        const r = await fetch(`${api}/api/guest/submissions/${doc._id}${suffix}`, { headers: { 'X-Recovery-Session': session } });
        refusals.push(r.status);
      }
    }
    check(`${vp.name}: server refuses results of closed work (404 on every route)`, refusals.every(s => s === 404), refusals);
    const listBody = await (await fetch(`${api}/api/recovery/assignments`, { headers: { 'X-Recovery-Session': session } })).text();
    check(`${vp.name}: closed rows carry no submission id`, ![closedGuestOff, closedArchived].some(d => listBody.includes(String(d._id))));

    // 6. Essay result: "Back to my submissions", after a refresh too.
    await page.evaluate(() => [...document.querySelectorAll('button.portal-item')].find(b => /My Summer Weekend/.test(b.textContent))?.click());
    await page.waitForFunction(() => location.pathname.startsWith('/guest/results/'), { timeout: 30000 });
    await page.waitForFunction(() => /Back to my submissions/.test(document.body.innerText), { timeout: 30000 }); await sleep(2500);
    check(`${vp.name}: essay result shows "Back to my submissions"`, true);
    await page.screenshot({ path: path.join(out, `07-essay-result-${vp.name}.png`) });
    await page.reload({ waitUntil: 'domcontentloaded' });
    const afterRefresh = await page.waitForFunction(() => /Back to my submissions/.test(document.body.innerText), { timeout: 30000 }).then(() => true, () => false);
    await sleep(2000);
    check(`${vp.name}: essay result keeps "Back to my submissions" after a refresh`, afterRefresh);
    await page.evaluate(() => [...document.querySelectorAll('button, a')].find(b => /Back to my submissions/.test(b.textContent))?.click());
    await page.waitForFunction(() => location.pathname === '/recover/portal' && document.querySelector('.portal-list'), { timeout: 30000 }).catch(() => undefined);
    check(`${vp.name}: back goes to the list`, await page.evaluate(() => location.pathname === '/recover/portal' && Boolean(document.querySelector('.portal-list'))));

    // 7. Speaking result: the same, and after the session expires, back goes to /recover.
    await page.evaluate(() => [...document.querySelectorAll('button.portal-item')].find(b => /Describe your town/.test(b.textContent))?.click());
    await page.waitForFunction(() => location.pathname.startsWith('/guest/speaking/'), { timeout: 30000 });
    await page.waitForSelector('[data-back-to-submissions]', { timeout: 30000 }); await sleep(2500);
    await page.reload({ waitUntil: 'domcontentloaded' });
    const speakingRefresh = await page.waitForSelector('[data-back-to-submissions]', { timeout: 30000 }).then(() => true, () => false);
    await sleep(2000);
    check(`${vp.name}: speaking result shows "Back to my submissions" (after a refresh too)`, speakingRefresh,
      await page.evaluate(() => document.querySelector('[data-back-to-submissions]')?.getAttribute('href')));
    await page.screenshot({ path: path.join(out, `08-speaking-result-${vp.name}.png`) });
    // Expire the session (as 30 minutes would), then use the link.
    await page.evaluate(() => { const s = JSON.parse(sessionStorage.getItem('comarker:recovery-session')); s.until = Date.now() - 1000; sessionStorage.setItem('comarker:recovery-session', JSON.stringify(s)); });
    await page.click('[data-back-to-submissions]');
    await page.waitForFunction(() => location.pathname === '/recover', { timeout: 30000 }).catch(() => undefined);
    await sleep(1000);
    check(`${vp.name}: session expired -> back goes to /recover`, await page.evaluate(() => location.pathname === '/recover' && Boolean(document.querySelector('#portal-email'))));
    await page.screenshot({ path: path.join(out, `09-expired-to-recover-${vp.name}.png`) });
    await context.close();
  }

  // 8. One emailed link opens 3 times (the 1280 px link was opened once above).
  let opens = 1;
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`${api}/api/recovery/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: link.hash.slice(1) }) });
    if (r.status === 200) opens++;
  }
  check('one emailed link opens exactly 3 times', opens === 3, `opened ${opens} times`);

  // 9. Logged in: never drawn, no status call; an expired session sees it. Other pages never have it.
  for (const role of ['student', 'teacher']) {
    const user = await User.create({ firebaseUid: `qa-in-${role}`, email: `in-${role}@example.com`, role });
    const { page, context, statusCalls } = await open(`${base}/`, { width: 1280, height: 900 }, `landing-${role}`, { jwt: signTestJwt({ id: user._id, role, firebaseUid: user.firebaseUid }) });
    await page.waitForSelector('#home h1', { timeout: 60000 }); await sleep(2000);
    check(`logged in (${role}): the strip is never drawn and nothing is asked`, !(await page.evaluate(() => window.__stripSeen)) && !statusCalls.length);
    if (role === 'student') await page.screenshot({ path: path.join(out, '09-landing-logged-in-1280.png') });
    await context.close();
  }
  {
    const expired = ['e30', Buffer.from(JSON.stringify({ id: 'x', role: 'student', exp: 1000 })).toString('base64url'), 'x'].join('.');
    const { page, context } = await open(`${base}/`, { width: 1280, height: 900 }, 'landing-expired', { jwt: expired });
    check('expired session: the strip shows', await page.waitForSelector('[data-guest-records-banner]:not(.is-checking)', { timeout: 15000 }).then(() => true, () => false));
    for (const other of ['/pricing', '/login', '/term-and-condition', '/privacy-policy', '/recover']) {
      await page.goto(`${base}${other}`, { waitUntil: 'domcontentloaded' }); await sleep(1500);
      check(`${other}: no strip`, !(await page.evaluate(() => window.__stripSeen)));
    }
    await context.close();
  }

  // 10. Guest submission off: no strip.
  process.env.GUEST_SUBMISSION_ENABLED = 'false';
  const { page, context } = await open(`${base}/`, { width: 1280, height: 900 }, 'landing-off');
  await page.waitForFunction(() => document.body.innerText.length > 200, { timeout: 60000 }); await sleep(2500);
  check('guest submission off: no banner on the landing page', !(await page.$('[data-guest-records-banner]')));
  await page.screenshot({ path: path.join(out, '10-landing-guest-off-1280.png') });
  await context.close();
  process.env.GUEST_SUBMISSION_ENABLED = 'true';

  const failed = results.filter(r => !r.ok);
  console.log(`\nconsole errors: ${consoleErrors.length ? '' : 'none'}`);
  for (const e of [...new Set(consoleErrors)]) console.log(`  ${e}`);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ results, consoleErrors: [...new Set(consoleErrors)] }, null, 2));
  await browser.close(); apiServer.close(); site.close(); await disconnectInMemoryMongo();
  fs.rmSync(uploadRoot, { recursive: true, force: true });
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
