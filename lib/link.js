// @ts-check
// Link a program from files: its modules, primitives, the libraries that come with js2rho, and
// Smalltalk classes. lib/js2rho.js itself reads no files, so that it also runs in a browser.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileLibrary, compileProgram, modulesOf, LIBRARY } from './js2rho.js';
import { newImage, readPath, readSource, compileImage } from './smalltalk/index.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The directories of the package that programs can import from. */
export const LIBRARIES = ['ertp', 'endo', 'jessie-lib', 'smalltalk'];

/** @param {string} file as `compileProgram` names it */
const onDisk = (file) => {
  if (!file.startsWith(LIBRARY)) return file;
  const rel = file.slice(LIBRARY.length);
  if (!LIBRARIES.includes(rel.split('/')[0])) {
    throw Error(`no library ${rel}: js2rho comes with ${LIBRARIES.join(', ')}`);
  }
  return path.join(root, rel);
};

/** @param {string} file */
const read = (file) => {
  const p = onDisk(file);
  if (!fs.existsSync(p)) throw Error(`cannot find module ${file}`);
  return fs.readFileSync(p, 'utf-8');
};

/** @param {string} file its Rholang, if it is a primitive */
const findPrimitive = (file) => {
  const rho = onDisk(file).replace(/\.js$/, '.rho');
  return fs.existsSync(rho) ? fs.readFileSync(rho, 'utf-8') : undefined;
};
const digest = (/** @type {string} */ text) => createHash('sha256').update(text).digest('hex');

/**
 * Compile the program whose entry module is `entry`, with every module it imports. An imported
 * module with a `.rho` beside it is a primitive, linked as that Rholang.
 * @param {string} entry
 * @param {object} [opts]
 * @param {(message: string) => void} [opts.warn] as for `compileModule`
 * @param {Array<{ uri: string, files: string[] }>} [opts.use] libraries that are deployed already,
 *   and the files each was compiled from with `linkLibrary`. The program gets these modules, and those
 *   they import, from there.
 * @param {string} [opts.vat] a name: compile a vat whose code can be replaced, by the holder of the key that deploys it
 * @param {boolean} [opts.upgrade] compile new code for that vat, instead
 * @returns {string} Rholang source
 */
export const linkFile = (entry, { warn, use = [], vat, upgrade = false } = {}) => {
  if (upgrade && vat === undefined) throw Error('an upgrade needs the name of the vat');
  /** @type {Map<string, string>} */
  const uris = new Map();
  for (const { uri, files } of use) {
    if (!/^rho:id:[a-z0-9]+$/.test(uri)) throw Error(`not the URI of a deployed library: ${uri}`);
    for (const file of modulesOf(files, read, findPrimitive)) {
      const p = path.resolve(onDisk(file));
      if (!uris.has(p)) uris.set(p, uri);
    }
  }
  return compileProgram(entry, read, {
    warn,
    findPrimitive,
    shared: (file) => uris.get(path.resolve(onDisk(file))),
    digest,
    vat: vat === undefined ? undefined : { name: vat, upgrade, digest },
    compileSmalltalk: (files, names) => {
      const image = newImage();
      for (const file of files) {
        const p = onDisk(file);
        if (!fs.existsSync(p)) throw Error(`cannot find ${file}`);
        readPath(image, p);
      }
      for (const name of names) if (!image.classes.has(name)) throw Error(`no Smalltalk class ${name} in ${files.join(', ')}`);
      readSource(image, `{${names.map((n) => `Rholang export: ${n}`).join('. ')}}`, 'import');
      return compileImage(image).rholang;
    },
  });
};

/**
 * Compile modules, and those they import, to deploy once and share between programs. The deploy
 * answers the URI to give `linkFile`.
 * @param {string[]} files paths, or names such as `@rhovision-org/js2rho/ertp/issuerKit.js`
 * @param {{ warn?: (message: string) => void, upgradable?: boolean }} [opts] `warn` as for `compileModule`;
 *   `upgradable` for a library that vats whose code can be replaced will use
 * @returns {string} Rholang source
 */
export const linkLibrary = (files, { warn, upgradable } = {}) => compileLibrary(files, read, { findPrimitive, digest, warn, upgradable });
