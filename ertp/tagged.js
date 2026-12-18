/** @file Tagged values: a payload marked with what kind of value it is. */

/** @import {Tagged} from './types.js' */

const { freeze } = Object;

/**
 * @template {string} T
 * @template P
 * @param {T} tag
 * @param {P} payload
 * @returns {Tagged<T, P>}
 */
export const makeTagged = (tag, payload) => freeze({ tag, payload });

/**
 * The payload of `value`, which must be tagged with `tag`.
 *
 * @template {string} T
 * @param {T} tag
 * @param {unknown} value
 * @returns {unknown}
 */
export const payloadOf = (tag, value) => {
  if (typeof value !== 'object' || value === null || !('tag' in value) || !('payload' in value)) {
    throw TypeError(`not a tagged value: expected ${tag}`);
  }
  if (value.tag !== tag) throw TypeError(`tagged ${String(value.tag)}, not ${tag}`);
  return value.payload;
};
