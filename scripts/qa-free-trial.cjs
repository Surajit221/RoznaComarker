'use strict';
// The free try (/try) and its button on the landing page, in a production build, at 360, 768 and 1280 px.
//   node scripts/qa-free-trial.cjs <buildDir> <outDir> <baseBuildDir>
// <buildDir> is dist/rozna-comarker-fe/browser after `npm run build:prod`; <baseBuildDir> the same of the commit before the feature: with the
// trial off or unavailable the landing page must look and read exactly the same. Puppeteer comes from QA_MODULES (default ../../backend/node_modules).
// No real network: every request that is not to this machine is answered here, and its host is listed in the report. Invented text only.
const fs = require('fs');
const http = require('http');
const path = require('path');
const puppeteer = require(path.join(path.resolve(process.env.QA_MODULES || path.resolve(__dirname, '../../backend/node_modules')), 'puppeteer'));
const [buildDir, outDir, baseDir] = process.argv.slice(2);
if (!buildDir || !outDir || !baseDir) { console.error('usage: node scripts/qa-free-trial.cjs <buildDir> <outDir> <baseBuildDir>'); process.exit(2); }
const WIDTHS = [360, 768, 1280];
setTimeout(() => { console.error('qa-free-trial: watchdog (8 min), stopping'); process.exit(2); }, 8 * 60 * 1000).unref();

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
function serve(dir, port) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    let file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => { server.listen(port, '127.0.0.1', () => resolve(server)); server.on('error', reject); });
}

const TEXT = 'Last summer I go to the sea with my family. We was very happy becaus the weather were nice.\n\nMy brother swim every day and I read a book on the beach. In the evening we eat fish in a small restaurant.';
const mark = (quotedText, symbol, category, suggestedText, message) => ({ symbol, category, quotedText, suggestedText, message, startChar: TEXT.indexOf(quotedText), endChar: TEXT.indexOf(quotedText) + quotedText.length });
const RESULT = { text: TEXT, correctionsAvailable: true, words: { total: 104, shown: 40, locked: 64, label: '+64 more words locked' }, locked: { score: true, feedback: true, words: true },
  corrections: [mark('go', 'VT', 'GRAMMAR', 'went', 'Use the past tense for a finished time.'), mark('becaus', 'SP', 'MECHANICS', 'because', 'Check the spelling.'), mark('very happy', 'WC', 'VOCABULARY', 'delighted', 'Choose a stronger word.')],
  // Never sent by the server; here to prove that the page would not show it either.
  score: 8787, grade: 'SECRETGRADE', feedback: 'SECRETFEEDBACK', hiddenText: 'SECRETWORDS' };
const ok = (data, status = 200) => ({ status, body: { success: true, data } });
const no = (status, code, data) => ({ status, body: { success: false, code, message: 'Your free try has ended because no essay was sent within 20 minutes. Create a free account to continue.', ...(data ? { data } : {}) } });
const OPEN = { status: ok({ enabled: true, available: true }) };
const START = { ...OPEN, start: ok({ token: 't'.repeat(43), expiresAt: '2030-01-01T00:00:00.000Z' }, 201) };
const PASS = { ...START, 'image-check': ok({ status: 'ready', checksLeft: 1, message: 'ok' }) };

