// A call without `E` to anything that is not this vat's own throws, and the vat goes on.
import { E, Far } from '@endo/far';
import { makeHeapZone } from '@agoric/zone/heap.js';
import RevAddress from 'rho:rev:address';

const ping = (o) => o.ping();
const run = (f) => f();
const attempt = (f) => {
  try { return f(); } catch (e) { return e; }
};

export default async function main() {
  let started = 0;
  const store = makeHeapZone().mapStore('guests');
  const mine = Far('mine', { ping: () => 'pong' });
  const other = Far('other', { hello: () => 'hi' });
  const v = Far('v', {
    kick: (x) => { started += 1; return ping(x); },
    call: (x) => { started += 1; return run(x); },
    keep: (x) => { store.init('guest', x); return store.get('guest').ping(); },
    peek: () => started,
  });
  // nobody waits for this one, and still the vat goes on
  E(v).kick(RevAddress);
  const tryIt = async (f) => {
    try { return await f(); } catch (e) { return e.name; }
  };
  return {
    kick: await tryIt(() => E(v).kick(RevAddress)),
    call: await tryIt(() => E(v).call(RevAddress)),
    keep: await tryIt(() => E(v).keep(RevAddress)),
    noSuchMethod: await tryIt(() => E(v).kick(other)),
    data: await tryIt(() => E(v).kick(3)),
    ours: await tryIt(() => E(v).kick(mine)),
    once: attempt(() => makeHeapZone().makeOnce('k', RevAddress)).name,
    message: attempt(() => ping(other)).message,
    started: await E(v).peek(),
  };
}
