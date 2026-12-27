'use strict';
// Real-browser QA of keeping a free try in an account (client request 2), on a phone-size screen (390 px), against the real backend code
// in-process with an in-memory database. Invented people, text and picture only; no network, no AI: the finished free tries are SEEDED
// (a session with its token hash, a complete trial submission and its photo). The full check of a kept try runs through the real pipeline,
// with the reader and the markers answered here.
//   1. /try, signed out: the result's locks, buttons and notes say "Create a free account to see your full result".
//   2. A student signs in on the browser that made a try: nothing is kept by itself, a banner offers it; Keep lands on "Your free try" (photo
//      from the account), the browser key is let go, My Classes shows the card.
//   3. A teacher who pressed the account button on /try: the try is kept by itself, and the banner says so. Without a press the banner lasts.
//   4. Another account on a browser whose try was kept already: told so, the key is let go.
//   5. An expired try: not offered, the key is let go.
//   6. The owner deletes the kept try: asked first, then it is gone.
//   7. A try kept before the full check was offered: nothing starts before the press; a failed check has "Try again"; then the full result with
//      the whole text, the scores, practice and the PDF, at 1280, 390 and 360 px.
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
  BASELINE_RATE_LIMIT_MAX: '1000000', SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000', FREE_TRIAL_ENABLED: 'true',
  OCR_SOURCE_MODE: 'gpt_vision_exact', OCR_GPT_VISION_MODEL: 'openai/gpt-6-astra', OPENROUTER_API_KEY: 'mock-only', ENABLE_TEST_PDF_HTTP: 'true' });
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};
globalThis.jest = { fn: impl => { const fn = (...args) => impl(...args); return fn; } };
const need = name => require(path.join(BACKEND, name));
const visionPath = require.resolve('@google-cloud/vision', { paths: [BACKEND] });
const { annotation } = need('tests/fixtures/orientationAnnotation');
require.cache[visionPath] = { id: visionPath, filename: visionPath, loaded: true,
  exports: { ImageAnnotatorClient: class { async documentTextDetection() { return [{ fullTextAnnotation: annotation() }]; } } } };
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
const Assignment = need('src/models/assignment.model'), Practice = need('src/models/AdaptivePracticeSession'), TrialFullCheck = need('src/models/TrialFullCheck');
const readerContract = need('src/services/gptVisionExact/contract');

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

// The whole text on the picture: longer than the marked part, and its last line has a word that only the full result may show.
const LINES = [...Array.from({ length: 16 }, () => 'Students share clear notes after every long lesson.'), 'Later PlantedEnding ideas close the whole text nicely.'];
const WHOLE = LINES.join('\n'), CATEGORIES = ['CONTENT', 'ORGANIZATION', 'VOCABULARY', 'GRAMMAR', 'MECHANICS'];
const ai = { corrections: 0, scoring: 0, fail: false, hold: null };
need('src/services/aiGateway.service').providerAttempt = async o => ({ returnedModel: o.entry.model, content: JSON.stringify({ version: readerContract.VERSION,
  uncertainties: [], activeTranscript: WHOLE, physicalLines: LINES.map(text => ({ segments: [{ classification: 'STUDENT_ACTIVE_TEXT', text, confidence: 1 }] })) }) });
const finding = (text, quote, id) => { const startChar = text.indexOf(quote); return startChar < 0 ? [] : [{ id, category: 'MECHANICS', symbol: 'SP', symbolLabel: 'Spelling', groupLabel: 'Mechanics',
  source: 'AI', quotedText: quote, suggestedText: `better ${quote}`, message: 'Check the spelling.', correctionKind: 'localized', severity: 'medium', confidence: 0.99, startChar, endChar: startChar + quote.length, page: 1 }]; };
need('src/services/semanticCorrectionCoordinator.service').analyze = async input => { ai.corrections += 1; await ai.hold; return { status: 'completed', diagnostics: { rawCorrectionCount: 2 }, metrics: { attempts: [] },
  corrections: [...finding(input.transcript, 'Students', 'ai_0000000000000001'), ...finding(input.transcript, 'PlantedEnding', 'ai_0000000000000002')],
  coverage: { complete: true, coverageComplete: true, totalChunks: 1, successfulChunks: 1, failedChunks: 0, structuralPassStatus: 'completed', categoryCoverageComplete: Object.fromEntries(CATEGORIES.map(c => [c, true])) } }; };
