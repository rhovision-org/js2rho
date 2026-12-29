// The next version of bank.js: a purse may hold no more than 100, also one from before.
import { makeIssuerKitOf } from '@rhovision-org/js2rho/ertp/issuerKitOf.js';
import { natMath } from '@rhovision-org/js2rho/ertp/natMath.js';

const cappedMath = harden({
  getAssetKind: () => 'nat',
  coerce: (x) => natMath.coerce(x),
  empty: () => natMath.empty(),
  isEmpty: (x) => natMath.isEmpty(x),
  isGTE: (x, y) => natMath.isGTE(x, y),
  isEqual: (x, y) => natMath.isEqual(x, y),
  add: (x, y) => {
    if (x + y > 100) throw RangeError('more than a purse may hold');
    return natMath.add(x, y);
  },
  subtract: (x, y) => natMath.subtract(x, y),
});

export const buildRootObject = ({ Far, zone }) => {
  const { brand, issuer, mint } = makeIssuerKitOf('Bucks', cappedMath, zone);
  return Far('bank', {
    version: () => 2,
    getIssuer: () => issuer,
    pay: (n) => mint.mintPayment(harden({ brand, value: n })),
    isMine: (x) => brand.isMyIssuer(x),
  });
};
