// ertp/setMath.js compiled and run: disjoint union, an overlap refused.
import { setMath } from '../../../ertp/setMath.js';

export default async function main() {
  const sum = await setMath.add(harden(['a']), harden(['b', 'c']));
  const less = await setMath.subtract(sum, harden(['b']));
  try {
    await setMath.add(harden(['a']), harden(['a']));
    return 'no throw';
  } catch (err) {
    return [sum, less, err];
  }
}