// name: [answers, what the page must say]. All are reached through the real form.
const SENT = {
  unavailable: [{ ...OPEN, start: no(503, 'TRIAL_UNAVAILABLE') }, 'The free try is not available right now'],
  'used-up-today': [{ ...OPEN, start: no(429, 'TRIAL_FULL') }, "Today's free tries are used up. Try again tomorrow or create a free account."],
  'network-limit': [{ ...OPEN, start: no(429, 'TRIAL_ADDRESS_LIMIT') }, 'No free tries left for your network today'],
  'already-used': [{ ...OPEN, start: no(409, 'TRIAL_ALREADY_USED') }, 'You have already used your free try'],
  'expired-20-minutes': [{ ...OPEN, start: no(409, 'TRIAL_EXPIRED') }, 'no essay was sent within 20 minutes'],
  'too-long': [{ ...START, 'image-check': no(422, 'TRIAL_TEXT_TOO_LONG', { checksLeft: 1 }) }, 'This text is too long for a free try, please upload a shorter one.'],
  'too-many-pages': [{ ...START, 'image-check': no(400, 'TRIAL_TOO_MANY_PAGES') }, 'A free try covers up to 2 pages.'],
  'unreadable-photo': [{ ...START, 'image-check': ok({ status: 'needs_attention', checksLeft: 1, message: 'The photo is too dark.' }) }, 'The photo is too dark. You have one more file check.'],
  'checks-used': [{ ...START, 'image-check': no(429, 'TRIAL_CHECKS_USED') }, 'Both file checks of your free try are used.'],
  'expired-session': [{ ...START, 'image-check': no(401, 'TRIAL_SESSION_INVALID') }, 'Your session has ended. Please press the button to start again.'],
  'network-error': [{ ...START, 'image-check': 'offline' }, 'Check your internet connection and try again.'],
  'rate-limit': [{ ...START, 'image-check': no(429, 'RATE_LIMITED') }, 'Too many requests.'],
  busy: [{ ...PASS, submit: no(503, 'TRIAL_BUSY') }, 'Other free tries are being marked right now.'],
  failed: [{ ...PASS, submit: ok({ status: 'failed' }, 202) }, 'We could not mark your text'],
};

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const servers = [await serve(buildDir, 4481), await serve(baseDir, 4482)];
  const origin = 'http://127.0.0.1:4481', baseOrigin = 'http://127.0.0.1:4482';
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const report = { checks: [], console: [], hosts: {} };
  const check = (name, pass, detail) => { report.checks.push({ name, ok: Boolean(pass), detail }); if (!pass) console.log(`FAIL ${name} ${JSON.stringify(detail)}`); };

  /** A fresh browser profile whose API answers are `answers` (a list is used one by one, its last one stays). `calls` lists the trial calls. */
  async function open(width, url, answers, { at = origin, storage = {} } = {}) {
    const context = await browser.createBrowserContext(), page = await context.newPage(), calls = [], used = {};
    await page.setViewport({ width, height: 900, isMobile: width < 700, hasTouch: width < 700 });
    await page.evaluateOnNewDocument(items => { for (const [key, value] of Object.entries(items)) if (!localStorage.getItem(key)) localStorage.setItem(key, value); }, storage);
    await page.setRequestInterception(true);
    page.on('request', request => {
      const target = new URL(request.url());
      if (target.origin === at || target.protocol === 'data:' || target.protocol === 'blob:') return request.continue();
      (report.hosts[url] ||= new Set()).add(target.host);
      const cors = { 'Access-Control-Allow-Origin': request.headers().origin || at, 'Access-Control-Allow-Headers': 'content-type,authorization,x-trial-visitor,x-trial-token', 'Access-Control-Allow-Methods': '*' };
      if (request.method() === 'OPTIONS') return request.respond({ status: 204, headers: cors, body: '' });
      const name = (/\/api\/trial\/(.+)$/.exec(target.pathname) || [])[1];
      if (name) {
        calls.push({ name, headers: request.headers(), body: request.postData() || '' });
        const list = [answers[name] || no(404, 'TRIAL_NOT_FOUND')].flat(), answer = list[Math.min(used[name] = (used[name] ?? -1) + 1, list.length - 1)];
        if (answer === 'offline') return request.abort('internetdisconnected');
        if (answer === 'hang') return undefined;
        return request.respond({ status: answer.status, headers: cors, contentType: 'application/json', body: JSON.stringify(answer.body) });
      }
      if (target.pathname.includes('/api/')) return request.respond({ status: 200, headers: cors, contentType: 'application/json', body: '{"data":{"enabled":false}}' });
      return request.respond({ status: 200, headers: cors, contentType: 'text/css', body: '' });
    });
    page.on('console', message => { if (message.type() === 'error') report.console.push(`${url} ${message.text()}`); });
    page.on('pageerror', error => report.console.push(`${url} PAGE ERROR ${error.message}`));
    await page.goto(at + url, { waitUntil: 'load' });
    await page.waitForSelector(url === '/' ? '#home h1' : 'app-free-trial h1', { timeout: 20000 });
    return { page, calls, close: () => context.close() };
  }
  const words = page => page.evaluate(() => document.querySelector('app-free-trial').innerText.replace(/\s+/g, ' '));
  const says = (page, text) => page.waitForFunction(value => document.querySelector('app-free-trial')?.innerText.replace(/\s+/g, ' ').includes(value), { timeout: 20000 }, text).then(() => true, () => false);
  const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const shot = (page, width, name) => page.screenshot({ path: path.join(outDir, `${name}-${width}.png`), fullPage: true });
  // A picture of invented text, big enough for the crop step (which the real upload has too).
  const essay = path.join(outDir, 'invented-essay.png');
  {
    const maker = await browser.newPage();
    await maker.setViewport({ width: 600, height: 800 });
    await maker.setContent('<body style="margin:0;background:#fdfcf7;font:28px cursive;color:#1e3a8a;padding:40px">Last summer I go to the sea with my family.</body>');
    await maker.screenshot({ path: essay });
    await maker.close();
  }
  /** "Use full image" in the crop step that follows every choice of a photo. */
  async function keepWhole(page) {
    await page.waitForSelector('app-image-crop', { timeout: 20000 });
    const skip = await page.waitForFunction(() => [...document.querySelectorAll('app-image-crop button')].find(button => button.textContent.trim() === 'Use full image' && !button.disabled), { timeout: 20000 });
    await skip.asElement().click();
    await page.waitForFunction(() => !document.querySelector('app-image-crop'), { timeout: 20000 });
  }
  async function fill(page) {
    await page.waitForSelector('#trial-file');
    await (await page.$('#trial-file')).uploadFile(essay);
    await keepWhole(page);
    await page.click('#trial-consent');
    await page.click('.send');
  }
  /** The landing page as the visitor sees it: every text and where the parts are. */
  const landing = page => page.evaluate(() => ({
    text: document.querySelector('app-landing-page').innerText, height: document.documentElement.scrollHeight,
    parts: [...document.querySelectorAll('#home .text-center > *, app-landing-page > section')].map(part => { const box = part.getBoundingClientRect(); return [part.tagName, Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)]; }),
  }));
  const settled = page => page.evaluate(() => document.fonts.ready.then(() => new Promise(done => setTimeout(done, 500))));

  async function atWidth(width) {
    // 1. Landing page.
    const base = await open(width, '/', {}, { at: baseOrigin }); await settled(base.page);
    const before = await landing(base.page); await base.close();
    for (const [name, answers] of [['off', { status: ok({ enabled: false, available: false }) }], ['unavailable', { status: ok({ enabled: true, available: false }) }],
      ['error', { status: no(500, 'X') }], ['offline', { status: 'offline' }], ['not deployed', {}]]) {
      const tab = await open(width, '/', answers); await settled(tab.page);
      const now = await landing(tab.page);
      check(`${width} landing, trial ${name}: no button, and the same text, places and height as base`, !(await tab.page.$('[data-try-for-free]')) && JSON.stringify(now) === JSON.stringify(before), { height: [before.height, now.height], calls: tab.calls.length });
      if (name === 'off') await shot(tab.page, width, 'landing-off');
      await tab.close();
    }
    const tab = await open(width, '/', OPEN); await tab.page.waitForSelector('[data-try-for-free]'); await settled(tab.page);
    const box = await (await tab.page.$('[data-try-for-free]')).boundingBox();
    check(`${width} landing, trial available: the button is in view, at least 44 px high, no sideways scrolling`, box.height >= 44 && box.y + box.height <= 900 && await overflow(tab.page) <= 0, box);
    await tab.page.screenshot({ path: path.join(outDir, `landing-button-${width}.png`) });
    await tab.page.click('[data-try-for-free]'); await tab.page.waitForSelector('[data-trial-form]');
    check(`${width} the button opens /try`, new URL(tab.page.url()).pathname === '/try');
    await tab.close();

    // 2. The whole way: form, consent, the result page while it is marked (with the real page's stage), the result.
    const STAGE = { stage: 'corrections', percent: 50, message: 'Analyzing writing corrections' };
    const way = await open(width, '/try', { ...PASS, 'image-check': PASS['image-check'], submit: ok({ status: 'processing' }, 202), result: [ok({ status: 'processing', progress: STAGE }), ok({ status: 'ready', result: RESULT })] });
    await way.page.waitForSelector('[data-trial-form]'); await settled(way.page);
    await shot(way.page, width, 'form');
    // The page draws a change in its next frame, so the state is read a moment later.
    const disabled = async () => { await new Promise(done => setTimeout(done, 300)); return way.page.$eval('.send', button => button.disabled); };
    const states = [await disabled()];
    await (await way.page.$('#trial-file')).uploadFile(essay);
    // The crop step of the real upload: the picture to crop, its heading, and no sending until it is cropped or kept whole.
    await way.page.waitForSelector('app-image-crop', { timeout: 20000 }); await settled(way.page);
    const crop = await way.page.evaluate(() => ({ heading: document.querySelector('app-image-crop h2, app-image-crop h3')?.textContent.trim(),
      buttons: [...document.querySelectorAll('app-image-crop button:not(.move):not([class^="handle"])')].map(button => button.textContent.trim()) }));
    check(`${width} crop: the step of the real upload follows the choice of a photo`, crop.heading === 'Crop your image' && JSON.stringify(crop.buttons) === '["Use full image","Crop & Continue"]', crop);
    await way.page.click('#trial-consent'); states.push(await disabled());
    await shot(way.page, width, 'crop');
    await way.page.click('#trial-consent');
    await keepWhole(way.page);
    states.push(await disabled());
    const after = await way.page.evaluate(() => [...document.querySelectorAll('[data-trial-crop-actions] button')].map(button => button.textContent.trim()));
    check(`${width} crop: "Use full image" closes it; Crop opens it again`, JSON.stringify(after) === '["Crop"]', after);
    await way.page.$eval('.send', button => button.click());
    const nothingYet = way.calls.filter(call => call.name !== 'status').length, emptyStorage = await way.page.evaluate(() => Object.keys(localStorage).filter(key => key.includes('trial')));
    await way.page.focus('#trial-consent'); await way.page.keyboard.press('Space'); states.push(await disabled());
    check(`${width} consent: the button works only after a file AND the tick, never during the crop; before that nothing is sent or stored`, JSON.stringify(states) === '[true,true,true,false]' && nothingYet === 0 && emptyStorage.length === 0, { states, nothingYet, emptyStorage });
    await shot(way.page, width, 'form-ready');
    await way.page.focus('.send'); await way.page.keyboard.press('Enter');
    // While it is marked: the result page at once, as a real submission, with the real progress bar and the visitor's own picture.
    await way.page.waitForSelector('app-analysis-progress', { timeout: 20000 });
    const marking = await way.page.evaluate(() => ({ h1: document.querySelector('h1')?.textContent.trim(), focus: document.activeElement?.textContent.trim(),
      panel: document.querySelector('dialog[data-trial-blocker]')?.open, stage: document.querySelector('app-analysis-progress .stage')?.textContent.replace(/\s+/g, ' ').trim(),
      picture: (img => img ? { src: img.src.slice(0, 5), width: img.naturalWidth, shown: img.getBoundingClientRect().width } : null)(document.querySelector('[data-trial-preview]')),
      sections: [...document.querySelectorAll('[data-trial-section], app-analysis-progress')].map(el => el.dataset.trialSection ?? 'progress') }));
    check(`${width} marking: the result page at once, the heading has the focus, the panel is closed, the bar moves without a made-up percent`,
      marking.h1 === 'Your free result' && marking.focus === 'Your free result' && !marking.panel && marking.stage === 'Checking your writing', marking);
    check(`${width} marking: the sent picture is shown whole inside its card, from this browser`, marking.picture?.src === 'blob:' && marking.picture.width > 0 && marking.picture.shown > 0 && marking.picture.shown <= width, marking.picture);
    check(`${width} marking: the progress sits under the header, before the other sections, as on the real page`, marking.sections.slice(0, 3).join() === 'header,progress,info', marking.sections);
    check(`${width} marking: says it can be closed and opened again, no sideways scrolling`, await says(way.page, 'You can close this page and open it again later in this browser.') && await overflow(way.page) <= 0);
    await shot(way.page, width, 'marking');
    const staged = await way.page.waitForFunction(() => document.querySelector('app-analysis-progress .stage')?.textContent.replace(/\s+/g, ' ').trim() === 'Analyzing writing corrections 50%', { timeout: 20000 }).then(() => true, () => false);
    check(`${width} marking: the real page's stage from the server, with its percent`, staged && await way.page.$eval('app-analysis-progress [role="progressbar"]', bar => bar.getAttribute('aria-valuenow')) === '50');
    await shot(way.page, width, 'marking-stage');
    // The page is the result page from the start: wait until the result itself is in (its announcement).
    await way.page.waitForFunction(() => document.querySelector('[data-trial-ready]')?.textContent.trim() === 'Your result is ready.', { timeout: 30000 }); await settled(way.page);
    check(`${width} calls in order, the second question gives the result`, way.calls.map(call => call.name).join() === 'status,start,image-check,submit,result,result', way.calls.map(call => call.name));
    check(`${width} the file name is not sent`, way.calls.filter(call => ['image-check', 'submit'].includes(call.name)).every(call => !call.body.includes('invented-essay')));
    const stored = await way.page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }));
    check(`${width} localStorage: exactly the two trial keys, no text`, Object.keys(stored.local).filter(key => /trial/i.test(key)).sort().join() === 'comarker:free-trial-token,comarker:free-trial-visitor'
      && !/summer/.test(JSON.stringify(stored)), { local: Object.keys(stored.local), session: Object.keys(stored.session) });

    // 3. The result.
    const html = await way.page.content(), text = await words(way.page);
    // The locks hold fixed placeholders (free-trial-placeholders.ts, the same for everyone); the rest of the page may show no score.
    const unlocked = await way.page.evaluate(() => {
      const walker = document.createTreeWalker(document.querySelector('app-free-trial'), NodeFilter.SHOW_TEXT);
      let all = '';
      while (walker.nextNode()) if (!walker.currentNode.parentElement.closest('[data-locked-placeholder]')) all += ` ${walker.currentNode.nodeValue}`;
      return all.replace(/\s+/g, ' ');
    });
    const locks = await way.page.$$eval('[data-locked-placeholder]', nodes => nodes.map(node => node.getAttribute('aria-hidden') === 'true' && node.hasAttribute('inert')));
    check(`${width} result: no score, no feedback, no hidden words anywhere in the page`, !/8787|SECRET/.test(html) && !/\b\d+\s*(%|\/\s*\d+)/.test(unlocked));
    check(`${width} result: the three marks, the locked words and the locked parts, each hidden from screen readers and the keyboard`,
      (await way.page.$$('.correction-highlight')).length === 4 && text.includes('+64 more words locked') && locks.length >= 8 && locks.every(Boolean), { locks, text: text.slice(0, 200) });
    check(`${width} result: the heading has the focus, no sideways scrolling`, await way.page.evaluate(() => document.activeElement.textContent === 'Your free result') && await overflow(way.page) <= 0);
    check(`${width} result: does not say that anything unlocks it`, !/\bunlock|upgrade|\bbuy/i.test(text));
    await way.page.evaluate(() => scrollTo(0, 0)); await shot(way.page, width, 'result');
    await way.page.focus('.correction-highlight'); await way.page.keyboard.press('Enter');
    await new Promise(done => setTimeout(done, 300));
    check(`${width} result: a mark opens its correction from the keyboard`, await way.page.$eval('.transcript-tooltip', card => card.innerText.includes('went') && card.getBoundingClientRect().height > 0));
    await way.page.screenshot({ path: path.join(outDir, `result-correction-${width}.png`) });
    await way.page.reload(); await way.page.waitForFunction(() => document.querySelector('[data-trial-ready]')?.textContent.trim() === 'Your result is ready.', { timeout: 20000 });
    check(`${width} result: there again after a reload, without a new try`, way.calls.filter(call => call.name === 'start').length === 1);
    await way.close();
  }

  async function states(width) {
    for (const [name, answers, text] of [['closed-off', { status: ok({ enabled: false, available: false }) }, 'The free try is not available right now'],
      ['closed-unavailable', { status: ok({ enabled: true, available: false }) }, 'No free tries available right now'], ['closed-offline', { status: 'offline' }, 'We could not reach Rubrilo']]) {
      const tab = await open(width, '/try', answers);
      check(`${width} ${name}`, await says(tab.page, text) && !(await tab.page.$('[data-trial-form]')) && await overflow(tab.page) <= 0);
      await shot(tab.page, width, `state-${name}`); await tab.close();
    }
    for (const [name, [answers, text]] of Object.entries(SENT)) {
      const tab = await open(width, '/try', answers); await fill(tab.page);
      const said = await says(tab.page, text), all = await words(tab.page);
      check(`${width} ${name}: says what happened, no code, no sideways scrolling`, said && !/TRIAL_|RATE_LIMITED|\b(4|5)\d\d\b/.test(all) && await overflow(tab.page) <= 0, all.slice(0, 300));
      await shot(tab.page, width, `state-${name}`); await tab.close();
    }
    const tab = await open(width, '/try', { ...START, 'image-check': 'hang' }); await fill(tab.page);
    check(`${width} checking: the real upload's panel asks to keep the page open`, await says(tab.page, 'Keep this page open until it finishes.'));
    await tab.page.keyboard.press('Escape'); for (let i = 0; i < 4; i += 1) await tab.page.keyboard.press('Tab');
    const panel = await tab.page.evaluate(() => { const dialog = document.querySelector('dialog[data-trial-blocker]');
      return { open: dialog?.open, modal: dialog?.matches(':modal'), title: dialog?.querySelector('h2')?.textContent.trim(), focusInside: dialog?.contains(document.activeElement) || document.activeElement === document.body }; });
    check(`${width} checking: a modal panel; Escape does not close it and Tab stays inside it`, panel.open && panel.modal && panel.title === 'Checking your page' && panel.focusInside, panel);
    await shot(tab.page, width, 'state-checking'); await tab.close();
  }

  try {
    for (const width of WIDTHS) await Promise.all([atWidth(width), states(width)]);
    report.hosts = Object.fromEntries(Object.entries(report.hosts).map(([url, hosts]) => [url, [...hosts]]));
    const extra = report.hosts['/try'].filter(host => !report.hosts['/'].includes(host));
    check('/try asks no outside host that the landing page does not ask', extra.length === 0, extra);
    report.console = Object.entries(report.console.reduce((all, line) => ({ ...all, [line]: (all[line] || 0) + 1 }), {}));
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
    const failed = report.checks.filter(item => !item.ok).length;
    console.log(`${report.checks.length - failed} of ${report.checks.length} checks passed`); console.log(JSON.stringify({ hosts: report.hosts, console: report.console }, null, 1));
    process.exitCode = failed ? 1 : 0;
  } finally { fs.rmSync(essay, { force: true }); await browser.close(); servers.forEach(server => server.close()); }
}
main().catch(error => { console.error(error); process.exit(1); });
