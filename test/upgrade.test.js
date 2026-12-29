// @ts-check
// Vats whose code is replaced after they are deployed. With RHOCHECK set, these deploy a vat, call it,
// deploy the next version, and call it again, all on one rholo runtime.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { linkFile, linkLibrary } from '../lib/link.js';

const { RHOCHECK } = process.env;
const at = (/** @type {string[]} */ ...p) => path.join(path.dirname(fileURLToPath(import.meta.url)), ...p);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'js2rho-upgrade-'));
let count = 0;
/** @param {string} text @param {string} ext */
const file = (text, ext) => {
  const f = path.join(tmp, `${++count}${ext}`);
  fs.writeFileSync(f, text);
  return f;
};
const linked = (/** @type {string} */ src, /** @type {Parameters<typeof linkFile>[1]} */ opts = {}) => linkFile(file(src, '.js'), { warn: () => {}, ...opts });
const vat = (/** @type {string} */ src, opts = {}) => linked(src, { vat: 'v', ...opts });
const upgrade = (/** @type {string} */ src, opts = {}) => vat(src, { upgrade: true, ...opts });

/**
 * A program with the body `body` that calls the vat: `root` is what its first deploy answered, and
 * `held` what deploy number `from` did.
 * @param {string} body @param {number} [from] @param {number} [vatAt] the number of that first deploy
 */
const client = (body, from = 0, vatAt = 0) => {
  const rho = linked(`import { E } from '@endo/far'; import root from 'rho:test:root'; import held from 'rho:test:held';
    const attempt = async (f) => { try { return await f(); } catch (e) { return e.message; } };
    export default async function main() { ${body} }`);
  const [first, ...rest] = rho.replace(/(root|held)\(`rho:test:\1`\)(, )?/g, '').trimEnd().split('\n');
  assert.equal(rest.pop(), '}');
  return `${first}\nfor (root <<- @"tap:${vatAt}:deployId"; held <<- @"tap:${from}:deployId") {\n${rest.join('\n')}\n}\n}`;
};

/** What each of these programs, deployed in turn, answers. @param {string[]} programs */
const deploy = (programs) => {
  const out = execFileSync(/** @type {string} */ (RHOCHECK), ['--eval', ...programs.map((p) => file(p, '.rho'))], { encoding: 'utf-8' });
  if (programs.length === 1) return [out.trim().replace(/^deployId: /, '')];
  return out.split(/^== .*\n/m).slice(1).map((x) => x.replace(/^stderr:.*\n/gm, '').trim().replace(/^deployId: /, ''));
};
const onRholo = { skip: !RHOCHECK && 'needs RHOCHECK' };

