// ertp/natMath.js and endo/nat.js, compiled and linked; passStyleOf is the primitive.
import { natMath } from '../../../ertp/natMath.js';

export default async function main() {
  const sum = await natMath.add(2n, 3n);
  const kind = await natMath.getAssetKind();
  const ok = await natMath.coerce(5n);
  try {
    await natMath.coerce(-1n);
    return 'no throw';
  } catch (err) {
    return [sum, kind, ok, err];
  }
}
