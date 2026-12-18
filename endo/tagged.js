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

