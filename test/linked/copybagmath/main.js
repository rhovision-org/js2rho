// ertp/copyBagMath.js compiled and run: counts add, entries in descending order of key.
import { copyBagMath } from '../../../ertp/copyBagMath.js';
import { getPayload, makeTagged } from '../../../jessie-lib/tagged.js';

export default async function main() {
  const x = await makeTagged('copyBag', harden([['a', 1n]]));
  const y = await makeTagged('copyBag', harden([['b', 2n], ['a', 2n]]));
  const sum = await copyBagMath.add(x, y);
  const ok = await copyBagMath.isGTE(sum, y);
  const entries = await getPayload(sum);
  return [entries, ok];
}
