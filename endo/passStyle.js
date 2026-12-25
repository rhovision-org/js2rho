/** @file Pass-style checks that narrow types, over the `passStyleOf` primitive. */

import { passStyleOf } from '../jessie-lib/passStyle.js';

/**
 * @param {unknown} x
 * @returns {x is bigint}
 */
export const isBigint = (x) => passStyleOf(x) === 'bigint';

/**
 * @param {unknown} x
 * @returns {x is Readonly<Record<string, unknown>>}
 */
export const isCopyRecord = (x) => passStyleOf(x) === 'copyRecord';

/**
 * @param {unknown} x
 * @returns {x is readonly unknown[]}
 */
export const isCopyArray = (x) => passStyleOf(x) === 'copyArray';
