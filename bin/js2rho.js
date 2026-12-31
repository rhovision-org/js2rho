#!/usr/bin/env node
// FILE.js and the modules it imports are linked into one Rholang program; see docs/subset.md.
import { parseArgs } from 'node:util';
import { linkDeploys, linkFile, linkLibrary } from '../lib/link.js';
import { fitting, tooBig, writeDeploys } from '../lib/output.js';

const USAGE = `usage: js2rho [-o FILE.rho] [--use URI=FILE.js]... FILE.js > FILE.rho
       js2rho [-o LIBRARY.rho] --library FILE.js... > LIBRARY.rho

  -o          write to a file; what is too big for one deploy gets short names and no spaces, and a
              program that is still too big goes to FILE-1.rho, FILE-2.rho and so on, if it can
  --library   compile modules for programs to share; deploying LIBRARY.rho answers its URI
  --use       take FILE.js, and the modules it imports, from the library deployed at URI`;

function main() {
  const { values, positionals: files } = parseArgs({
    allowPositionals: true,
    options: { library: { type: 'boolean' }, use: { type: 'string', multiple: true }, out: { type: 'string', short: 'o' } },
  });
  const { library, out } = values;
  if (!files.length || out === '' || (library ? values.use : files.length > 1)) throw Error(USAGE);
  const warn = (/** @type {string} */ w) => console.error(`${files[0]}: warning: ${w}`);
  const print = (/** @type {string} */ rho) => {
    const big = tooBig(rho);
    if (big) warn(big);
    process.stdout.write(rho);
  };
  const use = (values.use || []).map((x) => {
    const i = x.indexOf('=');
    if (i < 0) throw Error(`--use ${x}: give URI=FILE.js`);
    return { uri: x.slice(0, i), files: [x.slice(i + 1)] };
  });
  try {
    if (out) console.error(writeDeploys(library ? [fitting(linkLibrary(files, { warn }))] : linkDeploys(files[0], { warn, use }), out));
    else print(library ? linkLibrary(files, { warn }) : linkFile(files[0], { warn, use }));
  } catch (err) {
    if (!library) err.message = `${files[0]}: ${err.message}`;
    throw err;
  }
}

try {
  main();
} catch (err) {
  console.error(err.message);
  process.exitCode = err.message === USAGE ? 2 : 1;
}
