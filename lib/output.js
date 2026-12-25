// @ts-check
// How the command line tools write a program that may take several deploys.
import fs from 'node:fs';
import { MAX_DEPLOY } from './rho.js';

/**
 * @param {string[]} deploys @param {string} file `NAME.rho`; several deploys go to `NAME-1.rho`, `NAME-2.rho` ...
 * @returns {string} what to tell the user
 */
export function writeDeploys(deploys, file) {
  const names = deploys.length === 1 ? [file] : deploys.map((_, i) => `${file.replace(/\.rho$/, '')}-${i + 1}.rho`);
  const sizes = deploys.map((d) => Buffer.byteLength(d));
  names.forEach((n, i) => fs.writeFileSync(n, deploys[i]));
  const list = names.map((n, i) => `${n} ${sizes[i]} bytes${sizes[i] > MAX_DEPLOY ? ', which is more than a node accepts' : ''}`).join('\n');
  return names.length === 1 ? list : `${list}\ndeploy these in this order, signed with the same key; the last one gives the answer`;
}

/** @param {string} rholang @returns {string | null} a warning for a program that no node would accept */
export function tooBig(rholang) {
  const n = Buffer.byteLength(rholang);
  return n > MAX_DEPLOY ? `the program has ${n} bytes and a node accepts ${MAX_DEPLOY} in a deploy; -o FILE.rho makes it smaller, or writes it as several where it can` : null;
}
