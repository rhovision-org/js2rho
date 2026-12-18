// @ts-check
// jessie-lib/sealer.rho, run on a fresh rholo runtime (rhocheck --eval) when RHOCHECK is set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { RHOCHECK } = process.env;

/** @param {string} rel */
const read = (rel) => fs.readFileSync(path.join(here, rel), 'utf-8');

test('sealer.rho: a total, synchronous isSealed; boxes open only with their own unsealer', {
  skip: !RHOCHECK && 'needs RHOCHECK',
}, () => {
  const program = [
    'new stdout(`rho:io:stdout`), makeSealerUnsealer in {',
    read('../jessie-lib/sealer.rho'),
    '|',
    read('rho/sealer.rho'),
    '}',
  ].join('\n');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sealer-')), 'sealer.rho');
  fs.writeFileSync(file, program);
  const out = execFileSync(/** @type {string} */ (RHOCHECK), ['--eval', file], { encoding: 'utf-8' });
  const lines = out.split('\n').filter((l) => l.startsWith('stdout: ')).sort();
  assert.deepEqual(lines, [
    'stdout: ["genuine", true, "foreign", false, "otherFace", false, "otherNonce", false, "notTuple", false]',
    'stdout: ["unseal", "secret", "unsealForged", {"js2rho:throw" : "not a box from this sealer"}, "face", "hi"]',
  ]);
});
