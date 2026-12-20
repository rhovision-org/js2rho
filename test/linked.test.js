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
import { fileURLToPath } from 'node:url';

import { compileModule, compileProgram } from '../lib/js2rho.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, 'linked');
const { RHOCHECK, UPDATE_GOLDEN } = process.env;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'js2rho-linked-'));

/** @param {string} file */
const readModule = (file) => fs.readFileSync(file, 'utf-8');
/** @param {string} file */
const findPrimitive = (file) => {
  const rho = file.replace(/\.js$/, '.rho');
  return fs.existsSync(rho) ? readModule(rho) : undefined;
};

for (const name of fs.readdirSync(dir).sort()) {
  test(`linked program ${name}`, () => {
    const rho = compileProgram(path.join(dir, name, 'main.js'), readModule, findPrimitive);
    if (!RHOCHECK) return;
    const rhoFile = path.join(tmp, `${name}.rho`);
    fs.writeFileSync(rhoFile, rho);
    execFileSync(RHOCHECK, [rhoFile], { encoding: 'utf-8' });
    // importers peek at each export, and several peeks on one channel all wake only under rholo's
    // corrected join cleanup (rholo#765), which no release has activated yet
    const env = { ...process.env, RHOCHECK_JOIN_CLEANUP: 'preserve' };
    const actual = execFileSync(RHOCHECK, ['--eval', rhoFile], { encoding: 'utf-8', env });
    const outFile = path.join(dir, name, 'main.out');
    if (UPDATE_GOLDEN) {
      fs.writeFileSync(outFile, actual);
      return;
    }
    assert.equal(actual, fs.readFileSync(outFile, 'utf-8'));
  });
}

test('a module imported by two others is compiled once', () => {
  const rho = compileProgram(path.join(dir, 'shop', 'main.js'), readModule);
  assert.equal(rho.match(/contract makeCounter\(/g)?.length, 1);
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
  const rho = compileProgram('main.js', (f) => files[f], () => 'Nil');
  assert.match(rho, /deployId!\(1\)/);
});
