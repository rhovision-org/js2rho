/** @file The math of `copyBag` values: finite multisets of keys, as tagged key/count pairs. */

/** @import {AmountMath, CopyBagValue, Key, KeyCompare} from './types.js' */

import { Nat } from '../jessie-lib/nat.js';
import { makeTagged, payloadOf } from './tagged.js';

const { freeze } = Object;
const { isArray } = Array;

/** @type {readonly string[]} */
const primitiveRanks = freeze(['boolean', 'number', 'bigint', 'string']);

/**
 * Order primitive keys by type, then by value. Object keys have no order here; a kit whose
 * keys include objects must say how to compare them.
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
 * Math over copyBags whose keys `compareKeys` orders; keys it ranks equal are the same key.
 *
 * @param {KeyCompare} compareKeys
 * @returns {AmountMath<CopyBagValue>}
 */
export const makeCopyBagMath = (compareKeys) => {
  /** @param {Key} a @param {Key} b */
  const keyEq = (a, b) => compareKeys(a, b) === 0;

  /**
   * @param {readonly (readonly [Key, bigint])[]} entries
   * @param {Key} k
   */
  const count = (entries, k) => {
    const found = entries.find(([key]) => keyEq(key, k));
    return found ? found[1] : 0n;
  };

  /**
   * Whether `x` holds at least as many of every key as `y`.
   *
   * @param {CopyBagValue} x
   * @param {CopyBagValue} y
   */
  const covers = (x, y) => y.payload.every(([k, n]) => count(x.payload, k) >= n);

  /**
   * @param {(readonly [Key, bigint])[]} entries distinct by keyEq
   * @returns {CopyBagValue}
   */
  const canonical = (entries) =>
    makeTagged('copyBag', freeze(entries.sort(([a], [b]) => compareKeys(b, a))));

  /**
   * @param {Key} k
   * @param {bigint} n
   * @returns {readonly [Key, bigint]}
   */
  const entry = (k, n) => freeze([k, n]);

  /** @type {AmountMath<CopyBagValue>} */
  const math = {
    kind: 'copyBag',
    coerce: (value) => {
      const pairs = payloadOf('copyBag', value);
      if (!isArray(pairs)) throw TypeError('a copyBag payload is an array of [key, count] pairs');
      /** @type {readonly unknown[]} */
      const items = pairs;
      const entries = items.map((pair) => {
        if (!isArray(pair) || pair.length !== 2) throw TypeError('a copyBag entry is a [key, count] pair');
        const [k, n] = pair;
        // positive, not just natural: a bag lists no key it holds none of
        if (Nat(n) === 0n) throw RangeError('a copyBag count is positive');
        return entry(k, n);
      });
      if (entries.some(([k], i) => entries.findIndex(([j]) => keyEq(j, k)) !== i)) {
        throw TypeError('a copyBag has no repeated keys');
      }
      return canonical(entries);
    },
    empty: () => canonical([]),
    isEmpty: (x) => x.payload.length === 0,
    isGTE: covers,
    isEqual: (x, y) => covers(x, y) && covers(y, x),
    add: (x, y) =>
      canonical([
        ...x.payload.map(([k, n]) => entry(k, n + count(y.payload, k))),
        ...y.payload.filter(([k]) => count(x.payload, k) === 0n),
      ]),
    subtract: (x, y) => {
      if (!covers(x, y)) throw RangeError('cannot subtract more of a key than the bag holds');
      return canonical(
        x.payload.map(([k, n]) => entry(k, n - count(y.payload, k))).filter(([, n]) => n > 0n),
      );
    },
  };
  return freeze(math);
};

/** A copyBag math for bags whose keys are primitives. */
export const copyBagMath = makeCopyBagMath(comparePrimitiveKeys);
