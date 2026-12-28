'use strict';
// Real-browser QA of auto-renewal at checkout and on Account & Plan, against the real backend code in-process with an in-memory database and
// a FAKE PayPal (server calls and browser SDK). No real network call is made: any non-local fetch throws. Synthetic people only.
//   node scripts/qa-auto-renewal.cjs [outputDir]   (needs the backend next to this repo, or QA_BACKEND, and npm run build:prod)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const BACKEND = path.resolve(process.env.QA_BACKEND || path.join(__dirname, '../../backend'));
const FRONT_PORT = 4431;
Object.assign(process.env, { JWT_SECRET: 'auto-renewal-qa', NODE_ENV: 'test', FRONTEND_URL: `http://localhost:${FRONT_PORT}`, PAYMENT_PROVIDER: 'paypal', PAYPAL_ENV: 'sandbox',
  PAYPAL_AUTO_RENEWAL_ENABLED: 'true', PAYPAL_SANDBOX_CLIENT_ID: 'qa-client', PAYPAL_SANDBOX_CLIENT_SECRET: 'qa-not-a-secret', PAYPAL_SANDBOX_PRODUCT_ID: 'P',
  UPLOAD_BASE_PATH: `uploads/auto-renewal-qa-${process.pid}`, SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000',
  AUTH_WRITE_RATE_LIMIT_MAX: '100000', BASELINE_RATE_LIMIT_MAX: '1000000', SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000' });
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const host = new URL(String(url?.url || url)).hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`);
  return localFetch(url, init);
};
globalThis.jest = { fn: impl => (...args) => impl(...args), mock: () => {} };
const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express'), puppeteer = need('node_modules/puppeteer');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric', 'error']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const { PayPalClient } = need('src/services/paypal/paypalClient.service');
const app = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { signTestJwt } = need('tests/helpers/auth');
const Plan = need('src/models/Plan'), User = need('src/models/user.model'), Entitlement = need('src/models/PlanEntitlement');
const Renewals = need('src/models/AutoRenewalSubscription'), PlanPrice = need('src/models/PayPalPlanPrice');

const out = path.resolve(process.argv[2] || path.join(__dirname, '../../output/auto-renewal-qa'));
const build = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const VIEWPORTS = [{ name: '360', width: 360, height: 740, hasTouch: true }, { name: '768', width: 768, height: 1024, hasTouch: true }, { name: '1280', width: 1280, height: 900 }];
setTimeout(() => { console.error('qa-auto-renewal: watchdog (3 min), stopping'); process.exit(2); }, 180000).unref();
const failures = [], notes = []; let steps = 0;
const step = (name, ok, detail) => { steps += 1; if (!ok) failures.push(detail === undefined ? name : `${name}: ${JSON.stringify(detail).slice(0, 400)}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitFor = async fn => { const end = Date.now() + 15000; while (Date.now() < end) { if (await Promise.resolve(fn()).catch(() => false)) return true; await sleep(100); } return false; };

// ---- The fake PayPal ----
const remote = new Map(); const planPrices = new Map([['P-QA', '9.99']]); let paypalDown = false;
Object.assign(PayPalClient.prototype, {
  async getPlan(id) { return { id, status: 'ACTIVE', product_id: 'P', payment_preferences: {}, billing_cycles: [{ tenure_type: 'REGULAR', sequence: 1, total_cycles: 0,
    frequency: { interval_unit: 'MONTH', interval_count: 1 }, pricing_scheme: { fixed_price: { value: planPrices.get(id), currency_code: 'USD' } } }] }; },
  async createPlan(payload) { if (paypalDown) throw Object.assign(new Error('down'), { code: 'PAYPAL_API_ERROR', statusCode: 502 });
    const id = `P-QA${planPrices.size + 1}`; planPrices.set(id, payload.billing_cycles[0].pricing_scheme.fixed_price.value); return { id }; },
  async createSubscription(payload) { const id = `I-QA${remote.size + 1}`; remote.set(id, { id, status: 'APPROVAL_PENDING', transactions: [], ...payload }); return { id, links: [] }; },
  async getSubscription(id) { return remote.get(id); },
  async listSubscriptionTransactions(id) { return { transactions: remote.get(id).transactions }; },
  async cancelSubscription(id) { remote.get(id).status = 'CANCELLED'; }
});
const approve = id => { const sub = remote.get(id); sub.status = 'ACTIVE'; sub.billing_info = { next_billing_time: new Date(Date.now() + 30 * 86400000).toISOString() };
  setTimeout(() => sub.transactions.push({ id: `S-${id}`, status: 'COMPLETED', time: new Date().toISOString(), amount_with_breakdown: { gross_amount: { value: planPrices.get(sub.plan_id), currency_code: 'USD' } } }), 1500); };
const fakeSdk = namespace => `window[${JSON.stringify(namespace)}]={FUNDING:{PAYPAL:'paypal',CARD:'card'},Buttons:o=>({isEligible:()=>true,close(){},render(s){
  const b=document.createElement('button');b.type='button';b.textContent=(o.createSubscription?'Subscribe with ':'Pay with ')+o.fundingSource;b.style.cssText='width:100%;min-height:44px';
  b.dataset.fake=(o.createSubscription?'sub-':'once-')+o.fundingSource;b.onclick=async()=>{try{const id=await o.createSubscription();await window.qaApprove(id);await o.onApprove({subscriptionID:id})}catch(e){o.onError(e)}};
  document.querySelector(s).appendChild(b);return Promise.resolve()}})};`;

(async () => {
  fs.mkdirSync(out, { recursive: true });
  await connectInMemoryMongo({ replicaSet: true });
  const features = { essayAnalysesPerMonth: 30, maxClasses: 20, storageMB: 2048 };
  const free = await Plan.create({ name: 'Free', slug: 'free', price: 0, currency: 'USD', isActive: true, features });
  const essential = await Plan.create({ name: 'Essential Monthly', slug: 'essential_monthly', price: 9.99, currency: 'USD', billingInterval: 'month', isActive: true,
    features: { ...features, essayAnalysesPerMonth: 100 }, display: { title: 'Essential', description: 'For one teacher', priceLabel: '$9.99', cta: 'Choose' } });
  await PlanPrice.create({ providerEnvironment: 'sandbox', planSlug: 'essential_monthly', billingPeriod: 'monthly', amount: '9.99', currency: 'USD', status: 'ready', providerPlanId: 'P-QA' });
  const frontend = express(); frontend.use(express.static(build)); frontend.get(/.*/, (_req, res) => res.sendFile(path.join(build, 'index.html')));
  const listen = (server, port) => new Promise((resolve, reject) => { const l = server.listen(port, () => resolve(l)); l.on('error', reject); });
  const apiServer = await listen(app, 0), site = await listen(frontend, FRONT_PORT);
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });

  async function openAs(viewport, role) {
    const v = viewport.name; const person = await User.create({ firebaseUid: crypto.randomUUID(), email: `${crypto.randomUUID()}@example.com`, role, displayName: role, plan: free._id });
    const context = await browser.createBrowserContext(); const page = await context.newPage(); const errors = [];
    await page.setViewport({ width: viewport.width, height: viewport.height, hasTouch: !!viewport.hasTouch, isMobile: !!viewport.hasTouch });
    await page.evaluateOnNewDocument(jwt => localStorage.setItem('backend_jwt', jwt), signTestJwt({ id: person._id, role, firebaseUid: person.firebaseUid }));
    await page.exposeFunction('qaApprove', approve);
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text().slice(0, 200)); });
    page.on('pageerror', error => errors.push(`pageerror: ${error.message.slice(0, 200)}`));
    page.on('response', res => { const target = new URL(res.url()); if (target.pathname.startsWith('/api/') && res.status() >= 400) notes.push(`${v} ${res.request().method()} ${target.pathname} ${res.status()}`); });
    await page.setRequestInterception(true);
    page.on('request', req => {
      const target = new URL(req.url());
      if (target.pathname.startsWith('/api/')) return req.continue({ url: `${apiBase}${target.pathname}${target.search}` });
      if (target.hostname === 'www.paypal.com' && target.pathname === '/sdk/js') return req.respond({ status: 200, contentType: 'text/javascript', body: fakeSdk(target.searchParams.get('intent') === 'subscription' ? 'paypalSubscription' : 'paypalCapture') });
      if (['127.0.0.1', 'localhost'].includes(target.hostname) || ['data:', 'blob:'].includes(target.protocol)) return req.continue();
      return req.resourceType() === 'stylesheet' ? req.respond({ status: 200, contentType: 'text/css', body: '' }) : req.abort();
    });
    const go = url => page.goto(`http://localhost:${FRONT_PORT}${url}`, { waitUntil: 'domcontentloaded' });
    const text = () => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
    const has = part => waitFor(async () => (await text()).includes(part));
    const visible = selector => page.evaluate(s => !!document.querySelector(s)?.getClientRects().length, selector);
    const check = async name => { step(`${v} ${name}: no sideways scrolling`, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
      await page.screenshot({ path: path.join(out, `${v}-${name}.png`), fullPage: true }); };
    const clickText = label => page.evaluate(l => { const b = [...document.querySelectorAll('button')].filter(x => x.textContent.trim() === l && x.getClientRects().length).at(-1); b?.click(); return !!b; }, label);
    const close = async () => { for (const error of errors) notes.push(`${v} console: ${error}`); await context.close(); };
    return { v, person, page, go, text, has, visible, check, clickText, close };
  }

  await Promise.all(VIEWPORTS.map(async viewport => {
    const { v, person: teacher, page, go, has, visible, check, clickText, close } = await openAs(viewport, 'teacher');
    await go('/checkout/essential_monthly');
    step(`${v} both ways to pay are offered`, await has('How do you want to pay?')); step(`${v} pay once first`, await waitFor(() => visible('[data-fake="once-card"]')));
    await check('1-pay-once');
    await page.focus('input[name="pay-mode"][value="once"]'); await page.keyboard.press('ArrowDown');   // keyboard only
    step(`${v} terms are shown`, await has('USD 9.99 every month')); step(`${v} one-time buttons are hidden`, !(await visible('[data-fake="once-card"]')));
    step(`${v} no subscribe button before agreeing`, !(await visible('[data-fake="sub-card"]'))); await check('2-terms');
    await page.focus('input[name="auto-renew-consent"]'); await page.keyboard.press('Space');
    step(`${v} subscribe buttons after agreeing`, await waitFor(() => visible('[data-fake="sub-card"]')));
    step(`${v} help when PayPal asks for an account`, await has('close the window and try again, or choose Pay once.')); await check('3-agreed');
    await page.click('[data-fake="sub-card"]');
    step(`${v} waits before it claims success`, await has('Confirming your subscription')); step(`${v} confirmed`, await has('Your payment is confirmed')); await check('4-confirmed');
    step(`${v} one paid term`, await Entitlement.countDocuments({ userId: teacher._id, autoRenew: true }) === 1);
    await go('/billing/paypal/manage'); step(`${v} next charge on the plan page`, await has('Automatic: USD 9.99 on'));
    step(`${v} the agreed price`, await has('You pay $9.99 every month. This is the price you agreed to.')); await check('5-manage');
    // The renewal was not paid: the paid term ended yesterday.
    const now = Date.now(); await Renewals.updateOne({ userId: teacher._id }, { $set: { paymentProblemAt: new Date(now - 86400000), createdAt: new Date(now - 31 * 86400000) } }, { timestamps: false });
    await Renewals.collection.updateOne({ userId: teacher._id }, { $set: { createdAt: new Date(now - 31 * 86400000) } });
    await Entitlement.updateOne({ userId: teacher._id }, { $set: { startsAt: new Date(now - 31 * 86400000), endsAt: new Date(now - 86400000) } });
    await go('/billing/paypal/manage'); step(`${v} failed payment is explained`, await has('Your last payment did not go through')); await check('6-grace');
    await clickText('Turn off auto-renewal'); step(`${v} asks first`, await has('Turn off auto-renewal?'));
    step(`${v} focus is in the dialog`, await waitFor(() => page.evaluate(() => !!document.activeElement.closest('[role="dialog"]')))); await page.screenshot({ path: path.join(out, `${v}-7-dialog.png`) });
    await clickText('Turn off auto-renewal'); step(`${v} is off`, await has('Auto-renewal is off.')); await sleep(300);
    step(`${v} cancelled at PayPal`, (await Renewals.findOne({ userId: teacher._id })).status === 'cancelled'); step(`${v} Free after the grace days are given up`, await has('Free')); await check('8-off');
    await close();
  }));

  // An admin changes the price while a buyer is at checkout. One width after the other: there is one price.
  let price = 9.99;
  for (const viewport of VIEWPORTS) {
    const buyer = await openAs(viewport, 'teacher'); const admin = await openAs(viewport, 'admin'); const { v } = buyer; const before = `USD ${price.toFixed(2)} every month`; price += 1; const after = price.toFixed(2);
    await buyer.go('/checkout/essential_monthly'); await buyer.has('How do you want to pay?'); await buyer.page.click('input[name="pay-mode"][value="renew"]'); step(`${v} buyer sees the old price`, await buyer.has(before));
    await buyer.page.click('input[name="auto-renew-consent"]'); await waitFor(() => buyer.visible('[data-fake="sub-card"]'));
    const field = '[data-qa-price]'; await admin.go('/admin/pricing'); step(`${v} admin page`, await admin.has('Save Plan'));
    step(`${v} admin is told who pays the new price`, await admin.has('The new price applies to new buyers. Current subscribers keep their price.')); step(`${v} admin sees auto-renewal is ready`, await admin.has('Monthly: ready for auto-renewal.'));
    const savePrice = async () => {
      await admin.page.evaluate(() => { const form = [...document.querySelectorAll('form')].find(item => item.textContent.includes('essential_monthly')); [...form.querySelectorAll('label')].find(item => item.textContent.startsWith('Monthly price')).querySelector('input').setAttribute('data-qa-price', ''); });
      await admin.page.$eval(field, (input, value) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }, after); await admin.page.$eval(field, input => input.closest('form').querySelector('button[type="submit"]').click()); };
    paypalDown = true; await savePrice(); step(`${v} PayPal is down: said so`, await admin.has('The price was not changed because PayPal could not be updated. Please try again.'));
    step(`${v} PayPal is down: old price kept`, (await Plan.findById(essential._id)).price.toFixed(2) !== after); await admin.check('9-admin-failed');
    paypalDown = false; await savePrice(); step(`${v} saved`, await waitFor(async () => (await Plan.findById(essential._id)).price.toFixed(2) === after)); await admin.has('Plan settings saved.'); await admin.check('10-admin-saved');
    await buyer.page.click('[data-fake="sub-card"]'); step(`${v} buyer is told`, await buyer.has(`The price has changed to USD ${after}. Please check it and agree again.`)); step(`${v} buyer sees the new price`, await buyer.has(`USD ${after} every month`));
    step(`${v} no old price is left on the page`, await waitFor(async () => { const all = await buyer.text(); return all.includes(`$${after}`) && !all.includes((price - 1).toFixed(2)); }));
    step(`${v} no button before agreeing again`, !(await buyer.visible('[data-fake="sub-card"]'))); await buyer.check('11-price-changed');
    await buyer.page.click('input[name="auto-renew-consent"]'); await waitFor(() => buyer.visible('[data-fake="sub-card"]')); await buyer.page.click('[data-fake="sub-card"]'); step(`${v} buys at the new price`, await buyer.has('Your payment is confirmed'));
    step(`${v} stored price`, (await Renewals.findOne({ userId: buyer.person._id })).amount === after); await buyer.close(); await admin.close();
  }

  // Switched off: the page is as before.
  process.env.PAYPAL_AUTO_RENEWAL_ENABLED = 'false';
  const capability = await (await localFetch(`${apiBase}/api/credits/paypal/capabilities`, { headers: { Authorization: `Bearer ${signTestJwt({ id: (await User.findOne())._id, role: 'teacher', firebaseUid: 'x' })}` } })).json();
  step('switched off: not offered', capability.data?.autoRenewal === false, capability);
  await browser.close(); apiServer.close(); site.close(); await disconnectInMemoryMongo();
  const count = {}; for (const note of notes) { const key = note.replace(/^\d+ /, ''); count[key] = (count[key] || 0) + 1; }
  console.log(JSON.stringify({ steps, failures, notes: count, out }, null, 1)); process.exit(failures.length ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
