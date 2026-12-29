#!/usr/bin/env node
// FILE.js and the modules it imports are linked into one Rholang program; see docs/subset.md.
import { parseArgs } from 'node:util';
import { linkFile, linkLibrary } from '../lib/link.js';

const USAGE = `usage: js2rho [--use URI=FILE.js]... [--vat NAME | --upgrade NAME] FILE.js > FILE.rho
       js2rho --library [--upgradable] FILE.js... > LIBRARY.rho

  --library   compile modules for programs to share; deploying LIBRARY.rho answers its URI
  --use       take FILE.js, and the modules it imports, from the library deployed at URI
  --vat       compile a vat whose code whoever deploys it can replace later, under this name
  --upgrade   compile new code for the vat of this name; deploy it with the same key
  --upgradable  a library for vats compiled with --vat or --upgrade`;

/** @returns {string} Rholang */
function main() {
  const { values, positionals: files } = parseArgs({
    allowPositionals: true,
    options: { library: { type: 'boolean' }, use: { type: 'string', multiple: true }, vat: { type: 'string' }, upgrade: { type: 'string' }, upgradable: { type: 'boolean' } },
  });
  if (!files.length || (values.library ? values.use : files.length > 1) || (values.upgradable && !values.library) ||
    [values.library, values.vat !== undefined, values.upgrade !== undefined].filter(Boolean).length > 1) throw Error(USAGE);
  const warn = (/** @type {string} */ w) => console.error(`${files[0]}: warning: ${w}`);
  if (values.library) return linkLibrary(files, { warn, upgradable: values.upgradable });
  const use = (values.use || []).map((x) => {
    const i = x.indexOf('=');
    if (i < 0) throw Error(`--use ${x}: give URI=FILE.js`);
    return { uri: x.slice(0, i), files: [x.slice(i + 1)] };
  });
  try {
    return linkFile(files[0], { warn, use, vat: values.upgrade === undefined ? values.vat : values.upgrade, upgrade: values.upgrade !== undefined });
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
