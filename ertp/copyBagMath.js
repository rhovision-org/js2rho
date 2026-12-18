/** @file The math of `copyBag` values: finite multisets of keys, as key/count pairs. */

/** @import {AmountMath, CopyBagValue, Key} from './types.js' */

const { freeze } = Object;
const { isArray } = Array;

/**
 * How many of `k` the bag holds.
 *
 * @param {CopyBagValue} bag
 * @param {Key} k
 */
const count = (bag, k) => {
  const entry = bag.find(([key]) => key === k);
  return entry ? entry[1] : 0n;
};

/**
 * Whether `x` holds at least as many of every key as `y`.
 *
 * @param {CopyBagValue} x
 * @param {CopyBagValue} y
 */
const covers = (x, y) => y.every(([k, n]) => count(x, k) >= n);

/**
 * @param {Key} k
 * @param {bigint} n
 * @returns {readonly [Key, bigint]}
 */
const entry = (k, n) => freeze([k, n]);

/** @type {AmountMath<CopyBagValue>} */
export const copyBagMath = {
  kind: 'copyBag',
  coerce: (value) => {
    if (!isArray(value)) throw TypeError('a copyBag value is an array of [key, count] pairs');
    /** @type {readonly unknown[]} */
    const pairs = value;
    const entries = pairs.map((pair) => {
      if (!isArray(pair) || pair.length !== 2) throw TypeError('a copyBag entry is a [key, count] pair');
      const [k, n] = pair;
      if (typeof n !== 'bigint' || n <= 0n) throw TypeError('a copyBag count is a positive bigint');
      return entry(k, n);
    });
    if (entries.some(([k], i) => entries.findIndex(([j]) => j === k) !== i)) {
      throw TypeError('a copyBag value has no repeated keys');
    }
    return freeze(entries);
  },
  empty: () => freeze([]),
  isEmpty: (x) => x.length === 0,
  isGTE: covers,
  isEqual: (x, y) => covers(x, y) && covers(y, x),
  add: (x, y) =>
    freeze([
      ...x.map(([k, n]) => entry(k, n + count(y, k))),
      ...y.filter(([k]) => count(x, k) === 0n),
    ]),
  subtract: (x, y) => {
    if (!covers(x, y)) throw RangeError('cannot subtract more of a key than the bag holds');
    return freeze(
      x.map(([k, n]) => entry(k, n - count(y, k))).filter(([, n]) => n > 0n),
    );
  },
};
freeze(copyBagMath);
