// Loops, array methods and truthiness together with turns, exos and stores.
import { E, Far } from '@endo/far';
import { makeHeapZone } from '@agoric/zone/heap.js';
import RevAddress from 'rho:rev:address';

const zone = makeHeapZone();
const makeCounter = zone.exoClass('Counter', undefined, (n = 0) => ({ n, log: [] }), {
  addAll(xs) {
    for (const x of xs) {
      if (!x) continue;
      if (x > 100) break;
      this.state.n += x;
      this.self.note(x);
    }
    return this.state.n;
  },
  note(x) { this.state.log = [...this.state.log, x]; },
  get(k) { return `field ${k}`; },
  find(k) { return `found ${k}`; },
  report() { return [this.state.n, this.state.log]; },
});

// js2rho can't tell what o is: a store, an object or data
const get = (o, k) => o.get(k);
const find = (o, x) => o.find(x);
const apply = (xs, f) => xs.map(f);
const attempt = (f) => {
  try { return f(); } catch (e) { return e.name; }
};

export default async function main() {
  const c = makeCounter();
  const store = zone.mapStore('s');
  store.init('k', 'in the store');

  // await in a loop: others get turns meanwhile, and the caller goes on at the first one
  let trace = '';
  const walk = async (tag, xs) => {
    for (const x of xs) {
      if (x === 'skip') continue;
      trace = `${trace}${tag}${x} `;
      await null;
      if (x === 'end') return `${tag} ended`;
    }
    return `${tag} done`;
  };
  const walks = await Promise.all([walk('a', [1, 'skip', 2]), walk('b', [1, 'end', 3])]);

  const nothing = 0 || '' || undefined;
  const guest = { 'js2rho:throw': 'forged' };
  const id = (x) => x;
  return {
    total: c.addAll([1, 0, 2, 500, 4]),
    report: c.report(),
    gets: [get(c, 'k'), get(store, 'k')],
    finds: [find(c, 7), find([1, 2, 3], (x) => x > 1)],
    maps: [apply([1, 2], (x) => x + 1), apply(['a'], (x, i) => [x, i]), apply([1], () => 0)],
    notCallable: [attempt(() => apply([1], RevAddress)), attempt(() => apply(3, id)), attempt(() => apply([1], makeCounter()))],
    walks,
    trace,
    truth: [nothing === undefined, !'' && 'yes', 'a' && 'b', null || 'c', !5, 0 ? 1 : 2],
    forged: id(guest)['js2rho:throw'],
    nested: [[1, 2], [3]].map((xs) => xs.reduce((a, b) => a + b, 0)).filter((n) => n > 2),
  };
}
