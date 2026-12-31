/**
 * @file A zone in the heap, for code that takes a zone and need not outlast its vat. A small
 * workalike of `makeHeapZone` of `@agoric/zone/heap.js`, which needs Endo's lockdown; that one, or
 * a durable zone, can be used in its place.
 *
 * js2rho compiles `exoClass` and the like where they are called, and links `heapZone.rho` for the
 * rest, so none of this is in the Rholang.
 */

/** @import {Zone} from './types.js' */

const { entries, freeze, fromEntries, seal } = Object;

/**
 * @param {object} methods
 * @param {object} context what `this` is in them
 */
const bind = (methods, context) =>
  freeze(fromEntries(entries(methods).map(([name, method]) =>
    [name, freeze((/** @type {unknown[]} */ ...args) => method.apply(context, args))])));

/** @returns {Zone} */
export const makeHeapZone = () => {
  /** @type {Set<string>} */
  const used = new Set();
  /** @param {string} label @param {unknown} [guard] */
  const define = (label, guard = undefined) => {
    if (guard !== undefined) throw TypeError(`${label}: this zone does not check interface guards`);
    if (used.has(label)) throw Error(`${label} has already been used in this zone`);
    used.add(label);
  };

  /** @type {any} the methods' types come from Zone, which these bodies can't follow */
  const zone = {
    /** @param {string} label @param {unknown} guard @param {object} methods */
    exo: (label, guard, methods) => {
      define(label, guard);
      /** @type {{ self?: object }} */
      const context = {};
      context.self = bind(methods, context);
      return context.self;
    },
    /** @param {string} label @param {unknown} guard @param {(...args: unknown[]) => object} init @param {object} methods */
    exoClass: (label, guard, init, methods) => {
      define(label, guard);
      return freeze((/** @type {unknown[]} */ ...args) => {
        /** @type {{ state: object, self?: object }} */
        const context = { state: seal({ ...init(...args) }) };
        context.self = bind(methods, context);
        return context.self;
      });
    },
    /** @param {string} label @param {unknown} guards @param {(...args: unknown[]) => object} init @param {Record<string, object>} facets */
    exoClassKit: (label, guards, init, facets) => {
      define(label, guards);
      return freeze((/** @type {unknown[]} */ ...args) => {
        /** @type {{ state: object, facets?: object }} */
        const context = { state: seal({ ...init(...args) }) };
        context.facets = freeze(fromEntries(entries(facets).map(([name, methods]) => [name, bind(methods, context)])));
        return context.facets;
      });
    },
    /** @param {string} label */
    weakMapStore: (label) => {
      define(label);
      /** @type {WeakMap<object, unknown>} */
      const map = new WeakMap();
      /** @param {object} key */
      const need = (key) => {
        if (!map.has(key)) throw Error(`no such key in ${label}`);
      };
      return freeze({
        has: (/** @type {object} */ key) => map.has(key),
        get: (/** @type {object} */ key) => {
          need(key);
          return map.get(key);
        },
        init: (/** @type {object} */ key, /** @type {unknown} */ value) => {
          if (map.has(key)) throw Error(`key already in ${label}`);
          map.set(key, value);
        },
        set: (/** @type {object} */ key, /** @type {unknown} */ value) => {
          need(key);
          map.set(key, value);
        },
        delete: (/** @type {object} */ key) => {
          need(key);
          map.delete(key);
        },
      });
    },
  };
  return freeze(zone);
};
