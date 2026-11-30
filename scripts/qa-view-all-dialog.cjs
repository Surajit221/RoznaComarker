'use strict';
// The "View All Submission" dialog (app-dialog-view-submissions) on the essay, speaking and class pages, with the same data on two builds.
//   node scripts/qa-view-all-dialog.cjs capture <buildDir> <outDir>   the dialog and every box in its rows, at 320, 360, 389, 390, 900 and 1280 px
//   node scripts/qa-view-all-dialog.cjs compare <dirA> <dirB>         390, 900 and 1280: identical pixels and boxes; narrower than 390: no word
//                                                                     of a name split over two lines, and nothing wider than the dialog, in B
// Real backend in-process, in-memory database, synthetic people; any non-local connection throws.
const fs = require('fs');
const path = require('path');
const BACKEND = path.resolve(__dirname, '../../backend');
const need = name => require(path.join(BACKEND, name));
const [mode, first, second] = process.argv.slice(2);
const WIDTHS = [320, 360, 389, 390, 900, 1280], UNCHANGED = [390, 900, 1280], PAGES = ['essay', 'speaking', 'class-essay', 'class-speaking'];
const NAMES = ['Maximilian Featherstone', 'Ana Lima', 'Sam Lee'];
setTimeout(() => { console.error('qa-view-all-dialog: watchdog (15 min), stopping'); process.exit(2); }, 15 * 60 * 1000).unref();

async function compare(dirA, dirB) {
  const sharp = need('node_modules/sharp');
  const read = dir => JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8'));
  const [a, b] = [read(dirA), read(dirB)];
  const out = { identical: 0, different: [], narrow: {} };
  for (const page of PAGES) for (const width of WIDTHS) {
    const name = `${page}-${width}`;
    if (UNCHANGED.includes(width)) {
      const [x, y] = await Promise.all([dirA, dirB].map(dir => sharp(path.join(dir, `${name}.png`)).raw().toBuffer({ resolveWithObject: true })));
      const same = x.info.width === y.info.width && x.info.height === y.info.height && x.data.equals(y.data) && JSON.stringify(a[name]) === JSON.stringify(b[name]);
      if (same) out.identical++; else out.different.push(name);
    } else {
      out.narrow[name] = { splitBefore: a[name].split, splitAfter: b[name].split, overflowAfter: b[name].overflow, smallButtonsAfter: b[name].small };
      if (b[name].split.length || b[name].overflow > 0 || b[name].small.length) out.different.push(`${name} (layout)`);
    }
  }
  console.log(JSON.stringify(out, null, 1));
  process.exitCode = out.different.length || out.identical !== PAGES.length * UNCHANGED.length ? 1 : 0;
}

