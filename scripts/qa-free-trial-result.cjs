'use strict';
// The free result (/try, result view) in a production build, at 360, 768 and 1280 px: the real result page's layout, the locks, the PDF
// dialog, the keyboard and the screenshots; and the uploaded file (the default view when the server sends a photo): the visitor's own
// picture with its marks, the blurred part that was not checked, a PDF's pages, the photo without marks, and the switch to the text.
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
  { score: 8787, grade: 'SECRETGRADE', feedback: 'SECRETFEEDBACK', hiddenText: 'SECRETWORDS',
    // The Grammar row as the server sends it (comment written by the backend's languageComment for 2 issues).
    evaluation: { grammar: { score: 21.5, maxScore: 25, comment: '2 grammar issues detected. Accuracy is generally controlled, but the recorded patterns should be revised.' }, words: 40 } });
const SECOND = result('Our school garden have many flowers and the children waters them on monday.',
  [['have', 'SVA', 'GRAMMAR', 'has', 'One garden, one verb.'], ['monday', 'CAP', 'MECHANICS', 'Monday', 'Days start with a capital letter.']],
  { total: 13, shown: 13, locked: 0, label: null },
  { evaluation: { grammar: { score: 23.5, maxScore: 25, comment: '1 grammar issue detected. Overall control is strong, with limited revision needed.' }, words: 13 } });
const ORDER = ['header', 'info', 'score', 'statistics', 'legend', 'text', 'feedback', 'strengths', 'evaluation', 'studio', 'next'];
const UPLOADED_ORDER = ['header', 'info', 'uploaded', 'evaluation', 'studio', 'next'];

// The uploaded file: an invented page in a handwriting-style font on lined paper (never a student's), drawn and measured in the browser.
const HAND_SHOWN = 'Last summer I go to the sea with my family. We was very happy becaus the weather were nice. My brother swim every day and I read a book on the beach.';
const HAND_LOCKED = 'In the evening we ate fish in a small restaurant near the harbour. On the last day we visited an old castle on a hill and took many photos.';
const HAND_PAGE_TWO = 'My mother bought small presents for our grandparents. I hope we can go back next year because it was the best holiday of my life.';
const HAND_MARKS = [['go', 'T', 'GRAMMAR', 'went', 'Use the past tense for a finished time.'], ['was', 'AGR', 'GRAMMAR', 'were', 'Use "were" with "we".'],
  ['very happy', 'WC', 'VOCABULARY', 'delighted', 'Choose a stronger word.'], ['becaus', 'SP', 'MECHANICS', 'because', 'Check the spelling.'], ['swim', 'T', 'GRAMMAR', 'swam', 'Use the past tense.']];
