/** @file `makeIssuerKit` for the three asset kinds known by name. */

/** @import {AmountMath, AssetKind, AssetValue, IssuerKit, IssuerOptions} from './types.js' */
/** @import {Zone} from '../endo/types.js' */

import { comparePrimitiveKeys } from '../jessie-lib/keyOrder.js';
import { makeHeapZone } from '../endo/heapZone.js';
import { recordKeys } from '../jessie-lib/recordKeys.js';
import { makeCopyBagMath } from './copyBagMath.js';
import { prepareIssuerKitOf } from './issuerKitOf.js';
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
 * Define an issuer kit for one of the known asset kinds in `zone`, a zone of its own. In a
 * durable zone the kit can be upgraded: call this again with the same arguments from the next
 * version of the code. For any other amountMath, use {@link prepareIssuerKitOf}.
 *
 * After `zone`, the parameters are in the places Agoric's `makeIssuerKit` has them. This kit
 * stores no display info and has no shutdown hook, so a non-empty `displayInfo` or an
 * `optShutdownWithFailure` is refused rather than dropped. `options` adds how to compare keys of
 * a `set` or `copyBag`.
 *
 * @template {AssetKind} [K='nat']
 * @param {Zone} zone
 * @param {string} name the alleged name of the brand
 * @param {K} [assetKind]
 * @param {Readonly<Record<string, unknown>>} [displayInfo] must be empty
 * @param {undefined} [optShutdownWithFailure] must be absent
 * @param {IssuerOptions} [options]
 * @returns {IssuerKit<AssetValue[K]>}
 * @see https://docs.agoric.com/reference/ertp-api/ertp-data-types#assetkind
 */
export const prepareIssuerKit = (
  zone,
  name,
  assetKind = /** @type {K} */ ('nat'),
  displayInfo = freeze({}),
  optShutdownWithFailure = undefined,
  options = freeze({}),
) => {
  if (recordKeys(displayInfo).length > 0) throw TypeError('displayInfo is not supported');
  if (optShutdownWithFailure !== undefined) throw TypeError('optShutdownWithFailure is not supported');
  // the switch in amountMathOf picks the math for assetKind, which the type checker can't follow
  return /** @type {IssuerKit<AssetValue[K]>} */ (prepareIssuerKitOf(zone, name, amountMathOf(assetKind, options)));
};

/**
 * Make an issuer kit in a heap zone of its own: {@link prepareIssuerKit}, for a kit that need not
 * outlast the vat's heap.
 *
 * @template {AssetKind} [K='nat']
 * @param {string} name the alleged name of the brand
 * @param {K} [assetKind]
 * @param {Readonly<Record<string, unknown>>} [displayInfo] must be empty
 * @param {undefined} [optShutdownWithFailure] must be absent
 * @param {IssuerOptions} [options]
 * @returns {IssuerKit<AssetValue[K]>}
 */
export const makeIssuerKit = (
  name,
  assetKind = /** @type {K} */ ('nat'),
  displayInfo = freeze({}),
  optShutdownWithFailure = undefined,
  options = freeze({}),
) => prepareIssuerKit(makeHeapZone(), name, assetKind, displayInfo, optShutdownWithFailure, options);
