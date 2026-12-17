'use strict';
// What each area of the app downloads before it can show its first page, and that the PDF libraries are not part of it.
// Build first with statistics:  npm run build:prod -- --stats-json   then:  node scripts/qa-bundle.cjs [dist/rozna-comarker-fe]
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const dist = process.argv[2] || path.join(__dirname, '..', 'dist', 'rozna-comarker-fe');
const outputs = JSON.parse(fs.readFileSync(path.join(dist, 'stats.json'), 'utf8')).outputs;
const files = Object.keys(outputs).filter(name => name.endsWith('.js'));
function closure(start, skip = new Set()) {
  const seen = new Set();
  (function walk(name) {
    if (!outputs[name] || seen.has(name) || skip.has(name)) return;
    seen.add(name);
    outputs[name].imports.filter(item => item.kind === 'import-statement').forEach(item => walk(item.path));
  })(start);
  return seen;
}
const kB = n => Math.round(n / 1000);
const size = name => { const bytes = fs.readFileSync(path.join(dist, 'browser', name)); return [bytes.length, zlib.brotliCompressSync(bytes).length]; };
const inputs = names => [...names].flatMap(name => Object.keys(outputs[name].inputs));
const initial = closure(files.find(name => /^main-/.test(name)));
const areas = [['initial', initial]];
for (const route of ['teacher.routes', 'student.routes', 'flashcard.routes', 'worksheet.routes']) {
  const entry = files.find(name => (outputs[name].entryPoint || '').includes(route));
  if (!entry) { console.error(`FAIL  no file for ${route}: the check is out of date`); process.exit(1); }
  areas.push([route, closure(entry, initial)]);
}
let failed = 0;
for (const [area, names] of areas) {
  const totals = [...names].map(size).reduce((sum, [raw, brotli]) => [sum[0] + raw, sum[1] + brotli], [0, 0]);
  const heavy = ['html2canvas', 'jspdf'].filter(library => inputs(names).some(input => input.includes(`node_modules/${library}/`)));
  if (heavy.length) failed += 1;
  console.log(`${heavy.length ? 'FAIL' : 'ok  '}  ${area}: ${names.size} files, ${kB(totals[0])} kB (${kB(totals[1])} kB brotli)${heavy.length ? `, loads ${heavy.join(' and ')}` : ''}`);
}
process.exit(failed ? 1 : 0);
