// @ts-check
// Compile every examples/*.js and compare with test/golden/*.rho.
//
// Each example has an expected status in test/status.json:
//   "compiles": js2rho translates all of it; the output must equal test/golden/NAME.rho.
//   "invalid":  as "compiles", but rholo's front end rejects the output (checked only with RHOCHECK).
//   "partial":  js2rho runs but leaves TODO@@ placeholders for constructs it doesn't handle yet.
//   "fails":    js2rho throws.
// A change in status, either way, fails the test, so progress is recorded on purpose.
//
// UPDATE_GOLDEN=1 npm test   rewrites the golden files and status.json from the current output.
// RHOCHECK=path/to/rhocheck  also parses and normalizes each golden file with rholo's Rholang front end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { js2rho } from '../lib/js2rho.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const examplesDir = path.join(here, '..', 'examples');
const goldenDir = path.join(here, 'golden');
const statusFile = path.join(here, 'status.json');
const update = !!process.env.UPDATE_GOLDEN;

/** @param {string} src */
function compile(src) {
  const chunks = [];
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    js2rho(src, { write: (s) => chunks.push(s) });
  } finally {
    console.warn = warn;
  }
  return { rho: chunks.join('') + '\n', warnings };
}

/** @param {string} src */
function translate(src) {
  try {
    const { rho, warnings } = compile(src);
    const status = rho.includes('TODO@@') ? 'partial' : 'compiles';
    return { status, rho, detail: warnings.join('\n') };
  } catch (err) {
    return { status: 'fails', rho: '', detail: String(err && err.message) };
  }
}

const names = fs
  .readdirSync(examplesDir)
  .filter((n) => n.endsWith('.js'))
  .map((n) => n.replace(/\.js$/, ''))
  .sort();

/** @type {Record<string, string>} */
const expected = fs.existsSync(statusFile)
  ? JSON.parse(fs.readFileSync(statusFile, 'utf-8'))
  : {};
/** @type {Record<string, string>} */
const actual = {};

for (const name of names) {
  test(`example ${name}`, () => {
    const src = fs.readFileSync(path.join(examplesDir, `${name}.js`), 'utf-8');
    const { status, rho, detail } = translate(src);
    actual[name] = status;
    const goldenFile = path.join(goldenDir, `${name}.rho`);
    if (update) {
      if (status === 'compiles') {
        fs.writeFileSync(goldenFile, rho);
        if (process.env.RHOCHECK && !rhocheck(goldenFile).ok) {
          actual[name] = 'invalid';
        }
      } else if (fs.existsSync(goldenFile)) {
        fs.unlinkSync(goldenFile);
      }
      return;
    }
    const want = expected[name] === 'invalid' ? 'compiles' : expected[name];
    assert.equal(status, want, `status of ${name} changed:\n${detail}`);
    if (status === 'compiles') {
      assert.equal(rho, fs.readFileSync(goldenFile, 'utf-8'));
    }
  });
}

test('status.json lists every example', { skip: update }, () => {
  assert.deepEqual(Object.keys(expected).sort(), names);
});

/** @param {string} file */
function rhocheck(file) {
  try {
    execFileSync(/** @type {string} */ (process.env.RHOCHECK), [file], { encoding: 'utf-8' });
    return { ok: true, detail: '' };
  } catch (err) {
    return { ok: false, detail: String(err.stdout || err.message) };
  }
}

for (const name of names) {
  const goldenFile = path.join(goldenDir, `${name}.rho`);
  const st = expected[name];
  test(
    `rholo front end accepts ${name}.rho`,
    { skip: !process.env.RHOCHECK || update || !['compiles', 'invalid'].includes(st) },
    () => {
      const { ok, detail } = rhocheck(goldenFile);
      assert.equal(ok ? 'compiles' : 'invalid', st, detail);
    },
  );
}

process.on('exit', () => {
  if (update) {
    fs.writeFileSync(statusFile, JSON.stringify(actual, null, 2) + '\n');
  }
});
