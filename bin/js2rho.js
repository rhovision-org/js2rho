#!/usr/bin/env node
// Usage: js2rho [-o FILE.rho] FILE.js > FILE.rho
// FILE.js and the modules it imports are linked into one Rholang program; see docs/subset.md. With
// -o, a program that is too big for one deploy is written with short names and no spaces, and one that
// is still too big goes to FILE-1.rho, FILE-2.rho and so on.
import { linkDeploys, linkFile } from '../lib/link.js';
import { tooBig, writeDeploys } from '../lib/output.js';

const args = process.argv.slice(2);
const at = args.indexOf('-o');
const [, out] = at < 0 ? [] : args.splice(at, 2);
const [fileName] = args;
if (!fileName || (at >= 0 && !out)) {
  console.error('usage: js2rho [-o FILE.rho] FILE.js');
  process.exit(2);
}
try {
  if (out) console.error(writeDeploys(linkDeploys(fileName), out));
  else {
    const rho = linkFile(fileName);
    const big = tooBig(rho);
    if (big) console.error(`warning: ${big}`);
    process.stdout.write(rho);
  }
} catch (err) {
  console.error(`${fileName}: ${err.message}`);
  process.exitCode = 1;
}