async function capture(buildDir, outDir) {
  const FRONT_PORT = 4416;
  Object.assign(process.env, { JWT_SECRET: 'view-all-dialog-qa', NODE_ENV: 'test', AUDIO_STT_ENABLED: 'true', OPENROUTER_API_KEY: '', GUEST_SUBMISSION_ENABLED: 'true',
    FRONTEND_URL: `http://localhost:${FRONT_PORT}`, UPLOAD_BASE_PATH: `uploads/view-all-dialog-qa-${process.pid}` });
  for (const name of ['SENSITIVE', 'AUTH_READ', 'AUTH_WRITE', 'SSE_TOKEN', 'COARSE_IP', 'BASELINE']) process.env[`${name}_RATE_LIMIT_MAX`] = '1000000';
  const net = require('net'), connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guarded(...args) {
    const to = Array.isArray(args[0]) ? args[0][0] : args[0];
    const host = to && typeof to === 'object' ? to.host : typeof args[1] === 'string' ? args[1] : undefined;
    if (host && !['127.0.0.1', 'localhost', '::1', '::'].includes(host)) throw new Error('REAL_NETWORK_CALL_BLOCKED');
    return connect.apply(this, args);
  };
  const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer');
  const quiet = need('src/utils/logger');
  for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
  const app = need('src/app');
  const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
  const { seedTestPlans } = need('tests/helpers/seedTestPlans');
  const { seedSpeaking, makeAudioSubmission } = need('tests/helpers/speakingFixtures');
  const Submission = need('src/models/Submission'), User = need('src/models/user.model');
  fs.mkdirSync(outDir, { recursive: true });
  const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
  await connectInMemoryMongo(); await seedTestPlans();
  const f = await seedSpeaking();
  await User.updateOne({ _id: f.student.user._id }, { $set: { displayName: 'Ana Lima' } });
  const at = day => new Date(`2026-10-${day}T10:00:00Z`);
  const guest = (displayName, normalizedEmail) => ({ submissionMode: 'guest', guest: { displayName, normalizedEmail } });
  const teacherUpload = { uploadedBy: f.teacher.user._id, batchId: 'batch-qa-0001', uploadedAt: at('01'), typedName: 'Sam Lee', email: { status: 'failed', attempts: 1, failedAt: at('01') } };
  const ids = {};
  for (const kind of ['essay', 'speaking']) {
    const assignment = kind === 'essay' ? f.essay : f.assignment;
    const create = async (extra, day) => {
      if (kind === 'essay') return Submission.create({ assignment: assignment._id, class: f.klass._id, files: [], status: 'submitted', submittedAt: at(day), assessmentStatus: 'complete', ...extra });
      const made = await makeAudioSubmission({ ...f, assignment }, { mode: extra.student ? 'registered' : 'guest', seconds: 8 });
      await Submission.collection.updateOne({ _id: made.submission._id }, { $set: { submittedAt: at(day), assessmentStatus: 'complete', ...extra } });
      return made.submission;
    };
    await create(guest('Maximilian Featherstone', 'max@example.com'), '03');
    ids[kind] = String((await create({ student: f.student.user._id }, '02'))._id);
    await create({ ...guest('Sam Lee', 'sam.lee.with.a.long.address@example.com'), teacherUpload }, '01');
  }
  const frontend = express();
  frontend.use(express.static(buildDir));
  frontend.get(/.*/, (_req, res) => res.sendFile(path.join(buildDir, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--font-render-hinting=none'] });
  const report = {};
  for (const name of PAGES) for (const width of WIDTHS) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width, height: 900, hasTouch: width < 768 });
    await page.evaluateOnNewDocument(jwt => { localStorage.setItem('backend_jwt', jwt); }, f.teacher.token);
    await page.setRequestInterception(true);
    page.on('request', req => {
      const target = new URL(req.url());
      if (target.pathname.startsWith('/api/') || target.pathname.startsWith('/uploads/')) return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      return req.resourceType() === 'stylesheet' ? req.respond({ status: 200, contentType: 'text/css', body: '' }) : req.abort();
    });
    const detail = '/teacher/my-classes/detail', query = `classId=${f.klass._id}`;
    const where = name === 'essay' ? `${detail}/student-submissions/${f.student.user._id}?${query}&assignmentId=${f.essay._id}&submissionId=${ids.essay}`
      : name === 'speaking' ? `${detail}/speaking-submission/${ids.speaking}?${query}` : `${detail}/${f.klass._id}`;
    await page.goto(`http://localhost:${FRONT_PORT}${where}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    const title = name === 'class-essay' ? f.essay.title : name === 'class-speaking' ? f.assignment.title : null;
    await page.waitForFunction(wanted => {
      const label = wanted ? /View Submissions?/ : /^View All Submission$/;
      const button = [...document.querySelectorAll('button')].filter(b => b.offsetParent && label.test(b.textContent.trim())).find(b => {
        if (!wanted) return true;
        for (let el = b.parentElement; el; el = el.parentElement) {
          const text = el.innerText || '';
          if (text.includes('River essay') || text.includes('Describe your town')) return text.includes(wanted) && !(text.includes('River essay') && text.includes('Describe your town'));
        }
        return false;
      });
      if (button) button.click();
      return Boolean(button);
    }, { timeout: 60000, polling: 500 }, title);
    await page.waitForFunction(count => document.querySelectorAll('app-dialog-view-submissions .submission-action-button').length === count, { timeout: 30000 }, NAMES.length);
    await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important}' });
    await new Promise(r => setTimeout(r, 900));
    report[`${name}-${width}`] = await page.evaluate(names => {
      const root = document.querySelector('app-dialog-view-submissions'), list = root.querySelector('.overflow-y-auto'), origin = root.getBoundingClientRect();
      document.activeElement?.blur();
      const box = el => { const r = el.getBoundingClientRect(); return [el.tagName, Math.round(r.left - origin.left), Math.round(r.top - origin.top), Math.round(r.width), Math.round(r.height)].join(); };
      const split = [];
      for (const p of root.querySelectorAll('p.font-semibold')) {
        const node = [...p.childNodes].find(n => n.nodeType === 3 && n.data.trim());
        if (!node || !names.some(n => node.data.includes(n))) continue;
        for (const match of node.data.matchAll(/\S+/g)) {
          const range = document.createRange(); range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length);
          if (new Set([...range.getClientRects()].map(r => Math.round(r.top))).size > 1) split.push(match[0]);
        }
      }
      const buttons = [...root.querySelectorAll('.submission-actions button')];
      return { boxes: [...root.querySelectorAll('*')].map(box), split, overflow: Math.max(root.scrollWidth - root.clientWidth, list.scrollWidth - list.clientWidth,
        document.documentElement.scrollWidth - document.documentElement.clientWidth),
      small: buttons.filter(b => b.getBoundingClientRect().height < 34).map(b => `${b.textContent.trim()} ${Math.round(b.getBoundingClientRect().height)}px`) };
    }, NAMES);
    const panel = await page.evaluateHandle(() => document.querySelector('app-dialog-view-submissions').closest('.bg-white'));
    await panel.asElement().screenshot({ path: path.join(outDir, `${name}-${width}.png`) });
    await context.close();
  }
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report));
  await browser.close(); apiServer.close(); site.close();
  await disconnectInMemoryMongo();
  fs.rmSync(uploadRoot, { recursive: true, force: true });
  console.log(`captured ${Object.keys(report).length} dialogs into ${outDir}`);
}

(mode === 'compare' ? compare(first, second) : mode === 'capture' ? capture(path.resolve(first), path.resolve(second)) : Promise.reject(new Error('usage: capture|compare')))
  .then(() => process.exit(process.exitCode || 0))
  .catch(error => { console.error(`qa-view-all-dialog failed: ${error?.stack || error}`); process.exit(1); });
