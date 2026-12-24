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
for (const [what, src, message] of refused) {
  test(`refuses ${what}`, () => assert.throws(() => compileModule(src), message));
}

test('a method that only reads its state peeks; one that writes takes and puts back', () => {
  const rho = compileModule(exo('get() { return this.state.n; }, set(x) { this.state.n = x; }'));
  assert.match(rho, /@"get", ret_\d+\) = \{\s+for \(@st_\d+ <<- state_\d+\)/);
  assert.match(rho, /@"set", @x, ret_\d+\) = \{\s+for \(@st_\d+ <- state_\d+\)/);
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
