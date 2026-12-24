'use strict';
// TEST ONLY. Lets a real phone or tablet on the same Wi-Fi try "Take photo" in the teacher's "Upload student work" dialog, against the
// production build in dist and the real backend code, with NOTHING real behind it:
//   - a throwaway in-memory database with invented data only (a fake teacher, class, students and assignment), gone when this stops;
//   - no .env is read (the backend's dotenv is replaced before it loads), and every key-like variable of this shell is removed first;
//   - no call leaves this computer from the backend (fetch, http and https to any other host throw); no AI, reader, mail or payment;
//   - each photo's page check (image-preflight) is answered here with "ready", as in scripts/qa-take-photo.cjs.
// One address serves the build and the API: the build's production API address is replaced, as it is served, by this address. Nothing in
// dist is changed on disk. Not part of the app build (scripts/ is not built).
// HTTPS with a throwaway self-signed certificate (made with openssl, which Git for Windows includes; removed when this stops): the app
// needs a secure page (crypto.randomUUID exists only on HTTPS or localhost), so the phone shows a certificate warning to accept once.
//   npm run build:prod                       (once, so dist holds this branch)
//   node scripts/phone-take-photo.cjs        (PHONE_PORT=4455, PHONE_MINUTES=120: stops by itself after that)
// It prints the address to open on the phone. Ctrl+C stops it and removes everything it made (database and uploaded photos).
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');

const BACKEND = path.resolve(__dirname, '../../backend');
const BUILD = path.resolve(__dirname, '../dist/rozna-comarker-fe/browser');
const PORT = Number(process.env.PHONE_PORT || 4455);
const MINUTES = Number(process.env.PHONE_MINUTES || 120);
const PROD_API = 'https://comarkerback.roznahub.com', PROD_SITE = 'https://comarkers.roznahub.com';

// 1. Nothing real: drop every key-like variable inherited from the shell (names only are looked at), and make dotenv load nothing.
const KEY_LIKE = /KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|MONGO|DATABASE|_URI$|_DSN$|SMTP|MAIL|STRIPE|PAYPAL|OPENAI|OPENROUTER|ANTHROPIC|GEMINI|GOOGLE|FIREBASE|VISION|AWS_|AZURE|SENTRY|WEBHOOK/i;
for (const name of Object.keys(process.env)) if (KEY_LIKE.test(name)) delete process.env[name];
const dotenvPath = require.resolve('dotenv', { paths: [BACKEND] });
require.cache[dotenvPath] = { id: dotenvPath, filename: dotenvPath, loaded: true, exports: { config: () => ({ parsed: {} }), parse: () => ({}) } };

// 2. The addresses this computer has on its networks; the phone opens one of them.
const lanHosts = (process.env.PHONE_HOST ? [process.env.PHONE_HOST] : Object.values(os.networkInterfaces()).flat()
  .filter(item => item && item.family === 'IPv4' && !item.internal).map(item => item.address));
const origins = [...lanHosts, 'localhost', '127.0.0.1'].map(host => `https://${host}:${PORT}`);
Object.assign(process.env, { NODE_ENV: 'test', JWT_SECRET: crypto.randomBytes(24).toString('hex'), FRONTEND_URL: origins[0],
  CORS_ALLOWED_ORIGINS: origins.join(','), UPLOAD_BASE_PATH: `uploads/phone-take-photo-${process.pid}`,
  SENSITIVE_RATE_LIMIT_MAX: '100000', AUTH_READ_RATE_LIMIT_MAX: '100000', AUTH_WRITE_RATE_LIMIT_MAX: '100000',
  BASELINE_RATE_LIMIT_MAX: '1000000', SSE_TOKEN_RATE_LIMIT_MAX: '100000', COARSE_IP_RATE_LIMIT_MAX: '1000000' });

