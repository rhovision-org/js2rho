/** @file Tagged values, the primitive behind Endo's `makeTagged`: a payload marked with a tag. */

/** @import {Tagged} from '../endo/types.js' */

const { defineProperties, freeze } = Object;

/** The property Endo marks a passable's style with. */
export const PASS_STYLE = Symbol.for('passStyle');

/**
 * A tagged value, as Endo makes one. A copyRecord can't have symbol keys, so no record passes
 * for one. In Rholang this is `tagged.rho`: a tuple whose first element is the program's
 * unforgeable `js2rhoTagged` mark.
 *
 * @template {string} T
 * @template P
 * @param {T} tag
 * @param {P} payload
 * @returns {Tagged<T, P>}
 * @see https://github.com/endojs/endo/tree/master/packages/pass-style
 */
export const makeTagged = (tag, payload) =>
  // Endo's marks aren't enumerable, and Endo refuses a tagged value whose marks are
  freeze(defineProperties(/** @type {any} */ ({ payload }), {
    [PASS_STYLE]: { value: 'tagged' },
    [Symbol.toStringTag]: { value: tag },
  }));

/**
 * @param {unknown} t
 * @returns {t is Tagged<string, unknown>}
 */
export const isTagged = (t) =>
  typeof t === 'object' && t !== null && Object.isFrozen(t) && PASS_STYLE in t && t[PASS_STYLE] === 'tagged';

/**
 * The tag of a tagged value; throws for anything else.
 *
 * @param {unknown} t
 * @returns {string}
 */
export const getTag = (t) => {
  if (!isTagged(t)) throw TypeError('not a tagged value');
  return t[Symbol.toStringTag];
};

/**
 * The payload of a tagged value; throws for anything else.
 *
 * @param {unknown} t
 * @returns {unknown}
 */
export const getPayload = (t) => {
  if (!isTagged(t)) throw TypeError('not a tagged value');
  return t.payload;
};
freeze(makeTagged);
freeze(isTagged);
freeze(getTag);
freeze(getPayload);
