#!/usr/bin/env node
// Usage: newspeak2rho [options] FILE... > program.rho
import fs from 'node:fs';
import path from 'node:path';
import { compileNewspeak } from '../lib/newspeak/index.js';

const usage = `usage: newspeak2rho [options] FILE... > program.rho

Each FILE is Newspeak source (.ns) with one or more top-level classes, or a directory of such files.
- stands for standard input. The program is the class with the factory packageUsing: and a method
main:args:, unless -e says otherwise.

  -e CODE      run this code instead; it can name the top-level classes and \`platform\`, and its
               last value is the answer
  --app NAME   which application to run, when the files have several
  --keep-all   compile every loaded class, not only what the program reaches
  --readable   keep line breaks and indentation in the result
  --stats      print the size of the result on standard error
  -q           do not print warnings`;

/** @type {{ src: string, fileName: string }[]} */
const sources = [];
/** @type {{ expression?: string, keepAll?: boolean, readable?: boolean, app?: string }} */
const opts = {};
let [quiet, stats] = [false, false];
const args = process.argv.slice(2);
try {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '-h' || a === '--help') {
      console.log(usage);
      process.exit(0);
    } else if (a === '-e') opts.expression = args[(i += 1)];
    else if (a === '--app') opts.app = args[(i += 1)];
    else if (a === '--keep-all') opts.keepAll = true;
    else if (a === '--readable') opts.readable = true;
    else if (a === '--stats') stats = true;
    else if (a === '-q') quiet = true;
    else if (a === '-') sources.push({ src: fs.readFileSync(0, 'utf-8'), fileName: 'stdin' });
    else if (a.startsWith('-')) {
      console.error(usage);
      process.exit(2);
    } else if (fs.statSync(a).isDirectory()) {
      for (const f of fs.readdirSync(a).filter((x) => x.endsWith('.ns')).sort()) sources.push({ src: fs.readFileSync(path.join(a, f), 'utf-8'), fileName: path.join(a, f) });
    } else sources.push({ src: fs.readFileSync(a, 'utf-8'), fileName: a });
  }
  if (!sources.length && opts.expression === undefined) sources.push({ src: fs.readFileSync(0, 'utf-8'), fileName: 'stdin' });
  const out = compileNewspeak(sources, opts);
  if (!quiet) out.warnings.forEach((w) => console.error(`warning: ${w}`));
  if (stats) console.error(Object.entries(out.stats).map(([k, v]) => `${v} ${k}`).join(', '));
  process.stdout.write(out.rholang);
} catch (err) {
  console.error(`newspeak2rho: ${/** @type {Error} */ (err).message}`);
  if (process.env.DEBUG) console.error(err);
  process.exitCode = 1;
}
