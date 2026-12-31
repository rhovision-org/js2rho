// @ts-check
// How the command line tools write a program that may take several deploys.
import fs from 'node:fs';
import path from 'node:path';
import { shorten } from './minify.js';
import { MAX_DEPLOY } from './rho.js';

/**
 * Writes all the deploys, or throws and writes nothing: when one is more than a node accepts, and when
 * files of an earlier run would be left among the new ones, as those might be deployed by mistake.
 * @param {string[]} deploys @param {string} file `NAME.rho`; several deploys go to `NAME-1.rho`, `NAME-2.rho` ...
 * @returns {string} what to tell the user
 */
export function writeDeploys(deploys, file) {
  const stem = file.replace(/\.rho$/, '');
  const names = deploys.length === 1 ? [file] : deploys.map((_, i) => `${stem}-${i + 1}.rho`);
  const sizes = deploys.map((d) => Buffer.byteLength(d));
  const big = names.flatMap((n, i) => (sizes[i] > MAX_DEPLOY ? [`${n} would have ${sizes[i]} bytes`] : []));
  if (big.length) throw Error(`${big.join(', ')}, and a node accepts ${MAX_DEPLOY} in a deploy; nothing was written`);
  const old = earlier(stem).filter((n) => !names.includes(n));
  if (names[0] !== file && fs.existsSync(file)) old.unshift(file);
  if (old.length) {
    throw Error(`this would write ${names.join(', ')}, but there is also ${old.join(', ')}, maybe from an earlier run; remove that or choose another name; nothing was written`);
  }
  names.forEach((n, i) => fs.writeFileSync(n, deploys[i]));
  const list = names.map((n, i) => `${n} ${sizes[i]} bytes`).join('\n');
  return names.length === 1 ? list : `${list}\ndeploy these in this order, signed with the same key; the last one gives the answer`;
}

/** @param {string} stem @returns {string[]} the files `STEM-1.rho`, `STEM-2.rho` ... that exist */
function earlier(stem) {
  const dir = path.dirname(stem);
  if (!fs.existsSync(dir)) return [];
  const start = `${path.basename(stem)}-`;
  const numbered = fs.readdirSync(dir).filter((n) => n.startsWith(start) && /^\d+\.rho$/.test(n.slice(start.length)));
  // spelled as `stem` is, so that they compare equal to the names to write
  return numbered.map((n) => stem.slice(0, stem.length - path.basename(stem).length) + n);
}

/** The same, with short names and no spaces if it is too big for a deploy as it is. @param {string} rholang */
export const fitting = (rholang, max = MAX_DEPLOY) => (Buffer.byteLength(rholang) > max ? shorten(rholang) : rholang);

/** @param {string} rholang @returns {string | null} a warning for a program that no node would accept */
export function tooBig(rholang) {
  const n = Buffer.byteLength(rholang);
  return n > MAX_DEPLOY ? `the program has ${n} bytes and a node accepts ${MAX_DEPLOY} in a deploy; -o FILE.rho makes it smaller, or writes it as several where it can` : null;
}
