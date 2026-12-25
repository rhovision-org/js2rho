// Calls the compiler once got wrong: `&&` ran its right side regardless, a two-argument `add`
// went to Rholang's one-argument Set.add, an object of only shorthand functions was a map, a
// shorthand method took only its full arity, and `{}` was a fresh name, not a record; an
// identity alone is `Far('x', {})`.
import { Far } from '@endo/far';

const { freeze } = Object;

const boom = () => {
  throw Error('boom');
};
const guarded = (x) => x !== undefined && boom();
const either = (x) => x === undefined || boom();

const math = freeze({ add: (a, b) => a + b });

const greet = (name, greeting = 'hello') => `${greeting} ${name}`;
const greeter = freeze({ greet });

export default async function main() {
  const a = await guarded(undefined);
  const b = await either(undefined);
  const c = await math.add(2, 3);
  const d = await greeter.greet('rho');
  const e = await greeter.greet('rho', 'bye');
  const f = freeze({});
  const g = {};
  const h = Far('h', {});
  return [a, b, c, d, e, f, g, h !== Far('h2', {})];
}
