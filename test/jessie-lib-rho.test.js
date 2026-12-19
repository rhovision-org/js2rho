// @ts-check
// jessie-lib's Rholang primitives, run on a fresh rholo runtime (rhocheck --eval) when RHOCHECK
// is set: each library .rho is put in parallel with its exercise in test/rho/.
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

/**
 * What `test/rho/NAME.rho` prints, run beside `jessie-lib/NAME.rho`, which defines `name`.
 *
 * @param {string} name
 * @param {string} defines
 */
const run = (name, defines) => {
  const program = [
    `new stdout(\`rho:io:stdout\`), js2rhoThrow, ${defines} in {`,
    read(`../jessie-lib/${name}.rho`),
    '|',
    read(`rho/${name}.rho`),
    '}',
  ].join('\n');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`)), `${name}.rho`);
  fs.writeFileSync(file, program);
  const out = execFileSync(/** @type {string} */ (RHOCHECK), ['--eval', file], { encoding: 'utf-8' });
  return out.split('\n').filter((l) => l.startsWith('stdout: ')).sort();
};

const needsRhocheck = { skip: !RHOCHECK && 'needs RHOCHECK' };

test('sealer.rho: a total, synchronous isSealed; boxes open only with their own unsealer', needsRhocheck, () => {
  const lines = run('sealer', 'makeSealerUnsealer');
  assert.deepEqual(lines, [
    'stdout: ["genuine", true, "foreign", false, "otherFace", false, "otherNonce", false, "notTuple", false]',
    'stdout: ["unseal", "secret", "unsealForged throws", "not a box from this sealer", "face", "hi"]',
  ]);
});

test('passStyle.rho: Rholang values by pass style; names and bundles are remotables', needsRhocheck, () => {
  assert.deepEqual(run('passStyle', 'passStyleOf'), [
    'stdout: ["bigint", "bigint", "string", "boolean", "null", "byteArray", "copyArray", "copyRecord", "remotable", "remotable"]',
  ]);
});

test('recordKeys.rho: a record\'s keys, in the map\'s canonical order', needsRhocheck, () => {
  assert.deepEqual(run('recordKeys', 'recordKeys'), ['stdout: [["a", "b"], []]']);
});