// 3. No call leaves this computer from the backend.
const LOCAL = new Set(['127.0.0.1', 'localhost', '::1']);
const blocked = host => { throw new Error(`REAL_NETWORK_CALL_BLOCKED ${host}`); };
const localFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => { const host = new URL(String(url?.url || url)).hostname; if (!LOCAL.has(host)) blocked(host); return localFetch(url, init); };
for (const mod of [http, https]) for (const name of ['request', 'get']) {
  const original = mod[name];
  mod[name] = function guarded(target, ...rest) {
    const host = typeof target === 'string' || target instanceof URL ? new URL(String(target)).hostname : (target?.hostname || String(target?.host || '').split(':')[0]);
    if (host && !LOCAL.has(host)) blocked(host);
    return original.call(this, target, ...rest);
  };
}
globalThis.jest = { fn: impl => (...args) => impl(...args) }; // the shared fixtures expect it

if (!fs.existsSync(path.join(BUILD, 'index.html'))) { console.error('No build in dist: run npm run build:prod first.'); process.exit(2); }
if (!fs.readdirSync(BUILD).some(file => file.endsWith('.js') && fs.readFileSync(path.join(BUILD, file), 'utf8').includes(PROD_API))) {
  console.error(`The build in dist does not call ${PROD_API}: run npm run build:prod (not ng build).`); process.exit(2);
}

const need = name => require(path.join(BACKEND, name));
const express = need('node_modules/express');
const quiet = need('src/utils/logger');
for (const level of ['debug', 'info', 'warn', 'metric']) if (typeof quiet[level] === 'function') quiet[level] = () => {};
const api = need('src/app');
const { connectInMemoryMongo, disconnectInMemoryMongo } = need('tests/helpers/testServer');
const { seedTestPlans } = need('tests/helpers/seedTestPlans');
const { seedSpeaking } = need('tests/helpers/speakingFixtures');
const READY = { success: true, data: { ready: true, checks: [], basicChecksPassed: true, sourceReadRequired: true, sourceReadStatus: 'PASSED', canSubmit: true } };
const uploadRoot = path.resolve(BACKEND, process.env.UPLOAD_BASE_PATH);
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-take-photo-'));
let servers = [], stopping = false;

/** A self-signed certificate for this computer's addresses, valid for one day, in certDir. */
function certificate() {
  const candidates = [process.env.OPENSSL, 'openssl', 'C:/Program Files/Git/usr/bin/openssl.exe', 'C:/Program Files/Git/mingw64/bin/openssl.exe'].filter(Boolean);
  const names = ['DNS:localhost', 'IP:127.0.0.1', ...lanHosts.map(host => (/^[\d.]+$/.test(host) ? `IP:${host}` : `DNS:${host}`))].join(',');
  const key = path.join(certDir, 'key.pem'), cert = path.join(certDir, 'cert.pem');
  for (const openssl of candidates) {
    try {
      execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '1', '-keyout', key, '-out', cert,
        '-subj', '/CN=Rubrilo phone test (throwaway)', '-addext', `subjectAltName=${names}`], { stdio: 'ignore' });
      return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
    } catch { /* the next candidate */ }
  }
  throw new Error('openssl was not found: install Git for Windows, or set OPENSSL to the path of openssl.exe');
}

async function stop(reason) {
  if (stopping) return; stopping = true;
  console.log(`\nStopping (${reason}) ...`);
  await Promise.all(servers.map(server => new Promise(done => server.close(() => done()))));
  await disconnectInMemoryMongo().catch(() => {});
  fs.rmSync(uploadRoot, { recursive: true, force: true });
  fs.rmSync(certDir, { recursive: true, force: true });
  console.log(`Removed: the in-memory database, ${uploadRoot} and the certificate in ${certDir}. Nothing else was written.`);
  process.exit(0);
}
process.on('SIGINT', () => stop('Ctrl+C'));
process.on('SIGTERM', () => stop('terminated'));
process.on('uncaughtException', error => { console.error(error); stop('error'); });

