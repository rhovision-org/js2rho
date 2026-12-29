/** @file An issuer kit over any amountMath, knowing nothing of particular asset kinds. */

/**
 * @import {AmountMath, Amount, Brand, Issuer, IssuerKit, Mint, Payment, Purse} from './types.js'
 * @import {Zone} from '../endo/types.js'
 */

import { makeHeapZone } from '../endo/heapZone.js';
import { withBrand } from './withBrand.js';

const { freeze } = Object;

/**
 * Make an issuer kit whose amounts follow `math`.
 *
 * All that the kit must remember is in `zone`: a purse's balance in its state, and what each live
 * payment holds in one store. So in a durable zone the kit can be upgraded: the next version of the
 * code calls this again with the same zone, name and kind of math, and gets the same kit. Its
 * purses and payments carry over, with the new code behind them.
 *
 * By Agoric's conventions, a function that defines kinds in a zone is called `prepareX` and returns
 * a `makeX`, to be called for each instance. This does both at once, as Agoric's `makeIssuerKit`
 * does: each kit has kinds of its own, labelled with its name. That is all right for things there
 * are few of, but don't copy it for others. It also means that a zone takes one kit of each name.
 *
 * A payment is live while the store has it. A forged payment, another issuer's, or one that is
 * used up isn't there, and is refused before any purse changes.
 *
 * @template V
 * @param {string} name the alleged name of the brand
 * @param {AmountMath<V>} math
 * @param {Zone} [zone] by default a new heap zone, which lasts as long as the vat's heap
 * @returns {IssuerKit<V>}
 */
export const makeIssuerKitOf = (name, math, zone = makeHeapZone()) => {
  /** @type {Brand} */
  const brand = zone.exo(`${name} Brand`, undefined, {
    getAllegedName() {
      return name;
    },
    isMyIssuer(allegedIssuer) {
      return allegedIssuer === issuer;
    },
  });
  const amountMath = withBrand(brand, math);

  /**
   * What each live payment holds. The brand is there in case two kits of one name are given one
   * zone, where some zones would answer the same store to both.
   *
   * @type {import('../endo/types.js').WeakMapStore<object, Amount<V>>}
   */
  const livePayments = zone.weakMapStore(`${name} live payments`);

  const makePayment = zone.exoClass(`${name} Payment`, undefined, () => ({}), {
    getAllegedBrand() {
      return brand;
    },
  });

  /**
   * @param {V} value
   * @returns {Payment<V>}
   */
  const pay = (value) => {
    const payment = makePayment();
    livePayments.init(payment, amountMath.make(value));
    return payment;
  };

  /** @param {object} payment */
  const isLive = (payment) => livePayments.has(payment) && livePayments.get(payment).brand === brand;

  /** @param {object} payment */
  const amountOf = (payment) => {
    if (!isLive(payment)) throw TypeError(`not a live payment of ${name}: used up, or not this issuer's`);
    return livePayments.get(payment);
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

  const makePurseKit = zone.exoClassKit(`${name} Purse`, undefined, () => ({ balance: math.empty() }), {
    purse: {
      getAllegedBrand() {
        return brand;
      },
      getCurrentAmount() {
        return amountMath.make(this.state.balance);
      },
      /**
       * @param {Payment<V>} payment
       * @param {Amount<V>} [optAmount]
       */
      deposit(payment, optAmount = undefined) {
        const amount = amountOf(payment);
        checkExpected(amount, optAmount);
        // add may refuse (overlapping sets); it runs before the payment is used up.
        const sum = math.add(this.state.balance, amount.value);
        livePayments.delete(payment);
        this.state.balance = sum;
        return amount;
      },
      /** @param {Amount<V>} amount */
      withdraw(amount) {
        const value = amountMath.getValue(amount);
        this.state.balance = math.subtract(this.state.balance, value);
        return pay(value);
      },
      getDepositFacet() {
        return this.facets.depositFacet;
      },
    },
    depositFacet: {
      /**
       * @param {Payment<V>} payment
       * @param {Amount<V>} [optAmount]
       */
      receive(payment, optAmount = undefined) {
        return this.facets.purse.deposit(payment, optAmount);
      },
    },
  });

  /** @type {Issuer<V>} */
  const issuer = zone.exo(`${name} Issuer`, undefined, {
    getBrand() {
      return brand;
    },
    getAllegedName() {
      return name;
    },
    getAssetKind() {
      return math.getAssetKind();
    },
    /** @returns {Purse<V>} */
    makeEmptyPurse() {
      return makePurseKit().purse;
    },
    /** @param {object} payment */
    isLive(payment) {
      return isLive(payment);
    },
    /** @param {object} payment */
    getAmountOf(payment) {
      return amountOf(payment);
    },
    /**
     * @param {object} payment
     * @param {Amount<V>} [optAmount]
     */
    burn(payment, optAmount = undefined) {
      const amount = amountOf(payment);
      checkExpected(amount, optAmount);
      livePayments.delete(payment);
      return amount;
    },
  });

  /** @type {Mint<V>} */
  const mint = zone.exo(`${name} Mint`, undefined, {
    getIssuer() {
      return issuer;
    },
    /** @param {Amount<V>} amount */
    mintPayment(amount) {
      return pay(amountMath.getValue(amount));
    },
  });

  return freeze({ brand, issuer, mint });
};
