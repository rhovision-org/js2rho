// @ts-check
// Link a program from files: its modules, primitives, the libraries that come with js2rho, and
// Smalltalk classes. lib/js2rho.js itself reads no files, so that it also runs in a browser.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileProgram, LIBRARY } from './js2rho.js';
import { MAX_DEPLOY } from './rho.js';
import { shorten } from './minify.js';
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

/** @typedef {ReturnType<typeof compileImage>} Compiled */
/** @typedef {{ warn?: (message: string) => void }} Options as for `compileModule` */

/**
 * @param {string} entry @param {(program: Compiled) => string} rholangOf what to link of the Smalltalk part
 * @param {Options} opts
 */
const link = (entry, rholangOf, { warn }) => compileProgram(entry, read, {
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
    return rholangOf(compileImage(image));
  },
});

/**
 * Compile the program whose entry module is `entry`, with every module it imports. An imported
 * module with a `.rho` beside it is a primitive, linked as that Rholang.
 * @param {string} entry @param {Options} [opts]
 * @returns {string} Rholang source
 */
export const linkFile = (entry, opts = {}) => link(entry, (program) => program.rholang, opts);

/**
 * The same program as deploys that a node accepts, to be sent in this order and signed with the same
 * key. A program that is too big as it is gets short names and no spaces. If that is not enough, what is
 * compiled from Smalltalk can go to deploys of its own.
 * @param {string} entry @param {Options & { max?: number }} [opts] `max` is the bytes in one deploy
 * @returns {string[]}
 */
export function linkDeploys(entry, { max = MAX_DEPLOY, warn } = {}) {
  /** @type {Compiled | undefined} */
  let smalltalk;
  const whole = link(entry, (program) => {
    smalltalk = program;
    return program.rholang;
  }, { warn });
  if (Buffer.byteLength(whole) <= max) return [whole];
  const short = shorten(whole);
  const size = Buffer.byteLength(short);
  if (size <= max || !smalltalk) return [short];
  // what is beside the Smalltalk code in the last deploy, and some more, as its names get no shorter
  const beside = size - Buffer.byteLength(smalltalk.rholang) + Math.ceil(max / 50);
  const deploys = smalltalk.deploys(max, max - Math.max(beside, 0));
  const last = /** @type {string} */ (deploys.pop());
  return [...deploys, shorten(link(entry, () => last, {}))];
}
