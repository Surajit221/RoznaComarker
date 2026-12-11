'use strict';
// Real-browser QA of the mail-failure warning (Bug 1) and "Re-evaluate outdated submissions" (Bug 3), against the real backend code in-process
// with an in-memory database (like the other qa-*.cjs). No provider, AI, email or other network call is made: any non-local fetch throws.
// Mocked: the AI rubric step's result (a fixed validated result) and the Assessment Credit wallet (always 50). Synthetic people and texts only.
//   1. Admin pages at 360 and 1280: with email sending failing (SMTP_AUTH_FAILED) the banner shows the code, the counts by email type and
//      the paused line, with no address; with email working there is no banner.
//   2. The teacher's essay page at 360 and 1280, for an essay whose AI grading settings changed: Re-evaluate asks "Full re-analysis needed"
//      (1 credit, error marks may change); Cancel starts nothing.
//   3. The teacher's View Submissions dialog at 360 and 1280 after a rubric change, with two essays to re-score and one needing a full
//      re-analysis: the confirmation names both, the credits and the error-mark note; the result line reports what was queued; the
//      re-scored essays complete with their error marks unchanged and leave the outdated count.
//   node scripts/qa-mail-health-reevaluate.cjs [outputDir]   (needs the backend next to this repo, or QA_BACKEND, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const BACKEND = path.resolve(process.env.QA_BACKEND || path.join(__dirname, '../../backend'));
const FRONT_PORT = 4415;
Object.assign(process.env, { JWT_SECRET: 'mail-health-reevaluate-qa', NODE_ENV: 'test', OPENROUTER_API_KEY: '',
  FRONTEND_URL: `http://localhost:${FRONT_PORT}`, UPLOAD_BASE_PATH: `uploads/mail-health-reevaluate-qa-${process.pid}`,
  SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000', AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000',
  SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000' });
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
const refusals = [];
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') {
  quiet[level] = entry => { if (entry?.event === 'reevaluation_refused') refusals.push(entry); };
}
// The AI rubric step's validated result and the credit wallet, replaced before the app loads (as tests/reevaluateOutdated.test.js).
const semantic = need('src/services/semanticRubricAssessment.service');
semantic.assess = async input => ({ sourceHash: input.sourceHash, status: 'completed', provider: 'openrouter', model: 'google/gemini-3.8-flash',
  categories: Object.fromEntries(['CONTENT', 'ORGANIZATION', 'VOCABULARY'].map(category => [category, { score: 14, maxScore: 20,
    comment: 'Clear but brief.', issueCount: 1, strengthEvidence: [{ quotedText: 'Social media helps students share notes', explanation: 'A clear idea.' }],
    improvementEvidence: [] }])),
  customCriteria: (input.customRubric?.criteria || []).map(criterion => ({ criterionId: criterion.id, levelTitle: 'Satisfactory', percentage: 60,
    comment: 'Some development is present.', evidence: [] })),
  metrics: {} });
const router = need('src/services/assessmentCreditRouter.service');
router.canRunAssessment = async () => ({ allowed: true, availableCredits: 50 });
router.consumeAssessmentCredit = async () => ({ consumed: true });
need('src/services/credit.service').canRunAssessment = async () => ({ allowed: true, availableCredits: 50 });

const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { signTestJwt } = need('tests/helpers/auth');
const mongoose = need('node_modules/mongoose');
const User = need('src/models/user.model'), Class = need('src/models/class.model'), Assignment = need('src/models/assignment.model');
const Submission = need('src/models/Submission'), SubmissionFeedback = need('src/models/SubmissionFeedback');
const canonical = need('src/services/correctionCanonical.service');
const { CANONICAL_TRANSCRIPT_LAYOUT_VERSION } = need('src/utils/ocrTranscriptNormalizer');
const gateway = need('src/services/aiGateway.service');
const pipeline = need('src/services/canonicalCorrectionsPipeline.service');
const canonicalEvaluation = need('src/services/canonicalEvaluation.service');
const reevaluation = need('src/services/reevaluation.service');
const mailHealth = need('src/services/mailHealth.service');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/mail-health-reevaluate-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const VIEWPORTS = [{ name: '360', width: 360, height: 740, hasTouch: true }, { name: '1280', width: 1280, height: 900 }];
setTimeout(() => { console.error('qa-mail-health-reevaluate: watchdog (15 min), stopping'); process.exit(2); }, 15 * 60 * 1000).unref();
const report = { flows: [], failures: [], notes: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KNOWN_CALL = /GET \/api\/(subscription\/me|credits\/wallet)[^ ]* 500/;
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet/i;
function step(flow, name, ok, detail) { flow.steps.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) }); if (!ok) report.failures.push(`${flow.name}: ${name}`); }

