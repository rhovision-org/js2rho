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
 * What `test/rho/NAME.rho` prints, run beside `jessie-lib/NAME.rho` and any `also` libraries,
 * which between them define the names in `defines`.
 *
 * @param {string} name
 * @param {string} defines
 * @param {string[]} [also]
 */
const run = (name, defines, also = []) => {
  const program = [
    `new stdout(\`rho:io:stdout\`), js2rhoThrow, js2rhoTagged, js2rhoOwn, ${defines} in {`,
    // in a compiled program this tells the vat of a new object; here there is no vat
    'contract js2rhoOwn(_, _, done) = { done!(Nil) } |',
    ...also.flatMap((lib) => [read(`../jessie-lib/${lib}.rho`), '|']),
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

test('tagged.rho: a marked tuple, which passStyle.rho calls tagged and a record never is', needsRhocheck, () => {
  assert.deepEqual(run('tagged', 'makeTagged, isTagged, getTag, getPayload, passStyleOf', ['passStyle']), [
    'stdout: ["copyBag", [["a", 1]], "tagged", "copyRecord", true, {"message" : "not a tagged value", "name" : "TypeError"}]',
  ]);
});
