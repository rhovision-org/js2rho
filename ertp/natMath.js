/** @file The math of `nat` values: natural numbers as bigints. */

/** @import {AmountMath, NatValue} from './types.js' */

const { freeze } = Object;

/** @type {AmountMath<NatValue>} */
export const natMath = {
  kind: 'nat',
  coerce: (value) => {
    if (typeof value !== 'bigint' || value < 0n) {
      throw TypeError(`not a natural number: ${String(value)}`);
    }
    return value;
  },
  empty: () => 0n,
  isEmpty: (x) => x === 0n,
  isGTE: (x, y) => x >= y,
  isEqual: (x, y) => x === y,
  add: (x, y) => x + y,
  subtract: (x, y) => {
    if (x < y) throw RangeError(`cannot subtract ${y} from ${x}`);
    return x - y;
  },
};
freeze(natMath);
