/** @file `passStyleOf`, the primitive that stands in for `typeof` in translatable code. */

/** @import {PassStyle} from './types.js' */

const { values } = Object;
const { isArray } = Array;

/**
 * What kind of passable `x` is. An object whose properties include a function is a remotable,
 * as a `Far` object is; one with none is a copyRecord.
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
      return 'remotable';
    case 'object':
      if (x === null) return 'null';
      if (x instanceof Uint8Array) return 'byteArray';
      if (isArray(x)) return 'copyArray';
      return values(x).some((v) => typeof v === 'function') ? 'remotable' : 'copyRecord';
    default:
      throw TypeError(`not passable: ${typeof x}`);
  }
};
Object.freeze(passStyleOf);
