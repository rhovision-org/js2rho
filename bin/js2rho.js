#!/usr/bin/env node
// Usage: js2rho FILE.js > FILE.rho
// FILE.js and the modules it imports are linked into one Rholang program; see docs/subset.md.
import { linkFile } from '../lib/link.js';

const [fileName] = process.argv.slice(2);
if (!fileName) {
  console.error('usage: js2rho FILE.js');
  process.exit(2);
}
try {
  process.stdout.write(linkFile(fileName, { warn: (w) => console.error(`${fileName}: warning: ${w}`) }));
} catch (err) {
  console.error(`${fileName}: ${err.message}`);
  process.exitCode = 1;
}
