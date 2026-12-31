// @ts-check
// Programs of several modules in test/linked/NAME/ must link from main.js; with RHOCHECK set
// they also run on a fresh rholo runtime, and what they return must equal main.out.
//
// UPDATE_GOLDEN=1 RHOCHECK=... npm test   rewrites the .out files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { compileModule, compileProgram, LIBRARY } from '../lib/js2rho.js';
import { LIBRARIES, linkDeploys, linkFile } from '../lib/link.js';
import { MAX_DEPLOY } from '../lib/rho.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, 'linked');
const { RHOCHECK, UPDATE_GOLDEN } = process.env;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'js2rho-linked-'));

/** @param {string} file */
const readModule = (file) => fs.readFileSync(file, 'utf-8');
for (const name of fs.readdirSync(dir).sort()) {
  test(`linked program ${name}`, () => {
    const rho = linkFile(path.join(dir, name, 'main.js'));
    if (!RHOCHECK) return;
    const rhoFile = path.join(tmp, `${name}.rho`);
    fs.writeFileSync(rhoFile, rho);
    execFileSync(RHOCHECK, [rhoFile], { encoding: 'utf-8' });
    const actual = execFileSync(RHOCHECK, ['--eval', rhoFile], { encoding: 'utf-8' });
    const outFile = path.join(dir, name, 'main.out');
    if (UPDATE_GOLDEN) {
      fs.writeFileSync(outFile, actual);
      return;
    }
    assert.equal(actual, fs.readFileSync(outFile, 'utf-8'));
  });
}

test('a program with a Smalltalk class fits in a deploy, or in several smaller ones', () => {
  const main = path.join(dir, 'smalltalk', 'main.js');
  const one = linkDeploys(main);
  assert.deepEqual(one, [linkFile(main)]);
  assert.ok(Buffer.byteLength(one[0]) < MAX_DEPLOY / 2, `${Buffer.byteLength(one[0])} bytes`);
  const max = 30000;
  const parts = linkDeploys(main, { max });
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(Buffer.byteLength(p) <= max, `${Buffer.byteLength(p)} bytes`);
  if (!RHOCHECK) return;
  const files = parts.map((p, i) => path.join(tmp, `part-${i}.rho`));
  files.forEach((f, i) => fs.writeFileSync(f, parts[i]));
  assert.equal(execFileSync(RHOCHECK, ['--eval', ...files], { encoding: 'utf-8' }).replace(/^== .*\n/gm, ''), fs.readFileSync(path.join(dir, 'smalltalk', 'main.out'), 'utf-8'));
});

test('a JavaScript program that is too big as it is gets shorter, and does the same', () => {
  const main = path.join(dir, 'issuerkit', 'main.js');
  const whole = linkFile(main);
  assert.ok(Buffer.byteLength(whole) > MAX_DEPLOY, `${Buffer.byteLength(whole)} bytes`);
  const [short, ...more] = linkDeploys(main);
  assert.equal(more.length, 0);
  assert.ok(Buffer.byteLength(short) < MAX_DEPLOY, `${Buffer.byteLength(short)} bytes`);
  if (!RHOCHECK) return;
  const file = path.join(tmp, 'short.rho');
  fs.writeFileSync(file, short);
  assert.equal(execFileSync(RHOCHECK, ['--eval', file], { encoding: 'utf-8' }), fs.readFileSync(path.join(dir, 'issuerkit', 'main.out'), 'utf-8'));
});

test('a program that imports libraries by name gives the same answer under Node', async () => {
  const { default: main } = await import(pathToFileURL(path.join(dir, 'library', 'main.js')).href);
  assert.deepEqual(await main(), [['A2'], [['pear', 1n], ['apple', 2n]]]);
});

test('every library a program can import by name is exported by the package', () => {
  const { name, exports } = JSON.parse(readModule(path.join(here, '..', 'package.json')));
  assert.equal(LIBRARY, `${name}/`);
  for (const lib of LIBRARIES.filter((l) => l !== 'smalltalk')) assert.ok(`./${lib}/*` in exports, lib);
});

test('a module imported by two others is compiled once', () => {
  const rho = compileProgram(path.join(dir, 'shop', 'main.js'), readModule);
  assert.equal((rho.match(/contract @\{\[\*js2rho_vat, \*makeCounter_\d+\]\}\(/g) || []).length, 1);
});

test('importing a name a module does not export is an error', () => {
  /** @type {Record<string, string>} */
  const files = {
    'main.js': "import { nope } from './lib.js';\nexport default async function main() { return nope; }\n",
    'lib.js': 'export const yes = 1;\n',
  };
  assert.throws(() => compileProgram('main.js', (f) => files[f]), /\.\/lib\.js has no export named nope/);
});

test('a single module with a relative import says to link it', () => {
  assert.throws(() => compileModule("import { x } from './x.js';\n"), /link the program with compileProgram/);
});

test('an import cycle is an error, since each module waits on its imports before it runs', () => {
  /** @type {Record<string, string>} */
  const files = {
    'main.js': "import { isEven } from './even.js';\nexport default async function main() { return isEven(2); }\n",
    'even.js': "import { isOdd } from './odd.js';\nexport const isEven = (n) => (n === 0 ? true : isOdd(n - 1));\n",
    'odd.js': "import { isEven } from './even.js';\nexport const isOdd = (n) => (n === 0 ? false : isEven(n - 1));\n",
  };
  assert.throws(() => compileProgram('main.js', (f) => files[f]), /import cycle: main\.js → even\.js → odd\.js → even\.js/);
});

test('the entry module is the program, even with a .rho beside it', () => {
  /** @type {Record<string, string>} */
  const files = { 'main.js': 'export default async function main() { return 1; }\n' };
  const rho = compileProgram('main.js', (f) => files[f], { findPrimitive: () => 'Nil' });
  assert.match(rho, /deployId!\(1\)/);
});

test('a name that a library does not export, or a class that is not there, is an error', () => {
  const file = path.join(tmp, 'main.js');
  const linked = (/** @type {string} */ src) => () => {
    fs.writeFileSync(file, src);
    return linkFile(file);
  };
  assert.throws(linked("import { nope } from '@rhovision-org/js2rho/ertp/natMath.js';"), /has no export named nope/);
  assert.throws(linked("import { x } from '@rhovision-org/js2rho/lib/js2rho.js';"), /js2rho comes with ertp/);
  fs.writeFileSync(path.join(tmp, 'a.st'), "Class { #name : 'A', #superclass : 'Object' }\n");
  assert.throws(linked("import { B } from './a.st';"), /no Smalltalk class B/);
});

test('an error in an imported module names its file', () => {
  /** @type {Record<string, string>} */
  const files = { 'main.js': "import { x } from './lib/x.js';\n", 'lib/x.js': 'export const x = typeof 1;\n' };
  assert.throws(() => compileProgram('main.js', (f) => files[f]), /^Error: lib\/x\.js:1:17: not supported: unary typeof/);
});
