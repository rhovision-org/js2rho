// What a copyBag value is in Rholang: endo/tagged.js, compiled and linked as is.
import { makeTagged } from '../../../endo/tagged.js';

export default async function main() {
  return makeTagged('copyBag', [['b', 2n], ['a', 1n]]);
}
