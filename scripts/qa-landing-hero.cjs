'use strict';
// Landing page hero in a production build: the dashboard picture is shown whole, the hero "Get Started" row does not move when
// "Try for free" appears, and both new "Get Started" links open /login. Widths 360, 768, 1280, 1920 (checked) and 320 (reported only).
//   node scripts/qa-landing-hero.cjs <buildDir> <outDir>
// <buildDir> is dist/rozna-comarker-fe/browser after `npm run build:prod`. Puppeteer comes from QA_MODULES (default ../../backend/node_modules).
// No real network: every request that is not to this machine is answered here. The Google Fonts request is answered with a local stand-in
// for Poppins (QA_FONT=wide: Verdana, wider than Poppins, the default; QA_FONT=narrow: Arial), so the button widths are close to real ones.
const fs = require('fs');
const http = require('http');
const path = require('path');
const puppeteer = require(path.join(path.resolve(process.env.QA_MODULES || path.resolve(__dirname, '../../backend/node_modules')), 'puppeteer'));
const [buildDir, outDir] = process.argv.slice(2);
if (!buildDir || !outDir) { console.error('usage: node scripts/qa-landing-hero.cjs <buildDir> <outDir>'); process.exit(2); }
const WIDTHS = [360, 768, 1280, 1920];
const REPORT_ONLY = [320];
const FONT = process.env.QA_FONT === 'narrow' ? ['Arial', 'Arial Bold'] : ['Verdana', 'Verdana Bold'];
setTimeout(() => { console.error('qa-landing-hero: watchdog (6 min), stopping'); process.exit(2); }, 6 * 60 * 1000).unref();

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
const FONT_CSS = `@font-face{font-family:'Poppins';src:local('${FONT[0]}');font-weight:100 500}@font-face{font-family:'Poppins';src:local('${FONT[1]}');font-weight:600 900}`;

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

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const server = await serve(buildDir, 4483);
  const origin = 'http://127.0.0.1:4483';
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const report = { font: FONT[0], checks: [], info: [], console: [] };
  const check = (name, pass, detail) => { report.checks.push({ name, ok: Boolean(pass), detail }); if (!pass) console.log(`FAIL ${name} ${JSON.stringify(detail)}`); };

  /** The landing page with the trial `on` or off; the trial status answer waits `delay` ms (the guest status answers at once). */
  async function open(width, on, delay = 0) {
    const context = await browser.createBrowserContext(), page = await context.newPage();
    await page.setViewport({ width, height: 900, isMobile: width < 700, hasTouch: width < 700 });
    await page.setRequestInterception(true);
    page.on('request', request => {
      const target = new URL(request.url());
      if (target.origin === origin && !target.pathname.includes('/api/')) return request.continue();
      if (target.protocol === 'data:' || target.protocol === 'blob:') return request.continue();
      const cors = { 'Access-Control-Allow-Origin': request.headers().origin || origin, 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
      if (request.method() === 'OPTIONS') return request.respond({ status: 204, headers: cors, body: '' });
      const json = body => request.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
      if (target.pathname.endsWith('/api/trial/status')) {
        const answer = () => json({ success: true, data: on ? { enabled: true, available: true } : { enabled: false, available: false } }).catch(() => {});
        return delay ? void setTimeout(answer, delay) : answer();
      }
      if (target.pathname.includes('/api/')) return json({ data: { enabled: false } });
      if (target.host === 'fonts.googleapis.com') return request.respond({ status: 200, headers: cors, contentType: 'text/css', body: FONT_CSS });
      return request.respond({ status: 200, headers: cors, contentType: 'text/css', body: '' });
    });
    page.on('console', message => { if (message.type() === 'error') report.console.push(`${width} ${on ? 'on' : 'off'} ${message.text()}`); });
    page.on('pageerror', error => report.console.push(`${width} PAGE ERROR ${error.message}`));
    await page.goto(origin + '/', { waitUntil: 'load' });
    await page.waitForSelector('#home h1', { timeout: 20000 });
    await page.evaluate(() => Promise.all([document.fonts.ready, document.querySelector('#home picture img').decode().catch(() => {})]));
    await new Promise(done => setTimeout(done, 600));
    return { page, close: () => context.close() };
  }

  const measure = page => page.evaluate(() => {
    const box = el => el && el.getBoundingClientRect();
    const img = box(document.querySelector('#home picture img')), green = box(document.querySelector('#about-us'));
    const row = document.querySelector('#home [data-hero-actions]');
    return {
      pictureTop: Math.round(img.top + scrollY), pictureHeight: Math.round(img.height), greenTop: Math.round(green.top + scrollY),
      hidden: Math.round(img.bottom - green.top),
      row: row ? { height: Math.round(box(row).height), gap: parseFloat(getComputedStyle(row).columnGap) || 0, padding: [...row.querySelectorAll('a')].map(a => parseFloat(getComputedStyle(a).paddingLeft)), room: Math.round(box(row.parentElement).width), widths: [...row.querySelectorAll('a')].map(a => Math.round(box(a).width)), links: [...row.querySelectorAll('a')].map(a => [a.textContent.trim(), a.getAttribute('href')]) } : null,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      font: getComputedStyle(document.querySelector('#home h1')).fontFamily,
    };
  });
  const shot = async (page, name, upTo) => page.screenshot({ path: path.join(outDir, `${name}.png`), clip: { x: 0, y: 0, width: page.viewport().width, height: upTo + 360 } });
  const opensLogin = async (page, selector) => {
    if (!await page.$(selector)) return 'no such link';
    await page.$eval(selector, el => el.scrollIntoView({ block: 'center' }));
    await page.click(selector);
    await page.waitForFunction(() => location.pathname === '/login', { timeout: 10000 }).catch(() => {});
    return page.evaluate(() => location.pathname);
  };

  try {
    for (const width of [...WIDTHS, ...REPORT_ONLY]) {
      const reportOnly = REPORT_ONLY.includes(width);
      const off = await open(width, false), offAt = await measure(off.page);
      await shot(off.page, `hero-${width}-off`, offAt.greenTop); await off.close();
      // The trial answer is held back 1.5 s: measure before it, then after the button has appeared.
      const on = await open(width, true, 1500), before = await measure(on.page);
      await on.page.waitForSelector('[data-try-for-free]', { timeout: 10000 }).catch(() => {});
      const after = await measure(on.page);
      await shot(on.page, `hero-${width}-on`, after.greenTop); await on.close();
      const item = { width, off: offAt, beforeAnswer: before, on: after };
      if (reportOnly) { report.info.push(item); continue; }
      check(`${width} off: the picture is shown whole`, offAt.hidden <= 0, offAt.hidden);
      check(`${width} on: the picture is shown whole`, after.hidden <= 0, after.hidden);
      check(`${width} off: one row with only Get Started (to /login)`, JSON.stringify(offAt.row?.links) === JSON.stringify([['Get Started', '/login']]), offAt.row);
      check(`${width} on: the row holds Get Started then Try for free`, JSON.stringify(after.row?.links) === JSON.stringify([['Get Started', '/login'], ['Try for free', '/try']]), after.row);
      check(`${width} on: nothing moves when Try for free appears`, before.pictureTop === after.pictureTop && before.greenTop === after.greenTop && before.row?.height === after.row?.height,
        { before: [before.pictureTop, before.greenTop, before.row?.height], after: [after.pictureTop, after.greenTop, after.row?.height] });
      check(`${width} off and on: the green section starts at the same place`, offAt.greenTop === after.greenTop, [offAt.greenTop, after.greenTop]);
      const narrow = width < 640, want = narrow ? { padding: 16, gap: 8 } : { padding: 24, gap: 16 };
      check(`${width} on: buttons have ${want.padding} px side padding and a ${want.gap} px gap`, after.row && after.row.padding.every(p => p === want.padding) && after.row.gap === want.gap, after.row && { padding: after.row.padding, gap: after.row.gap });
      check(`${width} off and on: no sideways scrolling`, offAt.overflow <= 0 && after.overflow <= 0, [offAt.overflow, after.overflow]);
      report.info.push(item);
    }
    for (const width of [360, 1280]) {
      const hero = await open(width, false);
      check(`${width} hero Get Started opens /login`, await opensLogin(hero.page, '#home [data-hero-actions] a') === '/login', width);
      await hero.close();
      const bottom = await open(width, false);
      check(`${width} bottom Get Started opens /login`, await opensLogin(bottom.page, 'section[aria-labelledby="cta-heading"] a') === '/login', width);
      await bottom.close();
    }
    report.console = Object.entries(report.console.reduce((all, line) => ({ ...all, [line]: (all[line] || 0) + 1 }), {}));
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
    const failed = report.checks.filter(item => !item.ok).length;
    console.log(`${report.checks.length - failed} of ${report.checks.length} checks passed (font stand-in ${FONT[0]})`);
    for (const item of report.info) console.log(`${item.width}: off ${JSON.stringify({ hidden: item.off.hidden, greenTop: item.off.greenTop, row: item.off.row?.height, overflow: item.off.overflow })} on ${JSON.stringify({ hidden: item.on.hidden, greenTop: item.on.greenTop, row: item.on.row?.height, buttons: item.on.row?.widths, gap: item.on.row?.gap, needed: item.on.row && item.on.row.widths.reduce((a, b) => a + b, 0) + item.on.row.gap, room: item.on.row?.room, overflow: item.on.overflow, movedBy: item.on.pictureTop - item.beforeAnswer.pictureTop })}`);
    console.log('console errors:', JSON.stringify(report.console));
    process.exitCode = failed ? 1 : 0;
  } finally { await browser.close(); server.close(); }
}
main().catch(error => { console.error(error); process.exit(1); });
