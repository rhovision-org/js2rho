/** @file Sealer/unsealer pairs, kept per box in private class fields rather than in a shared table. */

/** @import {SealerUnsealer} from './types.js' */

const { freeze, assign } = Object;

/**
 * Make a sealer and its unsealer. Contents live in each box's own private field, so there is
 * no table shared across boxes. A class is fine here: this is library code under Hardened JS,
 * and contracts that call it stay in Jessie.
 *
 * In Rholang, `isSealed` has no direct equivalent: a channel can't be tested for emptiness, so
 * unsealing a forgery waits rather than throwing.
 *
 * @template C
 * @returns {SealerUnsealer<C>}
 */
export const makeSealerUnsealer = () => {
  class Box {
    /** @type {C} */
    #contents;

    /**
     * @param {C} contents
     * @param {object} face
     */
    constructor(contents, face) {
      this.#contents = contents;
      assign(this, face);
      freeze(this);
    }

    /** @param {object} box */
    static isSealed(box) {
      return #contents in box;
    }

    /** @param {object} box */
    static unseal(box) {
      if (!(#contents in box)) throw TypeError('not a box from this sealer');
      return box.#contents;
    }
  }

  return freeze({
    sealer: freeze({
      /**
       * @template {object} F
       * @param {C} contents
       * @param {F} face
       * @returns {F}
       */
      seal: (contents, face) => {
        // A Box carries face's methods by Object.assign, which the type checker can't follow.
        return /** @type {F} */ (/** @type {unknown} */ (new Box(contents, face)));
      },
    }),
    unsealer: freeze({
      /** @param {object} box */
      unseal: (box) => Box.unseal(box),
      /** @param {object} box */
      isSealed: (box) => Box.isSealed(box),
    }),
  });
};
