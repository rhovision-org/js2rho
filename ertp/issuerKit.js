/** @file `makeIssuerKit` for the three asset kinds known by name. */

/** @import {AmountMath, AssetKind, AssetValue, IssuerKit, IssuerOptions} from './types.js' */

import { comparePrimitiveKeys } from '../jessie-lib/keyOrder.js';
import { recordKeys } from '../jessie-lib/recordKeys.js';
import { makeCopyBagMath } from './copyBagMath.js';
import { makeIssuerKitOf } from './issuerKitOf.js';
import { natMath } from './natMath.js';
import { makeSetMath } from './setMath.js';

const { freeze } = Object;

/**
 * The amountMath of a known kind, given how to compare keys.
 *
 * @param {AssetKind} assetKind
 * @param {IssuerOptions} options
 * @returns {AmountMath<AssetValue[AssetKind]>}
 */
const amountMathOf = (assetKind, options) => {
  switch (assetKind) {
    case 'nat':
      return natMath;
    case 'set':
      return makeSetMath(options.keyEq === undefined ? (a, b) => a === b : options.keyEq);
    case 'copyBag':
      return makeCopyBagMath(options.compareKeys === undefined ? comparePrimitiveKeys : options.compareKeys);
    default:
      throw TypeError(`unsupported asset kind: ${assetKind}`);
  }
};

/**
 * Make an issuer kit for one of the known asset kinds. For any other amountMath, use
 * {@link makeIssuerKitOf}.
 *
 * The parameters are in the places Agoric's `makeIssuerKit` has them. This kit stores no
 * display info and has no shutdown hook, so a non-empty `displayInfo` or an
 * `optShutdownWithFailure` is refused rather than dropped. `options` adds how to compare keys of
 * a `set` or `copyBag`.
 *
 * @template {AssetKind} [K='nat']
 * @param {string} name the alleged name of the brand
 * @param {K} [assetKind]
 * @param {Readonly<Record<string, unknown>>} [displayInfo] must be empty
 * @param {undefined} [optShutdownWithFailure] must be absent
 * @param {IssuerOptions} [options]
 * @returns {IssuerKit<AssetValue[K]>}
 * @see https://docs.agoric.com/reference/ertp-api/ertp-data-types#assetkind
 */
export const makeIssuerKit = (
  name,
  assetKind = /** @type {K} */ ('nat'),
  displayInfo = freeze({}),
  optShutdownWithFailure = undefined,
  options = freeze({}),
) => {
  if (recordKeys(displayInfo).length > 0) throw TypeError('displayInfo is not supported');
  if (optShutdownWithFailure !== undefined) throw TypeError('optShutdownWithFailure is not supported');
  // the switch in amountMathOf picks the math for assetKind, which the type checker can't follow
  return /** @type {IssuerKit<AssetValue[K]>} */ (makeIssuerKitOf(name, amountMathOf(assetKind, options)));
};
