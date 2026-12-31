// Exports of every kind, for programs that share this module's code.
import { E, Far } from '@endo/far';
import { M } from '@endo/patterns';
import { makeHeapZone } from '@agoric/zone/heap.js';
import { double } from './double.js';

const { freeze } = Object;
const zone = makeHeapZone();

export const LIMIT = 3;
export const names = freeze(['a', 'b']);
export let made = 0;

export const greeter = Far('greeter', { greet: (who = 'you') => `hello, ${who}` });

export const makeCounter = zone.exoClass('Counter', M.interface('Counter', { incr: M.call().returns(M.number()) }),
  (start = 0) => ({ n: start }), {
    incr() {
      if (this.state.n >= LIMIT) throw RangeError(`over ${LIMIT}`);
      this.state.n += 1;
      made += 1;
      return this.state.n;
    },
  });

// `x` can be a program's own object, which this module was compiled without knowing of
export const getOf = (x, key) => x.get(key);
export const twice = (f, x) => double(f(x));
export const later = async (x) => {
  const v = await E(x).get('k');
  return [v, ...names.map((n) => n)];
};
