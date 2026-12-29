# ERTP in Jessie

Issuers, mints, purses and payments, with one amountMath per asset kind, written in the JavaScript subset js2rho aims to compile, so that the Rholang can be derived from a small JS original rather than written by hand.

```js
import { makeIssuerKit } from './ertp/issuerKit.js';
import { natMath } from './ertp/natMath.js';
import { withBrand } from './ertp/withBrand.js';

const { brand, issuer, mint } = makeIssuerKit('Bucks');
const bucks = withBrand(brand, natMath);
const purse = issuer.makeEmptyPurse();
purse.deposit(mint.mintPayment(bucks.make(100n)));
console.log(purse.getCurrentAmount().value); // 100n
```

## One file per piece

- `natMath.js`, `setMath.js`, `copyBagMath.js`: pure math over one kind's values, each an `AmountMath` (`types.d.ts`). Sets add by disjoint union. `makeSetMath(keyEq)` and `makeCopyBagMath(compareKeys)` take how to tell keys apart, and for a bag how to order them; a copyBag is a tagged value, its entries in descending order of key, as in Agoric. `../endo/` has workalikes of the Endo pieces these use: `Nat`, and `makeCopyBag`, `assertCopyBag`, `isCopyBag` and `getCopyBagEntries` over such a comparison. Code in `ertp/` and `endo/` uses no `typeof`: `../jessie-lib/` holds the primitives it stands on instead, `passStyleOf`, `makeTagged` with `getTag` and `getPayload`, `recordKeys`, `comparePrimitiveKeys` and the sealer, each written in JS and, where Rholang lacks it, in Rholang too.
- `withBrand.js`: lifts any of them to `{ brand, value }` amounts, refusing other brands.
- `issuerKitOf.js`: `makeIssuerKitOf(name, amountMath)`, which knows only the `AmountMath` interface, and `prepareIssuerKitOf(zone, name, amountMath)`.
- `issuerKit.js`: `makeIssuerKit(name, assetKind, displayInfo, optShutdownWithFailure, options)` for the three known kinds, its parameters where Agoric has them, and `prepareIssuerKit(zone, …)`, the same in a zone of your own. They refuse display info and a shutdown hook, which they have no use for; `options` may carry `keyEq` and `compareKeys`.

## Upgrade

Brand, issuer, mint, purses and payments are exos, and all that a kit has to remember is in its zone: each purse's balance, and what each live payment holds. `makeIssuerKit` makes a heap zone for it. `prepareIssuerKit` takes the zone:

```js
const zone = makeDurableZone(baggage); // from @agoric/zone/durable.js
const { brand, issuer, mint } = prepareIssuerKit(zone.subZone('Bucks'), 'Bucks');
```

In a durable zone on Agoric's SwingSet, the kit outlasts its code. The next version calls `prepareIssuerKit` again with the same arguments: the brand, issuer and mint are the same objects, and purses and payments that others hold keep their value and run the new code. `test/ertp-upgrade.test.js` does this. Give each kit a zone of its own.

Compiled to Rholang, a kit's data lasts, but its code can't be changed after deployment; see [Zones and stores](../docs/subset.md#zones-and-stores).

## Forgeries are not in the store

An issuer tells its own payments from forgeries by looking them up in its zone's store of live payments, as Agoric's ERTP does. A payment itself says only what brand it claims. One that is used up is no longer in the store, so it and a forgery are refused alike, and the store holds no more than what is outstanding. `../jessie-lib/sealer.js` has another way, a box that only its own unsealer opens, but its boxes don't outlast an upgrade.
