// A primitive: jessie-lib/passStyle.js is linked as the passStyle.rho beside it.
import { passStyleOf } from '../../../jessie-lib/passStyle.js';

export default async function main() {
  return [passStyleOf(5n), passStyleOf('s'), passStyleOf(harden([1])), passStyleOf(harden({ k: 1 }))];
}
