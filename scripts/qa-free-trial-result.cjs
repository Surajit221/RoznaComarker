'use strict';
// The free result (/try, result view) in a production build, at 360, 768 and 1280 px: the real result page's layout, the locks, the PDF
// dialog, the keyboard and the screenshots.
//   node scripts/qa-free-trial-result.cjs <buildDir> <outDir>
// <buildDir> is dist/rozna-comarker-fe/browser after `npm run build:prod`. Puppeteer comes from QA_MODULES (default ../../backend/node_modules).
// No real network: every request that is not to this machine is answered here, and its host is listed in the report. Invented text only.
const fs = require('fs');
const http = require('http');
const path = require('path');
const puppeteer = require(path.join(path.resolve(process.env.QA_MODULES || path.resolve(__dirname, '../../backend/node_modules')), 'puppeteer'));
const [buildDir, outDir] = process.argv.slice(2);
if (!buildDir || !outDir) { console.error('usage: node scripts/qa-free-trial-result.cjs <buildDir> <outDir>'); process.exit(2); }
const WIDTHS = [360, 768, 1280];
setTimeout(() => { console.error('qa-free-trial-result: watchdog (6 min), stopping'); process.exit(2); }, 6 * 60 * 1000).unref();

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
function serve(dir) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    let file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => { server.listen(0, '127.0.0.1', () => resolve(server)); server.on('error', reject); });
}

function result(text, marks, words, extra = {}) {
  const corrections = marks.map(([quotedText, symbol, category, suggestedText, message]) =>
    ({ symbol, category, quotedText, suggestedText, message, startChar: text.indexOf(quotedText), endChar: text.indexOf(quotedText) + quotedText.length }));
  return { text, corrections, correctionsAvailable: true, words, locked: { score: true, feedback: true, words: true }, ...extra };
}
const FIRST = result('Last summer I go to the sea with my family. We was very happy becaus the weather were nice.\n\nMy brother swim every day and I read a book on the beach.',
  [['go', 'VT', 'GRAMMAR', 'went', 'Use the past tense for a finished time.'], ['was', 'SVA', 'GRAMMAR', 'were', 'Use "were" with "we".'],
    ['becaus', 'SP', 'MECHANICS', 'because', 'Check the spelling.'], ['very happy', 'WC', 'VOCABULARY', 'delighted', 'Choose a stronger word.']],
  { total: 104, shown: 40, locked: 64, label: '+64 more words locked' },
  // Never sent by the server; here to prove that the page would not show it either.
  { score: 8787, grade: 'SECRETGRADE', feedback: 'SECRETFEEDBACK', hiddenText: 'SECRETWORDS' });
const SECOND = result('Our school garden have many flowers and the children waters them on monday.',
  [['have', 'SVA', 'GRAMMAR', 'has', 'One garden, one verb.'], ['monday', 'CAP', 'MECHANICS', 'Monday', 'Days start with a capital letter.']],
  { total: 13, shown: 13, locked: 0, label: null });
