#!/usr/bin/env node
// FILE.js and the modules it imports are linked into one Rholang program; see docs/subset.md.
import { parseArgs } from 'node:util';
import { linkFile, linkLibrary } from '../lib/link.js';

const USAGE = `usage: js2rho [--use URI=FILE.js]... FILE.js > FILE.rho
       js2rho --library FILE.js... > LIBRARY.rho

  --library   compile modules for programs to share; deploying LIBRARY.rho answers its URI
  --use       take FILE.js, and the modules it imports, from the library deployed at URI`;

/** @returns {string} Rholang */
function main() {
  const { values, positionals: files } = parseArgs({
    allowPositionals: true,
    options: { library: { type: 'boolean' }, use: { type: 'string', multiple: true } },
  });
  if (!files.length || (values.library ? values.use : files.length > 1)) throw Error(USAGE);
  const warn = (/** @type {string} */ w) => console.error(`${files[0]}: warning: ${w}`);
  if (values.library) return linkLibrary(files, { warn });
  const use = (values.use || []).map((x) => {
    const i = x.indexOf('=');
    if (i < 0) throw Error(`--use ${x}: give URI=FILE.js`);
    return { uri: x.slice(0, i), files: [x.slice(i + 1)] };
  });
  try {
    return linkFile(files[0], { warn, use });
  } catch (err) {
    err.message = `${files[0]}: ${err.message}`;
    throw err;
  }
}

try {
  process.stdout.write(main());
} catch (err) {
  console.error(err.message);
  process.exitCode = err.message === USAGE ? 2 : 1;
}
