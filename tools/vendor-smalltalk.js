#!/usr/bin/env node
// Copy the sources of published Smalltalk libraries into smalltalk/NAME, so that programs can use
// them without a network.
//
//   node tools/vendor-smalltalk.js            every library marked "vendor" in libraries.json
//   node tools/vendor-smalltalk.js NAME...    only these
//   node tools/vendor-smalltalk.js --check    change nothing; fail if a copy differs
//
// The files are the ones at the commit named in test/smalltalk/libraries.json, unchanged, with the
// library's licence. Test packages stay behind; tools/sunit.js --library fetches those.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchLibrary, libraries } from './libraries.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'smalltalk');

/** The files to copy, by their path under smalltalk/NAME. @param {string} name */
function sources(name) {
  const lib = libraries[name];
  const dir = fetchLibrary(name);
  /** @type {Map<string, Buffer>} */
  const files = new Map();
  const licence = fs.readdirSync(dir).find((f) => /^licen[sc]e/i.test(f));
  if (!licence) throw Error(`${name} has no licence file, so its sources cannot be copied here`);
  files.set(licence, fs.readFileSync(path.join(dir, licence)));
  for (const p of lib.paths) {
    if (/-Tests$/.test(p)) continue;
    const walk = (/** @type {string} */ from, /** @type {string} */ to) => {
      for (const e of fs.readdirSync(from, { withFileTypes: true })) {
        if (/^BaselineOf|-Tests$/.test(e.name)) continue;
        if (e.isDirectory()) walk(path.join(from, e.name), path.join(to, e.name));
        else if (e.name.endsWith('.st')) files.set(path.join(to, e.name), fs.readFileSync(path.join(from, e.name)));
      }
    };
    walk(path.join(dir, p), path.basename(p) === 'src' ? '' : path.basename(p));
  }
  return files;
}

const args = process.argv.slice(2);
const check = args.includes('--check');
const named = args.filter((a) => a !== '--check');
for (const name of named.length ? named : Object.keys(libraries).filter((n) => libraries[n].vendor)) {
  const files = sources(name);
  const to = path.join(root, name);
  if (check) {
    const have = fs.existsSync(to)
      ? fs.readdirSync(to, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(to, f)).isFile())
      : [];
    const bad = [...new Set([...have, ...files.keys()])].filter((f) => !files.has(f) || !have.includes(f) || !fs.readFileSync(path.join(to, f)).equals(/** @type {Buffer} */ (files.get(f))));
    if (bad.length) {
      console.log(`${name} differs: ${bad.join(', ')}`);
      process.exitCode = 1;
    }
    continue;
  }
  fs.rmSync(to, { recursive: true, force: true });
  for (const [f, content] of files) {
    fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true });
    fs.writeFileSync(path.join(to, f), content);
  }
  console.log(`${name}: ${files.size} files`);
}
