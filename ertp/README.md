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
- `issuerKitOf.js`: `makeIssuerKitOf(name, amountMath)`, which knows only the `AmountMath` interface.
- `issuerKit.js`: `makeIssuerKit(name, assetKind, displayInfo, optShutdownWithFailure, options)` for the three known kinds, its parameters where Agoric has them. It refuses display info and a shutdown hook, which it has no use for; `options` may carry `keyEq` and `compareKeys`.

## Forgeries fail to unseal

An issuer tells its own payments from forgeries by rights amplification: each payment is a box from the kit's sealer (`../jessie-lib/sealer.js`), and only the kit holds the unsealer. Boxes keep their contents in their own private fields, not in a table shared by every payment, so a translation can give each box its own channel and leave deposits to unrelated purses free to run in parallel.