const counter = (/** @type {number} */ step, more = '') => `export const buildRootObject = ({ Far, zone }) => {
  const makeCounter = zone.exoClass('Counter', undefined, (n = 0) => ({ n }), {
    incr() { this.state.n += ${step}; return this.state.n; },
    ${more}
  });
  const kept = zone.makeOnce('kept', () => makeCounter());
  const only = zone.exo('Only', undefined, { step: () => ${step} });
  return Far('root', { getKept: () => kept, getOnly: () => only, make: (n) => makeCounter(n) });
};`;
const first = client('const kept = await E(root).getKept(); const c = await E(root).make(5); const only = await E(root).getOnly(); return [kept, c, only, await E(kept).incr(), await E(c).incr()];');
const HANDLES = /^\[(?:bundle\+ \{\s+Unforgeable\(0x\w+\) \}, ){3}/;

test('objects keep their identity and state, and get the new code, as often as it is replaced', onRholo, () => {
  const again = client(`const [kept, c, only] = held;
    return [await E(kept).incr(), await E(c).incr(), await E(only).step(), (await E(root).getKept()) === kept, (await E(root).getOnly()) === only];`, 1);
  const out = deploy([vat(counter(1)), first, upgrade(counter(10)), again, upgrade(counter(100, 'twice() { this.self.incr(); return this.self.incr(); },')), again,
    client('const [kept] = held; return [await attempt(() => E(kept).twice()), await attempt(() => E(kept).nope())];', 1)]);
  assert.equal(out[2], out[0], 'the root object stays the same');
  assert.equal(out[1].replace(HANDLES, '['), '[1, 6]');
  assert.equal(out[3], '[11, 16, 10, true, true]');
  assert.equal(out[5], '[111, 116, 100, true, true]');
  assert.equal(out[6], '[311, "no such method, or not with this number of arguments, in Counter"]');
});

test('an upgrade that fails leaves the old code, and a later one works', onRholo, () => {
  const again = client('const [kept, c] = held; return [await E(kept).incr(), await E(c).incr()];', 1);
  const out = deploy([vat(counter(1)), first,
    upgrade(counter(10).replace("return Far('root'", "if (kept) throw Error('no good'); return Far('root'")), again,
    upgrade("export const buildRootObject = ({ Far, zone }) => Far('root', { hi: () => 'hi' });"), again,
    upgrade(counter(10).replace("zone.exoClass('Counter', undefined, (n = 0) => ({ n }), {", "zone.exoClassKit('Counter', undefined, (n = 0) => ({ n }), { a: {").replace("return this.state.n; },\n    \n  });", 'return this.state.n; } } });')), again,
    upgrade(`${counter(10).replace('const kept', "zone.exoClass('Counter', undefined, () => ({}), {}); const kept")}`), again,
    upgrade(counter(10)), again]);
  assert.match(out[2], /"no good"/);
  assert.match(out[4], /does not define Counter/);
  assert.match(out[6], /Counter has other facets than in the last version/);
  assert.match(out[8], /Counter has already been used in this zone/);
  assert.deepEqual([3, 5, 7, 9, 11].map((i) => out[i]), ['[2, 7]', '[3, 8]', '[4, 9]', '[5, 10]', '[15, 20]']);
});

test('buildRootObject may be async, and messages wait for a turn as in any vat', onRholo, () => {
  const src = (/** @type {number} */ n) => counter(n).replace('= ({ Far', '= async ({ Far').replace("return Far('root'", "await null; return Far('root'");
  const out = deploy([vat(src(1)), first, upgrade(src(10)),
    client('const [kept] = held; const [a, b, c] = await Promise.all([E(kept).incr(), E(kept).incr(), E(kept).incr()]); return a + b + c;', 1)]);
  assert.equal(out[3], '63');
});

const bank = (first_ = 0) => client(`const issuer = await E(root).getIssuer(); const purse = await E(issuer).makeEmptyPurse();
  await E(purse).deposit(await E(root).pay(90)); const pmt = await E(root).pay(5); const big = await E(root).pay(50); return [issuer, purse, pmt, big];`, first_, first_);
const bankAgain = (first_ = 0) => client(`const [issuer, purse, pmt, big] = held; const facet = await E(purse).getDepositFacet(); await E(facet).receive(pmt);
  const refused = await attempt(() => E(purse).deposit(big));
  return [await E(root).version(), (await E(purse).getCurrentAmount()).value, refused, await E(issuer).isLive(pmt), await E(issuer).isLive(big),
    (await E(root).getIssuer()) === issuer, await attempt(() => E(purse).deposit(pmt))];`, first_ + 1, first_);
const BANK = '[2, 95, "more than a purse may hold", false, true, true, "not a live payment of Bucks: used up, or not this issuer\'s"]';

test('an ERTP issuer kit is upgraded: purses and payments from before are good, under the new rules', onRholo, () => {
  const out = deploy([linkFile(at('upgrade', 'bank.js'), { vat: 'bank' }), bank(), linkFile(at('upgrade', 'bank-v2.js'), { vat: 'bank', upgrade: true }), bankAgain()]);
  assert.equal(out[3], BANK);
});

test('the same, with ERTP from a shared library', onRholo, () => {
  const files = ['issuerKit', 'natMath'].map((x) => `@rhovision-org/js2rho/ertp/${x}.js`);
  const library = linkLibrary(files, { upgradable: true });
  const uri = deploy([library])[0].replace(/`/g, '');
  const use = [{ uri, files }];
  const v1 = linkFile(at('upgrade', 'bank.js'), { vat: 'bank', use });
  const v2 = linkFile(at('upgrade', 'bank-v2.js'), { vat: 'bank', upgrade: true, use });
  assert.ok(v1.length < 60000 && v2.length < 60000);
  const out = deploy([library, v1, bank(1), v2, bankAgain(1)]);
  assert.equal(out[4], BANK);
});

test('new code from another version of js2rho is refused, and the vat goes on', onRholo, () => {
  const out = deploy([vat(counter(1)), first, upgrade(counter(10)).replace(/digest == "\w+"/, 'digest == "other"'),
    client('const [kept] = held; return await E(kept).incr();', 1), upgrade(counter(10)), client('const [kept] = held; return await E(kept).incr();', 1)]);
  assert.match(out[2], /another version of js2rho/);
  assert.deepEqual([out[3], out[5]], ['2', '12']);
});

test('what a vat that can be upgraded must be', () => {
  assert.throws(() => vat('export default async function main() { return 1; }'), /exports buildRootObject/);
  assert.throws(() => linked(counter(1), { upgrade: true }), /needs the name of the vat/);
});

test('a program that is not such a vat has none of this', () => {
  assert.doesNotMatch(linked(counter(1)), /incarnation|deployerId/);
});
