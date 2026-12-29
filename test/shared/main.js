import { Far } from '@endo/far';
import { LIMIT, names, made, greeter, makeCounter, getOf, twice, later } from './kinds.js';
import { double } from './double.js';

export default async function main() {
  const c = makeCounter(1);
  const counts = [c.incr(), c.incr()];
  let error;
  try {
    c.incr();
  } catch (e) {
    error = e.message;
  }
  const box = Far('box', { get: (key) => `the ${key}` });
  return [LIMIT, names, made, greeter.greet(), greeter.greet('Dan'), counts, error,
    getOf(box, 'x'), getOf({ x: 7 }, 'x'), twice((n) => n + 1, 2), await later(box), double(4), makeCounter().incr()];
}
