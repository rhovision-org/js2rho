// @ts-check
// Link a program from files: its modules, primitives, the libraries that come with js2rho, and
// Smalltalk classes. lib/js2rho.js itself reads no files, so that it also runs in a browser.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileProgram, LIBRARY } from './js2rho.js';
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

/**
 * Compile the program whose entry module is `entry`, with every module it imports. An imported
 * module with a `.rho` beside it is a primitive, linked as that Rholang.
 * @param {string} entry
 * @param {{ warn?: (message: string) => void }} [opts] as for `compileModule`
 * @returns {string} Rholang source
 */
export const linkFile = (entry, { warn } = {}) => compileProgram(entry, read, {
  warn,
  findPrimitive: (file) => {
    const rho = onDisk(file).replace(/\.js$/, '.rho');
    return fs.existsSync(rho) ? fs.readFileSync(rho, 'utf-8') : undefined;
  },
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
