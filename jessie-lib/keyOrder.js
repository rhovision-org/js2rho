/** @file An order on primitive keys: the JS stand-in for Rholang's order on processes. */

/** @import {KeyCompare} from '../endo/types.js' */

import { passStyleOf } from './passStyle.js';

/** @type {readonly string[]} */
const ranks = Object.freeze(['boolean', 'number', 'bigint', 'string']);

/**
 * Order primitive keys by pass style, then by value. Object keys have no order here; bags whose
 * keys include objects need a comparison that orders them.
 *
 * Rholang needs none: its maps order their keys canonically, names included, so a Rholang
 * CopyBag gets its order from the map.
 *
 * @type {KeyCompare}
 */
export const comparePrimitiveKeys = (a, b) => {
  const ra = ranks.indexOf(passStyleOf(a));
  const rb = ranks.indexOf(passStyleOf(b));
  if (ra < 0 || rb < 0) throw TypeError('object keys in a copyBag need a compareKeys option');
  if (ra !== rb) return ra - rb;
  return a < b ? -1 : a > b ? 1 : 0;
};
