'use strict';
// Pixel proof for the essay "Student Submissions" page header (the button row and the Previous / student / Next bar), used when that markup
// moved into the shared app-submission-review-header: the same page, the same data, two builds, identical pixels.
//   node scripts/qa-essay-header-pixels.cjs capture <buildDir> <outDir>    screenshots of the header region (registered and guest submission,
//                                                                          1280, 900, 768, 430, 390, 320 px) and the computed box of each part
//                                                                          also the whole similarity panel (stub provider), which must show
//                                                                          the "Show percentage to the student" switch in every view
//   node scripts/qa-essay-header-pixels.cjs compare <dirA> <dirB>          every PNG byte-identical in decoded pixels, every box equal
// Runs the real backend in-process with an in-memory database (synthetic annotation fixture; no network: any non-local fetch throws).
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(__dirname, '../../backend');
const need = name => require(path.join(BACKEND, name));
const [mode, first, second] = process.argv.slice(2);
const VIEWPORTS = [{ name: '1280', width: 1280, height: 900 }, { name: '900', width: 900, height: 1100 }, { name: '768', width: 768, height: 1024 }, { name: '430', width: 430, height: 900, hasTouch: true }, { name: '390', width: 390, height: 844, hasTouch: true },
  { name: '320', width: 320, height: 700, hasTouch: true }];
setTimeout(() => { console.error('qa-essay-header-pixels: watchdog (15 min), stopping'); process.exit(2); }, 15 * 60 * 1000).unref();

async function compare(dirA, dirB) {
  const sharp = need('node_modules/sharp');
  const files = fs.readdirSync(dirA).filter(name => name.endsWith('.png')).sort();
  const out = { compared: 0, different: [] };
  for (const name of files) {
    const [a, b] = await Promise.all([dirA, dirB].map(dir => sharp(path.join(dir, name)).raw().toBuffer({ resolveWithObject: true })));
    out.compared++;
    if (a.info.width !== b.info.width || a.info.height !== b.info.height || !a.data.equals(b.data)) {
      let diff = 0;
      if (a.data.length === b.data.length) for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) diff++;
      out.different.push({ name, sizeA: `${a.info.width}x${a.info.height}`, sizeB: `${b.info.width}x${b.info.height}`, differingBytes: diff });
    }
  }
  const boxesA = JSON.parse(fs.readFileSync(path.join(dirA, 'boxes.json'), 'utf8'));
  const boxesB = JSON.parse(fs.readFileSync(path.join(dirB, 'boxes.json'), 'utf8'));
  out.boxesEqual = JSON.stringify(boxesA) === JSON.stringify(boxesB);
  if (!out.boxesEqual) out.boxDiff = Object.keys(boxesA).filter(k => JSON.stringify(boxesA[k]) !== JSON.stringify(boxesB[k])).map(k => ({ k, a: boxesA[k], b: boxesB[k] }));
  console.log(JSON.stringify(out, null, 2));
  process.exitCode = out.different.length || !out.boxesEqual ? 1 : 0;
}

