// @ts-check
// Smalltalk to Rholang. See docs/smalltalk.md.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeImage, readPath, readSource } from './reader.js';
import { compileImage } from './compiler.js';
import { compilers } from '../js2rho.js';

const kernel = path.join(path.dirname(fileURLToPath(import.meta.url)), 'kernel');

/** An image that holds the base library. */
export function newImage() {
  const image = makeImage();
  image.loadingKernel = true;
  readPath(image, kernel);
  image.loadingKernel = false;
  return image;
}

/**
 * Compile Smalltalk source to a Rholang program.
 * @param {string} src
 * @param {{ fileName?: string, image?: import('./reader.js').Image, keepAll?: boolean, readable?: boolean }} [opts]
 */
export function compileSmalltalk(src, { fileName, image = newImage(), keepAll, readable } = {}) {
  readSource(image, src, fileName);
  return compileImage(image, { keepAll, readable });
}

compilers.smalltalk = (src, { fileName }) => compileSmalltalk(src, { fileName }).rholang;

export { MAX_DEPLOY } from '../rho.js';
export { readPath, readSource, compileImage };
