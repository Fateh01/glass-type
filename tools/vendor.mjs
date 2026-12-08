/* Downloads three.js and the typefaces so the component runs with no CDN.

   Run it from the repo root on a machine with internet access. It prints
   everything it fetches and checks the result at the end, so if something
   goes wrong it tells you what and where instead of failing quietly.

     node tools/vendor.mjs                    reads glass-r1.html, writes ./dist
     node tools/vendor.mjs other.html ./out

   Output:
     dist/glass-r1.html         a NEW copy, with relative paths
     dist/vendor/               three.js and its addons, mirrored
     dist/fonts/                the typefaces
     dist/VENDOR-REPORT.json    what was fetched, and the byte counts

   Nothing is minified and nothing is rewritten inside three.js. What lands on
   disk is the file unpkg served, so it can be diffed against upstream.       */

import fs from 'node:fs';
import path from 'node:path';

const SRC = process.argv[2] || 'glass-r1.html';
const OUT = process.argv[3] || './dist';

const html = fs.readFileSync(SRC, 'utf8');

/* ---------- work out what to fetch, from the file itself ---------------- */

const pinMatch = html.match(/three@([0-9]+\.[0-9]+\.[0-9]+)/);
if (!pinMatch) { console.error('no pinned three.js version found in ' + SRC); process.exit(2); }
const VERSION = pinMatch[1];
const BASE = `https://unpkg.com/three@${VERSION}`;

/* Entry points. The first three are static imports in the engine, the fourth
   is the dynamic import the studio environment uses, which no static scan
   would find. */
const ENTRIES = [
  'examples/jsm/loaders/FontLoader.js',
  'examples/jsm/loaders/TTFLoader.js',
  'examples/jsm/utils/BufferGeometryUtils.js',
  'examples/jsm/environments/RoomEnvironment.js'
];

/* Every font URL the file can ask for: the boot chain plus the dropdown. */
function fontUrls() {
  const set = new Set();
  const re = /https:\/\/cdn\.jsdelivr\.net\/fontsource\/fonts\/[^'"\s)]+\.ttf/g;
  let m;
  while ((m = re.exec(html)) !== null) set.add(m[0]);
  return [...set];
}

/* ---------- fetching ---------------------------------------------------- */

const report = { version: VERSION, fetchedAt: new Date().toISOString(), three: [], fonts: [], warnings: [] };

async function get(url, binary) {
  const r = await fetch(url, { redirect: 'follow' });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return binary ? Buffer.from(await r.arrayBuffer()) : r.text();
}

/* Follows static imports, re-exports and dynamic imports so the addon graph
   comes across whole.

   Two filters, both learned the hard way. Comment lines are skipped, because
   opentype's bundle carries lines like "from './tables/glyf'" in a comment and
   this happily went off to fetch a module that does not exist. And a specifier
   has to end in .js or .mjs to be followed, because a browser does not resolve
   extensionless paths, so anything without one is not a module reference no
   matter what it looks like. Bare specifiers other than 'three' are reported
   rather than guessed at. */
function specifiersIn(src) {
  const out = new Set();
  const patterns = [
    /(?:^|[\s;}])import\s+[^'"();]*?from\s*['"]([^'"]+)['"]/g,
    /(?:^|[\s;}])export\s+[^'"();]*?from\s*['"]([^'"]+)['"]/g,
    /(?:^|[\s;}])import\s*['"]([^'"]+)['"]/g,
    /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g
  ];
  const lines = src.split('\n').filter(l => {
    const t = l.trim();
    return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
  }).join('\n');
  for (const re of patterns) {
    let m;
    while ((m = re.exec(lines)) !== null) {
      const spec = m[1];
      const relative = spec.startsWith('./') || spec.startsWith('../');
      if (relative && !/\.m?js$/.test(spec)) continue;
      out.add(spec);
    }
  }
  return [...out];
}

const seen = new Map();   // examples-relative path -> source

const failures = [];

async function crawl(relPath, from) {
  if (seen.has(relPath)) return;
  const url = `${BASE}/${relPath}`;
  process.stdout.write('  fetching ' + relPath + ' ... ');
  let src;
  try {
    src = await get(url, false);
  } catch (err) {
    // Collect and carry on. One bad path should produce a readable summary at
    // the end, not a stack trace halfway through a download.
    console.log('FAILED');
    failures.push({ path: relPath, referencedBy: from || 'entry point', error: String(err.message) });
    return;
  }
  seen.set(relPath, src);
  console.log(src.length + ' bytes');
  report.three.push({ path: relPath, bytes: src.length, url });

  for (const spec of specifiersIn(src)) {
    if (spec === 'three') continue;                       // resolved by the import map
    if (spec.startsWith('three/addons/')) {
      await crawl('examples/jsm/' + spec.slice('three/addons/'.length), relPath);
    } else if (spec.startsWith('./') || spec.startsWith('../')) {
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(relPath), spec));
      await crawl(resolved, relPath);
    } else {
      report.warnings.push(`unresolved bare specifier ${spec} in ${relPath}`);
    }
  }
}

/* ---------- run --------------------------------------------------------- */