const ORDER = ['header', 'info', 'score', 'statistics', 'legend', 'text', 'feedback', 'strengths', 'evaluation', 'studio', 'next'];

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const server = await serve(buildDir), origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const report = { checks: [], console: [], hosts: [], calls: {} };
  const check = (name, pass, detail) => { report.checks.push({ name, ok: Boolean(pass), detail }); if (!pass) console.log(`FAIL ${name} ${JSON.stringify(detail)}`); };

  /** A fresh browser profile with a stored try whose result is `answer`. `calls` lists every API call. */
  async function open(width, answer) {
    const context = await browser.createBrowserContext(), page = await context.newPage(), calls = [];
    await page.setViewport({ width, height: 900, isMobile: width < 700, hasTouch: width < 700 });
    await page.evaluateOnNewDocument(() => { localStorage.setItem('comarker:free-trial-visitor', 'v'.repeat(32)); localStorage.setItem('comarker:free-trial-token', 't'.repeat(43)); });
    await page.setRequestInterception(true);
    page.on('request', request => {
      const target = new URL(request.url());
      if (target.origin === origin || target.protocol === 'data:' || target.protocol === 'blob:') return request.continue();
      if (!report.hosts.includes(target.host)) report.hosts.push(target.host);
      const cors = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'content-type,authorization,x-trial-visitor,x-trial-token', 'Access-Control-Allow-Methods': '*' };
      if (request.method() === 'OPTIONS') return request.respond({ status: 204, headers: cors, body: '' });
      if (target.pathname.includes('/api/')) {
        calls.push(target.pathname);
        const body = target.pathname.endsWith('/api/trial/result') ? { success: true, data: { status: 'ready', result: answer } } : { data: { enabled: false } };
        return request.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
      }
      return request.respond({ status: 200, headers: cors, contentType: 'text/css', body: '' });
    });
    page.on('console', message => { if (message.type() === 'error') report.console.push(`${width} ${message.text()}`); });
    page.on('pageerror', error => report.console.push(`${width} PAGE ERROR ${error.message}`));
    await page.goto(`${origin}/try`, { waitUntil: 'load' });
    await page.waitForSelector('[data-trial-result]', { timeout: 20000 });
    await page.evaluate(() => document.fonts.ready.then(() => new Promise(done => setTimeout(done, 600))));
    return { page, calls, close: () => context.close() };
  }
  const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const placeholders = page => page.$$eval('[data-locked-placeholder]', nodes => nodes.map(node => node.innerHTML));

  async function atWidth(width) {
    const { page, calls, close } = await open(width, FIRST);
    const html = await page.content();
    const facts = await page.evaluate(() => {
      const visible = element => { const box = element.getBoundingClientRect(), style = getComputedStyle(element); return box.width > 0 && box.height > 0 && style.display !== 'none' && style.visibility !== 'hidden'; };
      const walker = document.createTreeWalker(document.querySelector('app-free-trial'), NodeFilter.SHOW_TEXT);
      let unlocked = '';
      while (walker.nextNode()) if (!walker.currentNode.parentElement.closest('[data-locked-placeholder]')) unlocked += ` ${walker.currentNode.nodeValue}`;
      const locks = [...document.querySelectorAll('[data-locked-placeholder]')];
      const blurred = [...document.querySelectorAll('app-free-trial *')].filter(element => getComputedStyle(element).filter.includes('blur'));
      return {
        order: [...document.querySelectorAll('[data-trial-section]')].map(element => element.getAttribute('data-trial-section')),
        unlocked: unlocked.replace(/\s+/g, ' '),
        locks: locks.map(node => node.getAttribute('aria-hidden') === 'true' && node.hasAttribute('inert') && getComputedStyle(node).filter.includes('blur')),
        blurredOutside: blurred.filter(element => !element.hasAttribute('data-locked-placeholder')).map(element => element.className),
        chips: [...document.querySelectorAll('[data-locked-label]')].map(label => label.textContent.trim()),
        legend: visible(document.querySelector('[data-trial-section="legend"]')),
        sticky: visible(document.querySelector('[data-trial-sticky]')),
        // A word split over two lines has two boxes ("Downloa d").
        splitWords: [...document.querySelectorAll('[data-trial-section="header"] .trial-button')].flatMap(button => {
          const range = document.createRange(), split = [];
          for (const node of button.childNodes) if (node.nodeType === 3) for (const match of node.nodeValue.matchAll(/\S+/g)) {
            range.setStart(node, match.index); range.setEnd(node, match.index + match[0].length);
            if (new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size > 1) split.push(match[0]);
          }
          return split;
        }),
        headerButtons: [...document.querySelectorAll('[data-trial-section="header"] .trial-button')].map(button => Math.round(button.getBoundingClientRect().height)),
        realCards: [...document.querySelectorAll('[data-trial-section="feedback"] .feedback-grid > article.feedback-card h5')].map(title => title.textContent.trim()),
        lockedCards: document.querySelectorAll('[data-trial-section="feedback"] .feedback-grid > app-locked-block').length,
        statistics: [...document.querySelectorAll('[data-statistic]')].map(row => `${row.getAttribute('data-statistic')}=${row.querySelector('[data-statistic-value]').textContent.trim()}`),
        notShown: /Teacher Comments|Similarity|Uploaded File|Class:/.test(document.querySelector('app-free-trial').textContent),
        wording: /\bunlock|upgrade|\bbuy/i.test(document.querySelector('app-free-trial').innerText),
      };
    });
    check(`${width} the parts of the real result page, in its order`, JSON.stringify(facts.order) === JSON.stringify(ORDER), facts.order);
    check(`${width} no score, no feedback, no hidden words anywhere in the page; no number outside the shown corrections`,
      !/8787|SECRET/.test(html) && !/\b\d+\s*(%|\/\s*\d+)/.test(facts.unlocked), facts.unlocked.slice(0, 300));
    check(`${width} every locked part is blurred, hidden from screen readers and inert; nothing else is blurred`,
      facts.locks.length === 8 && facts.locks.every(Boolean) && facts.blurredOutside.length === 0, { locks: facts.locks, outside: facts.blurredOutside });
    check(`${width} the locks are named`, JSON.stringify(facts.chips) === JSON.stringify(['Score', '+64 more words locked', 'Another area', 'Another area', 'Another area', 'Strengths and action steps', 'Rubric scores', 'Adaptive Writing Studio']), facts.chips);
    check(`${width} two real feedback cards (most corrections, ties in the app's order) and three locked ones`,
      JSON.stringify(facts.realCards) === '["Grammar","Vocabulary"]' && facts.lockedCards === 3, facts.realCards);
    check(`${width} the statistics count the shown corrections`, facts.statistics.join() === 'grammar=2,vocabulary=1,organization=0,content=0,mechanics=1', facts.statistics);
    check(`${width} the legend as on the real page: on wide screens only`, facts.legend === (width > 768), facts.legend);
    check(`${width} the account bar at the bottom: on phones only`, facts.sticky === (width < 640), facts.sticky);
    check(`${width} the three header buttons: at least 44 px high, no word split over two lines`, facts.headerButtons.length === 3 && facts.headerButtons.every(height => height >= 44) && facts.splitWords.length === 0, facts);
    // The heading gets the focus after a change of view (qa-free-trial.cjs); this opens a stored try, the first view of the page.
    check(`${width} no sideways scrolling`, await overflow(page) <= 0);
    check(`${width} no Teacher Comments, Similarity, uploaded file or class; never says unlock`, !facts.notShown && !facts.wording);
    await page.screenshot({ path: path.join(outDir, `result-full-${width}.png`), fullPage: true });
    await page.screenshot({ path: path.join(outDir, `result-top-${width}.png`) });

    // The keyboard never stops inside a lock.
    const stops = [];
    for (let index = 0; index < 60; index += 1) {
      await page.keyboard.press('Tab');
      stops.push(await page.evaluate(() => ({ inLock: Boolean(document.activeElement.closest('[data-locked-placeholder]')), name: (document.activeElement.textContent || document.activeElement.tagName).trim().slice(0, 30) })));
    }
    check(`${width} Tab never stops inside a locked part`, stops.every(stop => !stop.inLock), stops.filter(stop => stop.inLock));

    // A mark opens its correction from the keyboard.
    await page.focus('.correction-highlight'); await page.keyboard.press('Enter');
    await new Promise(done => setTimeout(done, 300));
    check(`${width} a mark opens its correction from the keyboard`, await page.$eval('.transcript-tooltip', card => card.innerText.includes('went') && card.getBoundingClientRect().height > 0));
    await page.keyboard.press('Escape');

    // The evaluation button goes to the (locked) evaluation.
    await page.evaluate(() => scrollTo(0, 0));
    await page.click('[data-trial-evaluation-button]');
    await new Promise(done => setTimeout(done, 1200));
    const evaluation = await page.$eval('[data-trial-section="evaluation"]', section => Math.round(section.getBoundingClientRect().top));
    check(`${width} "View AI-assisted Evaluation" goes to the evaluation`, evaluation >= -2 && evaluation < 120 && await page.evaluate(() => document.activeElement.id === 'trial-evaluation-title'), evaluation);

    // Download Feedback PDF: a dialog, no file, no call.
    await page.evaluate(() => scrollTo(0, 0));
    const before = calls.length;
    await page.click('[data-trial-pdf-button]');
    await new Promise(done => setTimeout(done, 500));
    const dialog = await page.$eval('dialog[data-trial-pdf-dialog]', element => ({ open: element.open, text: element.innerText.replace(/\s+/g, ' ').trim(), focus: document.activeElement.textContent.trim(),
      box: (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(element.getBoundingClientRect()) }));
    check(`${width} PDF: the dialog says that PDFs come with an account, and offers it`, dialog.open && dialog.text === 'Feedback PDF Feedback PDFs come with a free account. The free try has no PDF. Create a free account Log in Close'
      && dialog.focus === 'Create a free account', dialog);
    check(`${width} PDF: the dialog fits the screen`, dialog.box.left >= 0 && dialog.box.right <= width && dialog.box.top >= 0 && dialog.box.bottom <= 900, dialog.box);
    await page.screenshot({ path: path.join(outDir, `result-pdf-dialog-${width}.png`) });
    await page.keyboard.press('Escape');
    await new Promise(done => setTimeout(done, 300));
    check(`${width} PDF: Escape closes it and the focus goes back to the button`, await page.evaluate(() => !document.querySelector('dialog[data-trial-pdf-dialog]').open && document.activeElement.matches('[data-trial-pdf-button]')));
    check(`${width} PDF: no call and no file`, calls.length === before && !(await page.$('a[download]')), calls.slice(before));
    report.calls[width] = calls;

    // On phones the account bar does not cover the end of the page.
    if (width < 640) {
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      await new Promise(done => setTimeout(done, 300));
      const cover = await page.evaluate(() => ({ bar: document.querySelector('[data-trial-sticky]').getBoundingClientRect().top, last: document.querySelector('.next .muted').getBoundingClientRect().bottom }));
      check(`${width} the account bar does not cover the last line`, cover.last <= cover.bar, cover);
      await page.screenshot({ path: path.join(outDir, `result-end-${width}.png`) });
    }
    const first = await placeholders(page);
    await close();

    // A second visitor gets exactly the same placeholders.
    const other = await open(width, SECOND);
    const second = await placeholders(other.page);
    // The locked words appear only when words are locked; every other placeholder is the same.
    check(`${width} a second visitor gets exactly the same placeholders`, first.length === 8 && second.length === 7 && JSON.stringify(second) === JSON.stringify(first.filter((_, index) => index !== 1)),
      { first: first.length, second: second.length });
    await other.close();
  }

  try {
    for (const width of WIDTHS) await atWidth(width);
    report.console = Object.entries(report.console.reduce((all, line) => ({ ...all, [line]: (all[line] || 0) + 1 }), {}));
    fs.writeFileSync(path.join(outDir, 'report-result.json'), JSON.stringify(report, null, 1));
    const failed = report.checks.filter(item => !item.ok).length;
    console.log(`${report.checks.length - failed} of ${report.checks.length} checks passed`);
    console.log(JSON.stringify({ hosts: report.hosts, calls: report.calls, console: report.console }, null, 1));
    process.exitCode = failed ? 1 : 0;
  } finally { await browser.close(); server.close(); }
}
main().catch(error => { console.error(error); process.exit(1); });
