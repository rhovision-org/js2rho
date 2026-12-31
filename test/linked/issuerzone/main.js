// Issuer kits in a zone the program gives them. Even two kits in one zone refuse each other's payments.
import { makeHeapZone } from '@agoric/zone/heap.js';
import { Far } from '@endo/far';
import { makeIssuerKit } from '@rhovision-org/js2rho/ertp/issuerKit.js';

const attempt = (f) => {
  try { return f(); } catch (e) { return e.message; }
};

export default async function main() {
  const zone = makeHeapZone();
  const bucks = makeIssuerKit('Bucks', 'nat', {}, undefined, { zone });
  const seats = makeIssuerKit('Seats', 'set', {}, undefined, { zone });
  const amount = harden({ brand: bucks.brand, value: 5n });
  const pmt = bucks.mint.mintPayment(amount);
  const seat = seats.mint.mintPayment(harden({ brand: seats.brand, value: ['1A'] }));
  const purse = bucks.issuer.makeEmptyPurse();
  const forged = Far('payment', { getAllegedBrand: () => bucks.brand });
  const refused = [
    attempt(() => purse.deposit(seat)),
    attempt(() => purse.deposit(forged)),
    attempt(() => purse.deposit(pmt, harden({ brand: bucks.brand, value: 4n }))),
    seats.issuer.isLive(pmt),
  ];
  const facet = purse.getDepositFacet();
  facet.receive(pmt, amount);
  const held = purse.getCurrentAmount();
  const sold = seats.issuer.burn(seat);
  return [refused, pmt.getAllegedBrand() === bucks.brand, held.value, sold.value, bucks.brand.isMyIssuer(bucks.issuer)];
}
