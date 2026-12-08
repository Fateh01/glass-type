/* Regression test for the vendoring crawler, with the network stubbed.

   Case 1 is the bug that hit a real run: opentype's bundle carries a comment
   line reading "from './tables/glyf'", and the crawler went off to fetch a
   module that does not exist and died mid download.

     node tools/vendor-test.mjs                                              */

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const VENDOR = ['tools/vendor.mjs', 'vendor.mjs'].map(p => path.resolve(p)).find(p => fs.existsSync(p));
const HTML = ['src/glass.html', 'glass-r1.html'].map(p => path.resolve(p)).find(p => fs.existsSync(p));
if (!VENDOR || !HTML) { console.error('run this from the folder holding vendor.mjs and glass-r1.html'); process.exit(2); }
let pass = 0; const fails = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ok    ' + name); }
  else { fails.push(name); console.log('  FAIL  ' + name + (detail ? '  ::  ' + detail : '')); }
}

function run(canned, outDir) {
  const harness = `
const CANNED = ${JSON.stringify(canned)};
globalThis.fetch = async (url) => {
  if (url.endsWith('.ttf')) return { ok: true, arrayBuffer: async () => new Uint8Array(2048).buffer };
  const rel = url.replace(/^https:\\/\\/unpkg\\.com\\/three@[0-9.]+\\//, '');
  if (!(rel in CANNED)) return { ok: false, status: 404 };
  return { ok: true, text: async () => CANNED[rel] };
};
process.argv = [process.argv[0], 'vendor.mjs', ${JSON.stringify(HTML)}, ${JSON.stringify(outDir)}];
await import(${JSON.stringify(VENDOR)});
`;
  const f = '/tmp/vendor-harness.mjs';
  fs.writeFileSync(f, harness);
  try {
    return { code: 0, out: execFileSync(process.execPath, [f], { encoding: 'utf8', stdio: 'pipe' }) };
  } catch (e) {
    return { code: e.status ?? 1, out: String(e.stdout || '') + String(e.stderr || '') };
  }
}

const BASE_OK = {
  'build/three.module.js': "export const REVISION = '169';\n",
  'examples/jsm/loaders/FontLoader.js': "import { Loader } from 'three';\nexport class Font {}\n",
  'examples/jsm/utils/BufferGeometryUtils.js': "import { BufferGeometry } from 'three';\nexport function mergeVertices(){}\n",
  'examples/jsm/environments/RoomEnvironment.js': "import { Scene } from 'three';\nexport class RoomEnvironment {}\n"
};

console.log('\n1. a comment mentioning a module path must not be followed');
{
  const canned = {
    ...BASE_OK,
    'examples/jsm/loaders/TTFLoader.js':
      "import { Loader } from 'three';\nimport opentype from '../libs/opentype.module.js';\nexport class TTFLoader {}\n",
    // The shape that broke the real run.
    'examples/jsm/libs/opentype.module.js':
      "// glyf table, adapted from './tables/glyf'\n" +
      "/* see also: import './tables/cmap' */\n" +
      " * re-exported from './tables/head'\n" +
      "export default {};\n"
  };
  const r = run(canned, '/tmp/vt1');
  check('exits cleanly', r.code === 0, 'exit ' + r.code);
  check('did not try to fetch tables/glyf', !/tables\/glyf/.test(r.out));
  check('did not try to fetch tables/cmap', !/tables\/cmap/.test(r.out));
  check('still followed the real relative import', /opentype\.module\.js/.test(r.out));
  check('opentype landed on disk', fs.existsSync('/tmp/vt1/vendor/addons/libs/opentype.module.js'));
}

console.log('\n2. an extensionless relative specifier in live code is not a module');
{
  const canned = {
    ...BASE_OK,
    'examples/jsm/loaders/TTFLoader.js':
      "import { Loader } from 'three';\nimport glyf from './tables/glyf';\nexport class TTFLoader {}\n"
  };
  const r = run(canned, '/tmp/vt2');
  check('exits cleanly', r.code === 0, 'exit ' + r.code);
  check('skipped the extensionless path', !/tables\/glyf/.test(r.out));
}

console.log('\n3. a genuinely missing module is reported, not crashed on');
{
  const canned = {
    ...BASE_OK,
    'examples/jsm/loaders/TTFLoader.js':
      "import { Loader } from 'three';\nimport opentype from '../libs/opentype.module.js';\nexport class TTFLoader {}\n"
    // opentype.module.js deliberately absent
  };
  const r = run(canned, '/tmp/vt3');
  check('exits non zero', r.code !== 0, 'exit ' + r.code);
  check('names the missing file', /opentype\.module\.js/.test(r.out));
  check('names what referenced it', /referenced by/.test(r.out));
  check('no raw stack trace', !/at async crawl/.test(r.out), 'stack trace leaked to the user');
  check('reached the problems summary', /PROBLEMS/.test(r.out));
}

console.log('\n4. a deep but valid graph still comes across whole');
{
  const canned = {
    ...BASE_OK,
    'examples/jsm/loaders/TTFLoader.js':
      "import opentype from '../libs/opentype.module.js';\nexport class TTFLoader {}\n",
    'examples/jsm/libs/opentype.module.js': "export * from './inner/deep.js';\n",
    'examples/jsm/libs/inner/deep.js': "import { x } from '../../utils/side.js';\nexport const y = 1;\n",
    'examples/jsm/utils/side.js': "export const x = 2;\n"
  };
  const r = run(canned, '/tmp/vt4');
  check('exits cleanly', r.code === 0, 'exit ' + r.code);
  check('followed two levels down', fs.existsSync('/tmp/vt4/vendor/addons/libs/inner/deep.js'));
  check('followed a sideways relative path', fs.existsSync('/tmp/vt4/vendor/addons/utils/side.js'));
  check('mirrored the folder structure', fs.existsSync('/tmp/vt4/vendor/addons/loaders/TTFLoader.js'));
}

console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
process.exit(fails.length ? 1 : 0);
