'use strict';
// Checks public/_headers and the Nginx example in DEPLOYMENT.md. Run: node --test scripts/security-headers.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const API = 'https://comarkerback.roznahub.com';
const headers = fs.readFileSync(path.join(ROOT, 'public', '_headers'), 'utf8');
const header = name => (headers.match(new RegExp(`^\\s*${name}:\\s*(.+)$`, 'mu')) || [])[1] || '';
const policy = header('Content-Security-Policy-Report-Only');
const sources = directive => (policy.split(';').map(part => part.trim().split(/\s+/u)).find(([name]) => name === directive) || []).slice(1);
const includes = (list, wanted) => wanted.forEach(item => assert.ok(list.includes(item), `${item} missing from ${list.join(' ')}`));

test('the speaking recorder may use the microphone, and the camera works on our pages only', () => {
  const permissions = header('Permissions-Policy');
  assert.match(permissions, /microphone=\(self\)/u);
  assert.match(permissions, /camera=\(self\)/u);
  assert.match(permissions, /geolocation=\(\)/u);
  assert.doesNotMatch(permissions, /stripe/u);
});

test('the content policy stays report-only and lists what the app really loads', () => {
  assert.doesNotMatch(headers, /^\s*Content-Security-Policy:/mu);
  includes(sources('script-src'), ["'self'", 'https://apis.google.com', 'https://www.paypal.com', 'https://www.paypalobjects.com']);
  includes(sources('img-src'), [API, 'https://ui-avatars.com', 'https://*.googleusercontent.com', 'blob:', 'data:']);
  includes(sources('media-src'), ['blob:', API]);
  includes(sources('connect-src'), [API, 'https://*.googleapis.com', 'https://www.paypal.com']);
  includes(sources('frame-src'), ['blob:', 'https://accounts.google.com', 'https://www.paypal.com']);
  assert.deepEqual(sources('object-src'), ["'none'"]);
  assert.deepEqual(sources('frame-ancestors'), ["'none'"]);
  // Stripe is not used, and Trusted Types breaks Google sign-in.
  assert.doesNotMatch(policy, /stripe|trusted-types/u);
});

test('the Nginx example in DEPLOYMENT.md never puts add_header inside a location (it would drop the security headers there)', () => {
  const guide = fs.readFileSync(path.join(ROOT, 'DEPLOYMENT.md'), 'utf8').replace(/\r\n/gu, '\n');
  const blocks = [...guide.matchAll(/```nginx\n([\s\S]*?)```/gu)].map(match => match[1]);
  assert.ok(blocks.length >= 1);
  for (const block of blocks) {
    for (const location of block.match(/location[^{]*\{[^}]*\}/gu) || []) assert.doesNotMatch(location, /add_header/u, location);
  }
  assert.match(guide, /map \$uri \$rozna_cache_control/u);
  assert.match(guide, /microphone=\(self\)/u);
});
