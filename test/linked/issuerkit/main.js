// ertp/issuerKit.js compiled and run: mint, withdraw, deposit; a spent payment is refused.
import { makeIssuerKit } from '../../../ertp/issuerKit.js';

const setUp = async () => {
  const { issuer, mint, brand } = await makeIssuerKit('Bucks');
  const alice = await issuer.makeEmptyPurse();
  const bob = await issuer.makeEmptyPurse();
  await alice.deposit(await mint.mintPayment(harden({ brand, value: 100n })));
  return harden({ issuer, brand, alice, bob });
};

const pay = async (kit) => {
  const pmt = await kit.alice.withdraw(harden({ brand: kit.brand, value: 30n }));
  await kit.bob.deposit(pmt);
  return pmt;
};

const report = async (kit, pmt) => {
  const a = await kit.alice.getCurrentAmount();
  const b = await kit.bob.getCurrentAmount();
  const live = await kit.issuer.isLive(pmt);
  return [a.value, b.value, live];
};

export default async function main() {
  const kit = await setUp();
  const pmt = await pay(kit);
  const seen = await report(kit, pmt);
  try {
    await kit.alice.deposit(pmt);
    return 'no throw';
  } catch (err) {
    return [seen, err];
  }
}
