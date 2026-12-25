/** @file CopyBags, after Endo's: tagged key/count pairs, keys distinct and in descending order. */

/** @import {CopyBag, CopyBagTools, Key, KeyCompare} from './types.js' */

import { isNat } from './nat.js';
import { getPayload, getTag, isTagged, makeTagged } from '../jessie-lib/tagged.js';
import { isCopyArray } from './passStyle.js';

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
    if (!isTagged(value) || getTag(value) !== 'copyBag') return 'a copyBag is a value tagged copyBag';
    const items = getPayload(value);
    if (!isCopyArray(items)) return 'a copyBag payload is an array of [key, count] pairs';
    /** @type {Key | undefined} */
    let previous;
    for (const pair of items) {
      const why = entryProblem(pair, previous);
      if (why !== undefined) return why;
      previous = /** @type {[Key, bigint]} */ (pair)[0];
    }
    return undefined;
  };

  /**
   * Why `pair` can't follow an entry whose key is `previous`, or `undefined` if it can.
   *
   * @param {unknown} pair
   * @param {Key | undefined} previous
   */
  const entryProblem = (pair, previous) => {
    if (!isCopyArray(pair) || pair.length !== 2) return 'a copyBag entry is a [key, count] pair';
    const [key, count] = /** @type {[Key, unknown]} */ (pair);
    // positive, not just natural: a bag lists no key it holds none of
    if (!isNat(count) || count === 0n) return 'a copyBag count is a positive bigint';
    // compares each key at least once, so the comparison can refuse a key it can't order
    if (compareKeys(key, key) !== 0) return 'a copyBag key compares equal to itself';
    if (previous === undefined) return undefined;
    const order = compareKeys(previous, key);
    if (order === 0) return 'a copyBag has no repeated keys';
    if (order < 0) return 'a copyBag lists its keys in descending order';
    return undefined;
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
      const sorted = [...entries].map(([k, n]) => freeze([k, n])).sort(([a], [b]) => compareKeys(b, a));
      const bag = makeTagged('copyBag', freeze(sorted));
      tools.assertCopyBag(bag);
      return bag;
    },
    getCopyBagEntries: (bag) => /** @type {CopyBag['payload']} */ (getPayload(bag)),
  };
  return freeze(tools);
};
