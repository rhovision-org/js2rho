#!/usr/bin/env node
// Usage: smalltalk2rho [options] [PATH...] < program.st > program.rho
import fs from 'node:fs';
import { newImage, readPath, readSource, compileImage } from '../lib/smalltalk/index.js';

const usage = `usage: smalltalk2rho [options] [PATH...] > program.rho

Each PATH is a Smalltalk source file (Tonel, fileout or script) or a directory of them, such as the
src directory of a Pharo project. With no PATH, or with -, source is read from standard input.

  -e CODE      statements to run after everything is loaded; the last value is the answer
  --keep-all   compile every loaded class, not only what the statements reach
  --stats      print the size of the result on standard error
  -q           do not print warnings`;

const image = newImage();
const opts = { keepAll: false };
let [quiet, stats, sources] = [false, false, 0];
/** @type {string[]} */
const code = [];
const args = process.argv.slice(2);
try {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '-h' || a === '--help') {
      console.log(usage);
      process.exit(0);
    } else if (a === '-e') code.push(args[(i += 1)]);
    else if (a === '--keep-all') opts.keepAll = true;
    else if (a === '--stats') stats = true;
    else if (a === '-q') quiet = true;
    else if (a === '-') {
      readSource(image, fs.readFileSync(0, 'utf-8'));
      sources += 1;
    } else if (a.startsWith('-')) {
      console.error(usage);
      process.exit(2);
    } else {
      readPath(image, a);
      sources += 1;
    }
  }
  if (!sources && !code.length) readSource(image, fs.readFileSync(0, 'utf-8'));
  code.forEach((c) => readSource(image, c, '-e'));
  const out = compileImage(image, opts);
  if (!quiet) out.warnings.forEach((w) => console.error(`warning: ${w}`));
  if (stats) console.error(Object.entries(out.stats).map(([k, v]) => `${v} ${k}`).join(', '));
  process.stdout.write(out.rholang);
} catch (err) {
  console.error(`smalltalk2rho: ${/** @type {Error} */ (err).message}`);
  if (process.env.DEBUG) console.error(err);
  process.exitCode = 1;
}
