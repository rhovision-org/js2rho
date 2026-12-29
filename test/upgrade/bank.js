// A vat that keeps an issuer kit in its zone. bank-v2.js is its next version.
import { makeIssuerKit } from '@rhovision-org/js2rho/ertp/issuerKit.js';

export const buildRootObject = ({ Far, zone }) => {
  const { brand, issuer, mint } = makeIssuerKit('Bucks', 'nat', {}, undefined, { zone });
  return Far('bank', {
    version: () => 1,
    getIssuer: () => issuer,
    pay: (n) => mint.mintPayment(harden({ brand, value: n })),
  });
};
