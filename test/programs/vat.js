// A vat in the style of Oros-AI/value-games' toybox: a mint whose purses and payments are exos.
import { makeHeapZone } from '@agoric/zone/heap.js';
import { M } from '@endo/patterns';
import { E, Far } from '@endo/far';

export const buildRootObject = ({ Far, M, zone }) => {
  const Payment = M.remotable('Payment');
  const ledger = zone.mapStore('payments');
  const makePayment = zone.exoClass('Payment', M.interface('Payment', {}), () => ({}), {});
  const pay = (value) => {
    const payment = makePayment();
    ledger.init(payment, value);
    return payment;
  };
  const makePurse = zone.exoClassKit(
    'Purse',
    {
      purse: M.interface('Purse', {
        getBalance: M.call().returns(M.number()),
        deposit: M.call(Payment).returns(M.number()),
        withdraw: M.call(M.nat()).returns(Payment),
        getDepositFacet: M.call().returns(M.remotable('DepositFacet')),
      }),
      depositFacet: M.interface('DepositFacet', { receive: M.call(Payment).returns(M.number()) }),
    },
    () => ({ balance: 0 }),
    {
      purse: {
        getBalance() { return this.state.balance; },
        deposit(payment) {
          const value = ledger.get(payment);
          ledger.delete(payment);
          this.state.balance += value;
          return value;
        },
        withdraw(value) {
          if (value > this.state.balance) throw Error('insufficient funds');
          this.state.balance -= value;
          return pay(value);
        },
        getDepositFacet() { return this.facets.depositFacet; },
      },
      depositFacet: {
        receive(payment) { return this.facets.purse.deposit(payment); },
      },
    },
  );
  const mint = zone.exo('Mint', undefined, { mintPayment: (value) => pay(value) });
  return Far('root', { getMint: () => mint, makePurse: () => makePurse().purse });
};

const makeCounter = makeHeapZone().exoClass('Counter', undefined, (n = 0) => ({ n }), {
  incr() {
    this.state.n += 1;
    return this.state.n;
  },
});

const attempt = async (f) => {
  try { return await f(); } catch (e) { return e.message; }
};

export default async function main() {
  const zone = makeHeapZone();
  const root = buildRootObject({ Far, M, zone });
  const mint = await E(root).getMint();
  const alice = await E(root).makePurse();
  const bob = await E(root).makePurse();
  const payment = await E(mint).mintPayment(100);

  // of two calls at once that can't both succeed, one does
  const once = async (f) => (await attempt(f)) === 'ok';
  const spend = async () => { await E(alice).deposit(payment); return 'ok'; };
  const [s1, s2] = await Promise.all([once(spend), once(spend)]);
  const take = async () => { await E(alice).withdraw(60); return 'ok'; };
  const [t1, t2] = await Promise.all([once(take), once(take)]);
  const facet = await E(bob).getDepositFacet();
  await E(facet).receive(await E(alice).withdraw(15));

  // each call adds and reads in one step, so no two get the same answer
  const c = makeCounter();
  const [a, b, d, e] = await Promise.all([c.incr(), c.incr(), c.incr(), c.incr()]);

  const store = zone.mapStore('s');
  await store.init('k', 1);
  await store.set('k', 2);
  const view = await store.readOnly();
  const sub = await zone.subZone('x');
  const same = () => zone.makeOnce('c', () => makeCounter(3));
  return {
    oneSpend: s1 !== s2,
    oneTake: t1 !== t2,
    balances: [await E(alice).getBalance(), await E(bob).getBalance()],
    refused: [await attempt(() => E(alice).withdraw(-1)), await attempt(() => E(alice).deposit(3))],
    counts: a + b + d + e,
    store: [await view.get('k'), await store.entries(), await store.values(),
      await attempt(() => store.init('k', 1)), await attempt(() => store.get('z'))],
    zones: [(await zone.mapStore('s')) === store, (await sub.mapStore('s')) === store, (await same()) === (await same())],
  };
}
