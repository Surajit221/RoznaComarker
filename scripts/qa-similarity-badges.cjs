'use strict';
// Real-browser QA of the similarity source badges (teacher only), against the real backend code in-process with an in-memory database
// (like the other qa-*.cjs). SIMILARITY_PROVIDER=stub and the reports are written straight into the database: no provider, AI, email or
// other network call is ever made (any non-local fetch throws). Synthetic people, essays and sources only.
//   1. A short essay with 1 source and a long essay (about 1000 words) with 13 overlapping sources (two of them with no words of their own),
//      at 360 and 1280 px: every source number is shown on the essay (owner badge first, then the other sources with the same words), each
//      badge in its source's colour with dark text of at least 4.5:1, the overlap rule above the essay, underlines solid for 1-10 and dashed
//      for 11-20, badges never covering words, no horizontal overflow, no console errors or failed similarity calls.
//   2. Linking: hovering a source row marks its passages, hovering a passage marks the rows of all its sources (1280, real mouse); a tap on
//      a passage selects its source (360, touch).
//   3. The teacher PDF (the real route) for the long essay: a PDF with the overlap rule; its HTML rendered at A4 width and measured (badges
//      before their words, every number present).
//   4. The essay's student and its guest (percentage shown by the teacher) at 360 and 1280: no badge, highlight, source or overlap text.
//   node scripts/qa-similarity-badges.cjs [outputDir]     (needs the backend next to this repo, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const BACKEND = path.resolve(__dirname, '../../backend');
const FRONT_PORT = 4413;
Object.assign(process.env, { JWT_SECRET: 'similarity-badges-qa', NODE_ENV: 'test', SIMILARITY_ENABLED: 'true', SIMILARITY_PROVIDER: 'stub', OPENROUTER_API_KEY: '', ENABLE_TEST_PDF_HTTP: 'true',
  FRONTEND_URL: `http://localhost:${FRONT_PORT}`, GUEST_SUBMISSION_ENABLED: 'true', UPLOAD_BASE_PATH: `uploads/similarity-badges-qa-${process.pid}`,
  SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000', AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000',
  SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000' });
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};
globalThis.jest = { fn: impl => { const fn = (...args) => impl(...args); fn.bodies = []; return fn; }, mock: () => {} };

const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer'), pdfParse = need('node_modules/pdf-parse');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { signTestJwt } = need('tests/helpers/auth');
const { seedAnnotationFixture } = need('tests/helpers/annotationFixture');
const { student, essay } = need('tests/helpers/similarityFixtures');
const internal = need('src/services/similarity/internal.service');
const SimilarityReport = need('src/models/SimilarityReport');
const Class = need('src/models/class.model'), Assignment = need('src/models/assignment.model');
const { renderSimilarityHtml } = need('src/services/similarity/pdfHtml');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/similarity-badges-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const VIEWPORTS = [{ name: '360', width: 360, height: 740, hasTouch: true }, { name: '1280', width: 1280, height: 900 }];
setTimeout(() => { console.error('qa-similarity-badges: watchdog (15 min), stopping'); process.exit(2); }, 15 * 60 * 1000).unref();
const report = { flows: [], failures: [], notes: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KNOWN_CALL = /GET \/api\/(subscription\/me|credits\/wallet)[^ ]* 500/;
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet/i;
function step(flow, name, ok, detail) { flow.steps.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) }); if (!ok) report.failures.push(`${flow.name}: ${name}`); }

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
  await connectInMemoryMongo(); await seedTestPlans();
  const fixture = await seedAnnotationFixture({ uploadRoot });
  const teacherToken = signTestJwt({ id: fixture.IDS.teacher, role: 'teacher', firebaseUid: 'fixture-teacher' });
  const studentToken = signTestJwt({ id: fixture.student._id, role: 'student', firebaseUid: fixture.student.firebaseUid });
  const klass = await Class.findById(fixture.IDS.class).lean();
  const assignment = await Assignment.findById(fixture.IDS.assignment).lean();
  const longWriter = await student(klass, 'qa-badges-long');
  const longText = Array.from({ length: 50 }, (_, i) => `Paragraph ${i + 1} of the synthetic practice essay talks about a weekend trip, the weather, a small market and the people met on the way there.`)
    .join('\n\n');
  const longEssay = await essay({ klass, assignment, studentUser: longWriter.user, text: longText });

  /** A completed report written straight into the database, current for the essay's text (not outdated). */
  async function writeReport(submissionId, spansOf) {
    const { text, tokens } = await internal.loadEssay(submissionId);
    const span = (a, b) => ({ wordStart: a, wordEnd: Math.min(b, tokens.length), start: tokens[a].start, end: tokens[Math.min(b, tokens.length) - 1].end });
    const sources = spansOf(tokens.length).map(([a, b], i) => ({ sourceId: `s${String(i + 1).padStart(2, '0')}`, kind: 'web', label: 'Internet source',
      title: `Synthetic page ${i + 1}`, url: `https://example.test/synthetic-${i + 1}`, spans: [span(a, b)] }));
    await SimilarityReport.deleteMany({ submissionId });
    await SimilarityReport.create({ submissionId, assignmentId: fixture.IDS.assignment, classId: fixture.IDS.class, teacherId: fixture.IDS.teacher,
      status: 'completed', revision: 1, external: { state: 'completed' }, studentVisible: true,
      text: { sha256: crypto.createHash('sha256').update(text).digest('hex'), chars: text.length, words: tokens.length, origin: 'ocr' },
      sources, checks: [{ at: new Date(), by: fixture.IDS.teacher, requestId: `qa-${submissionId}`, day: new Date().toISOString().slice(0, 10), permitted: true }] });
    return tokens.length;
  }
  const shortWords = await writeReport(fixture.IDS.registered, n => [[1, Math.min(n, 12)]]);
  await writeReport(fixture.IDS.guest, n => [[0, Math.min(n, 10)]]);
  // 13 sources: s01 the largest; s02 overlaps its end; s03 and s13 have no words of their own (inside s01 and s04); s04-s12 overlap in a chain
  const longWords = await writeReport(longEssay._id, () => [[0, 300], [250, 420], [100, 160],
    ...Array.from({ length: 9 }, (_, k) => [450 + k * 50, 450 + k * 50 + 70]), [460, 470]]);
  report.notes.push(`short essay: ${shortWords} words, 1 source`, `long essay: ${longWords} words, 13 sources`);

  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const base = `http://localhost:${FRONT_PORT}`;
  const C = fixture.IDS.class, A = fixture.IDS.assignment;
  const shortUrl = `/teacher/my-classes/detail/student-submissions/${fixture.student._id}?classId=${C}&assignmentId=${A}&submissionId=${fixture.IDS.registered}`;
  const longUrl = `/teacher/my-classes/detail/student-submissions/${longWriter.user._id}?classId=${C}&assignmentId=${A}&submissionId=${longEssay._id}`;

  async function open(viewport, token, url) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: viewport.width, height: viewport.height, hasTouch: Boolean(viewport.hasTouch), isMobile: Boolean(viewport.hasTouch) });
    if (token) await page.evaluateOnNewDocument(jwt => { localStorage.setItem('backend_jwt', jwt); }, token);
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
    await page.goto(`${base}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    return { page, context, seen };
  }
  const waitFor = async (fn, timeout = 40000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await fn()) return true; await sleep(250); } return false; };
  async function openView(page) {
    await waitFor(() => page.evaluate(() => Boolean(document.querySelector('[data-similarity-toggle]'))));
    await page.evaluate(() => { const b = document.querySelector('[data-similarity-toggle]'); if (b && b.getAttribute('aria-expanded') !== 'true') b.click(); });
    return waitFor(() => page.evaluate(() => (document.querySelector('app-similarity-report section')?.innerText || '').includes('of the essay matches other text')));
  }
  /** The essay's badges: numbers shown, colours, contrast, underline per mark, badges covering words, the overlap rule, overflow. */
  const measure = page => page.evaluate(() => {
    const rgb = s => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    const lum = c => { const [r, g, b] = c.map(v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const marks = [...document.querySelectorAll('app-similarity-report mark.similarity-mark')];
    const shown = new Set(), lowContrast = [], covering = [], underline = [], ownerFirst = [];
    for (const m of marks) {
      const badges = [...m.querySelectorAll('.similarity-badge')];
      const numbers = badges.map(b => Number(b.textContent.trim()));
      numbers.forEach(n => shown.add(n));
      if (getComputedStyle(badges[0]).backgroundColor !== getComputedStyle(m).backgroundColor) ownerFirst.push(m.getAttribute('data-match'));
      const rest = numbers.slice(1);
      if (rest.some((n, i) => i > 0 && n < rest[i - 1])) ownerFirst.push(`order ${m.getAttribute('data-match')}`);
      for (const b of badges) { const cs = getComputedStyle(b); const r = ratio(rgb(cs.color), rgb(cs.backgroundColor)); if (r < 4.5) lowContrast.push(`${b.textContent}:${r.toFixed(2)}`); }
      const want = numbers[0] > 20 ? 'dotted' : numbers[0] > 10 ? 'dashed' : 'solid';
      if (getComputedStyle(m).borderBottomStyle !== want) underline.push(`${numbers[0]}:${getComputedStyle(m).borderBottomStyle}`);
      const box = m.querySelector('.similarity-mark__numbers').getBoundingClientRect();
      const text = [...m.childNodes].find(n => n.nodeType === 3);
      const range = document.createRange(); range.selectNodeContents(text);
      if ([...range.getClientRects()].some(t => box.left < t.right - 0.5 && box.right > t.left + 0.5 && box.top < t.bottom - 0.5 && box.bottom > t.top + 0.5)) covering.push(m.getAttribute('data-match'));
    }
    const width = document.documentElement.clientWidth;
    const offenders = [...document.querySelectorAll('app-similarity-report *')].filter(el => { const r = el.getBoundingClientRect(); return r.width && (r.right > width + 1 || r.left < -1); })
      .slice(0, 5).map(el => `${el.tagName.toLowerCase()}.${String(el.className || '').split(/\s+/)[0]}`);
    return { marks: marks.length, shown: [...shown].sort((a, b) => a - b), shared: marks.filter(m => m.querySelectorAll('.similarity-badge').length > 1).length,
      lowContrast, covering, underline, ownerFirst, rule: document.querySelector('#sim-overlap-rule')?.textContent.trim() || '',
      overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > width + 1, offenders };
  });
  const apiView = async id => (await (await localFetch(`${apiBase}/api/similarity/submissions/${id}`, { headers: { Authorization: `Bearer ${teacherToken}` } })).json()).data;
  async function shoot(page, name) {
    await page.evaluate(() => document.querySelector('app-similarity-report')?.scrollIntoView({ block: 'start' }));
    await sleep(300);
    await page.screenshot({ path: path.join(out, `${name}.png`) });
    const text = await page.$('app-similarity-report .layout__text');
    if (text) await text.screenshot({ path: path.join(out, `${name}-essay.png`) });
  }

  // ---- 1 and 2. Teacher: short (1 source) and long (13 sources) at 360 and 1280 ----
  for (const [essayName, url, id] of [['short-1-source', shortUrl, fixture.IDS.registered], ['long-13-sources', longUrl, longEssay._id]]) {
    const api = await apiView(id);
    const numbers = api.sources.filter(s => s.number).map(s => s.number).sort((a, b) => a - b);
    for (const viewport of VIEWPORTS) {
      const flow = { name: `${essayName} ${viewport.name}`, steps: [] }; report.flows.push(flow);
      const { page, context, seen } = await open(viewport, teacherToken, url);
      step(flow, 'the report is shown', await openView(page));
      await sleep(400);
      const m = await measure(page);
      step(flow, `every source number is on the essay (${numbers.length})`, JSON.stringify(m.shown) === JSON.stringify(numbers), { shown: m.shown, sources: numbers });
      if (numbers.length > 1) step(flow, 'shared passages show more than one badge', m.shared > 0, m.shared);
      step(flow, 'owner badge first, in the passage colour; the others by number', !m.ownerFirst.length, m.ownerFirst);
      step(flow, 'badge text contrast at least 4.5:1 on every badge', !m.lowContrast.length, m.lowContrast);
      step(flow, 'underline: solid for 1-10, dashed for 11-20', !m.underline.length, m.underline);
      step(flow, 'badges never cover words', !m.covering.length, m.covering);
      step(flow, 'the overlap rule is stated above the essay', m.rule.startsWith('Each passage starts with the number of its source.'), m.rule);
      step(flow, 'no horizontal overflow', !m.overflow && !m.offenders.length, m.offenders);
      await shoot(page, `${essayName}-${viewport.name}`);
      if (essayName === 'long-13-sources' && !viewport.hasTouch) {
        // hover a row: its passages (owned or shared) are marked
        await page.hover('ol.sources li:nth-child(2) .source');
        await sleep(200);
        const rowHover = await page.evaluate(() => ({ marked: document.querySelectorAll('mark.similarity-mark--hover').length,
          withTwo: [...document.querySelectorAll('mark.similarity-mark--hover')].filter(x => [...x.querySelectorAll('.similarity-badge')].some(b => b.textContent.trim() === '2')).length }));
        step(flow, 'hovering source 2 marks all its passages (owned and shared)', rowHover.marked > 1 && rowHover.withTwo === rowHover.marked, rowHover);
        await page.screenshot({ path: path.join(out, `${essayName}-${viewport.name}-hover-row.png`) });
        // hover the first passage (source 1, shared with 2 and 3): the rows of 1, 2 and 3 are marked
        await page.hover('mark.similarity-mark[data-match="0"]');
        await sleep(200);
        const linked = await page.evaluate(() => ({ rows: [...document.querySelectorAll('ol.sources .source--linked .source__number')].map(x => x.textContent.trim()),
          badges: [...document.querySelector('mark.similarity-mark[data-match="0"]').querySelectorAll('.similarity-badge')].map(x => x.textContent.trim()) }));   // the first piece of passage 0 (every piece repeats its badges)
        step(flow, 'hovering a passage marks the rows of all its sources', linked.rows.length > 1 && JSON.stringify(linked.rows) === JSON.stringify(linked.badges.filter(n => Number(n) <= 5)), linked);
        await page.screenshot({ path: path.join(out, `${essayName}-${viewport.name}-hover-passage.png`) });
        await page.mouse.move(5, 5);
        await sleep(200);
        step(flow, 'leaving clears both', await page.evaluate(() => !document.querySelector('.source--linked') && !document.querySelector('mark.similarity-mark--hover')));
      }
      if (viewport.hasTouch) {
        const before = await page.evaluate(() => document.querySelector('ol.sources .source--selected .source__number')?.textContent.trim() || null);
        await page.tap('mark.similarity-mark[data-match="0"]');
        await sleep(400);
        const after = await page.evaluate(() => ({ selected: document.querySelector('ol.sources .source--selected .source__number')?.textContent.trim() || null,
          owner: document.querySelector('mark.similarity-mark[data-match="0"] .similarity-badge')?.textContent.trim() }));
        step(flow, 'a tap on a passage selects its source in the list', after.selected === after.owner, { before, ...after });
        await shoot(page, `${essayName}-${viewport.name}-tap`);
      }
      // a similarity console error fails; any other (the fixture's essay image, which the synthetic fixture does not store) is a page note
      step(flow, 'no similarity console errors', !seen.console.some(x => /similarity/i.test(x)), seen.console);
      if (seen.console.length) report.notes.push(`${flow.name} page console: ${[...new Set(seen.console)].join(', ')}`);
      step(flow, 'no failed similarity calls', !seen.calls.some(x => /similarity/.test(x)), seen.calls);
      if (seen.calls.length) report.notes.push(`${flow.name} other failed calls: ${[...new Set(seen.calls)].join(', ')}`);
      await context.close();
    }
  }

  // ---- 3. The teacher PDF of the long essay ----
  {
    const flow = { name: 'pdf long-13-sources', steps: [] }; report.flows.push(flow);
    const res = await localFetch(`${apiBase}/api/similarity/submissions/${longEssay._id}/pdf`, { headers: { Authorization: `Bearer ${teacherToken}` } });
    const buffer = Buffer.from(await res.arrayBuffer());
    step(flow, 'the real route answers a PDF', res.status === 200 && /pdf/.test(res.headers.get('content-type') || ''), { status: res.status, type: res.headers.get('content-type') });
    if (res.status === 200) {
      fs.writeFileSync(path.join(out, 'long-13-sources.pdf'), buffer);
      const text = (await pdfParse(buffer)).text.replace(/\s+/g, ' ');
      step(flow, 'the PDF states the overlap rule', text.includes('Where sources overlap, the passage takes the colour of the source with the most matching words'));
    }
    const page = await browser.newPage();
    await page.setViewport({ width: 703, height: 1000 });
    await page.setContent(renderSimilarityHtml(await apiView(longEssay._id), { generatedAt: new Date() }));
    const pdf = await page.evaluate(() => {
      const marks = [...document.querySelectorAll('.essay mark')];
      const covering = marks.filter(m => {
        const box = m.querySelector('.nbs').getBoundingClientRect();
        const t = [...m.childNodes].find(n => n.nodeType === 3); const r = document.createRange(); r.selectNodeContents(t);
        return [...r.getClientRects()].some(x => box.left < x.right - 0.5 && box.right > x.left + 0.5 && box.top < x.bottom - 0.5 && box.bottom > x.top + 0.5);
      }).length;
      return { marks: marks.length, covering, numbers: [...new Set([...document.querySelectorAll('.essay .nb')].map(x => Number(x.textContent)))].sort((a, b) => a - b),
        dashed: [...document.querySelectorAll('.essay mark')].filter(m => m.style.borderBottomStyle === 'dashed').length };
    });
    step(flow, 'PDF layout: every number 1-13 on the essay, badges before their words', pdf.numbers.length === 13 && pdf.covering === 0, pdf);
    await page.screenshot({ path: path.join(out, 'pdf-long-13-sources.png'), fullPage: true });
    await page.close();
  }

  // ---- 4. Student and guest: percentage only ----
  for (const viewport of VIEWPORTS) {
    for (const [who, token, url] of [['student', studentToken, `/student/my-classes/detail/my-submissions/${A}?classId=${C}`], ['guest', null, `/guest/results/${fixture.IDS.guest}#${fixture.guestToken}`]]) {
      const flow = { name: `${who} ${viewport.name}`, steps: [] }; report.flows.push(flow);
      const { page, context, seen } = await open(viewport, token, url);
      await sleep(5000);
      const state = await page.evaluate(() => ({ badges: document.querySelectorAll('.similarity-badge, .nb, mark.similarity-mark').length,
        panel: Boolean(document.querySelector('app-similarity-report')), text: /Where sources overlap|number of its source|Synthetic page|example\.test/.test(document.body.innerText),
        percent: /similar/i.test(document.body.innerText) }));
      step(flow, 'no badges, highlights, source panel or overlap text', !state.badges && !state.panel && !state.text, state);
      report.notes.push(`${flow.name}: similarity percentage text on the page: ${state.percent}`);
      await page.screenshot({ path: path.join(out, `${who}-${viewport.name}.png`) });
      step(flow, 'no console errors', !seen.console.length, seen.console);
      if (seen.calls.length) report.notes.push(`${flow.name} failed calls: ${[...new Set(seen.calls)].join(', ')}`);
      await context.close();
    }
  }

  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
  apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  fs.rmSync(uploadRoot, { recursive: true, force: true });
  process.exitCode = report.failures.length ? 1 : 0;
})().catch(error => { console.error(`qa-similarity-badges failed: ${error?.stack || error}`); process.exit(1); });