need('src/services/semanticRubricAssessment.service').assess = async input => {
  ai.scoring += 1; await ai.hold;
  if (ai.fail) throw Object.assign(new Error('down'), { code: 'AI_TIMEOUT', status: 502 });
  return { sourceHash: input.sourceHash, status: 'completed', provider: 'openrouter', model: 'google/gemini-3.8-flash',
    categories: Object.fromEntries(CATEGORIES.map(category => [category, { score: 9, maxScore: 20, comment: `${category} comment.`, issueCount: 1, strengthEvidence: [{ quotedText: 'Students share clear', explanation: `${category} strength.` }], improvementEvidence: [] }])),
    customCriteria: (input.customRubric?.criteria || []).map(c => ({ criterionId: c.id, levelTitle: c.levels[0].title, percentage: c.levels[0].percentage, comment: `${c.id} criterion comment.`, evidence: [] })), metrics: { attempts: [] } };
};

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH), folder = path.join(uploadRoot, 'submissions');
  fs.mkdirSync(folder, { recursive: true });
  await connectInMemoryMongo(); await seedTestPlans();
  const demo = await classWithEssay({ label: 'demo' });
  process.env.FREE_TRIAL_ASSIGNMENT_ID = String(demo.assignment._id);
  await Assignment.updateOne({ _id: demo.assignment._id }, { $set: { rubrics: { criteria: ['Ideas', 'Language'].map(name => ({ name, weight: 50, levels: [
    { title: 'Strong', score: 10, description: 'Clear and detailed.' }, { title: 'Weak', score: 4, description: 'Hard to follow.' }] })) } } });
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
      if (location.origin === 'null') return; // an empty or sandboxed frame has no storage
      if (sessionStorage.getItem('qa-seeded')) return; // only on the first load: later loads see what the app left
      sessionStorage.setItem('qa-seeded', '1');
      if (given) { localStorage.setItem('comarker:free-trial-visitor', given.visitorId); localStorage.setItem('comarker:free-trial-token', given.token); }
      if (press) localStorage.setItem('comarker:free-trial-keep-intent', JSON.stringify({ at: Date.now(), words: 3 }));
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
  const hold = () => { let release; ai.hold = new Promise(done => { release = done; }); return () => { ai.hold = null; release(); }; };
  const state = tab => tab.evaluate(() => ({ text: document.querySelector('[data-kept-full-text]')?.textContent.replace(/\s+/g, ' ').trim(), start: document.querySelector('[data-kept-full-start]')?.textContent.trim() ?? null,
    preview: Boolean(document.querySelector('[data-trial-result]')), full: Boolean(document.querySelector('app-kept-trial-full app-my-submission-page')) }));
  const says = (tab, part, ms) => until(tab, text => document.querySelector('[data-kept-full-text]')?.textContent.includes(text), part, ms, part);
  /** What the full result shows, on the picture and as text. */
  const fullShown = async tab => {
    const there = await until(tab, () => Boolean(document.querySelector('app-kept-trial-full app-adaptive-writing-studio')), 'full result', 40000);
    await until(tab, () => /CONTENT strength\./.test(document.body.textContent), 'feedback');
    await tab.evaluate(() => [...document.querySelectorAll('app-kept-trial-full button')].find(b => /Transcribed/i.test(b.textContent))?.click());
    const whole = await until(tab, () => document.querySelector('app-kept-trial-full').textContent.includes('PlantedEnding'), 'whole text');
    return { there, whole, ...(await tab.evaluate(() => { const text = document.body.textContent; return { comments: ['CONTENT strength.', 'ORGANIZATION strength.', 'VOCABULARY strength.', 'better PlantedEnding', 'Overall Score'].every(part => text.includes(part))
        && (text.match(/criterion comment\./g) || []).length >= 2,
      locks: document.querySelectorAll('[data-locked-block]').length, account: Boolean(document.querySelector('a[href="/register"]')),
      pdf: [...document.querySelectorAll('app-kept-trial-full button')].some(b => /Download Feedback PDF/.test(b.textContent) && !b.disabled) }; })) };
  };
  let shown;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const FULL = { there: true, whole: true, comments: true, locks: 0, account: false, pdf: true };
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
      check('1 every lock says "Create a free account to see your full result"', JSON.stringify(state.reasons) === JSON.stringify(['Create a free account to see your full result']), state.reasons);
      check('1 the note says how to keep it and when it is deleted otherwise', state.note === 'Press “Create a free account to see your full result”, then create an account or log in on this browser: your text, its picture and this result are saved in that account, and your whole text is sent to our AI services to be checked once per account. They stay until you delete them or delete your account. Otherwise they are deleted after 7 days.', state.note);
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
      check('2 the banner has the approved words', words.title === 'Keep your free try?' && words.text === 'A free try made on this browser is not in your account yet. Keep the essay, its picture and its result in your account: they stay until you delete them or delete your account, and your whole text is sent to our AI services to be checked once, so that you see the full result. If you do not keep them, they are deleted 7 days after the try.', words);
      check('2 one button, "Keep in my account", 44 px tall', JSON.stringify(words.buttons.map(b => b.text)) === '["Keep in my account"]' && words.buttons.every(b => b.height >= 44), words);
      check('2 the banner fits the phone', words.width <= PHONE.width - 16, words.width);
      await shot(tab, '2-keep-banner-phone');
      const release = hold();
      await tab.evaluate(() => document.querySelector('[data-keep-trial-yes]').click());
      const landed = await until(tab, () => location.pathname === '/student/free-try' && Boolean(document.querySelector('[data-kept-intro]')), 'kept page');
      const photo = await until(tab, () => { const img = document.querySelector('app-correction-overlay img'); return Boolean(img && img.complete && img.naturalWidth > 0); }, 'photo');
      const page = await tab.evaluate(() => ({ h1: document.querySelector('[data-trial-result] h1')?.textContent.trim(), register: Boolean(document.querySelector('a[href="/register"]')),
        pdf: Boolean(document.querySelector('[data-trial-pdf-button]')), reasons: [...new Set([...document.querySelectorAll('[data-locked-reason]')].map(e => e.textContent.trim()))],
        intro: document.querySelector('[data-kept-intro]')?.textContent.replace(/\s+/g, ' ').trim() }));
      check('2 Keep opens "Your free try"', landed, null);
      check('2 the kept photo is loaded from the account', photo, null);
      check('2 the kept page offers no account and no PDF; locks say "Not part of this preview"', page.h1 === 'Your free try' && !page.register && !page.pdf
        && JSON.stringify(page.reasons) === '["Not part of this preview"]', page);
      check('2 the browser key is let go, the visitor number stays', (await storage(tab)).token === null && (await storage(tab)).visitor === studentTry.visitorId, await storage(tab));
      const saved = await TrialSession.findById(visitorKey(studentTry.visitorId)).lean();
      check('2 the server recorded the keep with the sentence version', String(saved.keptBy) === String(student.user._id) && saved.keepConsentVersion === 'free-trial-keep-2027-01-v3' && saved.keepMethod === 'banner_full', { keptBy: String(saved.keptBy), version: saved.keepConsentVersion, method: saved.keepMethod });
      check('2 no sideways scroll at 390 px', (await overflow(tab)) <= 0, await overflow(tab));
      const checking = await says(tab, 'We are checking your whole text.');
      check('2 the full check starts by itself: the page says so above the preview, without a button', checking && (await state(tab)).preview && (await state(tab)).start === null, await state(tab));
      check('2 the page shows how far the check is', await until(tab, () => Boolean(document.querySelector('app-analysis-progress .stage')), 'progress'), null);
      await shot(tab, '2-kept-page-phone');
      release();
      check('2 the full result takes the place of the preview: whole text, feedback, rubric comments, PDF, no locks', same(shown = await fullShown(tab), FULL), shown);
      check('2 it says that no credits were used, and is announced', (await state(tab)).text.includes('It used none of your credits.') && await tab.evaluate(() => document.querySelector('[data-kept-notice]').textContent.trim() === 'Your full result is ready.'), await state(tab));
      await tab.evaluate(() => window.scrollTo(0, 0));
      await shot(tab, '2-full-result-phone');
      const paid = [ai.corrections, ai.scoring];
      await go('/student/free-try'); await go('/student/free-try');
      check('2 after two reloads the full result is there and nothing was checked again', (await fullShown(tab)).there && JSON.stringify([ai.corrections, ai.scoring]) === JSON.stringify(paid) && paid[0] === 1 && paid[1] === 1, [paid, ai.corrections, ai.scoring]);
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
      check('3 the server recorded the button', String(saved.keptBy) === String(teacher.user._id) && saved.keepMethod === 'account_button_full', saved.keepMethod);
      check('3 the key and the remembered press are let go', (await storage(second.tab)).token === null && (await storage(second.tab)).pressed === null, await storage(second.tab));
      await shot(second.tab, '3-kept-by-itself-phone');
      await second.tab.evaluate(() => document.querySelector('[data-keep-trial-open]').click());
      check('3 the banner opens /teacher/free-try', await until(second.tab, () => location.pathname === '/teacher/free-try' && Boolean(document.querySelector('[data-kept-intro]')), 'kept page'), null);
      check('3 the teacher sees the full result too', same(shown = await fullShown(second.tab), FULL), shown);
      await second.tab.evaluate(() => [...document.querySelectorAll('app-kept-trial-full button')].find(b => b.textContent.trim() === 'Back to My Classes').click());
      check('3 its Back button goes to the teacher\'s My Classes', await until(second.tab, () => location.pathname === '/teacher/my-classes', 'back'), await second.tab.url());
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
      const note = await TrialFullCheck.findById(student.user._id).lean();
      check('6 the submission, its full result and its file are gone on the server; the note that the check was used stays', !(await Submission.exists({ _id: studentTry.submissionId }))
        && !(await Submission.exists({ _id: note.submissionId })) && Boolean(note.deletedAt), note);
      await shot(tab, '6-deleted-phone');
      await go('/student/my-classes');
      await sleep(2500);
      check('6 My Classes no longer shows the card', !(await tab.evaluate(() => Boolean(document.querySelector('[data-kept-trial-card]')))), null);
      await context.close();
    }

    // 6b. A second try in the account whose full check is used: kept by itself, and the message promises no full result.
    {
      const second = await finishedTry(), before = ai.scoring;
      const { tab, context, go } = await phone({ trial: second, jwt: student.token, pressed: true });
      await go('/student/my-classes');
      await until(tab, () => document.querySelector('[data-keep-trial]')?.getAttribute('data-keep-state') === 'kept', 'kept');
      const said = await tab.evaluate(() => document.querySelector('.keep-banner__text')?.textContent.trim());
      check('6b a second try: the saved message says that it shows the first part only', said === 'Your free try is saved in your account. It shows the first part of your writing only, because your account has already used its one full check on another free try. It stays until you delete it or delete your account.', said);
      check('6b no sideways scroll at 390 px', (await overflow(tab)) <= 0, await overflow(tab));
      await shot(tab, '6b-second-try-phone');
      await tab.evaluate(() => document.querySelector('[data-keep-trial-open]').click());
      check('6b its page says the same, without a button, and nothing was checked', await says(tab, 'Your account has already used its one full check') && (await state(tab)).start === null && ai.scoring === before, await state(tab));
      await context.close();
    }

    // 6c. The same account after a normal sign-in: the banner that offers a try promises no full result either.
    {
      const third = await finishedTry(), before = ai.scoring;
      const { tab, context, go } = await phone({ trial: third, jwt: student.token });
      await go('/student/my-classes');
      await until(tab, () => Boolean(document.querySelector('[data-keep-trial-yes]')), 'banner');
      const said = await tab.evaluate(() => document.querySelector('.keep-banner__text')?.textContent.trim());
      check('6c the banner says that this try shows the first part only', said === 'A free try made on this browser is not in your account yet. Keep the essay, its picture and its result in your account: they stay until you delete them or delete your account. Your account has already used its one full check on another free try, so this one shows the first part of your writing only. If you do not keep them, they are deleted 7 days after the try.', said);
      check('6c no sideways scroll at 390 px', (await overflow(tab)) <= 0, await overflow(tab));
      await shot(tab, '6c-offer-phone');
      await tab.evaluate(() => document.querySelector('[data-keep-trial-yes]').click());
      const opened = await says(tab, 'Your account has already used its one full check'), saved = await TrialSession.findById(visitorKey(third.visitorId)).lean();
      check('6c kept with those words, and nothing was checked', opened && saved.keepMethod === 'banner_preview' && saved.keepConsentVersion === 'free-trial-keep-2027-01-v3-preview' && ai.scoring === before, [opened, saved.keepMethod, saved.keepConsentVersion]);
      await context.close();
    }

    // 7. A try kept with the earlier words, on a desktop and two phones.
    {
      const early = await person('student', 'qa-early'), trial = await finishedTry();
      await TrialSession.updateOne({ submissionId: trial.submissionId }, { $set: { keptBy: early.user._id, keptAt: new Date(), keepConsentVersion: 'free-trial-keep-2027-01-v2', keepMethod: 'banner' }, $unset: { expiresAt: 1, tokenHash: 1 } });
      await Submission.updateOne({ _id: trial.submissionId }, { $set: { trialOwner: early.user._id } });
      const doc = await Submission.findById(trial.submissionId).lean();
      await File.updateOne({ _id: doc.file }, { $set: { uploadedBy: early.user._id, role: 'student' } });
      const { tab, context, go } = await phone({ jwt: early.token });
      await tab.setViewport({ width: 1280, height: 900 });
      const before = ai.scoring;
      await go('/student/free-try');
      await until(tab, () => Boolean(document.querySelector('[data-kept-full-start]')), 'button');
      await sleep(1500);
      const first = await state(tab);
      check('7 a try kept earlier says what the button does, and nothing starts before the press', first.start === 'Check my whole text' && first.text.startsWith('This free try shows the first part of your writing only.') && first.preview
        && !first.full && ai.scoring === before && !(await TrialFullCheck.exists({ _id: early.user._id })), first);
      await shot(tab, '7-button-1280');
      ai.fail = true;
      await tab.evaluate(() => { const b = document.querySelector('[data-kept-full-start]'); b.click(); b.click(); });
      const failed = await says(tab, 'We could not finish checking your whole text.', 40000), told = await state(tab);
      check('7 a failed check says so, keeps the preview and has Try again; two clicks made one start', failed && told.start === 'Try again' && told.preview && (await TrialFullCheck.findById(early.user._id).lean()).starts === 1, told);
      await shot(tab, '7-failed-1280');
      ai.fail = false;
      const written = ai.corrections;
      await tab.evaluate(() => document.querySelector('[data-kept-full-start]').click());
      check('7 Try again finishes it', same(shown = await fullShown(tab), FULL), { shown, state: await state(tab) });
      check('7 and does not pay again for the corrections that were ready', ai.corrections === written, [written, ai.corrections]);
      const record = await TrialFullCheck.findById(early.user._id).lean();
      const skill = { activityId: 'open', skillId: 'ORGANIZATION', category: 'Coherence & Flow', title: 'Connect ideas', description: 'Improve flow.', evidence: 'Ideas are separate.', task: 'Join the ideas clearly.',
        tip: 'Use a transition.', checklist: ['Connect the ideas clearly.', 'Use precise words.'], modelAnswer: 'However, the ideas connect.', difficulty: 'developing' };
      const whose = need('src/services/submissionAccessContext.service').guestContext(await Submission.findById(record.submissionId), { keptTry: true, displayName: 'qa-early' });
      const waiting = await need('src/services/adaptivePractice.service').getAdaptiveCompletionForResubmission(record.submissionId, whose);
      await Practice.create({ submissionId: record.submissionId, guestSubmissionId: record.submissionId, assignmentId: demo.assignment._id, status: 'ready', sourceFingerprint: waiting.sourceFingerprint,
        sourceSnapshot: { transcriptFingerprint: 'transcript', feedbackId: record.submissionId, feedbackUpdatedAt: new Date(), skills: [{ id: 'ORGANIZATION', category: 'Coherence & Flow', earnedPoints: 9, maximumPoints: 20, percentage: 45, status: 'priority' }] },
        targetSkills: ['ORGANIZATION'], activities: [skill] });
      await go('/student/free-try'); await fullShown(tab);
      check('7 the Adaptive Writing Studio shows the practice', await until(tab, () => document.querySelector('app-adaptive-writing-studio')?.textContent.includes('Connect ideas'), 'practice'), await tab.evaluate(() => document.querySelector('app-adaptive-writing-studio')?.textContent.replace(/\s+/g, ' ').slice(0, 400)));
      const answered = tab.waitForResponse(res => /\/full\/pdf$/.test(new URL(res.url()).pathname) && res.request().method() === 'GET', { timeout: 60000 }).catch(() => null);
      await tab.evaluate(() => [...document.querySelectorAll('app-kept-trial-full button')].find(b => /Download Feedback PDF/.test(b.textContent)).click());
      const pdf = await answered;
      check('7 the feedback PDF is made and sent', pdf?.status() === 200 && /pdf/.test(pdf.headers()['content-type']), pdf && [pdf.status(), pdf.headers()['content-type']]);
      const direct = await localFetch(`${apiBase}/api/trial/kept/${trial.submissionId}/full/pdf`, { headers: { Authorization: `Bearer ${early.token}` } });
      fs.writeFileSync(path.join(out, '7-full-feedback.pdf'), Buffer.from(await direct.arrayBuffer()));
      const strangers = await Promise.all([{}, { Authorization: `Bearer ${other.token}` }, { Authorization: `Bearer ${teacher.token}` }].map(headers => localFetch(`${apiBase}/api/trial/kept/${trial.submissionId}/full/results`, { headers }).then(res => res.status)));
      check('7 nobody else gets it: signed out 401, other accounts 404', JSON.stringify(strangers) === '[401,404,404]', strangers);
      for (const width of [1280, 390, 360]) {
        await tab.setViewport({ width, height: 900 }); await sleep(700);
        check(`7 no sideways scroll at ${width} px`, (await overflow(tab)) <= 0, await overflow(tab));
        await tab.screenshot({ path: path.join(out, `7-full-${width}.png`), fullPage: true });
      }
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
