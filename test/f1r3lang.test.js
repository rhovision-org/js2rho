// @ts-check
// f1r3lang programs in test/f1r3lang/*.rho must translate; with RHOCHECK set they also run on a
// fresh rholo runtime, and what they print must equal NAME.out, in any order. The comments at the
// top of a program name the theories and options it needs.
//
// UPDATE_GOLDEN=1 RHOCHECK=... npm test   rewrites the .out files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { compileF1r3lang, describeError } from '../lib/f1r3lang/index.js';
import { parseTheory, parseTerm } from '../lib/f1r3lang/theory.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'f1r3lang');
const read = (/** @type {string} */ f) => fs.readFileSync(path.join(dir, f), 'utf-8');
const { RHOCHECK, UPDATE_GOLDEN } = process.env;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'f1r3lang-'));

/** @param {string} rho */
const run = (rho) => {
  const file = path.join(tmp, 'program.rho');
  fs.writeFileSync(file, rho);
  const out = execFileSync(/** @type {string} */ (RHOCHECK), ['--eval', file], { encoding: 'utf-8' });
  return `${out.trim().split('\n').sort().join('\n')}\n`;
};

for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.rho')).sort()) {
  test(`f1r3lang ${file}`, () => {
    const source = read(file);
    const theories = /^\/\/ theories: (.*)$/m.exec(source)?.[1].split(' ') ?? [];
    const rho = compileF1r3lang(source, {
      theories: theories.map(read),
      dropSeals: /^\/\/ options: .*--drop-seals/m.test(source),
    });
    if (!RHOCHECK) return;
    const actual = run(rho);
    const out = path.join(dir, file.replace(/\.rho$/, '.out'));
    if (UPDATE_GOLDEN) fs.writeFileSync(out, actual);
    else assert.equal(actual, fs.readFileSync(out, 'utf-8'));
  });
}

test('a program with no guard and no term is left as it is', () => {
  const rho = compileF1r3lang('new x in { x!(1, "a") | for (@a, @b <- x) { x!(a) } }');
  assert.doesNotMatch(rho, /f1r3_/);
});

test('an equality in a guard becomes a pattern, on any channel', () => {
  const rho = compileF1r3lang('for (@x, @y <- @"price" where x == 3) { Nil }');
  assert.match(rho, /for \(@\{x \/\\ 3\}, @y <- @"price"\)/);
});

const theories = ['fn.theory', 'parcel.theory', 'signal.theory'].map(read);
/** @type {[string, string, RegExp][]} */
const refused = [
  ['a guard on a public name', 'for (@x <- @"p" where x > 1) { Nil }', /^:1:\d+: .*--closed/],
  ['a guard on a channel given away', 'new c, out(`rho:io:stdout`) in { out!(*c) | for (@x <- c where x > 1) { Nil } }', /rho:io:stdout/],
  ['a guard on a channel in a bundle', 'new c, d in { d!(bundle+{*c}) | for (@x <- c where x > 1) { Nil } }', /bundle/],
  ['a method in a guard', 'new c in { for (@x <- c where x.length() == 1) { Nil } }', /never holds/],
  ['mixed arrows', 'new c, d in { for (@x <- c & @y <= d) { Nil } }', /same arrow/],
  ['a cost membrane', 'new c in { {% c!(1) %}[c] }', /--drop-seals/],
  ['a sized number', 'new c in { c!(3i32) }', /only Int and BigInt/],
  ['a PathMap', 'new c in { c!({| 1 |}) }', /PathMaps/],
  ['a name out of scope', 'new c in { c!(y) }', /^:1:15: y is not bound/],
  ['an unknown theory', 'new s : Nope in { Nil }', /theory Nope is not given/],
  ['rule 1: a term on an untyped channel', 'new c in { c!([Fn:Term`(fn x. x)`]) }', /rules 1 and 4/],
  ['rule 2: plain data on a typed channel', 'new s : Fn in { s!(1) }', /rule 2/],
  ['rule 3: a bare variable on a typed channel', 'new s : Fn in { for (@x <- s) { Nil } }', /rule 3/],
  ['rule 5: a typed channel that is sent', 'new s : Fn, c in { c!(*s) }', /rule 5/],
  ['rule 7: a hole that is not a name', 'new s : Fn in { s!(Fn:Term`${1 + 1}`) }', /rule 7/],
  ['a term that does not parse', 'new s : Parcel in { s!(Parcel:Item`pack(ring,plain)`) }', /does not read as Parcel:Item/],
  ['a free variable in a term', 'new s : Fn in { s!(Fn:Term`(fn x. y)`) }', /does not read as Fn:Term/],
  ['a hole under a binder', 'new s : Fn in { for (@Fn:Term`(fn x. ${b})` <- s) { Nil } }', /under a binder/],
  ['a default case on a term', 'new s : Fn in { for (@Fn:Term`${x}` <- s) { match x { _ => Nil } } }', /term pattern/],
  ['a condition where a binder can be', 'new s : Fn in { for (@Fn:Term`${x}` <- s where x matches (<||> true)) { Nil } }', /TD-06/],
  ['a mixed guard', 'new s : Parcel in { for (@Parcel:Item`${x}` <- s where x matches Parcel:Item`pack(plain,${_})` and 1 == 1) { Nil } }', /mixed guard/],
  ['installing a theory', 'new i(`rho:f1r3lang:theory:install`) in { Nil }', /not installed on rholo/],
];
for (const [what, source, message] of refused) {
  test(`refused: ${what}`, () => {
    assert.throws(() => compileF1r3lang(source, { theories }), (err) => {
      assert.match(describeError(source, err), message);
      return true;
    });
  });
}

test('a condition is refused when a rewrite repeats a variable on its left', () => {
  const twice = read('signal.theory').replace('(Eval (And P Q) K)', '(Eval (And P P) K)');
  assert.notEqual(twice, read('signal.theory'));
  assert.throws(() => compileF1r3lang(read('conditions.rho'), { theories: [twice, read('parcel.theory')] }), /P occurs twice on the left/);
});

test('with closed, a public name is the program\'s own', () => {
  const rho = compileF1r3lang('new stdout(`rho:io:stdout`) in { @"p"!(3) | @"p"!(1) | for (@x <- @"p" where x > 1) { stdout!(x) } }', { closed: true });
  if (RHOCHECK) assert.equal(run(rho), 'stdout: 3\n');
});

test('binding powers decide how a term groups', () => {
  const signal = parseTheory(read('signal.theory'));
  const show = (/** @type {any} */ t) => (t.lit ?? (t.args.length ? `(${[t.c, ...t.args.map(show)].join(' ')})` : t.c));
  assert.equal(show(parseTerm(signal, 'Sig', [{ text: 'lo+hi+"a"*hi~' }])), '(Or (Or Low High) (And (Wire "a") (Not High)))');
});

test('a hole that two sorts fit needs its sort', () => {
  const th = parseTheory(`Theory Overloaded() { Types { Box; Left; Right; } Exports { Box; } Terms {
    LeftOne . |- "l" : Left; RightOne . |- "r" : Right;
    BoxLeft . x:Left |- "box" "(" x ")" : Box; BoxRight . x:Right |- "box" "(" x ")" : Box; } }`);
  const parts = (/** @type {string | undefined} */ sort) => [{ text: 'box(' }, { hole: 'x', sort }, { text: ')' }];
  assert.throws(() => parseTerm(th, 'Box', parts(undefined)), /may be a Left or a Right/);
  assert.equal(parseTerm(th, 'Box', parts('Right')).c, 'BoxRight');
});
