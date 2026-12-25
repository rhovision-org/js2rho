/** @file The math of `set` values: finite sets of keys, added by disjoint union. */

/** @import {AmountMath, Key, KeyEq, SetValue} from './types.js' */

import { isCopyArray } from '../endo/passStyle.js';

const { freeze } = Object;

/**
 * Math over sets whose keys `keyEq` tells apart. Sets add by disjoint union: plain union would
 * lose `(x + y) - y = x`.
 *
 * @param {KeyEq} keyEq
 * @returns {AmountMath<SetValue>}
 */
export const makeSetMath = (keyEq) => {
  /**
   * @param {readonly Key[]} xs
   * @param {Key} k
   */
  const has = (xs, k) => xs.some((x) => keyEq(x, k));

  /**
   * Whether every element of `y` is in `x`.
   *
   * @param {SetValue} x
   * @param {SetValue} y
   */
  const includesAll = (x, y) => y.every((k) => has(x, k));

  /** @type {AmountMath<SetValue>} */
  const math = {
    getAssetKind: () => 'set',
    coerce: (value) => {
      if (!isCopyArray(value)) throw TypeError('a set value is an array');
      // a set's elements are keys; keyEq refuses one it can't compare
      const keys = /** @type {readonly Key[]} */ (value);
      if (keys.some((k, i) => keys.findIndex((j) => keyEq(j, k)) !== i)) {
        throw TypeError('a set value has no repeated elements');
      }
      return freeze([...keys]);
    },
    empty: () => freeze([]),
    isEmpty: (x) => x.length === 0,
    isGTE: includesAll,
    isEqual: (x, y) => x.length === y.length && includesAll(x, y),
    add: (x, y) => {
      if (y.some((k) => has(x, k))) {
        throw RangeError('the sets overlap: adding set amounts is a disjoint union');
      }
      return freeze([...x, ...y]);
    },
    subtract: (x, y) => {
      if (!includesAll(x, y)) throw RangeError('cannot subtract elements that are not there');
      return freeze(x.filter((k) => !has(y, k)));
    },
  };
  return freeze(math);
};

/** A set math whose keys are the same when `===` says so. */
export const setMath = makeSetMath((a, b) => a === b);