async function capture(buildDir, outDir) {
  const FRONT_PORT = 4414;
  Object.assign(process.env, { JWT_SECRET: 'essay-header-pixels', NODE_ENV: 'test', OPENROUTER_API_KEY: '', SIMILARITY_ENABLED: 'true', SIMILARITY_PROVIDER: 'stub',
    SIMILARITY_CHECKS_PER_SUBMISSION: '20', FRONTEND_URL: `http://localhost:${FRONT_PORT}`,
    GUEST_SUBMISSION_ENABLED: 'true', UPLOAD_BASE_PATH: `uploads/essay-header-pixels-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000',
    AUTH_READ_RATE_LIMIT_MAX: '100000', AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000', SSE_TOKEN_RATE_LIMIT_MAX: '100000',
    COARSE_IP_RATE_LIMIT_MAX: '1000000' });
  const localFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const host = new URL(String(url?.url || url)).hostname;
    if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
    return localFetch(url, init);
  };
  globalThis.jest = { fn: impl => { const fn = (...args) => impl(...args); fn.bodies = []; return fn; }, mock: () => {} };
  const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer');
  const quiet = need('src/utils/logger');
  for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
  const app = need('src/app');
  const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
  const { seedTestPlans } = need('tests/helpers/seedTestPlans');
  const { signTestJwt } = need('tests/helpers/auth');
  const { seedAnnotationFixture } = need('tests/helpers/annotationFixture');
  const User = need('src/models/user.model');
  fs.mkdirSync(outDir, { recursive: true });
  const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
  await connectInMemoryMongo(); await seedTestPlans();
  const fixture = await seedAnnotationFixture({ uploadRoot });
  const teacher = await User.findById(fixture.IDS.teacher).lean();
  await need('src/models/Submission').updateMany({ _id: { $in: [fixture.IDS.registered, fixture.IDS.guest] } },
    { $set: { similarityNotice: { version: need('src/services/similarity/policy').NOTICE_VERSION, acceptedAt: new Date('2026-10-01T09:00:00Z') } } });
  need('src/services/similarity/worker').startSimilarityWorker({ intervalMs: 500 });
  const token = signTestJwt({ id: teacher._id, role: 'teacher', firebaseUid: teacher.firebaseUid });
  const frontend = express();
  frontend.use(express.static(buildDir));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(buildDir, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--font-render-hinting=none'] });
  const boxes = {};
  for (const who of ['registered', 'guest']) {
    for (const viewport of VIEWPORTS) {
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      await page.setViewport({ width: viewport.width, height: viewport.height, hasTouch: Boolean(viewport.hasTouch) });
      await page.evaluateOnNewDocument(jwt => { localStorage.setItem('backend_jwt', jwt); }, token);
      await page.setRequestInterception(true);
      page.on('request', req => {
        const target = new URL(req.url());
        if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
        if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
        if (req.resourceType() === 'stylesheet') return req.respond({ status: 200, contentType: 'text/css', body: '' });
        return req.abort();
      });
      const url = `http://localhost:${FRONT_PORT}/teacher/my-classes/detail/student-submissions/${who === 'guest' ? 'guest' : fixture.student._id}`
        + `?classId=${fixture.IDS.class}&assignmentId=${fixture.IDS.assignment}&submissionId=${fixture.IDS[who]}`;
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.waitForSelector('.submission-navigation', { timeout: 60000 });
      await page.evaluate(() => document.fonts?.ready);
      await new Promise(r => setTimeout(r, 1500));
      // freeze anything animated and the caret, then measure and shoot the header region
      // "Edit email" (guests only) is the one intended addition to this page: it is hidden, so that everything else must still be identical.
      await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' });
      await page.addStyleTag({ content: 'app-guest-email-edit{display:none!important}' });
      const region = await page.evaluate(() => {
        const header = document.querySelector('.submission-page-header'), nav = document.querySelector('.submission-navigation');
        header.scrollIntoView({ block: 'start' });
        const box = el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
        const parts = {};
        for (const [name, el] of [['header', header], ['actions', document.querySelector('.submission-page-actions')], ['nav', nav],
          ['identity', document.querySelector('.submission-student-identity')], ...[...document.querySelectorAll('.submission-page-actions > *, .submission-navigation > *')]
            .map((el, i) => [`child${i}:${el.tagName.toLowerCase()}`, el])]) parts[name] = el ? { ...box(el), text: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80) } : null;
        const top = Math.min(header.getBoundingClientRect().top, nav.getBoundingClientRect().top);
        const bottom = Math.max(header.getBoundingClientRect().bottom, nav.getBoundingClientRect().bottom);
        return { parts, clip: { x: 0, y: Math.max(0, Math.floor(top) - 4), width: document.documentElement.clientWidth, height: Math.ceil(bottom - top) + 8 } };
      });
      boxes[`${who}-${viewport.name}`] = region.parts;
      await page.screenshot({ path: path.join(outDir, `${who}-${viewport.name}.png`), clip: region.clip });
      // The similarity panel: opened, checked once per submission, then compared as a whole with the switch in it.
      await page.waitForSelector('[data-similarity-toggle]', { timeout: 30000 });
      await page.evaluate(() => { const b = document.querySelector('[data-similarity-toggle]'); if (b.getAttribute('aria-expanded') !== 'true') b.click(); });
      await page.waitForFunction(() => { if (document.getElementById('sim-student-visible') && !document.getElementById('sim-student-visible').disabled) return true;
        const check = [...document.querySelectorAll('app-similarity-report button')].find(b => b.textContent.trim().startsWith('Check similarity') && !b.disabled);
        if (check && !window.qaChecked) { window.qaChecked = true; check.click(); } return false; }, { timeout: 60000, polling: 300 });
      await new Promise(r => setTimeout(r, 1000));
      // The time of the check differs between two runs: replaced by a fixed one. Nothing else is changed.
      const panel = await page.evaluate(() => {
        const root = document.querySelector('#similarity-view'), walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) n.data = n.data.replace(/\b[A-Z][a-z]{2} \d{1,2}, \d{4}(?:, \d{1,2}:\d{2}(?::\d{2})? [AP]M)?/g, 'Jan 1, 2026');
        document.activeElement?.blur(); root.scrollIntoView({ block: 'start' });
        const box = el => { const r = el.getBoundingClientRect(), o = root.getBoundingClientRect(); return { x: Math.round(r.left - o.left), y: Math.round(r.top - o.top), w: Math.round(r.width), h: Math.round(r.height) }; };
        const sw = document.getElementById('sim-student-visible');
        return { panel: box(root), switch: box(sw), checked: sw.checked, label: document.querySelector('label[for="sim-student-visible"]').innerText.trim(), text: root.innerText.replace(/\s+/g, ' ').slice(0, 400) };
      });
      if (panel.label !== 'Show percentage to the student' || !panel.switch.w) throw new Error(`${who}-${viewport.name}: the similarity switch is not shown`);
      boxes[`similarity-${who}-${viewport.name}`] = panel;
      await (await page.$('#similarity-view')).screenshot({ path: path.join(outDir, `similarity-${who}-${viewport.name}.png`) });
      await context.close();
    }
  }
  fs.writeFileSync(path.join(outDir, 'boxes.json'), JSON.stringify(boxes, null, 2));
  await browser.close();
  apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  fs.rmSync(uploadRoot, { recursive: true, force: true });
  console.log(`captured ${Object.keys(boxes).length} views into ${outDir} (header and similarity panel)`);
}

(mode === 'compare' ? compare(first, second) : mode === 'capture' ? capture(path.resolve(first), path.resolve(second)) : Promise.reject(new Error('usage: capture|compare')))
  .then(() => process.exit(process.exitCode || 0))
  .catch(error => { console.error(`qa-essay-header-pixels failed: ${error?.stack || error}`); process.exit(1); });
