// What a copyBag value is in Rholang: jessie-lib/tagged.rho's marked tuple, which passStyleOf
// calls tagged; its tag and payload come back out.
import { getPayload, getTag, makeTagged } from '../../../jessie-lib/tagged.js';
import { passStyleOf } from '../../../jessie-lib/passStyle.js';

export default async function main() {
  const bag = await makeTagged('copyBag', harden([['b', 2n], ['a', 1n]]));
  const style = await passStyleOf(bag);
  const tag = await getTag(bag);
  const payload = await getPayload(bag);
  return [style, tag, payload];
}
