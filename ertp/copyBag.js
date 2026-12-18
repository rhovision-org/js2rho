/** @file CopyBags, after Endo's: tagged key/count pairs, keys distinct and in descending order. */

/** @import {CopyBagTools, CopyBagValue, Key, KeyCompare} from './types.js' */

import { isNat } from '../jessie-lib/nat.js';
import { makeTagged } from './tagged.js';

const { freeze } = Object;
const { isArray } = Array;

/** @type {readonly string[]} */
const primitiveRanks = freeze(['boolean', 'number', 'bigint', 'string']);

/**
 * Order primitive keys by type, then by value. Object keys have no order here; bags whose keys
 * include objects need a comparison that orders them.
 *
 * @type {KeyCompare}
 */
export const comparePrimitiveKeys = (a, b) => {
  const ra = primitiveRanks.indexOf(typeof a);
  const rb = primitiveRanks.indexOf(typeof b);
  if (ra < 0 || rb < 0) throw TypeError('object keys in a copyBag need a compareKeys option');
  if (ra !== rb) return ra - rb;
  return a < b ? -1 : a > b ? 1 : 0;
};

/**
 * Endo's CopyBag functions, with `compareKeys` in place of Endo's rank order. Keys it ranks
 * equal are the same key.
 *
 * @param {KeyCompare} compareKeys
 * @returns {CopyBagTools}
 * @see https://github.com/endojs/endo/blob/master/packages/patterns/src/keys/checkKey.js
 */
export const makeCopyBagTools = (compareKeys) => {
  /** @param {Key} a @param {Key} b */
  const keyEq = (a, b) => compareKeys(a, b) === 0;

  /**
   * Why `value` isn't a CopyBag, or `undefined` if it is.
   *
   * @param {unknown} value
   */
  const problem = (value) => {
    if (typeof value !== 'object' || value === null || !('tag' in value) || !('payload' in value)) {
      return 'a copyBag is a tagged value';
    }
    if (value.tag !== 'copyBag') return `tagged ${String(value.tag)}, not copyBag`;
    const pairs = value.payload;
    if (!isArray(pairs)) return 'a copyBag payload is an array of [key, count] pairs';
    /** @type {readonly unknown[]} */
    const items = pairs;
    for (const [i, pair] of items.entries()) {
      if (!isArray(pair) || pair.length !== 2) return 'a copyBag entry is a [key, count] pair';
      // positive, not just natural: a bag lists no key it holds none of
      if (!isNat(pair[1]) || pair[1] === 0n) return 'a copyBag count is a positive bigint';
      // compares each key at least once, so the comparison can refuse a key it can't order
      if (compareKeys(pair[0], pair[0]) !== 0) return 'a copyBag key compares equal to itself';
      if (i > 0) {
        // the previous item passed the pair check above
        const order = compareKeys(/** @type {[Key, bigint]} */ (items[i - 1])[0], pair[0]);
        if (order === 0) return 'a copyBag has no repeated keys';
        if (order < 0) return 'a copyBag lists its keys in descending order';
      }
    }
    return undefined;
  };

  /**
   * @param {unknown} value
   * @returns {value is CopyBagValue}
   */
  const isCopyBag = (value) => problem(value) === undefined;

  /** @type {CopyBagTools} */
  const tools = {
    keyEq,
    assertCopyBag: (value) => {
      const why = problem(value);
      if (why) throw TypeError(why);
    },
    isCopyBag,
    makeCopyBag: (entries) => {
      const sorted = [...entries].map(([k, n]) => freeze([k, n])).sort(([a], [b]) => compareKeys(b, a));
      const bag = makeTagged('copyBag', freeze(sorted));
      tools.assertCopyBag(bag);
      return bag;
    },
    getCopyBagEntries: (bag) => bag.payload,
  };
  return freeze(tools);
};
