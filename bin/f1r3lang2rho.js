#!/usr/bin/env node
// Usage: f1r3lang2rho [options] [THEORY.theory...] PROGRAM.rho > OUT.rho
import fs from 'node:fs';
import { compileF1r3lang, describeError } from '../lib/f1r3lang/index.js';

const usage = `usage: f1r3lang2rho [options] [THEORY.theory...] PROGRAM.rho > OUT.rho

Translate an f1r3lang program to Rholang for rholo. A program with typed channels needs the source
of each theory they are typed by. See docs/f1r3lang.md.

  --closed       no other program uses the public names, such as @"price", that this one uses
  --drop-seals   leave out cost membranes, {% P %}[s]: the deployer pays for everything
  -q             do not print warnings`;

const flags = new Set();
/** @type {string[]} */
const files = [];
for (const a of process.argv.slice(2)) {
  if (a === '-h' || a === '--help') {
    console.log(usage);
    process.exit(0);
  } else if (['--closed', '--drop-seals', '-q'].includes(a)) flags.add(a);
  else if (a.startsWith('-')) {
    console.error(usage);
    process.exit(2);
  } else files.push(a);
}
const theories = files.filter((f) => f.endsWith('.theory'));
const programs = files.filter((f) => !f.endsWith('.theory'));
if (programs.length !== 1) {
  console.error(usage);
  process.exit(2);
}
const source = fs.readFileSync(programs[0], 'utf-8');
try {
  process.stdout.write(compileF1r3lang(source, {
    theories: theories.map((f) => fs.readFileSync(f, 'utf-8')),
    closed: flags.has('--closed'),
    dropSeals: flags.has('--drop-seals'),
    warn: (w) => flags.has('-q') || console.error(`${programs[0]}: warning: ${w}`),
  }));
} catch (err) {
  console.error(`${programs[0]}${describeError(source, err)}`);
  if (process.env.DEBUG) console.error(err);
  process.exitCode = 1;
}
