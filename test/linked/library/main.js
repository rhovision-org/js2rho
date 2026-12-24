// The libraries that come with js2rho, imported by name.
import { makeIssuerKit } from '@rhovision-org/js2rho/ertp/issuerKit.js';
import { makeCopyBagTools } from '@rhovision-org/js2rho/endo/copyBag.js';
import { comparePrimitiveKeys } from '@rhovision-org/js2rho/jessie-lib/keyOrder.js';

const { freeze } = Object;

export default async function main() {
  const { mint, issuer, brand } = makeIssuerKit('Seats', 'set');
  const purse = issuer.makeEmptyPurse();
  purse.deposit(mint.mintPayment(freeze({ brand, value: freeze(['A1', 'A2']) })));
  purse.withdraw(freeze({ brand, value: freeze(['A1']) }));
  const bags = makeCopyBagTools(comparePrimitiveKeys);
  const bag = bags.makeCopyBag(freeze([freeze(['apple', 2n]), freeze(['pear', 1n])]));
  return [purse.getCurrentAmount().value, bags.getCopyBagEntries(bag)];
}
