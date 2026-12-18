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

- `natMath.js`, `setMath.js`, `copyBagMath.js`: pure math over one kind's values, each an `AmountMath` (`types.d.ts`). Sets add by disjoint union.
- `withBrand.js`: lifts any of them to `{ brand, value }` amounts, refusing other brands.
- `issuerKitOf.js`: `makeIssuerKitOf(name, amountMath)`, which knows only the `AmountMath` interface.
- `issuerKit.js`: `makeIssuerKit(name, assetKind)` for the three known kinds.

## Forgeries fail to unseal

An issuer tells its own payments from forgeries by rights amplification: each payment is a box from the kit's sealer (`../jessie-lib/sealer.js`), and only the kit holds the unsealer. Boxes keep their contents in their own private fields, not in a table shared by every payment, so a translation can give each box its own channel and leave deposits to unrelated purses free to run in parallel.

js2rho doesn't compile these modules yet. It lacks imports between local modules, spread and `typeof`, and it passes `xs.every(f)` and its kin through as Rholang methods, which Rholang lists don't have. `jessie-lib/sealer.js` isn't meant to be translated: js2rho will map `makeSealerUnsealer` to a Rholang primitive, one channel per box, which it doesn't do yet. `npm run typecheck` checks the modules; `node --test test/ertp.test.js` runs them.
