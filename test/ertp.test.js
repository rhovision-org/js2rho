import test from 'node:test';
import assert from 'node:assert/strict';

import { makeCopyBagTools } from '../endo/copyBag.js';
import { comparePrimitiveKeys } from '../jessie-lib/keyOrder.js';
import { passStyleOf } from '../jessie-lib/passStyle.js';
import { copyBagMath, makeCopyBagMath } from '../ertp/copyBagMath.js';
import { makeIssuerKit } from '../ertp/issuerKit.js';
import { makeIssuerKitOf } from '../ertp/issuerKitOf.js';
import { natMath } from '../ertp/natMath.js';
import { makeSetMath, setMath } from '../ertp/setMath.js';
import { makeTagged } from '../jessie-lib/tagged.js';
import { withBrand } from '../ertp/withBrand.js';

/** @import {AmountMath} from '../ertp/types.js' */

const { freeze } = Object;

/**
 * Freeze `x` and everything reachable from it, as `harden` does.
 *
 * @template T
 * @param {T} x
 * @returns {T}
 */
const harden = (x) => {
  if (typeof x === 'object' && x !== null && !Object.isFrozen(x)) {
    freeze(x);
    Object.values(x).forEach(harden);
  }
  return x;
};

/**
 * Check the monoid laws over every pair and triple drawn from `samples`, skipping those whose
 * sum is outside the domain where `add` is defined.
 *
 * @template V
 * @param {AmountMath<V>} math
 * @param {V[]} samples
 * @param {(x: V, y: V) => boolean} [defined] whether `add(x, y)` is defined
 */
const checkLaws = (math, samples, defined = () => true) => {
  const e = math.empty();
  for (const x of samples) {
    assert.ok(math.isEqual(math.add(x, e), x), 'identity');
    assert.ok(math.isGTE(x, e), 'empty is least');
    for (const y of samples) {
      if (!defined(x, y)) continue;
      const xy = math.add(x, y);
      assert.ok(math.isEqual(xy, math.add(y, x)), 'commutative');
      assert.ok(math.isEqual(math.subtract(xy, y), x), 'cancellative: (x + y) - y = x');
      assert.ok(math.isGTE(xy, x), 'x + y ≥ x');
      if (math.isEmpty(xy)) assert.ok(math.isEmpty(x) && math.isEmpty(y), 'conical');
      for (const z of samples) {
        if (!defined(y, z) || !defined(x, math.add(y, z))) continue;
        assert.ok(
          math.isEqual(math.add(math.add(x, y), z), math.add(x, math.add(y, z))),
          'associative',
        );
      }
    }
  }
};

test('nat math is a cancellative, conical commutative monoid', () => {
  checkLaws(natMath, [0n, 1n, 7n, 2n ** 70n]);
  assert.throws(() => natMath.subtract(1n, 2n), RangeError);
  assert.throws(() => natMath.coerce(-1n), RangeError);
  assert.throws(() => natMath.coerce(3), TypeError);
});

test('set math adds by disjoint union and refuses an overlap', () => {
  const token = freeze({});
  const disjoint = (/** @type {readonly unknown[]} */ x, /** @type {readonly unknown[]} */ y) =>
    !x.some((k) => y.includes(k));
  checkLaws(setMath, [[], ['a'], [1n, token], ['a', 'b']], disjoint);
  assert.throws(() => setMath.add(['a', 'b'], ['b']), /overlap/);
  assert.ok(setMath.isEqual(['a', 'b'], ['b', 'a']));
  assert.ok(!setMath.isGTE(['a'], ['b']) && !setMath.isGTE(['b'], ['a']), 'a partial order');
  assert.throws(() => setMath.coerce(harden(['a', 'a'])), /repeated/);
});

test('copyBag math counts keys; coerce takes only a canonical CopyBag', () => {
  const { makeCopyBag, isCopyBag } = makeCopyBagTools(comparePrimitiveKeys);
  checkLaws(copyBagMath, [makeCopyBag([]), makeCopyBag([['a', 1n]]), makeCopyBag([['a', 2n], ['b', 1n]])]);
  assert.deepEqual(
    copyBagMath.add(makeCopyBag([['a', 1n]]), makeCopyBag([['b', 2n], ['a', 2n]])),
    makeTagged('copyBag', harden([['b', 2n], ['a', 3n]])),
    'entries in descending order of key',
  );
  assert.throws(() => copyBagMath.subtract(makeCopyBag([['a', 1n]]), makeCopyBag([['a', 2n]])), RangeError);

  assert.throws(() => copyBagMath.coerce(makeTagged('copyBag', harden([['a', 1n], ['b', 1n]]))), /descending/);
  assert.throws(() => copyBagMath.coerce(makeTagged('copyBag', harden([['a', 0n]]))), /positive/);
  assert.throws(() => copyBagMath.coerce(makeTagged('copyBag', harden([['a', 1]]))), /positive bigint/);
  assert.throws(() => makeCopyBag([['a', 1n], ['a', 1n]]), /repeated/);
  assert.throws(() => copyBagMath.coerce(freeze([freeze(['a', 1n])])), /value tagged copyBag/);
  assert.throws(() => copyBagMath.coerce(harden({ tag: 'copyBag', payload: [] })), /value tagged copyBag/);
  assert.throws(() => copyBagMath.coerce(makeTagged('copySet', harden([]))), /value tagged copyBag/);
  assert.ok(isCopyBag(makeTagged('copyBag', harden([['b', 1n], ['a', 1n]]))));
  assert.ok(!isCopyBag(makeTagged('copyBag', harden([['a', 1n], ['b', 1n]]))));
  assert.ok(!isCopyBag('nope'));
});

