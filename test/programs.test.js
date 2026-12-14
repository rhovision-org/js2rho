// @ts-check
// Programs in test/programs/*.js must compile; with RHOCHECK set they also run on a fresh
// rholo runtime (rhocheck --eval), and what they print and return must equal NAME.out.
//
// UPDATE_GOLDEN=1 RHOCHECK=... npm test   rewrites the .out files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { compileModule } from '../lib/js2rho.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, 'programs');
const { RHOCHECK, UPDATE_GOLDEN } = process.env;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'js2rho-'));

const names = fs
  .readdirSync(dir)
  .filter((n) => n.endsWith('.js'))
  .map((n) => n.replace(/\.js$/, ''))
  .sort();

for (const name of names) {
  test(`program ${name}`, () => {
    const rho = compileModule(fs.readFileSync(path.join(dir, `${name}.js`), 'utf-8'));
    if (!RHOCHECK) return;
    const rhoFile = path.join(tmp, `${name}.rho`);
    fs.writeFileSync(rhoFile, rho);
    execFileSync(RHOCHECK, [rhoFile], { encoding: 'utf-8' });
    const actual = execFileSync(RHOCHECK, ['--eval', rhoFile], { encoding: 'utf-8' });
    const outFile = path.join(dir, `${name}.out`);
    if (UPDATE_GOLDEN) {
      fs.writeFileSync(outFile, actual);
      return;
    }
    assert.equal(actual, fs.readFileSync(outFile, 'utf-8'));
  });
}
