/** @file The math of `set` values: finite sets of keys, added by disjoint union. */

/** @import {AmountMath, Key, SetValue} from './types.js' */

const { freeze } = Object;
const { isArray } = Array;

/**
 * @param {readonly Key[]} xs
 * @param {Key} k
 */
const has = (xs, k) => xs.includes(k);

/**
 * Whether every element of `y` is in `x`.
 *
 * @param {SetValue} x
 * @param {SetValue} y
 */
const includesAll = (x, y) => y.every((k) => has(x, k));

/**
 * Sets add by disjoint union: plain union would lose `(x + y) - y = x`.
 *
 * @type {AmountMath<SetValue>}
 */
export const setMath = {
  kind: 'set',
  coerce: (value) => {
    if (!isArray(value)) throw TypeError('a set value is an array');
    /** @type {readonly Key[]} */
    const keys = value;
    if (keys.some((k, i) => keys.indexOf(k) !== i)) {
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
freeze(setMath);
