// Interface guards: a call that doesn't fit is refused before the method runs.
import { M } from '@endo/patterns';
import { makeExo } from '@endo/exo';

const attempt = async (f) => {
  try { return await f(); } catch (e) { return e.message; }
};

const Rec = harden({ brand: M.string(), value: M.nat() });
const ShapeI = M.interface('Shapes', {
  list: M.call(M.arrayOf(M.nat())).returns(M.number()),
  rec: M.call(Rec).optional(M.or(M.string(), M.boolean())).returns(M.any()),
  split: M.call(M.splitRecord({ a: M.number() }, { b: M.string() })).returns(),
  map: M.callWhen(M.await(M.recordOf(M.string(), M.number()))).returns(M.arrayOf(M.string())),
  lit: M.call(M.or('yes', M.gte(5))).returns('fine'),
});

export default async function main() {
  const shapes = makeExo('Shapes', ShapeI, {
    list(xs) { return xs.length; },
    rec(r, extra) { return [r.value, extra]; },
    split() {},
    map(m) { return m.a > 0 ? ['a'] : [1]; },
    lit(x) { return x === 'yes' ? 'fine' : 'bad'; },
  });
  const good = { brand: 'x', value: 3 };
  return {
    list: [await shapes.list([1, 2]), await shapes.list([]), await attempt(() => shapes.list([1, -2])),
      await attempt(() => shapes.list(1))],
    rec: [await shapes.rec(good), await shapes.rec(good, true), await attempt(() => shapes.rec(good, 4)),
      await attempt(() => shapes.rec({ brand: 'x' })), await attempt(() => shapes.rec({ brand: 'x', value: 3, more: 1 })),
      await attempt(() => shapes.rec(3))],
    split: [await shapes.split({ a: 1, c: 2 }), await shapes.split({ a: 1, b: 's' }),
      await attempt(() => shapes.split({ a: 1, b: 2 }))],
    map: [await shapes.map({ a: 1 }), await attempt(() => shapes.map({ a: 0 })), await attempt(() => shapes.map({ a: 'x' }))],
    lit: [await shapes.lit('yes'), await attempt(() => shapes.lit(6)), await attempt(() => shapes.lit('no'))],
  };
}
