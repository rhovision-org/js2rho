/** @file The math of `nat` values: natural numbers as bigints. */

/** @import {AmountMath, NatValue} from './types.js' */

import { Nat } from '../jessie-lib/nat.js';

const { freeze } = Object;

/** @type {AmountMath<NatValue>} */
export const natMath = {
  kind: 'nat',
  coerce: Nat,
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
