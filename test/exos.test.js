// @ts-check
// What js2rho refuses about exos, rather than compile to something weaker. test/programs has
// the programs that run.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { compileModule } from '../lib/js2rho.js';

const head = `
import { makeHeapZone } from '@agoric/zone/heap.js';
import { M } from '@endo/patterns';
const zone = makeHeapZone();
`;
/** @param {string} methods @param {string} [guard] @param {string} [init] */
const exo = (methods, guard = 'undefined', init = '() => ({ n: 0 })') =>
  `${head}const make = zone.exoClass('X', ${guard}, ${init}, {${methods}});`;

/** @type {Array<[string, string, RegExp]>} */
const refused = [
  ['a state field init did not make', exo('m() { this.state.typo = 1; }'), /state has no field typo/],
  ['the state itself as a value', exo('m() { return this.state; }'), /this\.state as a value/],
  ['this as a value', exo('m() { return this; }'), /`this` as a value/],
  ['this in a function inside a method', exo('m() { return function () { return this.state.n; }; }'), /outside an exo method/],
  ['this.facets outside a kit', exo('m() { return this.facets.a; }'), /outside a kit/],
  ['a method the interface leaves out', exo('m() {}', `M.interface('X', {})`), /no guard for the method m/],
  ['a guard for no method', exo('', `M.interface('X', { m: M.call() })`), /method m, which is not defined/],
  ['a pattern it cannot test', exo('m(x) {}', `M.interface('X', { m: M.call(M.setOf(M.any())) })`), /M\.setOf/],
  ['a guard from elsewhere', exo('m() {}', `(1 ? M : M)`), /not M\.interface/],
  ['a zone that is not defined', `const make = nowhere.exoClass('X', undefined, () => ({}), {});`, /unknown identifier nowhere/],
];
/** @param {string} body */
const main = (body) => `import { E, Far } from '@endo/far'; import lookup from 'rho:registry:lookup';
  export default async function main() { ${body} }`;
refused.push(
  ['a method that one of our objects does not have', main(`const f = Far('f', { m() { return 1; } }); return f.n();`), /calling f\.n with 0 arguments/],
  ['a call with too few arguments', main(`const f = (a, b) => a; return f(1);`), /calling f with 1 arguments/],
  ['an array method it does not know', `const xs = []; xs.push(1);`, /the method push on an array/],
);
for (const [what, src, message] of refused) {
  test(`refuses ${what}`, () => assert.throws(() => compileModule(src), message));
}

/** Calls to values that may be another vat's, or may be our own: which, only running it tells. */
const warned = [
  ['calling an argument of an exo method', exo('m(x) { x.go(); }')],
  ['calling part of an argument', exo('m({ a }) { a.go(); }')],
  ['calling an argument kept in the state', exo('go() { this.state.n.go(); }, set(x) { this.state.n = x; }')],
  ['calling an argument of a Far method', main(`const f = Far('f', { m(cb) { return cb(); } }); return f;`)],
  ['calling the answer to a message', main(`const x = await E(lookup)('rho:x'); return x.m();`)],
  ['calling the answer directly', main(`return (await lookup('rho:x')).m();`)],
];
for (const [what, src] of warned) {
  test(`warns of ${what} without E`, () => {
    /** @type {string[]} */
    const warnings = [];
    compileModule(src, { warn: (m) => warnings.push(m) });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^\d+:\d+: calling .* without E: if it comes from another vat/);
  });
}

test('a method that only reads its state peeks; one that writes takes and puts back', () => {
  const rho = compileModule(exo('get() { return this.state.n; }, set(x) { this.state.n = x; }'));
  assert.match(rho, /@"get", ret_\d+\) = \{\s+for \(@st_\d+ <<- state_\d+\)/);
  assert.match(rho, /@"set", @x, ret_\d+\) = \{\s+for \(@st_\d+ <- state_\d+\)/);
});

test('E, data methods and calls on our own objects are fine', () => {
  compileModule(exo('m(x) { E(x).go(); const y = [1]; return x.length + y.length; }').replace('import { M }', "import { E } from '@endo/far'; import { M }"));
  compileModule(`${head}import { E } from '@endo/far';
    const ledger = zone.mapStore('ledger');
    const make = zone.exoClass('X', undefined, () => ({ n: 0 }), { m(x) { return ledger.get(x) + this.self.k(); }, k() { return 1; } });`);
});

test('only a program with calls to unknown values keeps a map of its own objects', () => {
  assert.doesNotMatch(compileModule(main(`const f = Far('f', { m() { return 1; } }); return f.m();`)), /js2rho_ours/);
  assert.match(compileModule(main(`const go = (o) => o.m(); return go(Far('f', { m() { return 1; } }));`)), /js2rho_ours/);
});

test('needs await for a promise', () => {
  assert.throws(() => compileModule(`import { E } from '@endo/far'; import x from 'rho:x'; E(x).m().then((y) => y);`), /use await/);
});

test('a program without functions or await needs no turns', () => {
  assert.doesNotMatch(compileModule(`console.log('hi');`), /js2rho_turn/);
});

test('a module with only buildRootObject deploys its root', () => {
  const rho = compileModule(`export const buildRootObject = ({ Far, zone }) => {
    const x = zone.exo('X', undefined, { hi: () => 'hi' });
    return Far('root', { getX: () => x });
  };`);
  assert.match(rho, /\*buildRootObject\]\}!\(/);
  assert.match(rho, /bundle\+\{v_\d+\}, \*deployId/);
});
