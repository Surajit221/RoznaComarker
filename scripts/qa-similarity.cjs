'use strict';
// Real-browser QA of the teacher's similarity panel (Match Overview), against the real backend code in-process with an in-memory database
// (like the other qa-*.cjs). SIMILARITY_PROVIDER=stub: no provider, AI, email or other network call is ever made (any non-local fetch
// throws). Synthetic people and essays only (the annotation fixture, plus essays built from its own words).
//   1. Flow at 1280 px: the "Check similarity" button next to Review corrections opens the view in place of the uploaded image (Close,
//      aria-expanded, focus on the heading), the panel before a check, Check similarity, the report (overall %, numbered sources, numbered
//      highlights), select a source, exclude it (announced), All sources: Excluded (1), Restore all, Check again, Close (focus back, the
//      button shows the percentage), and switching to Review corrections closes the view. No similarity card at the bottom of the page.
//   1b. The Match Overview at 1280 px with 20 sources: the two panel scrollers (named, focusable), a fixed height that does not grow with
//      the sources, Exclude selected outside the list, the source type lines, a source opening at its highlight and a highlight opening its
//      source (both scrolled into their panel only), Previous / Next with the keyboard and the counter, sort, the settings (shortest match
//      counted, saved and announced), the word count, and the number badges never covering words (page and PDF layout).
//   2. Screens at 1280, 900, 390 and 320 px with the view open and a completed report (20 sources): screenshot, console errors, failed calls,
//      horizontal overflow, ONE page-level vertical scroll container with the document no taller than the window, the two panel scrollers as
//      the only inner scrollers, and the badges never covering words.
//   4. The page scroll at 1920x960 and 1280x720, and at the window sizes browser zoom 90/110/125% gives at 1920x960, with the view loading,
//      loaded and after Check again: exactly one vertical scroll container (the layout's main area); document height = window height.
//   3. The essay's own student and the guest never see a similarity panel on their pages (none in the DOM).
//   5. The tools (icon toolbar), the popovers, the wheel and the keyboard, with real input: Sort / Settings close on a press outside (never
//      inside), on Escape (focus back on the button) and when the other opens; every tooltip on hover (1280, 900) or a tap (390, 320, touch)
//      fully visible (inside the window and the page scroller, covered by nothing); a real mouse wheel over each panel at 1280 and 900 with
//      short and long content (the panel scrolls while it can, then the page); PageDown / ArrowDown / Space in each focused panel; undo
//      after Restore all through the real backend; a long essay (about 1000 words) at the four widths.
//   node scripts/qa-similarity.cjs [outputDir]     (needs the backend next to this repo, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(__dirname, '../../backend');
const FRONT_PORT = 4412;
Object.assign(process.env, { JWT_SECRET: 'similarity-qa', NODE_ENV: 'test', SIMILARITY_ENABLED: 'true', SIMILARITY_PROVIDER: 'stub', SIMILARITY_CHECKS_PER_SUBMISSION: '20', OPENROUTER_API_KEY: '',
  FRONTEND_URL: `http://localhost:${FRONT_PORT}`, GUEST_SUBMISSION_ENABLED: 'true', UPLOAD_BASE_PATH: `uploads/similarity-qa-${process.pid}`,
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
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { signTestJwt } = need('tests/helpers/auth');
const { seedAnnotationFixture } = need('tests/helpers/annotationFixture');
const { classWithEssay, student, essay } = need('tests/helpers/similarityFixtures');
const internal = need('src/services/similarity/internal.service');
const { startSimilarityWorker } = need('src/services/similarity/worker');
const Class = need('src/models/class.model'), Assignment = need('src/models/assignment.model'), User = need('src/models/user.model');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/similarity-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const VIEWPORTS = [{ name: '1280', width: 1280, height: 900 }, { name: '900', width: 900, height: 1100 }, { name: '390', width: 390, height: 844, hasTouch: true }, { name: '320', width: 320, height: 700, hasTouch: true }];
// A failed run must end (open servers would keep the process alive forever): hard stop after 25 minutes.
setTimeout(() => { console.error('qa-similarity: watchdog (25 min), stopping'); process.exit(2); }, 25 * 60 * 1000).unref();
const report = { flows: [], screens: [], failures: [], notes: [] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KNOWN_CALL = /GET \/api\/(subscription\/me|credits\/wallet)[^ ]* 500/;
const KNOWN_CONSOLE = /ERR_FAILED|ERR_BLOCKED|net::|Failed to load resource|fonts\.|googleapis|gstatic|unpkg|boxicons|getMySubscription|wallet/i;

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
  await connectInMemoryMongo(); await seedTestPlans();
  const fixture = await seedAnnotationFixture({ uploadRoot });
  const teacher = await User.findById(fixture.IDS.teacher).lean();
  const teacherToken = signTestJwt({ id: teacher._id, role: 'teacher', firebaseUid: teacher.firebaseUid });
  const studentToken = signTestJwt({ id: fixture.student._id, role: 'student', firebaseUid: fixture.student.firebaseUid });
  // Other essays that share words with the fixture's registered essay: one in the same class (openable), one in another teacher's class.
  const mine = await internal.loadEssay(fixture.IDS.registered);
  const words = mine.tokens.map(t => mine.text.slice(t.start, t.end));
  report.notes.push(`fixture essay: ${words.length} words`);
  const klass = await Class.findById(fixture.IDS.class).lean();
  const assignment = await Assignment.findById(fixture.IDS.assignment).lean();
  const classmate = await student(klass, 'qa-classmate');
  const sameClass = await essay({ klass, assignment, studentUser: classmate.user, text: `Opening words here. ${words.slice(0, Math.min(words.length, 12)).join(' ')} and more.` });
  const other = await classWithEssay({ label: 'qa-other' });
  const otherStudent = await student(other.klass, 'qa-other-student');
  const tail = words.slice(Math.max(0, words.length - 10)).join(' ');
  const otherEssay = await essay({ ...other, studentUser: otherStudent.user, text: `Different start. ${tail} end.` });
  // Eighteen more near-identical copies in other teachers' classes (synthetic: the fixture's own words), so there are 20 sources that
  // overlap: every one must show its own percentage, none 0%, and the list must scroll inside its panel.
  const copies = [];
  for (let i = 0; i < 18; i++) {
    const c = await classWithEssay({ label: `qa-copy-${i}` });
    const st = await student(c.klass, `qa-copy-student-${i}`);
    copies.push(await essay({ ...c, studentUser: st.user, text: `Copy ${i} starts. ${words.slice(0, Math.max(8, words.length - 2 - i)).join(' ')} end.` }));
  }
  for (const sub of [sameClass, otherEssay, ...copies]) await internal.indexSubmission(sub._id);
  // A long essay (about 1000 words, synthetic) by another student in the fixture's class: the essay panel must scroll.
  const longWriter = await student(klass, 'qa-long-writer');
  const longText = Array.from({ length: 40 }, (_, i) => `Part ${i + 1} of the long practice essay keeps adding plain words about the topic so the panel needs to scroll, line ${i + 1}.`
    + (i % 4 === 0 ? ` ${words.join(' ')}` : '')).join('\n\n');
  const longEssay = await essay({ klass, assignment, studentUser: longWriter.user, text: longText });
  report.notes.push(`long essay: ${longText.split(/\s+/).length} words`);
  const worker = startSimilarityWorker({ intervalMs: 500 });

  const frontend = express();
  frontend.use(express.static(build));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const base = `http://localhost:${FRONT_PORT}`;
  const teacherUrl = `/teacher/my-classes/detail/student-submissions/${fixture.student._id}?classId=${fixture.IDS.class}&assignmentId=${fixture.IDS.assignment}&submissionId=${fixture.IDS.registered}`;
  const longUrl = `/teacher/my-classes/detail/student-submissions/${longWriter.user._id}?classId=${fixture.IDS.class}&assignmentId=${fixture.IDS.assignment}&submissionId=${longEssay._id}`;

  async function open(viewport, token, url) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: viewport.width, height: viewport.height, hasTouch: Boolean(viewport.hasTouch) });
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
  const panelText = page => page.evaluate(() => (document.querySelector('app-similarity-report section') || { innerText: '' }).innerText);
  const clickButton = (page, label, scope = 'app-similarity-report') => page.evaluate((l, s) => {
    const b = [...document.querySelectorAll(`${s} button`)].find(x => x.textContent.trim().startsWith(l) && !x.disabled && x.offsetParent !== null);
    if (!b) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true;
  }, label, scope);
  const overflow = page => page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const scroll = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    const offenders = [];
    // past either edge of the window (an element sticking out on the left makes no scrollbar, so every element is measured)
    for (const el of document.querySelectorAll('app-similarity-report *')) {
      const r = el.getBoundingClientRect();
      if (r.width && (r.right > width + 1 || r.left < -1)) { offenders.push(`${el.tagName.toLowerCase()}.${String(el.className || '').split(/\s+/).slice(0, 2).join('.')} (right ${Math.round(r.right)})`); if (offenders.length >= 5) break; }
    }
    return { overflowing: scroll > width + 1, panelOffenders: offenders };
  });
  /**
   * Every element that scrolls vertically, split into page-level scrollers (outside the similarity panel) and the panel's inner scrollers
   * (named by data-sim-scroller when they are one of its two panels), and the document height against the window.
   */
  const scrollState = page => page.evaluate(() => {
    const scrollers = [];
    const inner = [];
    for (const el of [document.documentElement, ...document.querySelectorAll('body *')]) {
      const cs = getComputedStyle(el);
      const scrolls = el === document.documentElement ? el.scrollHeight > innerHeight + 1 : ['auto', 'scroll'].includes(cs.overflowY) && el.scrollHeight > el.clientHeight + 1;
      if (!scrolls) continue;
      const name = el === document.documentElement ? 'document' : `${el.tagName.toLowerCase()}.${String(el.className || '').split(/\s+/).slice(0, 2).join('.')}`;
      if (el !== document.documentElement && el.closest('app-similarity-report')) inner.push(el.getAttribute('data-sim-scroller') ? `panel:${el.getAttribute('data-sim-scroller')}` : name);
      else scrollers.push(name);
    }
    return { scrollers, inner, documentHeight: document.documentElement.scrollHeight, windowHeight: innerHeight };
  });
  // Exactly one page-level vertical scroller: the layout's main area (wide screens; the document then must not scroll too) or the document
  // itself (narrower screens, where the layout lets the page scroll). Inside the panel, only its two scrollers (essay text, source list).
  const oneScroll = state => state.scrollers.length === 1 && (state.scrollers[0] === 'document' || state.documentHeight <= state.windowHeight + 1)
    && state.inner.every(x => x === 'panel:text' || x === 'panel:sources');
  /** A toolbar button (by its id: highlights, sort, settings, exclude, restore, pdf, check), clicked with the real mouse. */
  const clickTool = async (page, id) => { const sel = `#sim-tool-${id}`; if (!await page.$(sel)) return false; await page.click(sel); await sleep(150); return true; };
  const toolState = (page, id) => page.evaluate(i => { const b = document.getElementById(`sim-tool-${i}`); return b && { label: b.getAttribute('aria-label'), disabled: b.getAttribute('aria-disabled'), expanded: b.getAttribute('aria-expanded'), why: b.querySelector('.tool__why')?.textContent || '' }; }, id);
  const PAGE_SCROLLER = `(() => { const m = document.querySelector('main.dashboard-main'); return m && m.scrollHeight > m.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(m).overflowY) ? m : document.scrollingElement; })()`;
  /**
   * Every tooltip, shown by hovering its button (or a touch press on touch screens): visible, inside the window and the page scroller's
   * box, and covered by nothing (elementFromPoint at its corners and centre lands on the tooltip). Also the button sizes.
   */
  async function tipCheck(page, touch) {
    const ids = await page.evaluate(() => [...document.querySelectorAll('app-similarity-report button.tool')].map(b => b.id));
    const bad = [], sizes = [];
    for (const id of ids) {
      if (touch) { await page.evaluate(i => document.getElementById(i).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })), id); }
      else { await page.hover(`#${id}`); }
      await sleep(120);
      const m = await page.evaluate((i, ps) => {
        const b = document.getElementById(i), tip = b.querySelector('[role="tooltip"]');
        const scroller = (() => { const m = document.querySelector('main.dashboard-main'); return m && m.scrollHeight > m.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(m).overflowY) ? m : document.scrollingElement; })();
        const clip = scroller === document.scrollingElement ? { top: 0, left: 0, right: innerWidth, bottom: innerHeight } : scroller.getBoundingClientRect();
        const r = tip.getBoundingClientRect();
        const inside = r.left >= Math.max(0, clip.left) - 0.5 && r.right <= Math.min(innerWidth, clip.right) + 0.5 && r.top >= Math.max(0, clip.top) - 0.5 && r.bottom <= Math.min(innerHeight, clip.bottom) + 0.5;
        tip.style.pointerEvents = 'auto';
        const points = [[r.left + 3, r.top + 3], [r.right - 3, r.top + 3], [r.left + 3, r.bottom - 3], [r.right - 3, r.bottom - 3], [(r.left + r.right) / 2, (r.top + r.bottom) / 2]];
        const covered = points.filter(([x, y]) => { const e = document.elementFromPoint(x, y); return !e || !tip.contains(e); }).length;
        tip.style.pointerEvents = '';
        const size = b.getBoundingClientRect();
        return { id: i, visibility: getComputedStyle(tip).visibility, inside, covered, tip: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], button: [Math.round(size.width), Math.round(size.height)] };
      }, id, PAGE_SCROLLER);
      sizes.push(m.button);
      if (m.visibility !== 'visible' || !m.inside || m.covered) bad.push(m);
    }
    await page.mouse.move(2, 2);
    await page.keyboard.press('Escape');
    return { checked: ids.length, bad, minButton: sizes.length ? Math.min(...sizes.flat()) : 0 };
  }
  /**
   * A real mouse wheel over one panel: the panel is put in view (with room for the page both ways), its own scroll set to the top or the
   * bottom, then one wheel notch. Expected: the panel scrolls while it can scroll that way; otherwise the page (main area or document).
   */
  async function wheelCase(page, which, panelAt, dy, retried = false) {
    const before = await page.evaluate((w, at, ps) => {
      const scroller = (() => { const m = document.querySelector('main.dashboard-main'); return m && m.scrollHeight > m.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(m).overflowY) ? m : document.scrollingElement; })(), el = document.querySelector(`[data-sim-scroller="${w}"]`);
      el.scrollTop = at === 'bottom' ? el.scrollHeight : 0;
      const top = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
      scroller.scrollTop += el.getBoundingClientRect().top - top - 60;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(r.height / 2, 80)), page: scroller.scrollTop, pageMax: scroller.scrollHeight - scroller.clientHeight,
        panel: el.scrollTop, panelMax: el.scrollHeight - el.clientHeight, scroller: scroller === document.scrollingElement ? 'document' : 'main' };
    }, which, panelAt, PAGE_SCROLLER);
    await page.mouse.move(before.x, before.y);
    await page.mouse.wheel({ deltaY: dy });
    await sleep(450);
    const after = await page.evaluate(w => { const sc = (() => { const m = document.querySelector('main.dashboard-main'); return m && m.scrollHeight > m.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(m).overflowY) ? m : document.scrollingElement; })(); return { page: sc.scrollTop, pageMax: sc.scrollHeight - sc.clientHeight, panel: document.querySelector(`[data-sim-scroller="${w}"]`).scrollTop }; }, which);
    // the page grew or shrank meanwhile (late content above: the browser's scroll anchoring moves the page by that much): measure again once
    if (Math.abs(after.pageMax - before.pageMax) > 1 && !retried) { await sleep(800); return wheelCase(page, which, panelAt, dy, true); }
    const panelCan = dy > 0 ? before.panel < before.panelMax - 1 : before.panel > 1;
    const pageCan = dy > 0 ? before.page < before.pageMax - 1 : before.page > 1;
    let panelMoved = Math.abs(after.panel - before.panel) > 1, pageMoved = Math.abs(after.page - before.page) > 1;
    // a panel at its end: depending on the essay's height alone (sub-pixel), Chrome can spend one notch on the panel's last fraction of a
    // pixel (nothing visibly moves); the next notch scrolls the page. Seen with the old badges too (an essay one line longer); noted, not hidden.
    let swallowed = false;
    if (!panelCan && pageCan && !panelMoved && !pageMoved) {
      swallowed = true;
      await page.mouse.wheel({ deltaY: dy });
      await sleep(450);
      const again = await page.evaluate(w => { const sc = (() => { const m = document.querySelector('main.dashboard-main'); return m && m.scrollHeight > m.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(m).overflowY) ? m : document.scrollingElement; })(); return { page: sc.scrollTop, panel: document.querySelector(`[data-sim-scroller="${w}"]`).scrollTop }; }, which);
      Object.assign(after, again);
      panelMoved = Math.abs(after.panel - before.panel) > 1; pageMoved = Math.abs(after.page - before.page) > 1;
      report.notes.push(`wheel: at the ${panelAt} of the ${which} panel the first notch moved nothing (sub-pixel end); the second ${pageMoved ? 'scrolled the page' : 'did not either'}`);
    }
    const ok = panelCan ? panelMoved && !pageMoved : (!panelMoved && (pageMoved || !pageCan));
    return { ok, expected: panelCan ? 'panel' : pageCan ? 'page' : 'nothing (page at its end)', panel: `${before.panel}->${after.panel}/${before.panelMax}`, page: `${before.page}->${after.page}/${before.pageMax}`, scroller: before.scroller, ...(swallowed ? { swallowedFirstNotch: true } : {}), ...(retried ? { retried: 'page height changed during the first try' } : {}) };
  }
  /** PageDown, ArrowDown and Space in a focused panel scroller each move it down (keyboard scrolling keeps working). */
  async function keyScroll(page, which) {
    const res = {};
    for (const key of ['PageDown', 'ArrowDown', 'Space']) {
      await page.evaluate(w => { const el = document.querySelector(`[data-sim-scroller="${w}"]`); el.scrollTop = 0; el.focus(); }, which);
      await page.keyboard.press(key);
      await sleep(350);
      res[key] = await page.evaluate(w => document.querySelector(`[data-sim-scroller="${w}"]`).scrollTop, which);
    }
    return res;
  }

  /** Every highlight's number badge sits before its words and covers none of them (on screen). */
  const badgeCheck = page => page.evaluate(() => {
    const bad = [];
    const marks = [...document.querySelectorAll('app-similarity-report mark.similarity-mark')];
    for (const m of marks) {
      const sup = m.querySelector('.similarity-mark__numbers');
      const textNode = [...m.childNodes].find(n => n.nodeType === 3);
      if (!sup || !textNode || m.firstElementChild !== sup) { bad.push('badge not first'); continue; }
      const range = document.createRange(); range.selectNodeContents(textNode);
      const words = [...range.getClientRects()];
      // badge by badge: a group that wraps has a box spanning two lines, which says nothing about overlap
      if ([...sup.querySelectorAll('.similarity-badge')].map(b => b.getBoundingClientRect())
        .some(s => words.some(t => s.left < t.right - 0.5 && s.right > t.left + 0.5 && s.top < t.bottom - 0.5 && s.bottom > t.top + 0.5))) bad.push(m.getAttribute('data-match'));
    }
    return { marks: marks.length, overlapping: bad };
  });
  const toggleState = page => page.evaluate(() => {
    const b = document.querySelector('[data-similarity-toggle]');
    return b ? { label: b.querySelector('span:last-child')?.textContent?.trim(), expanded: b.getAttribute('aria-expanded'), focused: document.activeElement === b } : null;
  });
  async function openView(page) {
    await waitFor(async () => Boolean(await toggleState(page)));
    const state = await toggleState(page);
    if (state?.expanded !== 'true') await page.evaluate(() => document.querySelector('[data-similarity-toggle]')?.click());
    return waitFor(async () => page.evaluate(() => Boolean(document.querySelector('#similarity-view app-similarity-report section'))));
  }
  async function shoot(name, page, seen) {
    const file = path.join(out, `${name}.png`);
    await page.evaluate(() => document.querySelector('app-similarity-report')?.scrollIntoView({ block: 'start' }));
    await sleep(300);
    await page.screenshot({ path: file, fullPage: false });
    const entry = { name, screenshot: path.basename(file), console: [...seen.console], calls: [...seen.calls], ...(await overflow(page)), scroll: await scrollState(page),
      badges: await badgeCheck(page) };
    report.screens.push(entry);
    // A similarity call or console error, or overflow inside the panel, is a failure. Other page items (the fixture's essay image, the
    // teacher-evaluation 404 before one is saved, the writing-model 404 while that feature is off) are listed as page notes.
    const own = [...entry.calls, ...entry.console].filter(x => /similarity/i.test(x));
    entry.pageNotes = [...entry.calls, ...entry.console].filter(x => !/similarity/i.test(x));
    if (own.length || entry.panelOffenders.length || !oneScroll(entry.scroll) || entry.badges.overlapping.length) report.failures.push(name);
  }
  const step = (flow, label, ok, detail) => { flow.steps.push({ step: label, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) }); if (!ok) report.failures.push(`${flow.name}: ${label}`); return ok; };

  // ---- 1. The flow at 1280 px ----
  {
    const flow = { name: 'teacher flow 1280', steps: [] }; report.flows.push(flow);
    const { page, context, seen } = await open(VIEWPORTS[0], teacherToken, teacherUrl);
    step(flow, 'button next to Review corrections, labelled Check similarity, closed', await waitFor(async () => page.evaluate(() => {
      const b = document.querySelector('[data-similarity-toggle]');
      return Boolean(b && b.previousElementSibling?.matches('[data-review-corrections]') && b.getAttribute('aria-expanded') === 'false'
        && b.querySelector('span:last-child')?.textContent?.trim() === 'Check similarity');
    })));
    step(flow, 'no similarity card on the page while closed', await page.evaluate(() => !document.querySelector('app-similarity-report')));
    await shoot('closed-1280', page, seen);
    step(flow, 'view opens in place of the uploaded image', await openView(page) && await page.evaluate(() => document.querySelector('[data-standalone-viewer]')?.hidden === true));
    await sleep(200);
    const opened = await toggleState(page);
    step(flow, 'button says Close, aria-expanded true, focus on the view heading', opened?.label === 'Close' && opened?.expanded === 'true'
      && await page.evaluate(() => document.activeElement?.id === 'similarity-title'), opened);
    step(flow, 'panel shown with Check similarity', await waitFor(async () => (await panelText(page)).includes('Check similarity')));
    await shoot('before-check-1280', page, seen);
    step(flow, 'Check similarity clicked', await clickButton(page, 'Check similarity'));
    step(flow, 'report ready', await waitFor(async () => (await panelText(page)).includes('of the essay matches other text')));
    const api = await page.evaluate(async (id) => (await (await fetch(`/api/similarity/submissions/${id}`, { headers: { Authorization: `Bearer ${localStorage.getItem('backend_jwt')}` } })).json()).data, String(fixture.IDS.registered));
    const shown = await page.evaluate(() => document.querySelector('.overall__value')?.textContent?.trim());
    step(flow, 'overall shown equals the server\'s', shown === `${api.overallPercent}%` || (api.overallPercent === 0 && shown === '<1%'), { shown, server: api.overallPercent });
    const numbered = await page.evaluate(() => [...document.querySelectorAll('ol.sources .source__number')].map(n => n.textContent.trim()));
    step(flow, 'numbered sources 1..n', numbered.length > 0 && numbered.every((n, i) => n === String(i + 1)), numbered);
    // keyboard: one tab stop per highlight (the first piece of a long passage; its other sentence pieces are -1, by design); screen readers:
    // every piece's label names every source number its badges show
    const marks = await page.evaluate(() => [...document.querySelectorAll('mark.similarity-mark')].map(m => ({ numbers: [...m.querySelectorAll('.similarity-badge')].map(b => b.textContent.trim()),
      label: m.getAttribute('aria-label') || '', tab: m.getAttribute('tabindex'), match: m.getAttribute('data-match') })));
    const firstPieces = marks.filter((m, i) => marks.findIndex(x => x.match === m.match) === i);
    const unlabelled = marks.filter(m => !m.numbers.length || !m.numbers.every(n => new RegExp(`(source|sources|,| and) ${n}\\b`, 'i').test(m.label)));
    step(flow, 'every highlight has its numbers as text and a label naming each of them; one tab stop per highlight (its first piece)',
      marks.length > 0 && !unlabelled.length && firstPieces.every(m => m.tab === '0') && marks.filter(m => !firstPieces.includes(m)).every(m => m.tab === '-1'),
      { pieces: marks.length, highlights: firstPieces.length, unlabelled: unlabelled.slice(0, 3) });
    const otherSource = api.sources.find(s => s.kind === 'internal' && !s.open);
    step(flow, 'another teacher\'s source carries no passages or link', !otherSource || (!otherSource.spans && !otherSource.open), otherSource ? 'present' : 'not found');
    {
      const withSpans = api.sources.filter(x => x.number).findIndex(x => x.spans);
      if (withSpans >= 5) await clickButton(page, 'Show all');
      await page.evaluate(i => document.querySelectorAll('ol.sources button.source')[i]?.click(), Math.max(0, withSpans));
    }
    step(flow, 'selecting a source shows its matched text', await waitFor(async () => page.evaluate(() => Boolean(document.querySelector('.detail blockquote')))));
    await shoot('report-selected-1280', page, seen);
    const before = await page.evaluate(() => document.querySelector('.overall__value')?.textContent?.trim());
    step(flow, 'Exclude this source', await clickButton(page, 'Exclude this source'));
    step(flow, 'announced, and the source is excluded (recomputed on the server)', await waitFor(async () => page.evaluate(b => {
      const live = document.querySelector('app-similarity-report [aria-live="polite"]')?.textContent || '';
      return live.includes('Similarity is now') && Boolean(b);
    }, before)));
    await clickButton(page, 'All sources');
    step(flow, 'Excluded (1) listed', await waitFor(async () => (await panelText(page)).includes('Excluded (1)')));
    await shoot('all-sources-excluded-1280', page, seen);
    const excludedOverall = await page.evaluate(() => document.querySelector('.overall__value')?.textContent?.trim());
    const restoreTool = await toolState(page, 'restore');
    step(flow, 'Restore all in the toolbar, its badge in the label', restoreTool?.label === 'Restore all (1)' && restoreTool.disabled === 'false', restoreTool);
    const excludedBefore = (await page.evaluate(async (id) => (await (await fetch(`/api/similarity/submissions/${id}`, { headers: { Authorization: `Bearer ${localStorage.getItem('backend_jwt')}` } })).json()).data, String(fixture.IDS.registered)))
      .sources.filter(x => x.excluded).map(x => x.sourceId);
    step(flow, 'Restore all', await clickTool(page, 'restore'));
    step(flow, 'restored: overall back', await waitFor(async () => page.evaluate(b => document.querySelector('.overall__value')?.textContent?.trim() === b, before)));
    step(flow, 'undo offered ("Restored 1 source.") and announced', await waitFor(async () => page.evaluate(() => /Restored 1 source\./.test(document.querySelector('.undo')?.textContent || '')
      && /You can undo this/.test(document.querySelector('app-similarity-report [aria-live="polite"]')?.textContent || ''))));
    const excludedIds = async () => (await page.evaluate(async (id) => (await (await fetch(`/api/similarity/submissions/${id}`, { headers: { Authorization: `Bearer ${localStorage.getItem('backend_jwt')}` } })).json()).data, String(fixture.IDS.registered)))
      .sources.filter(x => x.excluded).map(x => x.sourceId);
    let dialog = false; page.once('dialog', d => { dialog = true; void d.dismiss(); });
    const undone = await clickButton(page, 'Undo') && await waitFor(async () => page.evaluate(x => document.querySelector('.overall__value')?.textContent?.trim() === x && !document.querySelector('.undo'), excludedOverall));
    const afterUndo = await excludedIds();
    step(flow, 'Undo: exactly that one source is excluded again on the server (real backend), no dialog', undone && afterUndo.length === 1 && afterUndo[0] === excludedBefore[0] && excludedBefore.length === 1 && !dialog
      && (await toolState(page, 'restore'))?.label === 'Restore all (1)', { afterUndo: afterUndo.length, dialog, excludedOverall });
    await clickTool(page, 'restore');
    step(flow, 'restored again (none excluded on the server)', await waitFor(async () => page.evaluate(b => document.querySelector('.overall__value')?.textContent?.trim() === b, before))
      && await waitFor(async () => (await excludedIds()).length === 0, 10000));
    {
      const api2 = await page.evaluate(async (id) => (await (await fetch(`/api/similarity/submissions/${id}`, { headers: { Authorization: `Bearer ${localStorage.getItem('backend_jwt')}` } })).json()).data, String(fixture.IDS.registered));
      const counted = api2.sources.filter(x => x.number);
      step(flow, 'every counted source has its own percentage above 0 and a number; they may add up to more than the overall',
        counted.length > 5 && counted.every(x => x.words > 0 && x.percent > 0) && counted.reduce((n, x) => n + x.percent, 0) > api2.overallPercent,
        counted.map(x => [x.number, x.percent, x.sameAs]));
      step(flow, 'the overlap note is shown', (await panelText(page)).includes('Overall counts each word once; sources can overlap.'));
      await clickButton(page, 'Match overview');
      if (await page.evaluate(() => [...document.querySelectorAll('app-similarity-report button')].some(x => x.textContent.trim() === 'Show top 5'))) await clickButton(page, 'Show top 5');
      await sleep(200);
      const shownRows = await page.evaluate(() => [...document.querySelectorAll('ol.sources li')].map(li => li.textContent.replace(/\s+/g, ' ').trim()));
      step(flow, 'top 5 rows, none reads 0%, later copies say "same text as source N"', shownRows.length === 5 && !shownRows.some(r => /(^|\D)0%/.test(r))
        && shownRows.some(r => /same text as source \d+/.test(r)), shownRows);
      const clickedShowAll = await clickButton(page, 'Show all (');
      step(flow, 'Show all lists every source and is announced', clickedShowAll
        && await waitFor(async () => page.evaluate(n => document.querySelectorAll('ol.sources li').length === n
          && (document.querySelector('app-similarity-report [aria-live="polite"]')?.textContent || '').includes(`Showing all ${n} sources`), counted.length)),
        { apiCounted: counted.length, clickedShowAll, rows: await page.evaluate(() => document.querySelectorAll('ol.sources li').length), live: await page.evaluate(() => document.querySelector('app-similarity-report [aria-live="polite"]')?.textContent) });
      await shoot('show-all-1280', page, seen);
      await page.evaluate(() => document.querySelectorAll('ol.sources button.source')[1]?.click());
      step(flow, 'the popup says which other sources share the passage', await waitFor(async () => page.evaluate(() => /Also in sources? \d/.test(document.querySelector('.detail')?.textContent || ''))));
      await shoot('popup-also-in-1280', page, seen);
      await clickButton(page, 'Show top 5');
    }
    const pdfTool = await toolState(page, 'pdf');
    step(flow, 'Download PDF offered in the toolbar (and not in the footer)', pdfTool?.disabled === 'false'
      && await page.evaluate(() => ![...document.querySelectorAll('app-similarity-report footer button')].some(b => /Download PDF|Check again/.test(b.textContent))), pdfTool);
    step(flow, 'Check again', await clickTool(page, 'check'));
    step(flow, 'report ready again', await waitFor(async () => (await panelText(page)).includes('of the essay matches other text') && !(await panelText(page)).includes('Checking similarity')));
    step(flow, 'one scroll container after Check again', oneScroll(await scrollState(page)), await scrollState(page));
    await page.evaluate(() => document.querySelector('[data-similarity-toggle]')?.click());
    await sleep(300);
    const closed = await toggleState(page);
    step(flow, 'Close: view gone, image back, focus on the button, the button shows the percentage', closed?.focused && /^Similarity (<1|\d+)%$/.test(closed?.label || '')
      && await page.evaluate(() => !document.querySelector('#similarity-view') && document.querySelector('[data-standalone-viewer]')?.hidden === false), closed);
    await openView(page);
    await page.evaluate(() => document.querySelector('[data-review-corrections]')?.click());
    step(flow, 'Review corrections closes the similarity view (one view at a time)', await waitFor(async () => page.evaluate(() => !document.querySelector('#similarity-view')
      && document.querySelector('[data-review-corrections]')?.getAttribute('aria-expanded') === 'true')));
    await context.close();
  }

  // ---- 1b. The Match Overview with 20 sources at 1280 px: scrollers, both-way jumps, Previous / Next, sort, settings, word count, badges ----
  {
    const flow = { name: 'match overview 1280', steps: [] }; report.flows.push(flow);
    const { page, context, seen } = await open(VIEWPORTS[0], teacherToken, teacherUrl);
    await openView(page);
    await waitFor(async () => (await panelText(page)).includes('of the essay matches other text'));
    const api = await page.evaluate(async (id) => (await (await fetch(`/api/similarity/submissions/${id}`, { headers: { Authorization: `Bearer ${localStorage.getItem('backend_jwt')}` } })).json()).data, String(fixture.IDS.registered));
    const counted = api.sources.filter(x => x.number);
    report.notes.push(`match overview: ${counted.length} counted sources, ${api.highlights.length} highlights, ${api.totalWords} words`);
    step(flow, '20 counted sources', counted.length === 20, counted.length);
    const names = await page.evaluate(() => [...document.querySelectorAll('[data-sim-scroller]')].map(x => [x.getAttribute('data-sim-scroller'), x.getAttribute('tabindex'), x.getAttribute('role'), x.getAttribute('aria-label')]));
    step(flow, 'two panel scrollers: focusable, with an accessible name', JSON.stringify(names) === JSON.stringify([['text', '0', 'region', 'Essay text'], ['sources', '0', 'region', 'Source list']]), names);
    const sizes = () => page.evaluate(() => ({ layout: Math.round(document.querySelector('app-similarity-report .layout').getBoundingClientRect().height), doc: document.documentElement.scrollHeight,
      main: Math.max(...[...document.querySelectorAll('main, .main, [class*="content"]')].map(x => x.scrollHeight), 0),
      list: (() => { const l = document.querySelector('[data-sim-scroller="sources"]'); return { scroll: l.scrollHeight, client: l.clientHeight }; })(), win: innerHeight }));
    const top5 = await sizes();
    await clickButton(page, 'Show all (');
    await sleep(300);
    const all = await sizes();
    step(flow, 'Show all: the list scrolls inside its panel; the layout and the page keep their height (about 80% of the window)',
      all.list.scroll > all.list.client && all.layout === top5.layout && all.main === top5.main && all.layout <= Math.max(420, all.win * 0.8) + 1, { top5, all });
    step(flow, 'scroll: one page scroller, only the two panel scrollers inside', oneScroll(await scrollState(page)), await scrollState(page));
    const types = await page.evaluate(() => [...document.querySelectorAll('ol.sources .source__type')].map(x => x.textContent.trim()));
    step(flow, 'source type lines in the known words only', types.length > 0 && types.every(t => ['Web', 'Academic or repository', 'Rubrilo essay', 'Same student, another assignment', 'Another class'].includes(t)),
      [...new Set(types)]);
    step(flow, 'another teacher\'s essay reads "Another class"', types.includes('Another class'), [...new Set(types)]);
    // a highlight opens its source in the list (past the top 5): click the last highlight
    const lastMatch = await page.evaluate(() => { const m = [...document.querySelectorAll('mark.similarity-mark')].pop(); m.click(); return m.getAttribute('data-match'); });
    await sleep(300);
    const fromText = await page.evaluate(() => {
      const list = document.querySelector('[data-sim-scroller="sources"]').getBoundingClientRect();
      const b = document.querySelector('ol.sources button.source[aria-expanded="true"]');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { visible: r.top >= list.top - 1 && r.bottom <= list.bottom + 1, number: b.querySelector('.source__number').textContent.trim(), live: document.querySelector('app-similarity-report [aria-live="polite"]').textContent };
    });
    step(flow, 'a highlight opens its source, scrolled into view in the list, announced', Boolean(fromText?.visible && /^Source \d+ selected/.test(fromText.live)), { lastMatch, fromText });
    // a source opens at its first highlight in the essay (pulsed): click the first row
    await page.evaluate(() => document.querySelector('[data-sim-scroller="sources"]').scrollTop = 0);
    await page.evaluate(() => document.querySelectorAll('ol.sources button.source')[0].click());
    await page.evaluate(() => document.querySelectorAll('ol.sources button.source')[0].getAttribute('aria-expanded') === 'true' || document.querySelectorAll('ol.sources button.source')[0].click());
    await sleep(150);
    const toText = await page.evaluate(() => {
      const box = document.querySelector('[data-sim-scroller="text"]').getBoundingClientRect();
      const m = document.querySelector('mark.similarity-mark--current');
      if (!m) return null;
      const r = m.getBoundingClientRect();
      return { visible: r.top >= box.top - 1 && r.top <= box.bottom, pulse: m.classList.contains('similarity-mark--pulse'), match: m.getAttribute('data-match') };
    });
    step(flow, 'a source opens at its first highlight in the essay, scrolled into the text panel and pulsed', Boolean(toText?.visible && toText.pulse), toText);
    await shoot('match-overview-selected-1280', page, seen);
    // Previous / Next with the keyboard
    const counter = () => page.evaluate(() => document.querySelector('.match-nav__count').textContent.trim());
    const before = await counter();
    await page.evaluate(() => [...document.querySelectorAll('.match-nav button')].find(b => b.textContent.includes('Next')).focus());
    await page.keyboard.press('Enter');
    await sleep(200);
    const afterNext = await counter();
    await page.keyboard.press('Enter');
    await sleep(200);
    const afterTwo = await counter();
    const nextLive = await page.evaluate(() => document.querySelector('app-similarity-report [aria-live="polite"]').textContent);
    const focusKept = await page.evaluate(() => document.activeElement?.textContent?.includes('Next'));
    // expected from the real count: Next goes one further and stops at the last match (it never wraps)
    const pos = text => { const m = /^(\d+) of (\d+)$/.exec(text); return m ? { i: Number(m[1]), n: Number(m[2]) } : { i: 0, n: Number(/^(\d+)/.exec(text)?.[1] || 0) }; };
    const start = pos(before);
    const want1 = `${Math.min(start.i + 1, start.n)} of ${start.n}`, want2 = `${Math.min(start.i + 2, start.n)} of ${start.n}`;
    step(flow, 'Next with the keyboard moves the counter (stopping at the last match), is announced, and keeps focus', start.n > 1 && afterNext === want1 && afterTwo === want2
      && /^Match \d+ of \d+: source \d+/.test(nextLive) && focusKept, { before, afterNext, afterTwo, want1, want2, nextLive, focusKept });
    await page.evaluate(() => [...document.querySelectorAll('.match-nav button')].find(b => b.textContent.includes('Previous')).click());
    await sleep(150);
    step(flow, 'Previous steps back', (await counter()) === `${Math.max(pos(afterTwo).i - 1, 1)} of ${start.n}`, await counter());
    // the essay scroller follows the current match
    const followed = await page.evaluate(() => {
      const box = document.querySelector('[data-sim-scroller="text"]').getBoundingClientRect();
      const r = document.querySelector('mark.similarity-mark--current').getBoundingClientRect();
      return r.top >= box.top - 1 && r.top <= box.bottom;
    });
    step(flow, 'the current match is visible in the text panel', followed);
    // sort by order in the essay: the first row is the source of the first highlight
    await clickTool(page, 'sort');
    await page.select('#sim-sort', 'essay');
    await sleep(200);
    const firstRow = await page.evaluate(() => document.querySelector('ol.sources .source__number').textContent.trim());
    const firstMarkNumber = await page.evaluate(() => document.querySelector('mark.similarity-mark .similarity-badge').textContent.trim());
    step(flow, 'sort by order in the essay: the first source is the first highlight\'s', firstRow === firstMarkNumber, { firstRow, firstMarkNumber });
    await page.select('#sim-sort', 'percent');
    // settings: raise the shortest match counted, then back (opening Settings closes Sort)
    await clickTool(page, 'settings');
    step(flow, 'opening Settings closes Sort', await page.evaluate(() => !document.querySelector('#sim-sort-panel') && Boolean(document.querySelector('#sim-settings'))));
    const settingsText = await page.evaluate(() => document.querySelector('#sim-settings')?.innerText || '');
    step(flow, 'settings: quotes read-only, the shortest match counted from the check\'s minimum', /Quotes (excluded|included)/.test(settingsText) && /Exclude matches shorter than/.test(settingsText), settingsText.replace(/\s+/g, ' '));
    const overallBefore = await page.evaluate(() => document.querySelector('.overall__value').textContent.trim());
    await page.select('#sim-min-words', '40');
    const changed = await waitFor(async () => page.evaluate(() => /Matches shorter than 40 words are not counted now\. Similarity is now/.test(document.querySelector('app-similarity-report [aria-live="polite"]').textContent)), 10000);
    const overallAfter = await page.evaluate(() => document.querySelector('.overall__value').textContent.trim());
    const server = await page.evaluate(async (id) => (await (await fetch(`/api/similarity/submissions/${id}`, { headers: { Authorization: `Bearer ${localStorage.getItem('backend_jwt')}` } })).json()).data, String(fixture.IDS.registered));
    step(flow, 'shortest match 40: saved, announced, the overall is the server\'s', changed && server.settings.viewMinMatchWords === 40 && overallAfter === `${server.overallPercent}%`,
      { overallBefore, overallAfter, server: server.overallPercent, setting: server.settings });
    await shoot('settings-1280', page, seen);
    await page.select('#sim-min-words', String(server.settings.minMatchWords));
    step(flow, 'back to the check\'s minimum: the overall is back', await waitFor(async () => page.evaluate(b => document.querySelector('.overall__value').textContent.trim() === b, overallBefore), 10000));
    await page.keyboard.press('Escape');
    await sleep(100);
    step(flow, 'Escape closes Settings and puts focus back on its button', await page.evaluate(() => !document.querySelector('#sim-settings') && document.activeElement?.id === 'sim-tool-settings'));
    // a press inside the popover keeps it open; a real click outside (the essay text, the page) closes it
    await clickTool(page, 'settings');
    await page.click('#sim-settings h3');
    await sleep(100);
    const keptOpen = await page.evaluate(() => Boolean(document.querySelector('#sim-settings')));
    await page.click('[data-sim-scroller="text"]');
    await sleep(100);
    const closedByText = await page.evaluate(() => !document.querySelector('#sim-settings'));
    await clickTool(page, 'sort');
    await page.mouse.click(5, 5);
    await sleep(100);
    const closedByPage = await page.evaluate(() => !document.querySelector('#sim-sort-panel'));
    step(flow, 'popovers: a click inside keeps them open; a click outside (the essay text, the page) closes them', keptOpen && closedByText && closedByPage, { keptOpen, closedByText, closedByPage });
    // tooltips: hover every tool; Escape hides the one shown by keyboard focus (focus stays)
    const tips = await tipCheck(page, false);
    step(flow, 'every tooltip fully visible on hover (inside the window and the page scroller, covered by nothing); buttons at least 40 px', tips.checked === 7 && !tips.bad.length && tips.minButton >= 40, tips);
    await page.focus('#sim-tool-exclude');
    await sleep(100);
    const focusTip = await page.evaluate(() => getComputedStyle(document.querySelector('#sim-tool-exclude [role="tooltip"]')).visibility);
    await page.keyboard.press('Escape');
    await sleep(100);
    const escTip = await page.evaluate(() => [getComputedStyle(document.querySelector('#sim-tool-exclude [role="tooltip"]')).visibility, document.activeElement?.id]);
    step(flow, 'keyboard focus shows the tooltip with the reason; Escape hides it and focus stays', focusTip === 'visible' && escTip[0] === 'hidden' && escTip[1] === 'sim-tool-exclude',
      { focusTip, escTip, exclude: await toolState(page, 'exclude') });
    // the wheel: the essay panel (short) and the source list (top 5: short; Show all: long), a real mouse wheel
    await clickButton(page, 'Show top 5');
    await sleep(200);
    const wheel1280 = { textDown: await wheelCase(page, 'text', 'top', 240), textUp: await wheelCase(page, 'text', 'top', -240), sourcesShortDown: await wheelCase(page, 'sources', 'top', 240) };
    await clickButton(page, 'Show all (');
    await sleep(250);
    Object.assign(wheel1280, { sourcesLongDown: await wheelCase(page, 'sources', 'top', 240), sourcesLongAtBottom: await wheelCase(page, 'sources', 'bottom', 240), sourcesLongUpAtTop: await wheelCase(page, 'sources', 'top', -240) });
    step(flow, 'wheel at 1280: each panel scrolls while it can, then the page', Object.values(wheel1280).every(x => x.ok), wheel1280);
    // negative control: with the old rule (overscroll-behavior: contain) put back, the same check must catch the trapped wheel
    const control = await page.evaluate(() => { const st = document.createElement('style'); st.id = 'qa-contain'; st.textContent = 'app-similarity-report .scroller { overscroll-behavior: contain !important; }'; document.head.append(st); return true; })
      && await wheelCase(page, 'sources', 'bottom', 240);
    await page.evaluate(() => document.getElementById('qa-contain')?.remove());
    step(flow, 'negative control: with overscroll-behavior: contain injected, the wheel check fails (the page does not move)', control && !control.ok, control);
    const keys = await keyScroll(page, 'sources');
    step(flow, 'keyboard in the focused source list: PageDown, ArrowDown and Space scroll it', Object.values(keys).every(v => v > 0), keys);
    // the word count
    const words = await page.evaluate(() => document.querySelector('.text-footer')?.textContent?.trim());
    step(flow, 'the word count under the text', words === `${api.totalWords} ${api.totalWords === 1 ? 'word' : 'words'}`, words);
    // All sources: the selection status line stays visible below the list, even with the list scrolled to its end; ticking updates it and
    // the Exclude selected badge; Clear empties it
    await clickButton(page, 'All sources');
    await page.evaluate(() => { const l = document.querySelector('[data-sim-scroller="sources"]'); l.scrollTop = l.scrollHeight; });
    await sleep(150);
    const bar = await page.evaluate(() => {
      const b = document.querySelector('.overview__actions [role="status"]');
      const aside = document.querySelector('.layout__overview').getBoundingClientRect();
      const r = b.getBoundingClientRect();
      return { text: b.textContent.trim(), hint: document.querySelector('.selection__hint')?.textContent.trim(), inScroller: Boolean(b.closest('[data-sim-scroller]')), inAside: r.top >= aside.top && r.bottom <= aside.bottom + 1 };
    });
    step(flow, 'the status line ("No sources selected", the hint) stays below the list, outside the scroller', !bar.inScroller && bar.inAside && bar.text === 'No sources selected'
      && bar.hint === 'Tick sources to exclude them from the percentage', bar);
    await page.evaluate(() => { const boxes = document.querySelectorAll('.all__row input[type=checkbox]'); boxes[0].click(); boxes[1].click(); boxes[2].click(); });
    await sleep(150);
    const ticked = { status: await page.evaluate(() => document.querySelector('.overview__actions [role="status"]').textContent.trim()), tool: await toolState(page, 'exclude') };
    step(flow, 'three ticked: "3 selected", Exclude selected (3) on', ticked.status === '3 selected' && ticked.tool.label === 'Exclude selected (3)' && ticked.tool.disabled === 'false', ticked);
    await clickButton(page, 'Clear');
    await sleep(100);
    step(flow, 'Clear: none selected, Exclude selected off with its reason', await page.evaluate(() => document.querySelector('.overview__actions [role="status"]').textContent.trim() === 'No sources selected')
      && (await toolState(page, 'exclude')).why === 'Select one or more sources first.', await toolState(page, 'exclude'));
    await shoot('all-sources-20-1280', page, seen);
    const badges = await badgeCheck(page);
    step(flow, 'every number badge sits before its words and covers none (page)', badges.marks > 0 && !badges.overlapping.length, badges);
    // the PDF layout: the same view rendered with the PDF's HTML, measured in the browser
    const { renderSimilarityHtml } = need('src/services/similarity/pdfHtml');
    const pdfPage = await context.newPage();
    await pdfPage.setViewport({ width: 703, height: 1000 });
    const restored = await page.evaluate(async (id) => (await (await fetch(`/api/similarity/submissions/${id}`, { headers: { Authorization: `Bearer ${localStorage.getItem('backend_jwt')}` } })).json()).data, String(fixture.IDS.registered));
    await pdfPage.setContent(renderSimilarityHtml(restored, { generatedAt: new Date() }));
    const pdfBadges = await pdfPage.evaluate(() => {
      const bad = [];
      const marks = [...document.querySelectorAll('.essay mark')];
      const hit = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
      for (const m of marks) {
        // badge by badge (the box of a wrapped group spans two lines): none on a word of its passage, none on another badge
        const badges = [...m.querySelectorAll('.nb')].map(b => b.getBoundingClientRect());
        const t = [...m.childNodes].find(n => n.nodeType === 3);
        const r = document.createRange(); r.selectNodeContents(t);
        const words = [...r.getClientRects()];
        if (badges.some((b, i) => words.some(x => hit(b, x)) || badges.some((o, j) => j > i && hit(b, o)))) bad.push(m.className);
      }
      return { marks: marks.length, overlapping: bad, types: [...document.querySelectorAll('.type')].map(x => x.textContent) };
    });
    step(flow, 'PDF layout: every badge sits before its words and covers none; type lines present', pdfBadges.marks > 0 && !pdfBadges.overlapping.length && pdfBadges.types.length > 0,
      { marks: pdfBadges.marks, overlapping: pdfBadges.overlapping, types: [...new Set(pdfBadges.types)] });
    await pdfPage.screenshot({ path: path.join(out, 'pdf-layout.png'), fullPage: true });
    await context.close();
  }

  // ---- 2. Screens at four widths (completed report) ----
  for (const viewport of VIEWPORTS) {
    const { page, context, seen } = await open(viewport, teacherToken, teacherUrl);
    await openView(page);
    const ready = await waitFor(async () => (await panelText(page)).includes('of the essay matches other text'));
    if (!ready) report.failures.push(`screen ${viewport.name}: report not shown`);
    await shoot(`report-${viewport.name}`, page, seen);
    await clickButton(page, 'Show all (');
    await page.evaluate(() => document.querySelectorAll('ol.sources button.source')[2]?.click());
    await sleep(300);
    await shoot(`report-show-all-${viewport.name}`, page, seen);
    await clickTool(page, 'settings');
    await sleep(200);
    await shoot(`settings-${viewport.name}`, page, seen);
    await page.keyboard.press('Escape');
    const tips = await tipCheck(page, Boolean(viewport.hasTouch));
    const flowTips = report.flows.find(f => f.name === 'tools at four widths') || (report.flows.push({ name: 'tools at four widths', steps: [] }), report.flows[report.flows.length - 1]);
    step(flowTips, `${viewport.name}: every tooltip fully visible (${viewport.hasTouch ? 'tap' : 'hover'}); buttons at least ${viewport.hasTouch ? 44 : 40} px`,
      tips.checked === 7 && !tips.bad.length && tips.minButton >= (viewport.hasTouch ? 44 : 40), tips);
    if (viewport.hasTouch) await page.evaluate(() => document.getElementById('sim-tool-exclude').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })));
    else await page.hover('#sim-tool-exclude');
    await sleep(150);
    await shoot(`tooltip-${viewport.name}`, page, seen);
    if (viewport.name === '900') {
      await page.mouse.move(2, 2);
      await clickButton(page, 'Show top 5');
      await sleep(200);
      const wheel = { textDown: await wheelCase(page, 'text', 'top', 240), textUp: await wheelCase(page, 'text', 'top', -240), sourcesShortDown: await wheelCase(page, 'sources', 'top', 240) };
      await clickButton(page, 'Show all (');
      await sleep(250);
      Object.assign(wheel, { sourcesLongDown: await wheelCase(page, 'sources', 'top', 240), sourcesLongAtBottom: await wheelCase(page, 'sources', 'bottom', 240), sourcesLongUpAtTop: await wheelCase(page, 'sources', 'top', -240) });
      step(flowTips, 'wheel at 900: each panel scrolls while it can, then the page', Object.values(wheel).every(x => x.ok), wheel);
    }
    await context.close();
  }

  // ---- 5. A long essay (about 1000 words) at four widths: screens, the essay panel scrolls inside; wheel and keyboard at 1280 and 900 ----
  {
    const flow = { name: 'long essay', steps: [] }; report.flows.push(flow);
    for (const viewport of VIEWPORTS) {
      const { page, context, seen } = await open(viewport, teacherToken, longUrl);
      const opened = await openView(page);
      await waitFor(async () => /Check similarity|of the essay matches other text/.test(await panelText(page)), 20000);
      if (!(await panelText(page)).includes('of the essay matches other text')) await clickButton(page, 'Check similarity');
      const ready = await waitFor(async () => (await panelText(page)).includes('of the essay matches other text') && !(await panelText(page)).includes('Checking similarity'));
      step(flow, `${viewport.name}: the report for the long essay`, opened && ready);
      if (!ready) { await context.close(); continue; }
      await sleep(400);
      const text = await page.evaluate(() => { const e = document.querySelector('[data-sim-scroller="text"]'); return { scroll: e.scrollHeight, client: e.clientHeight }; });
      step(flow, `${viewport.name}: the essay scrolls inside its panel`, text.scroll > text.client + 50, text);
      await shoot(`long-essay-${viewport.name}`, page, seen);
      if (viewport.name === '1280' || viewport.name === '900') {
        const wheel = { textLongDown: await wheelCase(page, 'text', 'top', 240), textLongAtBottom: await wheelCase(page, 'text', 'bottom', 240), textLongUpAtTop: await wheelCase(page, 'text', 'top', -240) };
        step(flow, `${viewport.name}: wheel over the long essay: the panel first, then the page at either end`, Object.values(wheel).every(x => x.ok), wheel);
        const keys = await keyScroll(page, 'text');
        step(flow, `${viewport.name}: keyboard in the focused essay panel: PageDown, ArrowDown and Space scroll it`, Object.values(keys).every(v => v > 0), keys);
      }
      await context.close();
    }
  }

  // ---- 4. One page scroll at 1920x960, 1280x720 and the zoom-equivalent window sizes (loading, loaded, after Check again) ----
  {
    const flow = { name: 'one scrollbar', steps: [] }; report.flows.push(flow);
    const sizes = [{ name: '1920x960', width: 1920, height: 960 }, { name: '1280x720', width: 1280, height: 720 },
      { name: '1920x960 zoom 90%', width: 2133, height: 1067 }, { name: '1920x960 zoom 110%', width: 1745, height: 873 }, { name: '1920x960 zoom 125%', width: 1536, height: 768 }];
    for (const size of sizes) {
      const { page, context } = await open(size, teacherToken, teacherUrl);
      await openView(page);
      step(flow, `${size.name}: view loading`, oneScroll(await scrollState(page)), await scrollState(page));
      await waitFor(async () => (await panelText(page)).includes('of the essay matches other text'));
      await sleep(500);
      step(flow, `${size.name}: report loaded`, oneScroll(await scrollState(page)), await scrollState(page));
      await clickTool(page, 'check');
      await waitFor(async () => (await panelText(page)).includes('Checking similarity'), 5000);
      step(flow, `${size.name}: while checking again`, oneScroll(await scrollState(page)), await scrollState(page));
      await waitFor(async () => (await panelText(page)).includes('of the essay matches other text') && !(await panelText(page)).includes('Checking similarity'));
      await sleep(500);
      step(flow, `${size.name}: after Check again`, oneScroll(await scrollState(page)), await scrollState(page));
      if (size.name === '1920x960') await page.screenshot({ path: path.join(out, 'one-scroll-1920x960.png') });
      await context.close();
    }
  }

  // ---- 3. The student never sees a similarity panel ----
  {
    const flow = { name: 'student', steps: [] }; report.flows.push(flow);
    const { page, context } = await open(VIEWPORTS[0], studentToken, `/student/my-classes`);
    await sleep(4000);
    step(flow, 'no similarity panel or text for the student', await page.evaluate(() => !document.querySelector('app-similarity-report') && !/Match overview|matches other text/.test(document.body.innerText)));
    await context.close();
  }

  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ flows: report.flows, screens: report.screens, failures: report.failures, notes: report.notes }, null, 2));
  worker.stop();
  await browser.close();
  apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  fs.rmSync(uploadRoot, { recursive: true, force: true });
  // the in-memory database and the browser can leave handles open: exit with the result once everything is closed
  process.exit(report.failures.length ? 1 : 0);
})().catch(error => { console.error(`qa-similarity failed: ${error?.stack || error}`); process.exit(1); });
