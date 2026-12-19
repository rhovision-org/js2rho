// ertp/copyBagMath.js compiled and run: counts add, entries in descending order of key.
import { copyBagMath } from '../../../ertp/copyBagMath.js';
import { makeTagged } from '../../../endo/tagged.js';

export default async function main() {
  const x = makeTagged('copyBag', harden([['a', 1n]]));
  const y = makeTagged('copyBag', harden([['b', 2n], ['a', 2n]]));
  const sum = await copyBagMath.add(x, y);
  const ok = await copyBagMath.isGTE(sum, y);
  return [sum, ok];
}