const PAGE = { width: 1100, height: 1420 };
/** `tilt`: the writing turned by that many degrees (lines that slope, as on a photo taken at an angle), with every fourth word larger. */
function handPage(text, title, tilt = 0) {
  const words = text.split(' ').map((word, index) => `<span data-word="${index}"${tilt && index % 4 === 3 ? ' style="font-size:48px"' : ''}>${word}</span>`).join(' ');
  return `<!DOCTYPE html><html><head><style>body{margin:0;background:#fff}
    #page{width:${PAGE.width}px;height:${PAGE.height}px;box-sizing:border-box;padding:150px 90px 0 150px;position:relative;
      background:#fdfcf7 repeating-linear-gradient(#fdfcf7 0 63px,#9cc3e6 63px 65px);background-position:0 120px;
      font-family:'Segoe Print','Ink Free','Comic Sans MS',cursive;font-size:40px;line-height:65px;color:#1e3a8a;letter-spacing:.5px}
    #page::before{content:'';position:absolute;left:120px;top:0;bottom:0;width:2px;background:#f2a1a1}
    #title{position:absolute;top:52px;left:150px;font-size:44px}</style></head>
    <body><div id="page">${title ? `<div id="title">${title}</div>` : ''}${tilt ? `<div style="transform:rotate(${tilt}deg);transform-origin:0 0">${words}</div>` : words}</div></body></html>`;
}
/** Draws the two invented pages; returns their pictures and each word's box in percent of its page, as the server stores them. */
async function drawPages(browser) {
  const page = await browser.newPage();
  try {
    await page.setViewport(PAGE);
    await page.setRequestInterception(true);
    page.on('request', request => (request.url().startsWith('data:') || request.url() === 'about:blank' ? request.continue() : request.abort()));
    const draw = async (text, title, type, tilt = 0) => {
      await page.setContent(handPage(text, title, tilt), { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      const boxes = await page.evaluate(() => {
        const frame = document.getElementById('page').getBoundingClientRect();
        return [...document.querySelectorAll('[data-word]')].map(span => { const box = span.getBoundingClientRect();
          return { x: (box.left - frame.left) / frame.width * 100, y: (box.top - frame.top) / frame.height * 100, w: box.width / frame.width * 100, h: box.height / frame.height * 100 }; });
      });
      return { boxes, bytes: await (await page.$('#page')).screenshot({ type, ...(type === 'jpeg' ? { quality: 85 } : {}) }) };
    };
    return { one: await draw(`${HAND_SHOWN} ${HAND_LOCKED}`, 'My summer holiday', 'png'), two: await draw(HAND_PAGE_TWO, '', 'jpeg'),
      tilted: await draw(`${HAND_SHOWN} ${HAND_LOCKED}`, 'My summer holiday', 'png', 2.5) };
  } finally { await page.close(); }
}
/** The result the server sends for that page: the shown words only, with their boxes (or none), and each mark's words. */
function photoResult(boxes, { pages = 1, placed = true, marks = HAND_MARKS } = {}) {
  const shown = HAND_SHOWN.split(' ');
  let at = 0;
  const words = shown.map((text, index) => { const start = HAND_SHOWN.indexOf(text, at); at = start + text.length;
    return { id: `w${index + 1}`, page: 1, text, start, bbox: placed ? boxes[index] : null, separatorBefore: index ? ' ' : '' }; });
  const corrections = marks.map(([quotedText, symbol, category, suggestedText, message]) => {
    const startChar = HAND_SHOWN.indexOf(quotedText), endChar = startChar + quotedText.length;
    return { symbol, category, quotedText, suggestedText, message, startChar, endChar,
      wordIds: words.filter(word => word.start < endChar && word.start + word.text.length > startChar).map(word => word.id) };
  });
  const total = shown.length + HAND_LOCKED.split(' ').length + (pages > 1 ? HAND_PAGE_TWO.split(' ').length : 0);
  return { text: HAND_SHOWN, corrections, correctionsAvailable: true, locked: { score: true, feedback: true, words: true },
    words: { total, shown: shown.length, locked: total - shown.length, label: `+${total - shown.length} more words locked` },
    photo: { status: placed ? 'ready' : 'unavailable', pages: [{ page: 1, ...PAGE, locked: false }, ...(pages > 1 ? [{ page: 2, locked: true }] : [])],
      words: words.map(({ start, ...word }) => word) },
    score: 8787, grade: 'SECRETGRADE', feedback: 'SECRETFEEDBACK' };
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const server = await serve(buildDir), origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const report = { checks: [], console: [], hosts: [], calls: {} };
  const check = (name, pass, detail) => { report.checks.push({ name, ok: Boolean(pass), detail }); if (!pass) console.log(`FAIL ${name} ${JSON.stringify(detail)}`); };

  /** A fresh browser profile with a stored try whose result is `answer`, and whose photo pages are `photos`. `calls` lists every API call. */
  async function open(width, answer, photos = {}) {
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
        const photo = /\/api\/trial\/photo\/(\d)$/.exec(target.pathname);
        if (photo) {
          const picture = photos[photo[1]], keys = request.headers()['x-trial-visitor'] === 'v'.repeat(32) && request.headers()['x-trial-token'] === 't'.repeat(43);
          if (!picture || !keys) return request.respond({ status: 404, headers: cors, contentType: 'application/json', body: '{"success":false,"code":"TRIAL_NOT_FOUND"}' });
          return request.respond({ status: 200, headers: { ...cors, 'X-Content-Type-Options': 'nosniff' }, contentType: picture.type, body: picture.bytes });
        }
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
      while (walker.nextNode()) if (!walker.currentNode.parentElement.closest('[data-locked-placeholder], [data-trial-grammar]')) unlocked += ` ${walker.currentNode.nodeValue}`;
      const card = document.querySelector('[data-trial-grammar]');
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
        grammar: card && { text: card.innerText.replace(/\s+/g, ' ').trim(), visible: visible(card), locked: Boolean(card.closest('app-locked-block')),
          blurred: getComputedStyle(card).filter.includes('blur'), inside: (({ left, right }) => left >= 0 && right <= innerWidth)(card.getBoundingClientRect()),
          wide: [...card.querySelectorAll('*')].filter(element => element.scrollWidth > element.clientWidth + 1).map(element => element.className),
          badge: [getComputedStyle(card.querySelector('.score-badge')).backgroundColor, ...[...card.querySelectorAll('.score-badge span')].map(span => getComputedStyle(span).color)] },
        lockedRows: [...document.querySelectorAll('[data-trial-section="evaluation"] app-locked-block [data-locked-placeholder] p.text-xl')].map(row => row.textContent.trim()),
      };
    });
    check(`${width} the parts of the real result page, in its order`, JSON.stringify(facts.order) === JSON.stringify(ORDER), facts.order);
    check(`${width} the Grammar card: shown as sent, not blurred or locked, said to be based on the 40 shown words, inside the screen`,
      facts.grammar && facts.grammar.text === 'Based only on the preview: the 40 words checked above. Grammar 21.5 / 25 2 grammar issues detected. Accuracy is generally controlled, but the recorded patterns should be revised.'
      && facts.grammar.visible && !facts.grammar.locked && !facts.grammar.blurred && facts.grammar.inside && facts.grammar.wide.length === 0, facts.grammar);
    check(`${width} the Grammar score badge as on the real page: white on teal`, facts.grammar && facts.grammar.badge.join('|') === 'rgb(0, 128, 129)|rgb(255, 255, 255)|rgb(255, 255, 255)', facts.grammar && facts.grammar.badge);
    check(`${width} every other rubric row stays locked`, JSON.stringify(facts.lockedRows) === JSON.stringify(['Vocabulary', 'Organization & Structure', 'Content & Task Achievement', 'Spelling & Punctuation']), facts.lockedRows);
    check(`${width} no score, no feedback, no hidden words anywhere in the page; no number outside the shown corrections and the Grammar card`,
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
    await (await page.$('[data-trial-section="evaluation"]')).screenshot({ path: path.join(outDir, `result-evaluation-${width}.png`) });

    // Download Feedback PDF: a dialog, no file, no call.
    await page.evaluate(() => scrollTo(0, 0));
    const before = calls.length;
    await page.click('[data-trial-pdf-button]');
    await new Promise(done => setTimeout(done, 500));
    const dialog = await page.$eval('dialog[data-trial-pdf-dialog]', element => ({ open: element.open, text: element.innerText.replace(/\s+/g, ' ').trim(), focus: document.activeElement.textContent.trim(),
      box: (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(element.getBoundingClientRect()) }));
    check(`${width} PDF: the dialog says that PDFs come with an account, and offers it`, dialog.open && dialog.text === 'Feedback PDF The PDF comes with your full result, which you see with a free account. Create a free account Log in Close'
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

  const drawn = await drawPages(browser);
  const PHOTOS = { 1: { type: 'image/png', bytes: drawn.one.bytes }, 2: { type: 'image/jpeg', bytes: drawn.two.bytes } };
  fs.writeFileSync(path.join(outDir, 'invented-handwriting-page-1.png'), drawn.one.bytes);
  const shownCount = HAND_SHOWN.split(' ').length;
  const settle = page => page.evaluate(() => document.fonts.ready.then(() => new Promise(done => setTimeout(done, 500))));
  const photoShown = page => page.waitForFunction(() => { const image = document.querySelector('app-trial-uploaded-view app-correction-overlay img');
    return image && image.complete && image.naturalWidth > 0 && image.getBoundingClientRect().height > 0; }, { timeout: 20000 });
  /** Where things are on the photo, in px of the page. */
  const layout = page => page.evaluate(count => {
    const rect = element => { const box = element.getBoundingClientRect(); return { left: box.left, top: box.top + scrollY, right: box.right, bottom: box.bottom + scrollY, width: box.width, height: box.height }; };
    const image = document.querySelector('app-trial-uploaded-view app-correction-overlay img');
    const text = document.querySelector('[data-trial-photo-lock-text]');
    return {
      image: rect(image), natural: [image.naturalWidth, image.naturalHeight],
      markers: [...document.querySelectorAll('app-trial-uploaded-view .correction-overlay__marker')].map(marker => ({ symbol: marker.textContent.trim(), ...rect(marker) })),
      blur: [...document.querySelectorAll('[data-trial-photo-blur]')].map(element => ({ ...rect(element), hidden: element.getAttribute('aria-hidden') === 'true',
        filter: getComputedStyle(element).backdropFilter || getComputedStyle(element).getPropertyValue('-webkit-backdrop-filter'),
        mask: getComputedStyle(element).maskImage || getComputedStyle(element).getPropertyValue('-webkit-mask-image') })),
      strokes: [...document.querySelectorAll('app-trial-uploaded-view .correction-overlay__underline, app-trial-uploaded-view .correction-overlay__semantic-rail')]
        .map(element => ({ ...rect(element), color: getComputedStyle(element).backgroundColor })),
      lockText: text && { ...rect(text), onPhoto: Boolean(text.closest('[data-trial-photo-lock]')), label: text.getAttribute('aria-label'),
        chip: text.querySelector('[data-locked-label]').textContent.trim(), link: text.querySelector('a').getAttribute('href') },
      note: document.querySelector('[data-trial-photo-note]')?.textContent.trim() ?? null,
      title: document.querySelector('[data-trial-view-toggle]')?.closest('.rounded-3xl').querySelector('h2').textContent.trim(),
      toggle: document.querySelector('[data-trial-view-toggle]') && { text: document.querySelector('[data-trial-view-toggle]').textContent.trim(), warning: document.querySelector('[data-trial-view-toggle]').classList.contains('btn-warning') },
      order: [...document.querySelectorAll('[data-trial-section]')].map(element => element.getAttribute('data-trial-section')),
      pages: document.querySelector('[data-trial-pages] [role="status"]')?.textContent.trim() ?? null,
      count,
    };
  }, shownCount);

  /**
   * The part that was not checked: one blur, the full width of the picture, from one straight edge to the bottom, fading in; no checked
   * word or badge is under it or under its fade (in px of the page); an underline or bracket that reaches into it is drawn sharp above it
   * (its middle pixel on screen has its own colour); hidden from screen readers.
   */
  async function blurChecks(name, facts, answer, page) {
    const [blur] = facts.blur;
    check(`${name}: one blur over the full width, from one straight edge to the bottom of the picture, fading in, hidden from screen readers`,
      facts.blur.length === 1 && blur.hidden && /blur/.test(blur.filter) && /^linear-gradient\(rgba\(0, 0, 0, 0\), rgb\(0, 0, 0\) .+\)$/.test(blur.mask)
      && Math.abs(blur.left - facts.image.left) <= 1 && Math.abs(blur.right - facts.image.right) <= 1 && Math.abs(blur.bottom - facts.image.bottom) <= 1, { blur: facts.blur, image: facts.image });
    // Each box against each blurred element (its fade included), in px of the page.
    const under = box => facts.blur.some(area => box.left < area.right - 0.5 && box.right > area.left + 0.5 && box.top < area.bottom - 0.5 && box.bottom > area.top + 0.5);
    const covered = answer.photo.words.filter(item => item.bbox && under({ left: facts.image.left + item.bbox.x / 100 * facts.image.width, right: facts.image.left + (item.bbox.x + item.bbox.w) / 100 * facts.image.width,
      top: facts.image.top + item.bbox.y / 100 * facts.image.height, bottom: facts.image.top + (item.bbox.y + item.bbox.h) / 100 * facts.image.height })).map(item => item.text);
    check(`${name}: no checked word is under the blur or its fade`, covered.length === 0, { covered, blur: facts.blur.map(area => [area.left, area.top]) });
    const badges = facts.markers.filter(under);
    check(`${name}: no badge is under the blur or its fade`, facts.markers.length > 0 && badges.length === 0, { badges, blur: facts.blur.map(area => [area.left, area.top]) });
    const reaching = facts.strokes.filter(under), blurred = [];
    // The phone's bar at the bottom of the screen can lie over the pixel that is looked at; it is not what this checks.
    const bar = visibility => page.evaluate(value => { const element = document.querySelector('[data-trial-sticky]'); if (element) element.style.visibility = value; }, visibility);
    await bar('hidden');
    for (const stroke of reaching) {
      const x = Math.floor((stroke.left + stroke.right) / 2), y = Math.floor((stroke.top + stroke.bottom) / 2);
      const shot = await page.screenshot({ encoding: 'base64', clip: { x, y, width: 1, height: 1 } });
      const seen = await page.evaluate(async data => { const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
        return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3); }, shot);
      const own = stroke.color.match(/\d+/g).slice(0, 3).map(Number);
      if (own.some((value, index) => Math.abs(value - seen[index]) > 40)) blurred.push({ stroke, seen, own });
    }
    await bar('');
    check(`${name}: every underline or bracket that reaches into the fade is drawn sharp above the blur (${reaching.length} reach into it)`, facts.strokes.length > 0 && blurred.length === 0, blurred);
  }

  async function uploaded(width) {
    const answer = photoResult(drawn.one.boxes);
    const { page, calls, close } = await open(width, answer, PHOTOS);
    await photoShown(page); await settle(page);
    await page.waitForFunction(count => document.querySelectorAll('app-trial-uploaded-view .correction-overlay__marker').length >= count, { timeout: 20000 }, HAND_MARKS.length).catch(() => undefined);
    const facts = await layout(page), html = await page.content();
    check(`${width} uploaded: the default view when the server sends a photo, in the real page's order`, JSON.stringify(facts.order) === JSON.stringify(UPLOADED_ORDER), facts.order);
    check(`${width} uploaded: the real page's title and yellow button`, facts.title === "Student's Uploaded File" && facts.toggle?.text === 'View Student Transcribed Text' && facts.toggle.warning, facts);
    check(`${width} uploaded: the photo is asked once, with this browser's key, and shown at its own size`, calls.filter(call => call.includes('/trial/photo/')).join() === '/api/trial/photo/1'
      && facts.natural.join() === `${PAGE.width},${PAGE.height}`, { calls, natural: facts.natural });
    // The real overlay joins marks that would collide on a narrow picture into one badge ("T·AGR"), as on the real page.
    const badges = facts.markers.flatMap((marker, index) => marker.symbol.split('·').map(symbol => ({ symbol: symbol.trim(), marker: index })));
    check(`${width} uploaded: every correction has its mark, in the reading order (badges joined only where they would collide)`,
      JSON.stringify(badges.map(badge => badge.symbol)) === JSON.stringify(HAND_MARKS.map(mark => mark[1])), facts.markers.map(marker => marker.symbol));
    // Each badge sits next to the words of its first correction: the badge's box touches that word's box, grown by a badge's size.
    const firstOf = facts.markers.map((_, index) => badges.findIndex(badge => badge.marker === index));
    const near = firstOf.map((first, index) => {
      if (first < 0) return false;
      const word = answer.photo.words.find(item => item.id === answer.corrections[first].wordIds[0]).bbox, marker = facts.markers[index];
      const left = facts.image.left + word.x / 100 * facts.image.width, top = facts.image.top + word.y / 100 * facts.image.height;
      const right = left + word.w / 100 * facts.image.width, bottom = top + word.h / 100 * facts.image.height, slack = 40;
      return marker.right >= left - slack && marker.left <= right + slack && marker.bottom >= top - slack && marker.top <= bottom + slack;
    });
    check(`${width} uploaded: every mark is at its words on the picture`, near.every(Boolean), near);
    await blurChecks(`${width} uploaded`, facts, answer, page);
    check(`${width} uploaded: the lock says what is locked, why, and offers a free account`, facts.lockText && facts.lockText.chip === answer.words.label
      && facts.lockText.label === `${answer.words.label}: Create a free account to see your full result` && facts.lockText.link === '/register', facts.lockText);
    check(`${width} uploaded: no score or feedback in the page; no sideways scrolling`, !/8787|SECRET/.test(html) && await overflow(page) <= 0);
    // This answer has no evaluation (as when it is not finished): no Grammar card, every rubric row locked.
    check(`${width} uploaded: without an evaluation there is no Grammar card and all five rows stay locked`, await page.evaluate(() => !document.querySelector('[data-trial-grammar]')
      && [...document.querySelectorAll('[data-trial-section="evaluation"] app-locked-block [data-locked-placeholder] p.text-xl')].length === 5));
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: path.join(outDir, `uploaded-top-${width}.png`) });
    await page.screenshot({ path: path.join(outDir, `uploaded-full-${width}.png`), fullPage: true });
    await (await page.$('app-trial-uploaded-view')).screenshot({ path: path.join(outDir, `uploaded-photo-${width}.png`) });

    // A mark opens its correction from the keyboard.
    await page.focus('app-trial-uploaded-view .correction-overlay__marker'); await page.keyboard.press('Enter');
    await new Promise(done => setTimeout(done, 400));
    const card = await page.$eval('.correction-overlay__tooltip', element => ({ text: element.innerText, height: element.getBoundingClientRect().height })).catch(() => null);
    check(`${width} uploaded: a mark opens its correction from the keyboard`, card && card.text.includes('went') && card.height > 0, card);
    await page.screenshot({ path: path.join(outDir, `uploaded-correction-${width}.png`) });
    await page.keyboard.press('Escape');

    // The switch, as on the real page, keeps the focus on its button.
    await page.click('[data-trial-view-toggle]'); await new Promise(done => setTimeout(done, 400));
    const switched = await page.evaluate(() => ({ title: document.querySelector('[data-trial-view-toggle]').closest('.rounded-3xl').querySelector('h2').textContent.trim(),
      button: document.querySelector('[data-trial-view-toggle]').textContent.trim(), focus: document.activeElement.matches('[data-trial-view-toggle]'),
      order: [...document.querySelectorAll('[data-trial-section]')].map(element => element.getAttribute('data-trial-section')), marks: document.querySelectorAll('.correction-highlight').length }));
    check(`${width} uploaded: "View Student Transcribed Text" opens the transcribed text, focus kept`, switched.title === "Student's Transcribed Text" && switched.button === 'View Student Uploaded File'
      // One highlight per marked word ("very happy" is two).
      && switched.focus && JSON.stringify(switched.order) === JSON.stringify(ORDER) && switched.marks === HAND_MARKS.reduce((all, mark) => all + mark[0].split(' ').length, 0), switched);
    await page.screenshot({ path: path.join(outDir, `uploaded-switched-${width}.png`) });
    await page.keyboard.press('Enter'); await photoShown(page); await new Promise(done => setTimeout(done, 400));
    const back = await page.evaluate(() => ({ title: document.querySelector('[data-trial-view-toggle]').closest('.rounded-3xl').querySelector('h2').textContent.trim(), focus: document.activeElement.matches('[data-trial-view-toggle]') }));
    check(`${width} uploaded: and back, from the keyboard`, back.title === "Student's Uploaded File" && back.focus, back);
    report.calls[`uploaded-${width}`] = calls;
    await close();

    // A PDF of two pages, cut on the first: Previous and Next page; the second page is blurred whole.
    const pdf = await open(width, photoResult(drawn.one.boxes, { pages: 2 }), PHOTOS);
    await photoShown(pdf.page); await settle(pdf.page);
    const first = await layout(pdf.page);
    await pdf.page.click('[data-trial-pages] button:last-of-type');
    await pdf.page.waitForFunction(() => document.querySelector('[data-trial-pages] [role="status"]').textContent.trim() === 'Page 2 of 2');
    await photoShown(pdf.page); await new Promise(done => setTimeout(done, 500));
    const second = await layout(pdf.page);
    const whole = second.blur.length === 1 && Math.abs(second.blur[0].left - second.image.left) <= 1 && Math.abs(second.blur[0].right - second.image.right) <= 1
      && Math.abs(second.blur[0].top - second.image.top) <= 1 && Math.abs(second.blur[0].bottom - second.image.bottom) <= 1;
    check(`${width} PDF: Previous and Next page; each page asked when it opens; the page after the checked part is blurred whole, without marks`,
      first.pages === 'Page 1 of 2' && first.markers.flatMap(marker => marker.symbol.split('·')).length === HAND_MARKS.length && whole && second.markers.length === 0 && second.lockText?.chip === 'Page 2'
      && pdf.calls.filter(call => call.includes('/trial/photo/')).join() === '/api/trial/photo/1,/api/trial/photo/2', { first: first.pages, second: second.blur, image: second.image, natural: second.natural, calls: pdf.calls });
    check(`${width} PDF: no sideways scrolling`, await overflow(pdf.page) <= 0);
    await (await pdf.page.$('app-trial-uploaded-view')).screenshot({ path: path.join(outDir, `uploaded-pdf-page-2-${width}.png`) });
    await pdf.close();

    // Writing that slopes, with larger words (a photo taken at an angle): the edge is still one straight line under every checked word.
    // With a mark on the last checked word too: its underline is under the lowest checked line, right above the edge.
    const tiltedAnswer = photoResult(drawn.tilted.boxes, { marks: [...HAND_MARKS, ['beach.', 'P', 'MECHANICS', 'beach!', 'Invented mark on the last checked word.']] });
    const tilted = await open(width, tiltedAnswer, { 1: { type: 'image/png', bytes: drawn.tilted.bytes } });
    await photoShown(tilted.page); await settle(tilted.page);
    await tilted.page.waitForFunction(() => document.querySelectorAll('app-trial-uploaded-view .correction-overlay__marker').length > 0
      && document.querySelector('[data-trial-photo-lock-text]'), { timeout: 20000 }).catch(() => undefined);
    await blurChecks(`${width} sloping writing`, await layout(tilted.page), tiltedAnswer, tilted.page);
    await (await tilted.page.$('app-trial-uploaded-view')).screenshot({ path: path.join(outDir, `uploaded-sloping-${width}.png`) });
    await tilted.close();

    // Without word positions: the photo without marks, nothing blurred, and the note.
    const plain = await open(width, photoResult(drawn.one.boxes, { placed: false }), PHOTOS);
    await photoShown(plain.page); await settle(plain.page);
    const bare = await layout(plain.page);
    check(`${width} without positions: the photo without marks, no blur, and the note`, bare.markers.length === 0 && bare.blur.length === 0 && !bare.lockText
      && bare.note === 'The marks could not be placed on your photo. You can see them in the transcribed text.', bare);
    await (await plain.page.$('[data-trial-section="uploaded"]')).screenshot({ path: path.join(outDir, `uploaded-without-positions-${width}.png`) });
    await plain.close();
  }

  try {
    for (const width of WIDTHS) { await atWidth(width); await uploaded(width); }
    report.console = Object.entries(report.console.reduce((all, line) => ({ ...all, [line]: (all[line] || 0) + 1 }), {}));
    fs.writeFileSync(path.join(outDir, 'report-result.json'), JSON.stringify(report, null, 1));
    const failed = report.checks.filter(item => !item.ok).length;
    console.log(`${report.checks.length - failed} of ${report.checks.length} checks passed`);
    console.log(JSON.stringify({ hosts: report.hosts, calls: report.calls, console: report.console }, null, 1));
    process.exitCode = failed ? 1 : 0;
  } finally { await browser.close(); server.close(); }
}
main().catch(error => { console.error(error); process.exit(1); });
