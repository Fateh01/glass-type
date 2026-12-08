/* Fixture for the Copy-code export path.

   This is the part that has broken before, so I test it rather than trust
   it. It runs the real page script in a Node sandbox with a fake DOM, calls
   the real buildExport(), and checks the document that comes out.

   Run from the repo root:
     node tools/export-check.mjs                    checks glass-r1.html
     node tools/export-check.mjs some-other.html                          */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const srcPath = process.argv[2] || 'glass-r1.html';
const outDir = process.argv[3] || './check-output';
fs.mkdirSync(outDir, { recursive: true });

const html = fs.readFileSync(srcPath, 'utf8');

let pass = 0;
const fails = [];
function check(name, cond, detail) {
  if (cond) { pass++; return true; }
  fails.push(name + (detail ? '  ::  ' + detail : ''));
  return false;
}

/* ---------- 1. pull the host script out of the page ---------- */

const openTag = '<script type="module">';
const openAt = html.indexOf(openTag);
if (openAt === -1) { console.error('no host module script found'); process.exit(2); }
const bodyStart = openAt + openTag.length;
const bodyEnd = html.indexOf('</' + 'script>', bodyStart);
if (bodyEnd === -1) { console.error('host script never closes'); process.exit(2); }
const hostSrc = html.slice(bodyStart, bodyEnd);

/* ---------- 2. DOM stub, just enough for the host script ---------- */

function makeEl(tag) {
  const el = {
    tagName: tag,
    dataset: {},
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() { return true; }, contains() { return false; } },
    children: [],
    value: '',
    textContent: '',
    innerHTML: '',
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    getAttribute() { return null; },
    appendChild(c) { el.children.push(c); return c; },
    remove() {},
    focus() {},
    select() {},
    querySelector(sel) { return makeEl(sel.replace(/[^a-z]/gi, '') || 'div'); },
    querySelectorAll() { return { forEach() {} }; }
  };
  return el;
}

const injected = [];
const head = makeEl('head');
head.appendChild = (c) => { injected.push(c); return c; };

const document = {
  head,
  documentElement: makeEl('html'),
  hidden: false,
  getElementById: () => makeEl('div'),
  querySelector: () => makeEl('div'),
  createElement: (t) => makeEl(t),
  addEventListener() {},
  removeEventListener() {}
};

