/** @file CopyBags, after Endo's: tagged key/count pairs, keys distinct and in descending order. */

/** @import {CopyBag, CopyBagTools, Key, KeyCompare} from './types.js' */

import { isNat } from './nat.js';
import { isCopyArray, isCopyRecord } from './passStyle.js';
import { makeTagged } from './tagged.js';

const { freeze } = Object;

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
    if (!isCopyRecord(value) || value.tag !== 'copyBag') return 'a copyBag is a value tagged copyBag';
    const items = value.payload;
    if (!isCopyArray(items)) return 'a copyBag payload is an array of [key, count] pairs';
    return entryProblem(items, 0);
  };

  /**
   * Why `items[i]` or a later entry is out of place, or `undefined` if none is.
   *
   * @param {readonly unknown[]} items
   * @param {number} i
   * @returns {string | undefined}
   */
  const entryProblem = (items, i) => {
    if (i === items.length) return undefined;
    const pair = items[i];
    if (!isCopyArray(pair) || pair.length !== 2) return 'a copyBag entry is a [key, count] pair';
    const key = /** @type {Key} */ (pair[0]);
    const count = pair[1];
    // positive, not just natural: a bag lists no key it holds none of
    if (!isNat(count) || count === 0n) return 'a copyBag count is a positive bigint';
    // compares each key at least once, so the comparison can refuse a key it can't order
    if (compareKeys(key, key) !== 0) return 'a copyBag key compares equal to itself';
    if (i > 0) {
      // the previous item passed the pair check
      const previous = /** @type {[Key, bigint]} */ (items[i - 1]);
      const order = compareKeys(previous[0], key);
      if (order === 0) return 'a copyBag has no repeated keys';
      if (order < 0) return 'a copyBag lists its keys in descending order';
    }
    return entryProblem(items, i + 1);
  };

  /**
   * @param {unknown} value
   * @returns {value is CopyBag}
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
      const sorted = [...entries].map((e) => freeze([e[0], e[1]])).sort((a, b) => compareKeys(b[0], a[0]));
      const bag = makeTagged('copyBag', freeze(sorted));
      tools.assertCopyBag(bag);
      return bag;
    },
    getCopyBagEntries: (bag) => bag.payload,
  };
  return freeze(tools);
};
