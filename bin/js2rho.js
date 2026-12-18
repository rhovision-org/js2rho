#!/usr/bin/env node
// Usage: js2rho FILE.js > FILE.rho
// FILE.js and the modules it imports by relative path are linked into one Rholang program.
import fs from 'node:fs';
import { compileProgram } from '../lib/js2rho.js';

const [fileName] = process.argv.slice(2);
if (!fileName) {
  console.error('usage: js2rho FILE.js');
  process.exit(2);
}
try {
  process.stdout.write(compileProgram(fileName, (file) => fs.readFileSync(file, 'utf-8')));
} catch (err) {
  console.error(`${fileName}: ${err.message}`);
  process.exitCode = 1;
}