const sandbox = {
  document,
  console,
  isSecureContext: true,
  navigator: { clipboard: { writeText: async () => {} }, hardwareConcurrency: 8 },
  location: { reload() {} },
  setTimeout, clearTimeout, setInterval, clearInterval,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame() {},
  matchMedia: () => ({ matches: false }),
  addEventListener() {},
  removeEventListener() {},
  performance
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;

const probe = ';globalThis.__T = { ENGINE, buildExport, S, HEADER, FONTS, SCHEMA };';

try {
  vm.runInNewContext(hostSrc + probe, sandbox, { filename: 'host.js', timeout: 20000 });
} catch (err) {
  console.error('HOST SCRIPT THREW:', err && err.stack ? err.stack : err);
  process.exit(2);
}

const T = sandbox.__T;
check('host script exposes ENGINE / buildExport / S', !!(T && T.ENGINE && T.buildExport && T.S));

/* ---------- 3. invariants on the ENGINE literal itself ---------- */

const ENGINE = T.ENGINE;
const NUL = String.fromCharCode(0);

/* The engine is injected as inline module text. A stray backslash means the
   OUTER template literal ate an escape and the shipped engine is not the
   code that was written. The baseline has exactly zero. */
const backslashes = (ENGINE.match(/\\/g) || []).length;
check('ENGINE contains no backslash', backslashes === 0, backslashes + ' found');

check('ENGINE has no backtick', ENGINE.indexOf('`') === -1);
check('ENGINE has no dollar-brace', !/\$\{/.test(ENGINE));
check('ENGINE has no closing script tag', !/<\/script/i.test(ENGINE));
check('ENGINE has no comment opener', ENGINE.indexOf('<!--') === -1);
check('ENGINE has no comment closer', !/--!?>/.test(ENGINE));
check('ENGINE has no null byte', ENGINE.indexOf(NUL) === -1);

/* U+0001 is the deliberate cache-key separator. Anything else in the C0
   range would be an accident. */
const badCtl = [...ENGINE].filter(c => {
  const n = c.codePointAt(0);
  return n < 32 && n !== 9 && n !== 10 && n !== 13 && n !== 1;
}).length;
check('ENGINE has no unexpected control characters', badCtl === 0, badCtl + ' found');

/* ---------- 4. the engine has to actually parse as an ES module ---------- */

const enginePath = path.join(outDir, 'engine.mjs');
fs.writeFileSync(enginePath, ENGINE);
try {
  execFileSync(process.execPath, ['--check', enginePath], { stdio: 'pipe' });
  check('ENGINE parses as an ES module', true);
} catch (err) {
  check('ENGINE parses as an ES module', false, String(err.stderr || err).slice(0, 400));
}

/* ---------- 5. run the real export, across scenarios ---------- */

/* The pristine export is only one of the shapes this function has to handle.
   These are the states anyone can actually put the panel into before they
   hit Copy code, and each one has broken an export at some point. */
const scenarios = [
  { name: 'pristine', apply() {} },
  { name: 'font picked from dropdown', apply() { T.S.fontUrl = T.FONTS[2][1]; } },
  { name: 'text with a closing script tag', apply() { T.S.text = '</' + 'script>'; } },
  { name: 'text with comment markers', apply() { T.S.text = '<!--' + 'x' + '--' + '>'; } },
  { name: 'text with quotes and backslash', apply() { T.S.text = 'a"b' + String.fromCharCode(92) + 'c'; } },
  { name: 'text with a backtick and dollar brace', apply() { T.S.text = '`x' + '${y}'; } },
  { name: 'unicode text', apply() { T.S.text = 'Glasß ✨'; } }
];

const pristineS = JSON.parse(JSON.stringify(T.S));
let firstDoc = null;

function validate(doc, tag) {
  const p = (n, c, d) => check(tag + ': ' + n, c, d);

  p('starts with a doctype', doc.startsWith('<!DOCTYPE html>'));
  p('closes html', doc.trimEnd().endsWith('</' + 'html>'));
  p('no null byte', doc.indexOf(NUL) === -1);

  const bodies = [];
  const openRe = /<script\b[^>]*>/gi;
  let m;
  while ((m = openRe.exec(doc)) !== null) {
    const start = m.index + m[0].length;
    const end = doc.toLowerCase().indexOf('</' + 'script', start);
    if (end === -1) { bodies.push(null); break; }
    bodies.push({ attrs: m[0], text: doc.slice(start, end) });
    openRe.lastIndex = end;
  }
  p('every script element terminates', bodies.every(b => b !== null));

  const opens = (doc.match(/<script\b/gi) || []).length;
  const closes = (doc.match(/<\/script\s*>/gi) || []).length;
  p('script tags balance', opens === closes, opens + ' open vs ' + closes + ' close');
  p('exactly two script elements', opens === 2, 'found ' + opens);

  const good = bodies.filter(Boolean);
  p('no closing script tag in any body', good.every(b => !/<\/script/i.test(b.text)));
  p('no comment opener in any body', good.every(b => b.text.indexOf('<!--') === -1));
  p('no comment closer in any body', good.every(b => !/--!?>/.test(b.text)));

  /* Whatever the build, the export must not fetch from a host the import map
     does not name. This is the check that would have caught a stray CDN URL
     surviving the vendoring rewrite. */
  const fetched = [];
  const fr = /(?:src|href)\s*=\s*["'](https?:[^"']+)["']/gi;
  let fm;
  while ((fm = fr.exec(doc)) !== null) fetched.push(fm[1]);
  const cdnBuild = /https?:/.test(good.find(b => /importmap/i.test(b.attrs))?.text || '');
  if (cdnBuild) {
    p('every fetched url is the pinned cdn', fetched.every(u => /unpkg\.com|cdn\.jsdelivr\.net/.test(u)),
      fetched.join(','));
  } else {
    p('vendored export fetches nothing remote', fetched.length === 0, fetched.join(','));
    p('vendored export has no remote font url', !/https?:\/\/[^'"\s]+\.ttf/.test(doc));
  }

  const imap = good.find(b => /importmap/i.test(b.attrs));
  if (p('has an import map', !!imap)) {
    let parsed = null;
    try { parsed = JSON.parse(imap.text); } catch (e) { /* reported below */ }
    p('import map is valid JSON', !!parsed);
    if (parsed) {
      const urls = Object.values(parsed.imports || {});
      const remote = urls.filter(u => /^https?:/i.test(u));
      if (remote.length) {
        // CDN build: every specifier has to resolve to the same release, or
        // the addons load against a different core than they were written for.
        const vers = [...new Set(remote.map(u => (u.match(/three@([0-9.]+)/) || [])[1]))];
        p('import map pins one three.js version', vers.length === 1, JSON.stringify(vers));
        p('every import map entry is pinned', remote.length === urls.length,
          (urls.length - remote.length) + ' unpinned');
        globalThis.__pinned = vers[0];
      } else {
        // Vendored build: nothing may reach the network.
        p('import map is fully relative', urls.length > 0 &&
          urls.every(u => u.startsWith('./') || u.startsWith('../') || u.startsWith('/')),
          JSON.stringify(urls));
        globalThis.__pinned = 'vendored (' + urls.length + ' relative entries)';
      }
    }
  }

  const mod = good.find(b => /type="module"/i.test(b.attrs));
  if (p('has a module script', !!mod)) {
    const f = path.join(outDir, 'mod-' + tag.replace(/[^a-z0-9]+/gi, '-') + '.mjs');
    fs.writeFileSync(f, mod.text);
    try {
      execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
      p('module parses as ESM', true);
    } catch (err) {
      p('module parses as ESM', false, String(err.stderr || err).slice(0, 300));
    }
    p('embeds the engine verbatim', mod.text.indexOf(ENGINE.trim()) !== -1);

    const cfgM = mod.text.match(/window\.GLASS_CONFIG = ([\s\S]*?);\n/);
    if (p('has a config assignment', !!cfgM)) {
      let cfg = null;
      try { cfg = JSON.parse(cfgM[1]); } catch (e) { /* reported below */ }
      p('config is valid JSON', !!cfg);
      if (cfg) {
        p('config mounts the documented element', cfg.mount === '#glass-stage', String(cfg.mount));
        const missing = Object.keys(pristineS).filter(k => k !== 'mount' && !(k in cfg));
        p('config carries every live key', missing.length === 0, missing.join(','));
        p('config text survives the round trip', cfg.text === T.S.text,
          JSON.stringify(cfg.text) + ' vs ' + JSON.stringify(T.S.text));
        const fu = [].concat(cfg.fontUrl);
        p('config keeps a font fallback chain', fu.length >= 2, fu.length + ' url(s)');
      }
    }
  }
}

for (const sc of scenarios) {
  Object.assign(T.S, JSON.parse(JSON.stringify(pristineS)));
  sc.apply();
  let doc = null;
  try {
    doc = T.buildExport();
  } catch (err) {
    check(sc.name + ': buildExport() does not throw', false, String(err && err.message));
    continue;
  }
  check(sc.name + ': buildExport() returns a document', typeof doc === 'string' && doc.length > 1000);
  if (!doc) continue;
  if (!firstDoc) firstDoc = doc;
  fs.writeFileSync(path.join(outDir, 'export-' + sc.name.replace(/[^a-z0-9]+/gi, '-') + '.html'), doc);
  validate(doc, sc.name);
}

Object.assign(T.S, JSON.parse(JSON.stringify(pristineS)));
const docA = T.buildExport();
const docB = T.buildExport();
check('buildExport() is deterministic', docA === docB);
fs.writeFileSync(path.join(outDir, 'export.html'), docA);
const doc = docA;

/* ---------- 6. report ---------- */

const stats = {
  file: path.basename(srcPath),
  bytes: html.length,
  engineBytes: ENGINE ? ENGINE.length : 0,
  exportBytes: doc ? doc.length : 0,
  pinnedThree: globalThis.__pinned || null,
  configKeys: T && T.S ? Object.keys(T.S).length : 0,
  checksPassed: pass,
  checksFailed: fails.length
};
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(stats, null, 2));

console.log('\n' + path.basename(srcPath));
console.log('  three.js pinned:  ' + stats.pinnedThree);
console.log('  engine bytes:     ' + stats.engineBytes);
console.log('  export bytes:     ' + stats.exportBytes);
console.log('  config keys:      ' + stats.configKeys);
console.log('  checks passed:    ' + pass);
if (fails.length) {
  console.log('  checks FAILED:    ' + fails.length);
  fails.forEach(f => console.log('    x ' + f));
  process.exit(1);
}
console.log('  all checks passed');
