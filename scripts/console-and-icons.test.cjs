'use strict';
// Production code: no debug output in a user's browser console, and no icons from a font that is never loaded.
// Run: node --test scripts/console-and-icons.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const APP = path.resolve(__dirname, '..', 'src', 'app');
function files(folder, pattern) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) return files(full, pattern);
    return pattern.test(entry.name) && !entry.name.endsWith('.spec.ts') ? [full] : [];
  });
}
const relative = file => path.relative(APP, file).replace(/\\/gu, '/');
// A line counts as development-only when it, or one of the eight lines above it, checks for a development build.
const DEV_GUARD = /isDevMode\(\)|ngDevMode|environment\.production|__DEV__|isDevelopment\(\)/u;

test('no Font Awesome icon: that font is never loaded, so the icons are blank', () => {
  const found = files(APP, /\.(html|ts)$/u).flatMap(file => fs.readFileSync(file, 'utf8').split(/\r?\n/u)
    .flatMap((line, index) => /\bfa[srbl]? fa-[a-z-]+|['"]fa[srbl]? /u.test(line) ? [`${relative(file)}:${index + 1}`] : []));
  assert.deepEqual(found, []);
});

test('console.log, info, debug and warn only in development builds', () => {
  const found = [];
  for (const file of files(APP, /\.ts$/u)) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/u);
    lines.forEach((line, index) => {
      if (!/console\.(log|info|debug|warn)\(/u.test(line) || line.trim().startsWith('//')) return;
      if (!lines.slice(Math.max(0, index - 8), index + 1).some(near => DEV_GUARD.test(near))) found.push(`${relative(file)}:${index + 1}`);
    });
  }
  assert.deepEqual(found, []);
});

test('console.error never prints a file address, a submission or file id, or what a student answered', () => {
  const found = [];
  for (const file of files(APP, /\.ts$/u)) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/u);
    lines.forEach((line, index) => {
      if (!/console\.error\(/u.test(line)) return;
      // The call and the object it prints (up to the closing line).
      const call = lines.slice(index, index + 8).join('\n').split(/\);/u)[0];
      if (/\burl\b|submissionId|fileId|message: (?:err|failure)|Answers\(\)|a9Score|🟢|🔵/u.test(call)) found.push(`${relative(file)}:${index + 1}`);
    });
  }
  assert.deepEqual(found, []);
});