console.log(`Vendoring three.js ${VERSION} from ${BASE}\n`);

fs.mkdirSync(path.join(OUT, 'vendor', 'addons'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'fonts'), { recursive: true });

console.log('three.js core');
const core = await get(`${BASE}/build/three.module.js`, false);
fs.writeFileSync(path.join(OUT, 'vendor', 'three.module.js'), core);
report.three.push({ path: 'build/three.module.js', bytes: core.length, url: `${BASE}/build/three.module.js` });
console.log('  build/three.module.js ... ' + core.length + ' bytes\n');

console.log('addons, following imports');
for (const e of ENTRIES) await crawl(e);

for (const [rel, src] of seen) {
  const dest = path.join(OUT, 'vendor', 'addons', rel.replace(/^examples\/jsm\//, ''));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, src);
}
console.log('\n  ' + seen.size + ' addon modules written under vendor/addons/\n');

console.log('typefaces');
const fonts = fontUrls();
const fontMap = new Map();
for (const url of fonts) {
  const id = url.match(/fonts\/([^@]+)@/)[1];
  const weight = (url.match(/latin-([0-9]+)-normal/) || [])[1] || 'x';
  const name = `${id}-${weight}.ttf`;
  process.stdout.write('  ' + name + ' ... ');
  const buf = await get(url, true);
  fs.writeFileSync(path.join(OUT, 'fonts', name), buf);
  fontMap.set(url, './fonts/' + name);
  report.fonts.push({ url, file: name, bytes: buf.length });
  console.log(buf.length + ' bytes');
}

/* ---------- rewrite the html ------------------------------------------- */

let out = html;
let rewrites = 0;

function swap(from, to) {
  const n = out.split(from).length - 1;
  if (n) { out = out.split(from).join(to); rewrites += n; }
  return n;
}

// The import map, in the head and in the copy buildExport emits.
swap(`https://unpkg.com/three@${VERSION}/build/three.module.js`, './vendor/three.module.js');
swap(`https://unpkg.com/three@${VERSION}/examples/jsm/`, './vendor/addons/');

// Every font URL the page can request. Documentation URLs in the explanatory header
// point at a directory, not a .ttf, so they are left alone on purpose.
for (const [url, local] of fontMap) swap(url, local);

// Resource hints for hosts we no longer touch.
out = out.split('\n').filter(line => {
  const hint = /rel="(preconnect|modulepreload|preload)"/.test(line)
    && /(unpkg\.com|cdn\.jsdelivr\.net)/.test(line);
  return !hint;
}).join('\n');

fs.writeFileSync(path.join(OUT, path.basename(SRC)), out);

/* ---------- verify ------------------------------------------------------ */

console.log('\nverifying');
const problems = [];

const stillFetching = [];
const fetchRe = /(?:src|href)\s*=\s*["'](https?:[^"']+)["']/gi;
let m;
while ((m = fetchRe.exec(out)) !== null) stillFetching.push(m[1]);
const mapBlock = (out.match(/<script type="importmap">[\s\S]*?<\/script>/) || [''])[0];
if (/https?:/.test(mapBlock)) problems.push('the head import map still points at a remote host');
if (/https?:\/\/[^'"\s]+\.ttf/.test(out)) problems.push('a .ttf URL survived the rewrite');
if (stillFetching.length) problems.push('remote src/href attributes remain: ' + stillFetching.join(', '));
if (report.warnings.length) problems.push('unresolved specifiers: ' + report.warnings.join('; '));
for (const f of failures) problems.push(`could not fetch ${f.path} (referenced by ${f.referencedBy}): ${f.error}`);
report.failures = failures;

// Anything still absolute is prose in the explanatory header unless it matches above.
const absoluteLeft = (out.match(/https?:\/\/[^\s'"<)]+/g) || []);
report.absoluteUrlsRemaining = [...new Set(absoluteLeft)];
report.rewrites = rewrites;
report.problems = problems;

fs.writeFileSync(path.join(OUT, 'VENDOR-REPORT.json'), JSON.stringify(report, null, 2));

const totalBytes = report.three.reduce((n, t) => n + t.bytes, 0)
  + report.fonts.reduce((n, f) => n + f.bytes, 0);
console.log('  package size       : ' + (totalBytes / 1048576).toFixed(1) + ' MB of vendored files');
console.log('  path rewrites      : ' + rewrites);
console.log('  addon modules      : ' + seen.size);
console.log('  typefaces          : ' + report.fonts.length);
console.log('  absolute urls left : ' + report.absoluteUrlsRemaining.length +
  ' (these should all be prose in the explanatory header, check VENDOR-REPORT.json)');

if (problems.length) {
  console.log('\nPROBLEMS');
  problems.forEach(p => console.log('  x ' + p));
  process.exit(1);
}
console.log('\nWrote ' + OUT + '. Now run the export fixture against it:');
console.log('  node tools/export-check.mjs ' + path.join(OUT, path.basename(SRC)) + ' ./check-offline');
console.log('\nThen serve it and open it. Module scripts do not load from file:// in Chrome,');
console.log('so this folder needs a local server. Safari is more permissive.');
