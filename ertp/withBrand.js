/** @file Lift an amountMath over values to one over a single brand's amounts. */

/** @import {AmountMath, Amount, Brand, BrandedAmountMath} from './types.js' */

import { isCopyRecord } from '../endo/passStyle.js';

const { freeze } = Object;

/**
 * Lift `math` to amounts of `brand`. An amount of another brand isn't in the domain: every
 * method refuses it, so the laws carry over from `math` unchanged.
 *
 * @template V
 * @param {Brand} brand
 * @param {AmountMath<V>} math
 * @returns {BrandedAmountMath<V>}
 */
export const withBrand = (brand, math) => {
  /** @param {unknown} value */
  const make = (value) => freeze({ brand, value: math.coerce(value) });

  /**
   * @param {unknown} amount
   * @returns {V}
   */
  const valueOf = (amount) => {
    if (!isCopyRecord(amount) || !('brand' in amount) || !('value' in amount)) {
      throw TypeError('an amount is a { brand, value } record');
    }
    if (amount.brand !== brand) throw TypeError(`not an amount of ${brand.getAllegedName()}`);
    return math.coerce(amount.value);
  };

  /** @type {BrandedAmountMath<V>} */
  const branded = {
    brand,
    kind: math.kind,
    make,
    coerce: (amount) => make(valueOf(amount)),
    getValue: valueOf,
    empty: () => make(math.empty()),
    isEmpty: (x) => math.isEmpty(valueOf(x)),
    isGTE: (x, y) => math.isGTE(valueOf(x), valueOf(y)),
    isEqual: (x, y) => math.isEqual(valueOf(x), valueOf(y)),
    add: (x, y) => make(math.add(valueOf(x), valueOf(y))),
    subtract: (x, y) => make(math.subtract(valueOf(x), valueOf(y))),
  };
  return freeze(branded);
};
