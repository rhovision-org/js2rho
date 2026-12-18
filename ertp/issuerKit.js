/** @file `makeIssuerKit` for the three asset kinds known by name. */

/** @import {AmountMath, AssetKind, AssetValue, IssuerKit, IssuerOptions} from './types.js' */

import { comparePrimitiveKeys, makeCopyBagMath } from './copyBagMath.js';
import { makeIssuerKitOf } from './issuerKitOf.js';
import { natMath } from './natMath.js';
import { makeSetMath } from './setMath.js';

const { freeze, hasOwn, is } = Object;

/**
 * The amountMath of each known kind, given how to compare keys.
 *
 * @param {IssuerOptions} options
 * @returns {{ readonly [K in AssetKind]: () => AmountMath<AssetValue[K]> }}
 */
const amountMaths = ({ keyEq = is, compareKeys = comparePrimitiveKeys }) =>
  freeze({
    nat: () => natMath,
    set: () => makeSetMath(keyEq),
    copyBag: () => makeCopyBagMath(compareKeys),
  });

/**
 * Make an issuer kit for one of the known asset kinds. For any other amountMath, use
 * {@link makeIssuerKitOf}.
 *
 * The parameters are in the places Agoric's `makeIssuerKit` has them. `displayInfo` and
 * `optShutdownWithFailure` are accepted and ignored. `options` adds how to compare keys of a
 * `set` or `copyBag`.
 *
 * @template {AssetKind} [K='nat']
 * @param {string} name the alleged name of the brand
 * @param {K} [assetKind]
 * @param {object} [_displayInfo]
 * @param {unknown} [_optShutdownWithFailure]
 * @param {IssuerOptions} [options]
 * @returns {IssuerKit<AssetValue[K]>}
 * @see https://docs.agoric.com/reference/ertp-api/ertp-data-types#assetkind
 */
export const makeIssuerKit = (
  name,
  assetKind = /** @type {K} */ ('nat'),
  _displayInfo = {},
  _optShutdownWithFailure = undefined,
  options = {},
) => {
  const maths = amountMaths(options);
  if (!hasOwn(maths, assetKind)) {
    throw TypeError(`unsupported asset kind: ${String(assetKind)}`);
  }
  return makeIssuerKitOf(name, maths[assetKind]());
};
