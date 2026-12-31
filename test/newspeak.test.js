// @ts-check
// Newspeak programs in test/newspeak/NAME.ns must compile, and fit in one deploy. With RHOCHECK set
// they also run on a fresh rholo runtime, and what they print must equal NAME.out.
//
// UPDATE_GOLDEN=1 RHOCHECK=... npm test   rewrites the .out files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { compileNewspeak } from '../lib/newspeak/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, 'newspeak');
const { RHOCHECK, UPDATE_GOLDEN } = process.env;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'newspeak2rho-'));
/** rholo's MAX_DEPLOY_TERM_BYTES */
const DEPLOY_LIMIT = 128 * 1024;

/** @param {string} name @param {string} rho */
function run(name, rho) {
  const file = path.join(tmp, `${name}.rho`);
  fs.writeFileSync(file, rho);
  return execFileSync(/** @type {string} */ (RHOCHECK), ['--eval', file, '--in-order', '--steps', '10000000'], { encoding: 'utf-8' });
}

for (const file of fs.readdirSync(dir).filter((n) => n.endsWith('.ns')).sort()) {
  const name = file.replace(/\.ns$/, '');
  test(`newspeak ${name}`, () => {
    const { rholang } = compileNewspeak([{ src: fs.readFileSync(path.join(dir, file), 'utf-8'), fileName: file }]);
    assert.ok(Buffer.byteLength(rholang) < DEPLOY_LIMIT, `${Buffer.byteLength(rholang)} bytes`);
    if (!RHOCHECK) return;
    const actual = run(name, rholang);
    const outFile = path.join(dir, `${name}.out`);
    if (UPDATE_GOLDEN) fs.writeFileSync(outFile, actual);
    else assert.equal(actual, fs.readFileSync(outFile, 'utf-8'));
  });
}

test('newspeak expressions', { skip: !RHOCHECK }, () => {
  const cases = {
    '3 + 4': '7',
    "'new', 'speak'": '"newspeak"',
    '{1. 2. 3. 4} inject: 0 into: [:a :b | a + b]': '10',
    '| a ::= 1. | a:: a + 1. a': '2',
    '{1. nil. true. {2}}': '[1, Nil, true, [2]]',
    '(3 max: 4) * 1000000000000000000000': 'BigInt(4000000000000000000000)',
    '1 / 4': '"(1/4)"',
    '[:x | x > 2 ifTrue: ["big"] ifFalse: ["small"]] value: 3': '"big"',
    'nil foo': '{"js2rho:throw" : "MessageNotUnderstood: UndefinedObject foo"}',
    '(platform actors Promise) when: 20 fulfilled: [:x | x * 2]': '40',
  };
  let n = 0;
  for (const [expression, want] of Object.entries(cases)) {
    const { rholang } = compileNewspeak([], { expression });
    // the readable output is the same program
    for (const rho of [rholang, compileNewspeak([], { expression, readable: true }).rholang]) {
      const out = run(`expression${(n += 1)}`, rho);
      assert.equal(out.split('\n').filter((l) => l.startsWith('deployId: ')).join('\n'), `deployId: ${want}`, expression);
    }
  }
});

test('small Newspeak programs stay small', () => {
  const { rholang } = compileNewspeak([], { expression: '3 + 4' });
  assert.ok(Buffer.byteLength(rholang) < 20000, `${Buffer.byteLength(rholang)} bytes`);
});

test('Newspeak errors name the file and line', () => {
  /** @param {string} src */
  const compiled = (src) => () => compileNewspeak([{ src, fileName: 'a.ns' }]);
  assert.throws(compiled('class A packageUsing: m = () (\npublic foo = (^3 +)\n) : ()'), /a\.ns:2: /);
  assert.throws(compiled('class A packageUsing: m = () (\n'), /a\.ns:\d: /);
  assert.throws(compiled('class A = () () : ()'), /a program needs one application/);
});