test('object keys in a copyBag need a comparison, which also decides what repeats', () => {
  const alice = freeze({ name: 'alice' });
  const bob = freeze({ name: 'bob' });
  assert.throws(() => makeCopyBagTools(comparePrimitiveKeys).makeCopyBag([[alice, 1n]]), /compareKeys/);

  /** @type {import('../ertp/types.js').KeyCompare} */
  const byName = (a, b) => {
    const na = /** @type {{ name: string }} */ (a).name;
    const nb = /** @type {{ name: string }} */ (b).name;
    return na < nb ? -1 : na > nb ? 1 : 0;
  };
  const { makeCopyBag } = makeCopyBagTools(byName);
  const math = makeCopyBagMath(byName);
  const twoAlices = math.add(makeCopyBag([[alice, 1n]]), makeCopyBag([[freeze({ name: 'alice' }), 1n], [bob, 1n]]));
  assert.deepEqual(twoAlices.payload.map(([k, n]) => [/** @type {{ name: string }} */ (k).name, n]), [
    ['bob', 1n],
    ['alice', 2n],
  ]);
});

test('makeIssuerKit takes key comparisons in Agoric’s options position', () => {
  const lower = (/** @type {unknown} */ k) => String(k).toLowerCase();
  const { brand, issuer, mint } = makeIssuerKit('Seats', 'set', {}, undefined, {
    keyEq: (a, b) => lower(a) === lower(b),
  });
  const m = withBrand(brand, makeSetMath((a, b) => lower(a) === lower(b)));
  const purse = issuer.makeEmptyPurse();
  purse.deposit(mint.mintPayment(m.make(harden(['1A']))));
  assert.throws(() => purse.deposit(mint.mintPayment(m.make(harden(['1a'])))), /overlap/);
});

test('withBrand refuses another brand', () => {
  const b1 = freeze({ getAllegedName: () => 'B1', isMyIssuer: () => false });
  const b2 = freeze({ getAllegedName: () => 'B2', isMyIssuer: () => false });
  const m1 = withBrand(b1, natMath);
  const m2 = withBrand(b2, natMath);
  assert.deepEqual(m1.add(m1.make(2n), m1.make(3n)), { brand: b1, value: 5n });
  assert.throws(() => m1.add(m1.make(2n), m2.make(3n)), /not an amount of B1/);
});

test('mint, withdraw and deposit move value between purses', () => {
  const { brand, issuer, mint } = makeIssuerKit('Bucks');
  const m = withBrand(brand, natMath);
  const alice = issuer.makeEmptyPurse();
  const bob = issuer.makeEmptyPurse();

  alice.deposit(mint.mintPayment(m.make(100n)));
  const pmt = alice.withdraw(m.make(30n));
  assert.ok(issuer.isLive(pmt));
  assert.deepEqual(issuer.getAmountOf(pmt), m.make(30n));

  bob.getDepositFacet().receive(pmt);
  assert.deepEqual(alice.getCurrentAmount(), m.make(70n));
  assert.deepEqual(bob.getCurrentAmount(), m.make(30n));
  assert.ok(!issuer.isLive(pmt));
  assert.throws(() => alice.deposit(pmt), /used up/);
  assert.throws(() => alice.withdraw(m.make(71n)), RangeError);
});

test('a forged payment or another issuer’s is refused before any purse changes', () => {
  const kit = makeIssuerKit('Bucks');
  const other = makeIssuerKit('Other');
  const m = withBrand(kit.brand, natMath);
  const purse = kit.issuer.makeEmptyPurse();

  const forged = freeze({ getAllegedBrand: () => kit.brand });
  assert.throws(() => purse.deposit(forged), /not a payment of Bucks/);
  assert.ok(!kit.issuer.isLive(forged));
  assert.throws(() => kit.issuer.getAmountOf(forged), /not a payment of Bucks/);

  const foreign = other.mint.mintPayment(withBrand(other.brand, natMath).make(5n));
  assert.throws(() => purse.deposit(foreign), /not a payment of Bucks/);
  assert.ok(other.issuer.isLive(foreign), 'the foreign payment is untouched');
  assert.deepEqual(purse.getCurrentAmount(), m.make(0n));
});

