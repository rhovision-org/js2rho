/** @file An issuer kit over any amountMath, knowing nothing of particular asset kinds. */

/**
 * @import {AmountMath, Amount, Brand, Issuer, IssuerKit, Mint, Payment, PaymentState, Purse} from './types.js'
 */

import { makeSealerUnsealer } from '../jessie-lib/sealer.js';
import { withBrand } from './withBrand.js';

const { freeze } = Object;

/**
 * @template V
 * @param {V} value
 * @returns {PaymentState<V>}
 */
const makePaymentState = (value) => {
  let live = true;
  const getValue = () => {
    if (!live) throw Error('that payment has already been used up');
    return value;
  };
  return freeze({
    isLive: () => live,
    getValue,
    useUp: () => {
      getValue();
      live = false;
      return value;
    },
  });
};

/**
 * Make an issuer kit whose amounts follow `math`.
 *
 * Authenticity is rights amplification: each payment is a box sealed by this kit, holding the
 * payment's private state, and only this kit's code holds the unsealer. A forged payment, or
 * another issuer's, fails to unseal before any purse or ledger is touched. Each purse and each
 * payment keeps its own state; nothing is shared across them, so operations on unrelated
 * holdings don't contend.
 *
 * @template V
 * @param {string} name the alleged name of the brand
 * @param {AmountMath<V>} math
 * @returns {IssuerKit<V>}
 */
export const makeIssuerKitOf = (name, math) => {
  /** @type {ReturnType<typeof makeSealerUnsealer<PaymentState<V>>>} */
  const { sealer, unsealer } = makeSealerUnsealer();

  /** @type {Brand} */
  const brand = {
    getAllegedName: () => name,
    isMyIssuer: (allegedIssuer) => allegedIssuer === issuer,
  };
  freeze(brand);
  const amountMath = withBrand(brand, math);

  /**
   * @param {V} value
   * @returns {Payment<V>}
   */
  const makePayment = (value) =>
    sealer.seal(makePaymentState(value), { getAllegedBrand: () => brand });

  /** @param {object} payment */
  const stateOf = (payment) => {
    if (!unsealer.isSealed(payment)) throw TypeError(`not a payment of ${name}`);
    return unsealer.unseal(payment);
  };

  /**
   * @param {Amount<V>} amount
   * @param {Amount<V>} [optAmount]
   */
  const checkExpected = (amount, optAmount) => {
    if (optAmount !== undefined && !amountMath.isEqual(amount, optAmount)) {
      throw RangeError('the payment does not hold the expected amount');
    }
  };

  /** @returns {Purse<V>} */
  const makeEmptyPurse = () => {
    let balance = math.empty();

    /**
     * @param {Payment<V>} payment
     * @param {Amount<V>} [optAmount]
     */
    const deposit = (payment, optAmount = undefined) => {
      const state = stateOf(payment);
      const value = state.getValue();
      const amount = amountMath.make(value);
      checkExpected(amount, optAmount);
      // add may refuse (overlapping sets); it runs before the payment is used up.
      const sum = math.add(balance, value);
      state.useUp();
      balance = sum;
      return amount;
    };
    const depositFacet = freeze({ receive: deposit });

    /** @type {Purse<V>} */
    const purse = {
      getAllegedBrand: () => brand,
      getCurrentAmount: () => amountMath.make(balance),
      deposit,
      withdraw: (amount) => {
        const value = amountMath.getValue(amount);
        balance = math.subtract(balance, value);
        return makePayment(value);
      },
      getDepositFacet: () => depositFacet,
    };
    return freeze(purse);
  };

  /** @type {Issuer<V>} */
  const issuer = {
    getBrand: () => brand,
    getAllegedName: () => name,
    getAssetKind: () => math.getAssetKind(),
    makeEmptyPurse,
    isLive: (payment) => unsealer.isSealed(payment) && unsealer.unseal(payment).isLive(),
    getAmountOf: (payment) => amountMath.make(stateOf(payment).getValue()),
    burn: (payment, optAmount = undefined) => {
      const state = stateOf(payment);
      const amount = amountMath.make(state.getValue());
      checkExpected(amount, optAmount);
      state.useUp();
      return amount;
    },
  };
  freeze(issuer);

  /** @type {Mint<V>} */
  const mint = {
    getIssuer: () => issuer,
    mintPayment: (amount) => makePayment(amountMath.getValue(amount)),
  };
  freeze(mint);

  return freeze({ brand, issuer, mint });
};