(async () => {
  await connectInMemoryMongo(); await seedTestPlans();
  const fixture = await seedSpeaking();
  const key = crypto.randomBytes(12).toString('hex');
  const classPage = `/teacher/my-classes/detail/${fixture.klass._id}`;
  const site = express();
  site.disable('x-powered-by');
  site.use((req, res, next) => {
    const started = Date.now(), where = req.path, method = req.method; // read now: the backend rewrites req.url while it handles it
    res.on('finish', () => { if (where.startsWith('/api/')) console.log(`  ${method} ${where.replace(/[a-f0-9]{24}/g, ':id')} ${res.statusCode} ${Date.now() - started}ms`); });
    next();
  });
  // Signs the phone in as the fake teacher (the session the app keeps in localStorage), then opens the class. The key keeps others on the
  // same Wi-Fi out.
  site.get('/phone-login/:key', (req, res) => {
    if (req.params.key !== key) return res.status(404).send('Not found');
    res.set('Cache-Control', 'no-store').type('html').send(`<!DOCTYPE html><meta name="viewport" content="width=device-width"><title>Signing in</title>
<p>Signing in as the test teacher ...</p><script>localStorage.setItem('backend_jwt', ${JSON.stringify(fixture.teacher.token)}); location.replace(${JSON.stringify(classPage)});</script>`);
  });
  // Stops this script and cleans up, as Ctrl+C does (from the phone, or when this runs in the background).
  site.get('/phone-stop/:key', (req, res) => {
    if (req.params.key !== key) return res.status(404).send('Not found');
    res.set('Cache-Control', 'no-store').type('html').send('<!DOCTYPE html><meta name="viewport" content="width=device-width"><p>Stopped. The test database and photos are removed.</p>');
    setTimeout(() => stop('stop link'), 200);
  });
  site.all(/\/teacher-uploads\/image-preflight$/, (req, res) => (req.method === 'OPTIONS' ? res.sendStatus(204) : res.json(READY)));
  site.use((req, res, next) => (req.path.startsWith('/api/') || req.path.startsWith('/uploads/') ? api(req, res, next) : next()));
  // The build, with its production addresses replaced by the one the phone used.
  site.get(/\.js$/, (req, res, next) => {
    const file = path.join(BUILD, path.normalize(req.path).replace(/^([\\/]\.\.)+/, ''));
    if (!file.startsWith(BUILD) || !fs.existsSync(file)) return next();
    const here = `https://${req.headers.host}`;
    res.set('Cache-Control', 'no-store').type('application/javascript').send(fs.readFileSync(file, 'utf8').split(PROD_API).join(here).split(PROD_SITE).join(here));
  });
  site.use(express.static(BUILD, { index: false, etag: false, setHeaders: res => res.set('Cache-Control', 'no-store') }));
  site.get(/.*/, (_req, res) => res.set('Cache-Control', 'no-store').sendFile(path.join(BUILD, 'index.html')));
  const tls = certificate();
  servers.push(await new Promise((resolve, reject) => { const server = https.createServer(tls, site).listen(PORT, '0.0.0.0', () => resolve(server)); server.on('error', reject); }));
  setTimeout(() => stop(`${MINUTES} minutes passed`), MINUTES * 60 * 1000).unref();

  const essay = await need('src/models/assignment.model').findById(fixture.essay._id).lean();
  console.log('\nPhone test of "Take photo" is running (TEST ONLY: throwaway database, invented data, no keys, no network).');
  console.log('Open ONE of these on the phone (same Wi-Fi as this computer):');
  for (const host of lanHosts) console.log(`  https://${host}:${PORT}/phone-login/${key}`);
  if (!lanHosts.length) console.log('  (no network address found: connect this computer to the Wi-Fi, or set PHONE_HOST)');
  console.log(`On this computer: https://localhost:${PORT}/phone-login/${key}`);
  console.log('The certificate is a throwaway one made for this run: the phone warns about it once; accept it to go on.');
  console.log(`\nThen: on the class page, "Upload student work" on the assignment "${essay.title}", fill in a student name and email`);
  console.log('(invented, e.g. Dee Student, dee.student@example.com), "Next: add pages", then "Take photo".');
  console.log('Marking is not available here (no reader or AI): stop at the review step.');
  console.log(`Stops by itself in ${MINUTES} minutes. Ctrl+C here, or https://localhost:${PORT}/phone-stop/${key} (any of the addresses above`);
  console.log('with /phone-stop/ instead of /phone-login/), stops it now and removes the database and the uploaded photos.\n');
})().catch(error => { console.error(error); stop('could not start'); });