test('a refused set deposit leaves the payment live and the purse unchanged', () => {
  const { brand, issuer, mint } = makeIssuerKit('Seats', 'set');
  const m = withBrand(brand, setMath);
  const purse = issuer.makeEmptyPurse();
  purse.deposit(mint.mintPayment(m.make(harden(['1A', '1B']))));

  const overlapping = mint.mintPayment(m.make(harden(['1B', '1C'])));
  assert.throws(() => purse.deposit(overlapping), /overlap/);
  assert.ok(issuer.isLive(overlapping));
  assert.ok(m.isEqual(purse.getCurrentAmount(), m.make(harden(['1A', '1B']))));
});

test('burn checks the expected amount; deposit checks it too', () => {
  const { brand, issuer, mint } = makeIssuerKit('Bucks');
  const m = withBrand(brand, natMath);
  const pmt = mint.mintPayment(m.make(5n));
  assert.throws(() => issuer.burn(pmt, m.make(4n)), /expected amount/);
  assert.throws(() => issuer.makeEmptyPurse().deposit(pmt, m.make(4n)), /expected amount/);
  assert.deepEqual(issuer.burn(pmt, m.make(5n)), m.make(5n));
  assert.ok(!issuer.isLive(pmt));
});

test('brand and issuer agree on each other; the kit reports its kind', () => {
  const { brand, issuer } = makeIssuerKit('Tickets', 'copyBag');
  const other = makeIssuerKit('Other');
  assert.ok(brand.isMyIssuer(issuer));
  assert.ok(!brand.isMyIssuer(other.issuer));
  assert.equal(issuer.getBrand(), brand);
  assert.equal(issuer.getAssetKind(), 'copyBag');
  assert.equal(issuer.getAllegedName(), 'Tickets');
});

test('makeIssuerKit refuses display info and a shutdown hook rather than dropping them', () => {
  assert.throws(() => makeIssuerKit('X', 'nat', { decimalPlaces: 6 }), /displayInfo is not supported/);
  // @ts-expect-error optShutdownWithFailure must be absent
  assert.throws(() => makeIssuerKit('X', 'nat', {}, () => {}), /optShutdownWithFailure is not supported/);
  assert.ok(makeIssuerKit('X', 'nat', {}, undefined).issuer);
});

test('passStyleOf classifies JS values as Endo does', () => {
  const far = freeze({ hello: () => 'hi' });
  const samples = [5n, 5, 's', true, null, undefined, new Uint8Array(1), freeze([1]), freeze({ k: 1 }), makeTagged('t', 1), far, freeze(() => 1)];
  assert.deepEqual(
    samples.map(passStyleOf),
    ['bigint', 'number', 'string', 'boolean', 'null', 'undefined', 'byteArray', 'copyArray', 'copyRecord', 'tagged', 'remotable', 'remotable'],
  );
  assert.equal(passStyleOf(freeze({ tag: 't', payload: 1 })), 'copyRecord', 'a record does not pass for a tagged value');
  assert.throws(() => passStyleOf(Symbol('s')), /not passable/);
  for (const unfrozen of [[1], { k: 1 }, { hello: () => 'hi' }, () => 1]) {
    assert.throws(() => passStyleOf(unfrozen), /use harden\(\)/);
  }
});

test('makeIssuerKit refuses an unknown asset kind', () => {
  // @ts-expect-error copySet is not a known asset kind
  assert.throws(() => makeIssuerKit('X', 'copySet'), /unsupported asset kind/);
});

test('makeIssuerKitOf takes any amountMath, such as a kind not built in', () => {
  /** A toy kind: lengths of rope in whole metres, as bigints. */
  const ropeMath = freeze({ ...natMath, getAssetKind: () => 'rope' });
  const { brand, issuer, mint } = makeIssuerKitOf('Rope', ropeMath);
  const m = withBrand(brand, ropeMath);
  const purse = issuer.makeEmptyPurse();
  purse.deposit(mint.mintPayment(m.make(12n)));
  assert.equal(issuer.getAssetKind(), 'rope');
  assert.deepEqual(purse.getCurrentAmount(), m.make(12n));
});

test('a sealer’s boxes open only with its own unsealer', async () => {
  const { makeSealerUnsealer } = await import('../jessie-lib/sealer.js');
  /** @type {ReturnType<typeof makeSealerUnsealer<string>>} */
  const a = makeSealerUnsealer();
  /** @type {ReturnType<typeof makeSealerUnsealer<string>>} */
  const b = makeSealerUnsealer();
  const box = a.sealer.seal('secret', { hello: () => 'hi' });
  assert.equal(box.hello(), 'hi');
  assert.ok(Object.isFrozen(box));
  assert.equal(a.unsealer.unseal(box), 'secret');
  assert.ok(!b.unsealer.isSealed(box));
  assert.throws(() => b.unsealer.unseal(box), TypeError);
  assert.throws(() => a.unsealer.unseal({ hello: () => 'hi' }), TypeError);
});

test.todo(
  'js2rho compiles ertp/ and endo/: spread and array methods that take callbacks; jessie-lib primitives compiled to their .rho (sealer.rho, with sealed references as (nonce, face, stamp) tuples; passStyle.rho)',
);
