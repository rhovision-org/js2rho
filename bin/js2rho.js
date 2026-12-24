#!/usr/bin/env node
// Usage: js2rho FILE.js > FILE.rho
import fs from 'node:fs';
import { js2rho } from '../lib/js2rho.js';

const [fileName] = process.argv.slice(2);
if (!fileName) {
  console.error('usage: js2rho FILE.js');
  process.exit(2);
}
try {
  js2rho(fs.readFileSync(fileName, 'utf-8'), process.stdout);
  process.stdout.write('\n');
} catch (err) {
  console.error(`${fileName}: ${err.message}`);
  process.exitCode = 1;
}
