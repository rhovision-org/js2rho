// Our own objects, back from a message or passed as an argument: a call without E works, as in
// JavaScript. js2rho warns, since these could have been another vat's.
import { E, Far } from '@endo/far';

export default async function main() {
  const makeCounter = () => {
    let n = 0;
    return Far('counter', { incr() { n += 1; return n; } });
  };
  const root = Far('root', {
    getCounter: () => makeCounter(),
    twice(counter) { counter.incr(); return counter.incr(); },
    call: (f) => f(20),
  });
  const c = await E(root).getCounter();
  const first = c.incr();
  const third = await E(root).twice(c);
  let error;
  try {
    c.decr();
  } catch (e) {
    error = e.name;
  }
  return [first, third, await E(root).call((x) => x + 1), error];
}
