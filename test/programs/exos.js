// this.state, this.self and this.facets. The same program under Node with @endo/exo answers the same.
import { makeHeapZone } from '@agoric/zone/heap.js';
import { M } from '@endo/patterns';
import { defineExoClass } from '@endo/exo';

const attempt = async (f) => {
  try { return await f(); } catch (e) { return e.message; }
};

const makeBox = defineExoClass('Box', undefined, (a, b = 7) => {
  if (a < 0) throw RangeError('negative');
  const sum = a + b;
  return { a, b, sum, log: [], next: undefined };
}, {
  all() {
    const { a, b, sum, log, next } = this.state;
    return [a, b, sum, log, next];
  },
  branch(x) {
    const { state, self } = this;
    if (x > 0) {
      state.a += x;
      if (x > 10) {
        state.log = [...state.log, 'big'];
      } else {
        self.note('small');
      }
      state.b += 1;
    } else if (x === 0) {
      return 'zero';
    } else {
      state.a = 0;
      throw Error(`bad ${x}`);
    }
    state.sum = state.a + state.b;
    return state.sum > 100 ? 'much' : 'little';
  },
  note(s) {
    this.state.log = [...this.state.log, s];
  },
  guarded(x) {
    let seen = this.state.a;
    try {
      this.state.a = 1;
      if (x) throw Error('oops');
      seen = 'no throw';
    } catch (e) {
      seen = `${e.message} ${this.state.a}`;
    }
    this.state.b = 0;
    return seen;
  },
  viaArrow(n) {
    let total = 1;
    const add = (k) => {
      this.state.a += k;
      total = total + this.state.a;
      return total;
    };
    add(n);
    add(n);
    return total;
  },
  link(o) { this.state.next = o; },
  both(k) { return this.state.next !== undefined && this.self.poke(k) > 0; },
  poke(k) { this.state.a -= k; return this.state.a; },
  me() { return this.self; },
});

const prepareCounterKit = (z, { M: _M }) =>
  z.exoClassKit('CK', undefined, () => ({ n: 0 }), {
    up: { bump() { const { state, facets } = this; state.n++; return facets.down.read(); } },
    down: { read() { const { state: { n } } = this; return n; }, drop() { this.state.n--; return this.facets; } },
  });

export default async function main() {
  const box = makeBox(1);
  const branches = [await box.branch(5), await box.branch(50), await box.branch(60), await box.branch(0),
    await attempt(() => box.branch(-1))];
  const caught = [await box.guarded(true), await box.guarded(false)];
  const arrow = [await box.viaArrow(10), await box.all()];
  const before = await box.both(1);
  await box.link(box);
  const both = [before, await box.both(1), (await box.me()) === box];
  const refused = await attempt(() => makeBox(-1, 2));
  const { up, down } = prepareCounterKit(makeHeapZone(), { M })();
  await up.bump();
  const kit = [await up.bump(), await down.read(), (await down.drop()).up === up, await down.read()];
  return { branches, caught, arrow, both, refused, kit };
}
