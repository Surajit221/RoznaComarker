'use strict';
// Terms of Use and Privacy Policy pages (/terms, /privacy and the old /term-and-condition, /privacy-policy), and the logo link on the
// sign-in page, in a production build.
//   node scripts/qa-legal-pages.cjs <buildDir> <outDir> [baseBuildDir]
// <buildDir> is dist/rozna-comarker-fe/browser after `npm run build:prod`. With [baseBuildDir] (a build of the commit before these
// changes) it also checks that the sign-in logo sits at exactly the same place and size as before it became a link.
// Puppeteer is loaded from QA_MODULES (a node_modules folder that has it), default ../../backend/node_modules.
// No real network: every request that is not to this machine is answered here (API: empty JSON with CORS headers; fonts: empty CSS;
// anything else: empty 204) and its host is listed in the report.
const fs = require('fs');
const http = require('http');
const path = require('path');
const MODULES = path.resolve(process.env.QA_MODULES || path.resolve(__dirname, '../../backend/node_modules'));
const puppeteer = require(path.join(MODULES, 'puppeteer'));
const [buildDir, outDir, baseDir] = process.argv.slice(2);
if (!buildDir || !outDir) { console.error('usage: node scripts/qa-legal-pages.cjs <buildDir> <outDir> [baseBuildDir]'); process.exit(2); }
const WIDTHS = [360, 768, 1280];
const PAGES = [
  { url: '/terms', h1: 'Terms of Use', title: 'Terms of Use · Rubrilo' },
  { url: '/privacy', h1: 'Privacy Policy', title: 'Privacy Policy · Rubrilo' },
  { url: '/term-and-condition', h1: 'Terms of Use', title: 'Terms of Use · Rubrilo' },
  { url: '/privacy-policy', h1: 'Privacy Policy', title: 'Privacy Policy · Rubrilo' },
];
const PLACEHOLDER = /\[[^\]\n]{0,60}\]|\bTODO\b|\bTBD\b|lorem ipsum|placeholder|\bXXX\b|\bDPO\b|data protection officer|EU representative|UK representative/i;
setTimeout(() => { console.error('qa-legal-pages: watchdog (10 min), stopping'); process.exit(2); }, 10 * 60 * 1000).unref();

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };
function serve(dir, port) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const clean = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = path.join(root, clean);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve, reject) => { server.listen(port, '127.0.0.1', () => resolve(server)); server.on('error', reject); });
}

const external = new Set();
async function newPage(browser, origin, log) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await page.setRequestInterception(true);
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.origin === origin || url.protocol === 'data:' || url.protocol === 'blob:') return req.continue();
    external.add(url.host);
    const from = req.headers().origin || origin;
    const cors = { 'Access-Control-Allow-Origin': from, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
    if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: cors, body: '' });
    if (url.pathname.includes('/api/')) return req.respond({ status: 200, headers: cors, contentType: 'application/json', body: '{}' });
    if (/fonts\.googleapis\.com$/.test(url.host)) return req.respond({ status: 200, headers: cors, contentType: 'text/css', body: '' });
    return req.respond({ status: 204, headers: cors, body: '' });
  });
  page.on('console', msg => { if (msg.type() === 'error') log.push(`console: ${msg.text()} @ ${page.url()}`); });
  page.on('pageerror', err => log.push(`pageerror: ${err.message} @ ${page.url()}`));
  page.on('requestfailed', req => log.push(`requestfailed: ${req.url()} ${req.failure() && req.failure().errorText}`));
  return page;
}
const settle = page => page.waitForFunction(() => document.querySelector('app-legal-document main section[id]') || document.querySelector('app-login-pages img'), { timeout: 20000 })
  .then(() => new Promise(resolve => setTimeout(resolve, 600)));

