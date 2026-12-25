// @ts-check
// What `-o` writes, and when it refuses to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { writeDeploys } from '../lib/output.js';
import { MAX_DEPLOY } from '../lib/rho.js';

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin');
const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'js2rho-output-'));

test('a deploy of exactly the limit is written, and one byte more is not', () => {
  const dir = fresh();
  writeDeploys(['x'.repeat(MAX_DEPLOY)], path.join(dir, 'a.rho'));
  assert.equal(fs.statSync(path.join(dir, 'a.rho')).size, MAX_DEPLOY);
  // bytes count, not characters
  for (const big of ['x'.repeat(MAX_DEPLOY + 1), 'é'.repeat(MAX_DEPLOY / 2 + 1)]) {
    assert.throws(() => writeDeploys([big], path.join(dir, 'b.rho')), /b\.rho would have \d+ bytes.*nothing was written/);
    assert.throws(() => writeDeploys(['Nil', big], path.join(dir, 'b.rho')), /b-2\.rho would have/);
  }
  assert.deepEqual(fs.readdirSync(dir), ['a.rho']);
});

test('files of an earlier run are not left among the new ones', () => {
  const dir = fresh();
  const file = path.join(dir, 'p.rho');
  const at = (/** @type {number} */ n) => path.join(dir, `p-${n}.rho`);
  fs.writeFileSync(path.join(dir, 'p-notes.rho'), 'not a part');
  fs.writeFileSync(path.join(dir, 'pp-9.rho'), 'another program');
  writeDeploys(['1', '2', '3'], file);
  writeDeploys(['1a', '2a', '3a'], file); // the same files again
  assert.throws(() => writeDeploys(['1b', '2b'], file), /there is also \S*p-3\.rho/);
  assert.equal(fs.readFileSync(at(1), 'utf-8'), '1a');
  fs.rmSync(at(3));
  writeDeploys(['1b', '2b'], file);
  assert.throws(() => writeDeploys(['whole'], file), /there is also \S*p-1\.rho, \S*p-2\.rho/);
  assert.ok(!fs.existsSync(file));
  [1, 2].forEach((n) => fs.rmSync(at(n)));
  writeDeploys(['whole'], file);
  assert.throws(() => writeDeploys(['1c', '2c'], file), /there is also \S*p\.rho/);
  assert.ok(!fs.existsSync(at(1)));
});

test('the tools fail when they cannot write what a node accepts', () => {
  const dir = fresh();
  const text = 'x'.repeat(MAX_DEPLOY);
  fs.writeFileSync(path.join(dir, 'main.js'), `export default async function main() { return '${text}'; }\n`);
  fs.writeFileSync(path.join(dir, 'main.st'), `'${text}'`);
  const runs = [
    ['js2rho.js', '-o', 'big.rho', 'main.js'],
    ['smalltalk2rho.js', '-o', 'big.rho', 'main.st'],
  ];
  for (const [tool, ...args] of runs) {
    const { status, stderr } = spawnSync(process.execPath, [path.join(bin, tool), ...args], { cwd: dir, encoding: 'utf-8' });
    assert.equal(status, 1, tool);
    assert.match(stderr, /nothing was written/);
  }
  assert.deepEqual(fs.readdirSync(dir), ['main.js', 'main.st']);
});
