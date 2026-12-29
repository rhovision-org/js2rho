/** @file `passStyleOf`, the primitive that stands in for `typeof` in translatable code. */

/** @import {PassStyle} from './types.js' */

import { PASS_STYLE, isTagged } from './tagged.js';

const { values, isFrozen } = Object;
const { isArray } = Array;

/**
 * What kind of passable `x` is. An object whose properties include a function is a remotable,
 * and so is one that Endo marked as such, as `Far` objects and exos are; any other is a copyRecord. As in Endo, an array, record, remotable
 * or function must be frozen: one that isn't is refused, not classified. A `Uint8Array` can't
 * be frozen, so it is taken as a byteArray as is; Endo's byteArray is an immutable
 * `ArrayBuffer` instead.
 *
 * In Rholang this is a `match`, `passStyle.rho`: Rholang's type patterns, lists and maps, with
 * names and bundles left over as remotables.
 *
 * @param {unknown} x
 * @returns {PassStyle}
 */
export const passStyleOf = (x) => {
  switch (typeof x) {
    case 'bigint':
      return 'bigint';
    case 'number':
      return 'number';
    case 'string':
      return 'string';
    case 'boolean':
      return 'boolean';
    case 'undefined':
      return 'undefined';
    case 'function':
      if (!isFrozen(x)) throw TypeError('cannot pass a non-frozen function; use harden()');
      return 'remotable';
    case 'object':
      if (x === null) return 'null';
      if (x instanceof Uint8Array) return 'byteArray';
      if (!isFrozen(x)) throw TypeError('cannot pass a non-frozen object; use harden()');
      if (isArray(x)) return 'copyArray';
      if (isTagged(x)) return 'tagged';
      if (PASS_STYLE in x && x[PASS_STYLE] === 'remotable') return 'remotable';
      return values(x).some((v) => typeof v === 'function') ? 'remotable' : 'copyRecord';
    default:
      throw TypeError(`not passable: ${typeof x}`);
  }
};
Object.freeze(passStyleOf);
