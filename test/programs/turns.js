// One turn at a time, as in JavaScript: only `await` and the end of a message let others in.
// The same program under Node with @endo/exo answers the same.
import { makeHeapZone } from '@agoric/zone/heap.js';
import { E, Far } from '@endo/far';

const zone = makeHeapZone();
const attempt = async (f) => {
  try { return await f(); } catch (e) { return e.message; }
};

const fees = Far('fees', { fee: (n) => (n > 10 ? 1 : 0) });
const makeAccount = zone.exoClass('Account', undefined, (balance) => ({ balance, count: 0 }), {
  // calls to other objects, between looking at the balance and changing it
  withdraw(n) {
    const total = n + fees.fee(n);
    const before = this.self.getBalance();
    if (total > before) throw Error('insufficient funds');
    const count = this.state.count + fees.fee(100);
    this.self.setBalance(before - total);
    this.state.count = count;
    return n;
  },
  getBalance() { return this.state.balance; },
  setBalance(n) { this.state.balance = n; },
  getCount() { return this.state.count; },
  // the other object calls back while this method waits
  async visit(host) {
    this.state.count += 1;
    const seen = await E(host).welcome(this.self);
    this.state.count += 1;
    return [seen, this.state.count];
  },
  // answers with a promise, in a method that isn't async
  passOn(host) {
    this.state.balance = 0;
    return E(host).welcome(this.self);
  },
});
const host = Far('host', {
  async welcome(guest) {
    const count = await E(guest).getCount();
    return count * 10;
  },
});

const order = async () => {
  let log = [];
  const note = (x) => { log = [...log, x]; };
  const work = async (x) => {
    note(`start ${x}`);
    await null;
    note(`end ${x}`);
    return x;
  };
  const p = work('a');
  note('caller goes on');
  const got = await p;
  note(`got ${got}`);
  return log;
};

const failing = async (when, late) => {
  let at = 'none';
  try {
    if (when === 'before') throw Error('before the await');
    if (late) {
      await null;
      at = 'later';
    }
    if (when === 'after') throw Error('after the await');
    at = `${at}, no throw`;
  } catch (e) {
    at = `${at}, ${e.message}`;
  }
  return at;
};

const addWhile = async () => {
  let n = 1;
  const slow = async () => { n = 100; await null; return 5; };
  n += await slow(); // reads n first
  return n;
};

export default async function main() {
  const acct = makeAccount(100);
  const take = () => E(acct).withdraw(30);
  const taken = await Promise.all([attempt(take), attempt(take), attempt(take), attempt(take)]);
  const [a, b, c, d] = taken;
  const refused = [a, b, c, d].length - (await acct.getCount());
  const left = await E(acct).getBalance();
  const visitor = makeAccount(7);
  const p = E(visitor).visit(host);
  const visit = await p;
  return {
    left,
    refused,
    visit,
    passedOn: [await E(visitor).passOn(host), await visitor.getBalance()],
    order: await order(),
    failing: await Promise.all([failing('before', true), failing('after', true), failing('after', false), failing('no', true)]),
    addWhile: await addWhile(),
  };
}
