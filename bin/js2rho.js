#!/usr/bin/env node
// Usage: js2rho FILE.js > FILE.rho
// FILE.js and the modules it imports by relative path are linked into one Rholang program; an
// imported module with a .rho beside it is linked as that Rholang.
import fs from 'node:fs';
import { compileProgram } from '../lib/js2rho.js';

const [fileName] = process.argv.slice(2);
if (!fileName) {
  console.error('usage: js2rho FILE.js');
  process.exit(2);
}
try {
  const read = (/** @type {string} */ file) => fs.readFileSync(file, 'utf-8');
  // a module with a .rho beside it is a primitive, linked as that Rholang
  const findPrimitive = (/** @type {string} */ file) => {
    const rho = file.replace(/\.js$/, '.rho');
    return fs.existsSync(rho) ? read(rho) : undefined;
  };
  process.stdout.write(compileProgram(fileName, read, findPrimitive));
} catch (err) {
  console.error(`${fileName}: ${err.message}`);
  process.exitCode = 1;
}
