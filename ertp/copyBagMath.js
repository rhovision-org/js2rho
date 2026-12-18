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
  const { keyEq, makeCopyBag } = bags;

  /**
   * @param {readonly (readonly [Key, bigint])[]} entries
   * @param {Key} k
   */
  const count = (entries, k) => {
    const found = entries.find((e) => keyEq(e[0], k));
    return found ? found[1] : 0n;
  };

  /**
   * Whether `x` holds at least as many of every key as `y`.
   *
   * @param {CopyBagValue} x
   * @param {CopyBagValue} y
   */
  const covers = (x, y) => y.payload.every((e) => count(x.payload, e[0]) >= e[1]);

  /** @type {AmountMath<CopyBagValue>} */
  const math = {
    getAssetKind: () => 'copyBag',
    coerce: (value) => {
      bags.assertCopyBag(value);
      return value;
    },
    empty: () => makeCopyBag([]),
    isEmpty: (x) => x.payload.length === 0,
    isGTE: covers,
    isEqual: (x, y) => covers(x, y) && covers(y, x),
    add: (x, y) =>
      makeCopyBag([
        ...x.payload.map((e) => /** @type {const} */ ([e[0], e[1] + count(y.payload, e[0])])),
        ...y.payload.filter((e) => count(x.payload, e[0]) === 0n),
      ]),
    subtract: (x, y) => {
      if (!covers(x, y)) throw RangeError('cannot subtract more of a key than the bag holds');
      return makeCopyBag(
        x.payload
          .map((e) => /** @type {const} */ ([e[0], e[1] - count(y.payload, e[0])]))
          .filter((e) => e[1] > 0n),
      );
    },
  };
  return freeze(math);
};

/** A copyBag math for bags whose keys are primitives. */
export const copyBagMath = makeCopyBagMath(comparePrimitiveKeys);
