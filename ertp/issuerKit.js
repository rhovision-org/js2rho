/** @file `makeIssuerKit` for the three asset kinds known by name. */

/** @import {AmountMath, AssetKind, AssetValue, IssuerKit} from './types.js' */

import { copyBagMath } from './copyBagMath.js';
import { makeIssuerKitOf } from './issuerKitOf.js';
import { natMath } from './natMath.js';
import { setMath } from './setMath.js';

const { freeze } = Object;

/** @type {{ readonly [K in AssetKind]: AmountMath<AssetValue[K]> }} */
const amountMaths = freeze({ nat: natMath, set: setMath, copyBag: copyBagMath });

/**
 * Make an issuer kit for one of the known asset kinds. For any other amountMath, use
 * {@link makeIssuerKitOf}.
 *
 * @template {AssetKind} [K='nat']
 * @param {string} name the alleged name of the brand
 * @param {K} [assetKind]
 * @returns {IssuerKit<AssetValue[K]>}
 * @see https://docs.agoric.com/reference/ertp-api/ertp-data-types#assetkind
 */
export const makeIssuerKit = (name, assetKind = /** @type {K} */ ('nat')) => {
  if (!Object.hasOwn(amountMaths, assetKind)) {
    throw TypeError(`unsupported asset kind: ${String(assetKind)}`);
  }
  return makeIssuerKitOf(name, amountMaths[assetKind]);
};
