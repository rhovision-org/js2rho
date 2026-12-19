/** @file The math of `copyBag` values: finite multisets of keys. */

/** @import {CopyBagTools} from '../endo/types.js' */
/** @import {AmountMath, CopyBagValue, Key, KeyCompare} from './types.js' */

import { makeCopyBagTools } from '../endo/copyBag.js';
import { comparePrimitiveKeys } from '../jessie-lib/keyOrder.js';

const { freeze } = Object;

/**
 * Math over copyBags whose keys `compareKeys` orders. Like Agoric's, `coerce` takes only a
 * canonical CopyBag; make one from entries in any order with `makeCopyBag`.
 *
 * @param {KeyCompare} compareKeys
 * @returns {AmountMath<CopyBagValue>}
 */
export const makeCopyBagMath = (compareKeys) => {
  /** @type {CopyBagTools} */
  const bags = makeCopyBagTools(compareKeys);

  /**
   * @param {readonly (readonly [Key, bigint])[]} entries
   * @param {Key} k
   */
  const count = (entries, k) => {
    const found = entries.find(([key]) => bags.keyEq(key, k));
    return found ? found[1] : 0n;
  };

  /**
   * Whether `x` holds at least as many of every key as `y`.
   *
   * @param {CopyBagValue} x
   * @param {CopyBagValue} y
   */
  const covers = (x, y) => bags.getCopyBagEntries(y).every(([k, n]) => count(bags.getCopyBagEntries(x), k) >= n);

  /** @type {AmountMath<CopyBagValue>} */
  const math = {
    getAssetKind: () => 'copyBag',
    coerce: (value) => {
      bags.assertCopyBag(value);
      return value;
    },
    empty: () => bags.makeCopyBag([]),
    isEmpty: (x) => bags.getCopyBagEntries(x).length === 0,
    isGTE: covers,
    isEqual: (x, y) => covers(x, y) && covers(y, x),
    add: (x, y) =>
      bags.makeCopyBag([
        ...bags.getCopyBagEntries(x).map(([k, n]) => /** @type {const} */ ([k, n + count(bags.getCopyBagEntries(y), k)])),
        ...bags.getCopyBagEntries(y).filter(([k]) => count(bags.getCopyBagEntries(x), k) === 0n),
      ]),
    subtract: (x, y) => {
      if (!covers(x, y)) throw RangeError('cannot subtract more of a key than the bag holds');
      return bags.makeCopyBag(
        bags.getCopyBagEntries(x)
          .map(([k, n]) => /** @type {const} */ ([k, n - count(bags.getCopyBagEntries(y), k)]))
          .filter(([, n]) => n > 0n),
      );
    },
  };
  return freeze(math);
};

/** A copyBag math for bags whose keys are primitives. */
export const copyBagMath = makeCopyBagMath(comparePrimitiveKeys);
