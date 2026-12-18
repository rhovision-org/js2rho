/** @file Natural numbers, as bigints. */

import { isBigint } from './passStyle.js';

/**
 * `n` if it is a natural number. Unlike Endo's `Nat`, a `number` is refused rather than
 * converted, as Agoric refuses a `number` as a nat amount's value.
 *
 * @param {unknown} n
 * @returns {bigint}
 * @see https://github.com/endojs/endo/tree/master/packages/nat
 */
export const Nat = (n) => {
  if (!isBigint(n)) throw TypeError(`not a bigint: ${String(n)}`);
  if (n < 0n) throw RangeError(`${n} is negative`);
  return n;
};
Object.freeze(Nat);

/**
 * Whether `n` is a natural number, as a bigint.
 *
 * @param {unknown} n
 * @returns {n is bigint}
 */
export const isNat = (n) => isBigint(n) && n >= 0n;
Object.freeze(isNat);
