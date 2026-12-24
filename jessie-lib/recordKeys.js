/** @file `recordKeys`, the primitive that stands in for `Object.keys` on a copyRecord. */

/**
 * The property names of a copyRecord. In Rholang a record is a map, and this is
 * `recordKeys.rho`: the map's keys, in its canonical order.
 *
 * @param {Readonly<Record<string, unknown>>} record
 * @returns {string[]}
 */
export const recordKeys = (record) => Object.keys(record);
Object.freeze(recordKeys);