const ESSAY = 'Social media helps students share notes with classmates after lectures. '
  + 'It also distracts them during study time and encourages comparison with others. '
  + 'Students should silence notifications while reading and protect their privacy online.';
const criteria = names => names.map(([name, weight], index) => ({ id: `criterion-${index + 1}`, name, weight,
  levels: [{ title: 'Excellent', score: 100, description: 'Fully developed.' }, { title: 'Good', score: 80, description: 'Mostly developed.' },
    { title: 'Satisfactory', score: 60, description: 'Partly developed.' }, { title: 'Needs Improvement', score: 40, description: 'Limited.' }] }));
const RUBRIC_A = { criteria: criteria([['Ideas', 50], ['Language', 50]]) };
const RUBRIC_B = { criteria: criteria([['Ideas', 40], ['Language', 40], ['Use of examples', 20]]) };
const CORRECTIONS = ['CONTENT', 'ORGANIZATION', 'VOCABULARY', 'GRAMMAR', 'MECHANICS'].map((category, index) => ({ id: `${category}-${index}`, category,
  symbol: { CONTENT: 'REL', ORGANIZATION: 'COH', VOCABULARY: 'WC', GRAMMAR: 'T', MECHANICS: 'SP' }[category], source: 'AI',
  quotedText: 'Social media', suggestedText: 'Social networks', message: 'Revise this wording.', correctionKind: 'localized',
  severity: 'medium', confidence: 0.99, startChar: 0, endChar: 12, page: 1 }));