// Where a section sits after the page has scrolled to it: its heading must be in view, just below the sticky bar.
const sectionPlace = (page, id) => page.evaluate(sectionId => {
  const bar = document.querySelector('app-legal-document .bar').getBoundingClientRect();
  const heading = document.getElementById(sectionId).querySelector('h2').getBoundingClientRect();
  return { barBottom: Math.round(bar.bottom), headingTop: Math.round(heading.top), viewport: innerHeight, focused: document.activeElement && document.activeElement.closest('section') ? document.activeElement.closest('section').id : null };
}, id);
// Smooth scrolling on a long page takes over a second: wait until the page has stopped moving (300 ms with no change, at most 6 s).
const still = page => page.evaluate(() => new Promise(resolve => {
  let last = -1, same = 0; const started = Date.now();
  const tick = () => { if (scrollY === last) same++; else { same = 0; last = scrollY; } if (same >= 6 || Date.now() - started > 6000) resolve(); else setTimeout(tick, 50); };
  tick();
}));
const inView = place => place.headingTop >= place.barBottom - 1 && place.headingTop < place.barBottom + 120 && place.headingTop < place.viewport;

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const servers = [await serve(buildDir, 4471)];
  if (baseDir) servers.push(await serve(baseDir, 4472));
  const origin = 'http://127.0.0.1:4471', baseOrigin = 'http://127.0.0.1:4472';
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const report = { checks: [], consoleErrors: [], externalHostsAnsweredLocally: [] };
  const check = (name, ok, detail) => { report.checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ' ' + JSON.stringify(detail)}`); };
  try {
    const page = await newPage(browser, origin, report.consoleErrors);
    // 1. Every address, every width: right page at the same address, no horizontal overflow, no placeholder text, real contact details.
    for (const width of WIDTHS) {
      await page.setViewport({ width, height: 900 });
      for (const target of PAGES) {
        await page.goto(origin + target.url, { waitUntil: 'networkidle0' });
        await settle(page);
        const facts = await page.evaluate(() => ({
          path: location.pathname, h1: document.querySelector('h1') && document.querySelector('h1').textContent.trim(), title: document.title,
          overflow: document.documentElement.scrollWidth - innerWidth, text: document.body.innerText,
          logo: [...document.querySelectorAll('app-legal-document .bar a[aria-label="Rubrilo home"]')].map(a => a.getAttribute('href')),
          oldNavbar: !!document.querySelector('app-navbar-no-menu-lp'),
          mail: [...document.querySelectorAll('a[href^="mailto:"]')].map(a => a.getAttribute('href')),
          whatsapp: [...document.querySelectorAll('a[href*="wa.me"]')].map(a => `${a.getAttribute('href')}|${a.target}|${a.rel}`),
        }));
        const label = `${target.url} @${width}`;
        check(`${label}: page and address`, facts.path === target.url && facts.h1 === target.h1 && facts.title === target.title && !facts.oldNavbar, { path: facts.path, h1: facts.h1, title: facts.title });
        check(`${label}: no horizontal overflow`, facts.overflow <= 0, { overflow: facts.overflow });
        const found = facts.text.match(PLACEHOLDER);
        check(`${label}: no placeholder text`, !found, found ? found[0] : undefined);
        check(`${label}: logo links home`, facts.logo.length === 1 && facts.logo[0] === '/', facts.logo);
        check(`${label}: contact details`, facts.mail.length > 0 && facts.mail.every(m => m === 'mailto:support@roznahub.com')
          && facts.whatsapp.length > 0 && facts.whatsapp.every(w => w === 'https://wa.me/96890188959|_blank|noopener noreferrer'), { mail: [...new Set(facts.mail)], whatsapp: [...new Set(facts.whatsapp)] });
        if (target.url === '/terms' || target.url === '/privacy') {
          await page.screenshot({ path: path.join(outDir, `${target.url.slice(1)}-${width}.png`) });
          if (width === 360) {
            const toc = await page.evaluate(() => { const b = document.querySelector('.tocBtn'); return { shown: !!b && b.offsetParent !== null, expanded: b && b.getAttribute('aria-expanded') }; });
            await page.click('.tocBtn');
            await new Promise(resolve => setTimeout(resolve, 200));
            const opened = await page.evaluate(() => ({ expanded: document.querySelector('.tocBtn').getAttribute('aria-expanded'), shown: document.querySelector('#toc').getBoundingClientRect().height > 0 }));
            await page.screenshot({ path: path.join(outDir, `${target.url.slice(1)}-${width}-contents.png`) });
            check(`${label}: contents button opens the list`, toc.shown && toc.expanded === 'false' && opened.expanded === 'true' && opened.shown, { toc, opened });
          }
        }
      }
    }

    // 2. Keyboard, anchors, highlight, print, back to top, links between the pages, at 768 and 1280 (and anchors at 360).
    for (const width of WIDTHS) {
      await page.setViewport({ width, height: 900 });
      await page.goto(origin + '/privacy', { waitUntil: 'networkidle0' });
      await settle(page);
      if (width === 1280) {
        await page.keyboard.press('Tab');
        const skip = await page.evaluate(() => document.activeElement && document.activeElement.textContent.trim());
        await page.keyboard.press('Enter');
        await new Promise(resolve => setTimeout(resolve, 300));
        const afterSkip = await page.evaluate(() => ({ id: document.activeElement && document.activeElement.id, path: location.pathname + location.hash }));
        check('skip link is the first Tab stop and moves focus to the text', skip === 'Skip to content' && afterSkip.id === 'content' && afterSkip.path === '/privacy#content', { skip, afterSkip });
        await page.goto(origin + '/privacy', { waitUntil: 'networkidle0' });
        await settle(page);
        await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
        const logoFocus = await page.evaluate(() => { const a = document.activeElement; const s = getComputedStyle(a); return { label: a.getAttribute('aria-label'), href: a.getAttribute('href'), outline: `${s.outlineStyle} ${s.outlineWidth}` }; });
        check('logo link is the second Tab stop, with a visible focus ring', logoFocus.label === 'Rubrilo home' && logoFocus.href === '/' && !/^none/.test(logoFocus.outline), logoFocus);
        await page.screenshot({ path: path.join(outDir, 'privacy-1280-logo-focus.png'), clip: { x: 0, y: 0, width: 1280, height: 120 } });
      }
      // Contents link: scrolls (no navigation), heading just below the sticky bar, focus on the heading, #id in the address.
      if (width <= 900) { await page.click('.tocBtn'); await new Promise(resolve => setTimeout(resolve, 200)); } // a toggle up to 900 px
      await page.click('#toc a[href$="#children"]');
      await still(page);
      const place = await sectionPlace(page, 'children');
      const where = await page.evaluate(() => location.pathname + location.hash);
      check(`@${width} contents link lands on the section below the sticky bar`, inView(place) && place.focused === 'children' && where === '/privacy#children', { ...place, where });
      if (width === 1280) await page.screenshot({ path: path.join(outDir, 'privacy-1280-children.png') });
      // Highlight follows scrolling.
      if (width !== 360) {
        await page.evaluate(() => { const s = document.getElementById('retention'); scrollTo({ top: s.getBoundingClientRect().top + scrollY - 100, behavior: 'instant' }); });
        await still(page); await new Promise(resolve => setTimeout(resolve, 300));
        const on = await page.evaluate(() => [...document.querySelectorAll('#toc a.on')].map(a => a.getAttribute('href')));
        check(`@${width} contents highlight follows scrolling`, on.length === 1 && on[0].endsWith('#retention'), on);
      }
      // Print and back to top.
      await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
      await still(page);
      await page.click('[data-print]');
      const printed = await page.evaluate(() => window.__printed);
      check(`@${width} print button opens the print dialog once`, printed === 1, printed);
      await page.evaluate(() => scrollTo({ top: 3000, behavior: 'instant' }));
      await still(page);
      const topShown = await page.$('[data-top]');
      if (topShown) { await page.click('[data-top]'); await still(page); }
      const scrollY = await page.evaluate(() => scrollY);
      check(`@${width} back to top`, !!topShown && scrollY < 5, { shown: !!topShown, scrollY });
    }

    // 3. Opening an address with #id, after the router's jump to the top; links between the two pages; the logo goes home.
    await page.setViewport({ width: 1280, height: 900 });
    for (const [url, id] of [['/privacy#children', 'children'], ['/terms#ai', 'ai'], ['/privacy-policy#retention', 'retention']]) {
      await page.goto(origin + url, { waitUntil: 'networkidle0' });
      await settle(page);
      await still(page);
      const place = await sectionPlace(page, id);
      check(`open ${url}: the section is in view below the bar`, inView(place), place);
    }
    await page.goto(origin + '/terms', { waitUntil: 'networkidle0' });
    await settle(page);
    await page.click('a[href="/privacy#children"]');
    await page.waitForFunction(() => location.pathname === '/privacy' && document.getElementById('children'), { timeout: 10000 });
    await still(page);
    const crossed = await sectionPlace(page, 'children');
    check('Terms link to /privacy#children lands on that section', inView(crossed), crossed);
    await page.click('app-legal-document .bar a[aria-label="Rubrilo home"]');
    await page.waitForFunction(() => location.pathname === '/', { timeout: 10000 });
    check('logo on the legal pages goes to the landing page', true, '/');
    await page.goto(origin + '/', { waitUntil: 'networkidle0' });
    await new Promise(resolve => setTimeout(resolve, 1500));
    const footer = await page.evaluate(() => [...document.querySelectorAll('app-footer-lp a')].map(a => `${a.textContent.trim()}|${a.getAttribute('href')}`));
    check('landing footer links to /privacy and /terms and shows the contact details', footer.includes('Privacy Policy|/privacy') && footer.includes('Terms of Use|/terms')
      && footer.includes('support@roznahub.com|mailto:support@roznahub.com') && footer.some(f => f.startsWith('WhatsApp +968 90188959|https://wa.me/96890188959')), footer);

    // 4. Sign-in page logo: a link to "/", keyboard reachable, and (with a base build) the same place and size as before.
    for (const width of WIDTHS) {
      await page.setViewport({ width, height: 900 });
      await page.goto(origin + '/login', { waitUntil: 'networkidle0' });
      await settle(page);
      const logo = await page.evaluate(() => { const img = document.querySelector('img.login-brand__logo'); const r = img.getBoundingClientRect(); const a = img.closest('a');
        return { box: [r.x, r.y, r.width, r.height].map(Math.round), href: a && a.getAttribute('href'), label: a && a.getAttribute('aria-label') }; });
      await page.screenshot({ path: path.join(outDir, `login-${width}.png`) });
      check(`/login @${width}: logo links home`, logo.href === '/' && logo.label === 'Rubrilo home', logo);
      if (baseDir) {
        const basePage = await newPage(browser, baseOrigin, report.consoleErrors);
        await basePage.setViewport({ width, height: 900 });
        await basePage.goto(baseOrigin + '/login', { waitUntil: 'networkidle0' });
        await settle(basePage);
        const baseBox = await basePage.evaluate(() => { const r = document.querySelector('img.login-brand__logo').getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); });
        await basePage.screenshot({ path: path.join(outDir, `login-${width}-base.png`) });
        await basePage.close();
        check(`/login @${width}: logo at the same place and size as base`, JSON.stringify(baseBox) === JSON.stringify(logo.box), { base: baseBox, branch: logo.box });
      }
      if (width === 1280) {
        let reached = null;
        for (let i = 0; i < 6 && !reached; i++) { await page.keyboard.press('Tab'); reached = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label') === 'Rubrilo home' ? getComputedStyle(document.activeElement).outlineStyle : null); }
        check('/login: logo link reachable by keyboard, with a focus ring', reached && reached !== 'none', reached);
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => location.pathname === '/', { timeout: 10000 }).catch(() => {});
        check('/login: Enter on the logo goes to the landing page', (await page.evaluate(() => location.pathname)) === '/', await page.evaluate(() => location.pathname));
      }
    }
  } finally {
    await browser.close();
    servers.forEach(server => server.close());
  }
  report.externalHostsAnsweredLocally = [...external].sort();
  check('zero console errors', report.consoleErrors.length === 0, report.consoleErrors);
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
  const failed = report.checks.filter(c => !c.ok).length;
  console.log(`\n${report.checks.length - failed} passed, ${failed} failed; external hosts answered locally: ${report.externalHostsAnsweredLocally.join(', ') || 'none'}`);
  process.exitCode = failed ? 1 : 0;
}
main().catch(error => { console.error(error); process.exit(1); });
