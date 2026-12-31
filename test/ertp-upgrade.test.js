// An issuer kit in Agoric's durable zone outlasts the code that made it: after an upgrade, what
// clients hold still works, and runs the new code. liveslots' fake virtual objects stand in for a vat.
import '@agoric/swingset-liveslots/tools/prepare-test-env.js';
import { reincarnate } from '@agoric/swingset-liveslots/tools/setup-vat-data.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDurableZone } from '@agoric/zone/durable.js';

import { makeCopyBagTools } from '../endo/copyBag.js';
import { comparePrimitiveKeys } from '../jessie-lib/keyOrder.js';
import { makeIssuerKit } from '../ertp/issuerKit.js';
import { makeIssuerKitOf } from '../ertp/issuerKitOf.js';
import { natMath } from '../ertp/natMath.js';

/** A vat whose code can be replaced, and whose baggage stays. */
const makeVat = () => {
  /** @type {any} */
  let incarnation;
  return {
    /** The baggage, for the next incarnation of the code. */
    start: () => {
      incarnation = reincarnate(incarnation);
      return incarnation.fakeVomKit.cm.provideBaggage();
    },
  };
};

test('purses, payments and the kit outlast an upgrade', () => {
  const vat = makeVat();
  {
    const baggage = vat.start();
    const { brand, issuer, mint } = makeIssuerKit('Bucks', 'nat', {}, undefined, { zone: makeDurableZone(baggage) });
    const amount = (/** @type {bigint} */ value) => harden({ brand, value });
    const alice = issuer.makeEmptyPurse();
    alice.deposit(mint.mintPayment(amount(100n)));
    const spent = mint.mintPayment(amount(1n));
    issuer.burn(spent);
    baggage.init('held', harden({ brand, issuer, mint, alice, facet: alice.getDepositFacet(), pmt: alice.withdraw(amount(30n)), spent }));
  }
  const baggage = vat.start();
  const { brand, issuer, mint } = makeIssuerKit('Bucks', 'nat', {}, undefined, { zone: makeDurableZone(baggage) });
  const held = baggage.get('held');
  assert.equal(held.brand, brand);
  assert.equal(held.issuer, issuer);
  assert.equal(held.mint, mint);
  assert.ok(brand.isMyIssuer(held.issuer));
  assert.equal(held.alice.getCurrentAmount().value, 70n);
  assert.ok(issuer.isLive(held.pmt));
  assert.ok(!issuer.isLive(held.spent));
  held.facet.receive(held.pmt);
  assert.equal(held.alice.getCurrentAmount().value, 100n);
  assert.throws(() => held.alice.deposit(held.pmt), /not a live payment/);
});

test('after an upgrade, a purse from before runs the new code', () => {
  const vat = makeVat();
  {
    const baggage = vat.start();
    const { issuer } = makeIssuerKitOf('Bucks', natMath, makeDurableZone(baggage));
    baggage.init('purse', issuer.makeEmptyPurse());
  }
  const baggage = vat.start();
  const capped = harden({
    ...natMath,
    /** @param {bigint} x @param {bigint} y */
    add: (x, y) => {
      if (x + y > 10n) throw RangeError('more than a purse may hold');
      return x + y;
    },
  });
  const { brand, mint } = makeIssuerKitOf('Bucks', capped, makeDurableZone(baggage));
  assert.throws(() => baggage.get('purse').deposit(mint.mintPayment(harden({ brand, value: 11n }))), /more than a purse/);
});

test('sets and copyBags are kept too, and kits of other names in the same zone stay apart', () => {
  const vat = makeVat();
  const { makeCopyBag } = makeCopyBagTools(comparePrimitiveKeys);
  const kits = (/** @type {any} */ baggage) => {
    const zone = makeDurableZone(baggage);
    return {
      seats: makeIssuerKit('Seats', 'set', {}, undefined, { zone }),
      tickets: makeIssuerKit('Tickets', 'copyBag', {}, undefined, { zone }),
    };
  };
  {
    const baggage = vat.start();
    const { seats, tickets } = kits(baggage);
    baggage.init('seat', seats.mint.mintPayment(harden({ brand: seats.brand, value: ['1A'] })));
    baggage.init('ticket', tickets.mint.mintPayment(harden({ brand: tickets.brand, value: makeCopyBag([['row 1', 2n]]) })));
  }
  const baggage = vat.start();
  const { seats, tickets } = kits(baggage);
  assert.deepEqual(seats.issuer.getAmountOf(baggage.get('seat')).value, ['1A']);
  assert.deepEqual(tickets.issuer.getAmountOf(baggage.get('ticket')).value.payload, [['row 1', 2n]]);
  assert.ok(!seats.issuer.isLive(baggage.get('ticket')));
});