/** One teacher, class and assignment; two essays re-scored after a rubric change and one whose AI grading settings changed (full). */
async function scenario(label) {
  const teacher = await User.create({ firebaseUid: crypto.randomUUID(), email: `teacher-${label}@example.com`, role: 'teacher', displayName: `Teacher ${label}`, aiConfig: {} });
  const cls = await Class.create({ name: `Class ${label}`, teacher: teacher._id, joinCode: `RQ${label}${crypto.randomUUID().slice(0, 4)}` });
  const assignment = await Assignment.create({ title: `Social media ${label}`, class: cls._id, teacher: teacher._id, instructions: 'Discuss social media.',
    qrToken: `qr-${crypto.randomUUID()}`, rubrics: RUBRIC_A, resourceType: 'essay', writingType: 'essay',
    deadline: new Date(Date.now() + 7 * 86400000) });
  const essays = [];
  for (const [index, name] of ['Ana Rescore', 'Ben Rescore', 'Cleo Settings'].entries()) {
    const student = await User.create({ firebaseUid: crypto.randomUUID(), email: `s${index}-${label}@example.com`, role: 'student', displayName: name });
    await Class.updateOne({ _id: cls._id }, { $addToSet: { students: student._id } }).catch(() => {});
    const model = gateway.correctionModel();
    const doc = await Submission.create({ class: cls._id, assignment: assignment._id, student: student._id, status: 'submitted', submittedAt: new Date(),
      ocrStatus: 'completed', ocrPages: [{ text: ESSAY, pageNumber: 1 }], transcriptText: ESSAY, combinedOcrText: ESSAY,
      correctionStatus: 'completed', semanticStatus: 'completed', correctionSourceHash: `source-${crypto.randomUUID()}`,
      correctionVersion: canonical.VERSION, correctionTranscriptLayoutVersion: CANONICAL_TRANSCRIPT_LAYOUT_VERSION,
      writingCorrections: CORRECTIONS, correctionStatistics: canonical.computeCanonicalCorrectionStatistics(CORRECTIONS),
      semanticMetrics: { coverage: { coverageComplete: true, totalChunks: 1, successfulChunks: 1, failedChunks: 0, structuralPassStatus: 'not_required' } },
      semanticModel: model, semanticPromptVersion: need('src/services/semanticWritingCorrections.service').contractVersions(model).promptVersion,
      evaluationStatus: 'pending' });
    const { policy, policyHash } = await canonicalEvaluation.resolveAssessmentPolicy(doc);
    const context = reevaluation.correctionAssignment(assignment.toObject());
    await Submission.updateOne({ _id: doc._id }, { $set: { correctionGenerationConfig: { model, policyHash, contextHash: pipeline.correctionContextHash(context),
      reviewIdentity: pipeline.buildCorrectionReviewIdentity({ assignment: context, policy, model }) } } });
    const first = await canonicalEvaluation.generate({ submission: await Submission.findById(doc._id), assignment: context });
    if (first?.status !== 'completed') throw new Error(`seed essay not marked: ${first?.status} ${first?.errorCode || ''}`);
    essays.push({ id: doc._id, student, name });
  }
  // Cleo's corrections were reviewed under other AI grading settings: a full re-analysis is needed.
  await Submission.updateOne({ _id: essays[2].id }, { $set: { 'correctionGenerationConfig.policyHash': 'older-ai-grading-settings' } });
  // The rubric change as the assignment page saves it.
  await Assignment.updateOne({ _id: assignment._id }, { $set: { rubrics: RUBRIC_B } });
  await SubmissionFeedback.updateMany({ submissionId: { $in: essays.map(e => e.id) } }, { $set: { evaluationStatus: 'stale', evaluationStaleReason: 'rubric' } });
  await Submission.updateMany({ _id: { $in: essays.map(e => e.id) } }, { $set: { evaluationStatus: 'stale' } });
  const token = signTestJwt({ id: teacher._id, role: 'teacher', firebaseUid: teacher.firebaseUid });
  return { teacher, cls, assignment, essays, token };
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  await connectInMemoryMongo(); await seedTestPlans();
  const admin = await User.create({ firebaseUid: crypto.randomUUID(), email: 'admin@example.com', role: 'admin', displayName: 'Admin' });
  const adminToken = signTestJwt({ id: admin._id, role: 'admin', firebaseUid: admin.firebaseUid });
  const scenarios = {};
  for (const viewport of VIEWPORTS) scenarios[viewport.name] = await scenario(viewport.name);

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
    if (token) await page.evaluateOnNewDocument(jwt => { localStorage.setItem('backend_jwt', jwt); }, token);
    const seen = { console: [], calls: [], posts: [], bodies: [] };
    page.on('console', msg => { if (msg.type() === 'error' && !KNOWN_CONSOLE.test(msg.text())) seen.console.push(msg.text().replace(/[a-f0-9]{24}/g, '<id>').slice(0, 220)); });
    page.on('pageerror', error => seen.console.push(`pageerror: ${String(error.message).slice(0, 220)}`));
    await page.setRequestInterception(true);
    page.on('request', req => {
      const target = new URL(req.url());
      if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) {
        if (req.method() === 'POST') seen.posts.push(target.pathname.replace(/[a-f0-9]{24}/g, ':id'));
        return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
      }
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
      return req.abort();
    });
    page.on('response', async res => {
      const target = new URL(res.url());
      const route = target.pathname.replace(/[a-f0-9]{24}/g, ':id');
      const line = `${res.request().method()} ${route} ${res.status()}`;
      if (target.pathname.startsWith('/api/') && res.status() >= 400 && !KNOWN_CALL.test(line)) seen.calls.push(line);
      if (target.pathname.startsWith('/api/') && /json/.test(res.headers()['content-type'] || '')) {
        try { seen.bodies.push({ route, status: res.status(), body: await res.json() }); } catch { /* not read here */ }
      }
    });
    await page.bringToFront();
    await page.goto(`${base}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    return { page, context, seen };
  }
  const waitFor = async (fn, timeout = 40000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await fn().catch(() => false)) return true; await sleep(250); } return false; };
  const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const text = (page, selector) => page.evaluate(s => document.querySelector(s)?.innerText || '', selector);
  const shot = (page, name) => page.screenshot({ path: path.join(out, `${name}.png`) });
  const finish = async (flow, opened) => {
    step(flow, 'no console errors', !opened.seen.console.length, opened.seen.console);
    if (opened.seen.calls.length) report.notes.push(`${flow.name} failed calls: ${[...new Set(opened.seen.calls)].join(', ')}`);
    await opened.context.close();
  };

  // ---- 1. Admin: the mail-failure banner ----
  for (const viewport of VIEWPORTS) {
    for (const state of ['failing', 'working']) {
      const flow = { name: `admin banner ${state} ${viewport.name}`, steps: [] }; report.flows.push(flow);
      mailHealth._reset();
      if (state === 'failing') {
        mailHealth.record('guest_result_email', 'SMTP_AUTH_FAILED');
        mailHealth.record('guest_result_email', 'SMTP_AUTH_FAILED');
        mailHealth.record('teacher_recovery_email', 'SMTP_AUTH_FAILED');
      } else mailHealth.record('class_invitation_email');
      const opened = await open(viewport, adminToken, '/admin/credits');
      const { page } = opened;
      const answered = await waitFor(async () => opened.seen.bodies.some(b => b.route === '/api/admin/mail-health'));
      step(flow, 'the page asked the server for the mail status', answered);
      await sleep(600);
      const banner = await text(page, 'app-mail-health-banner');
      if (state === 'failing') {
        step(flow, 'the banner says email sending is failing', banner.includes('Email sending is failing'), banner.slice(0, 300));
        step(flow, 'it names the code', banner.includes('SMTP_AUTH_FAILED'));
        step(flow, 'it gives the counts, by email type, in words', banner.includes('3 emails could not be sent since')
          && banner.includes('"Feedback ready" emails to guests: 2') && banner.includes('Teacher recovery links: 1') && !/_email/.test(banner), banner.slice(0, 400));
        step(flow, 'no space before the full stop after the date', /since \d{1,2} \w{3}, \d{2}:\d{2}\./.test(banner));
        step(flow, 'no email address is shown', !/@/.test(banner));
        step(flow, 'it is a polite status region', await page.evaluate(() => {
          const region = document.querySelector('app-mail-health-banner [role="status"]');
          return Boolean(region && region.getAttribute('aria-live') === 'polite');
        }));
        const body = opened.seen.bodies.find(b => b.route === '/api/admin/mail-health')?.body;
        step(flow, 'the server answer holds no address either', body && !/@/.test(JSON.stringify(body)));
      } else {
        step(flow, 'no banner while email works', !banner.includes('Email sending is failing'), banner.slice(0, 200));
      }
      step(flow, 'no horizontal overflow', (await overflow(page)) <= 1, await overflow(page));
      await shot(page, `admin-banner-${state}-${viewport.name}`);
      await finish(flow, opened);
    }
  }
  mailHealth._reset();

  // ---- 2. Essay page: a full re-analysis is asked for first ----
  const swalText = page => page.evaluate(() => document.querySelector('.swal2-popup')?.innerText || '');
  for (const viewport of VIEWPORTS) {
    const s = scenarios[viewport.name];
    const cleo = s.essays[2];
    const flow = { name: `essay page full re-analysis ${viewport.name}`, steps: [] }; report.flows.push(flow);
    const url = `/teacher/my-classes/detail/student-submissions/${cleo.student._id}?classId=${s.cls._id}&assignmentId=${s.assignment._id}&submissionId=${cleo.id}`;
    const opened = await open(viewport, s.token, url);
    const { page } = opened;
    const findAction = () => page.evaluate(() => {
      const button = [...document.querySelectorAll('button')].find(b => b.offsetParent !== null && !b.disabled && /re-evaluate|generate ai feedback/i.test(b.textContent || ''));
      if (button) { button.scrollIntoView({ block: 'center' }); button.setAttribute('data-qa-reevaluate', '1'); }
      return Boolean(button);
    });
    const found = await waitFor(findAction, 45000);
    step(flow, 'the Re-evaluate action is shown for the outdated essay', found);
    if (found) {
      // The action can be on the page before the essay has loaded (it then does nothing): click again until the question opens.
      await waitFor(async () => !(await page.evaluate(() => Boolean(document.querySelector('.animate-pulse, .skeleton')))), 20000);
      await shot(page, `essay-outdated-${viewport.name}`);
      const asked = await waitFor(async () => {
        if ((await swalText(page)).includes('Full re-analysis needed')) return true;
        if (opened.seen.posts.some(p => p.endsWith('/evaluation/retry'))) { await sleep(500); return (await swalText(page)).includes('Full re-analysis needed'); }
        await findAction();
        await page.evaluate(() => document.querySelector('[data-qa-reevaluate="1"]')?.click());
        await sleep(1500);
        return (await swalText(page)).includes('Full re-analysis needed');
      }, 45000);
      const dialog = await swalText(page);
      step(flow, 'it asks "Full re-analysis needed" first', asked, dialog.slice(0, 300));
      step(flow, 'the question says why, the credit, and that error marks may change',
        dialog.includes('AI grading settings changed') && dialog.includes('1 Assessment Credit') && dialog.includes('error marks may change'));
      step(flow, 'no full re-analysis was started before the answer', !opened.seen.posts.some(p => p.endsWith('/ocr-corrections/regenerate')));
      await sleep(800);   // the dialog's open animation
      await shot(page, `essay-full-reanalysis-confirm-${viewport.name}`);
      await page.evaluate(() => document.querySelector('.swal2-cancel')?.click());
      await sleep(1500);
      step(flow, 'Cancel starts nothing', !opened.seen.posts.some(p => p.endsWith('/ocr-corrections/regenerate')), opened.seen.posts);
      const doc = await Submission.findById(cleo.id).lean();
      step(flow, 'the essay is unchanged (still outdated, marks kept)', doc.evaluationStatus === 'stale' && doc.correctionStatus === 'completed'
        && doc.writingCorrections.length === CORRECTIONS.length, { evaluationStatus: doc.evaluationStatus, correctionStatus: doc.correctionStatus });
      const errorShown = (await swalText(page)).match(/failed/i);
      step(flow, 'no error is shown after Cancel', !errorShown);
      step(flow, 'no horizontal overflow', (await overflow(page)) <= 1, await overflow(page));
      await shot(page, `essay-after-cancel-${viewport.name}`);
    }
    await finish(flow, opened);
  }

  // ---- 3. View Submissions: bulk re-evaluation ----
  for (const viewport of VIEWPORTS) {
    const s = scenarios[viewport.name];
    const flow = { name: `bulk re-evaluate ${viewport.name}`, steps: [] }; report.flows.push(flow);
    const before = (await Submission.find({ _id: { $in: s.essays.map(e => e.id) } }).lean()).map(d => JSON.stringify(d.writingCorrections));
    const opened = await open(viewport, s.token, `/teacher/my-classes/detail/${s.cls._id}`);
    const { page } = opened;
    const dialogOpen = () => page.evaluate(() => Boolean([...document.querySelectorAll('app-dialog-view-submissions')].find(e => /require/.test(e.innerText || ''))));
    await waitFor(async () => {
      if (await dialogOpen()) return true;
      await page.evaluate(() => [...document.querySelectorAll('button.teacher-assignment-primary')].find(b => b.offsetParent !== null)?.click());
      await sleep(1000);
      return dialogOpen();
    }, 45000);
    const dialog = () => text(page, 'app-dialog-view-submissions');
    step(flow, 'the dialog says 3 submissions require re-evaluation', (await dialog()).includes('3 submissions require re-evaluation'), (await dialog()).slice(0, 200));
    await shot(page, `bulk-dialog-${viewport.name}`);
    await page.evaluate(() => document.querySelector('app-dialog-view-submissions .view-action')?.click());
    const asked = await waitFor(async () => (await swalText(page)).includes('Re-evaluate outdated submissions'), 20000);
    const question = await swalText(page);
    step(flow, 'the confirmation opens', asked);
    step(flow, 'it names the credits', question.includes('This uses up to 3 Assessment Credits, 1 per submission.'), question);
    step(flow, 'it names the re-scores and that their marks stay', question.includes('2 will be re-scored on their existing corrections; error marks stay the same.'));
    step(flow, 'it names the full re-analysis, why, and that its marks may change',
      question.includes('1 needs a full re-analysis because the AI grading settings changed; its error marks may change.'));
    await sleep(800);   // the dialog's open animation
    await shot(page, `bulk-confirm-${viewport.name}`);
    await page.evaluate(() => document.querySelector('.swal2-confirm')?.click());
    const reported = await waitFor(async () => (await text(page, '[data-bulk-result]')).length > 0, 20000);
    const line = await text(page, '[data-bulk-result]');
    step(flow, 'the result line reports what was queued', reported && line.includes('2 submissions queued for re-scoring, 1 submission queued for full re-analysis.'), line);
    const start = opened.seen.bodies.find(b => b.route.endsWith('/evaluations/retry-stale'))?.body?.data;
    step(flow, 'the request confirmed the full re-analysis and the server queued 2 + 1', start?.rescoreQueuedCount === 2 && start?.fullQueuedCount === 1, start);
    await sleep(800);   // the dialog's open animation
    await shot(page, `bulk-result-${viewport.name}`);
    // The re-scores finish here (the AI rubric result is a fixture). The full re-analysis needs the AI corrections call, blocked in this QA.
    const ids = s.essays.slice(0, 2).map(e => e.id);
    const settled = await waitFor(async () => (await Submission.find({ _id: { $in: ids } }).lean()).every(d => d.evaluationStatus === 'completed'), 60000);
    step(flow, 'both re-scored essays are completed', settled,
      (await Submission.find({ _id: { $in: ids } }).lean()).map(d => `${d.evaluationStatus}/${d.evaluationErrorCode || '-'}`));
    const after = (await Submission.find({ _id: { $in: s.essays.map(e => e.id) } }).lean()).map(d => JSON.stringify(d.writingCorrections));
    step(flow, 'their error marks are unchanged', after[0] === before[0] && after[1] === before[1]);
    const feedback = await SubmissionFeedback.find({ submissionId: { $in: ids } }).lean();
    step(flow, 'they are scored on the new rubric (3 criteria)', feedback.length === 2 && feedback.every(f => (f.customRubricScores?.criteria || []).length === 3),
      feedback.map(f => (f.customRubricScores?.criteria || []).length));
    await waitFor(async () => !(await dialog()).includes('3 submissions require'), 30000);
    const cleo = await Submission.findById(s.essays[2].id).lean();
    report.notes.push(`bulk ${viewport.name}: the full re-analysis of the third essay ended correctionStatus=${cleo.correctionStatus}, `
      + `evaluationStatus=${cleo.evaluationStatus} (its AI corrections call is blocked in this QA)`);
    step(flow, 'the outdated count no longer includes the re-scored essays', !(await dialog()).match(/\b[23] submissions require/), (await dialog()).slice(0, 200));
    step(flow, 'no horizontal overflow', (await overflow(page)) <= 1, await overflow(page));
    await shot(page, `bulk-after-${viewport.name}`);
    await finish(flow, opened);
  }
  report.notes.push(`reevaluation_refused log lines: ${refusals.length}${refusals.length ? ' ' + JSON.stringify(refusals.map(r => ({ source: r.source, code: r.errorCode || r.code || r.reason })).slice(0, 6)) : ''}`);

  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ flows: report.flows.length, failures: report.failures, notes: report.notes }, null, 2));
  await browser.close(); apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  await mongoose.disconnect().catch(() => {});
  fs.rmSync(path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH), { recursive: true, force: true });
  process.exit(report.failures.length ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
