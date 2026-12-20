# The JavaScript subset js2rho translates

js2rho takes object-capability JavaScript in the style of [Jessie](https://github.com/endojs/Jessie)
and emits Rholang for the [rholo](https://github.com/rhovision-org/rholo) node. The translation is
continuation-passing, after section 3 of [Policies as Types](https://arxiv.org/abs/1307.7766).
Anything outside this subset is a compile error that names the line and the construct.

## Values and variables

| JavaScript | Rholang |
|---|---|
| `42`, `"s"`, `true`, `null` / `undefined` | `42`, `"s"`, `true`, `Nil` |
| `[a, b]`, `[a, ...xs]` | list `[a, b]`, concatenation `[a] ++ xs` |
| `{ k: v }` (no methods) | map `{"k": v}` |
| `{}`, `harden({})` | an empty map: a record, as `passStyleOf` has it |
| `Far('x', {})` | a fresh unforgeable name (`new u`): an identity with no methods |
| `` `x is ${x}` `` | `"x is ${0}" %% {"0": x}` |
| `a + b`, `-`, `*`, `/`, `%`, `<` … | the same operator; `+` with a string literal is `++` |
| `===` / `!==`, `&&` / `\|\|`, `!` | `==` / `!=`, `and` / `or`, `not` |
| `o.k`, `o["k"]`, `xs[0]`, `xs.length` | `o.get("k")`, `xs.nth(0)`, `xs.length()` |
| `const x = e` | `x` is a process variable bound to the value |
| `let x = e`, later assigned | a **cell**: a channel holding one value |
| `const [a, b, ...r] = e`, `const { _0: a, _1: b } = e` | `match e { [a, b ...r] => … }` (a shorter list throws; extra elements are ignored), tuple `(a, b)` |
| `([k, n]) => …`, `({ a, b }) => …` | the same patterns, matched against the argument |
| `(a, b = d) => …` | one contract per number of arguments; the shorter ones fill in defaults, each seeing the parameters before it, and forward |
| `const { k } = e` | `k` bound to `e.get("k")` |

A cell is read with a peek (`for (@v <<- cell)`). An assignment whose right-hand side needs no
call is done as **one cell, consumed and restored** (`for (@old <- cell) { cell!(new) | … }`), so
no other writer can interleave. Otherwise the value is computed first and then swapped in.

## Functions and objects

| JavaScript | Rholang |
|---|---|
| `const f = (a, b) => …`, `function f(a, b) {…}` | `contract f(@a, @b, ret) = { … ret!(result) }` |
| `f(1, 2)`, `await f(1, 2)` | `new r in { f!(1, 2, *r) \| for (@v <- r) { … } }` |
| `harden({ m(a) {…} })`, `Far('x', {…})` | a name with `contract o(@"m", @a, ret) = {…}` per method |
| `o.m(a)`, `await E(o).m(a)` | `o!("m", a, *r)`, then wait on `r` |
| `E(o).m(a);` as a statement, not awaited | `o!("m", a)`: send, don't wait (Rholang style) |
| `await Promise.all([f(), g()])` | start both, then `for (@a <- r1; @b <- r2)` |
| `xs.contains(x)`, `m.union(n)` … (not awaited) | Rholang's own method on the data value |
| `xs.map(f)`, `forEach`, `filter`, `every`, `some`, `find`, `findIndex`, `reduce(f, init)`, `sort(f)`, `includes(x)`, `indexOf(x)` | a call on the array prelude (`lib/arrays.js`), linked in when used: callbacks run one at a time, a throw ends the call, a callback's answer counts as true only if it is `true`, and `sort` answers a new list |
| `new Map()`, `new WeakMap()` | a cell holding a Rholang map; `get`, `set`, `has`, `delete` |
| `import x from 'rho:registry:lookup'` | `new x(`rho:registry:lookup`)` |
| `import { f } from './m.js'`, `export const f = …`, `export { g as f }` | one program: each module once, each export a channel at the top holding the value, which importers peek at (see below) |
| `export default async function main() {…}` | the program; what it returns is sent to `rho:rchain:deployId` |

Functions and objects declared in a block are created up front, so they can call each other in
any order. Closures work the way they do in JavaScript: a method that assigns a variable of the
function that made it updates that function's cell.

`async` makes no difference: every call waits for its answer unless it is a not-awaited `E()` send.
`harden`, `Far`, `E`, `Nat` and `tuple` come from `@endo/*`, `@agoric/*` or `@rhovision-org/js2rho`.
`Nat(x)` checks that `x` is a natural number.

## Modules

`compileProgram(entry, readModule)`, which the `js2rho` command uses, links the entry module
and every module it reaches by relative imports into one Rholang program:

- each module is compiled once, however many modules import it, as ES modules are singletons;
- each export is a channel declared by the `new` at the top. Once its declaration has run, the
  exporting module sends the value there;
- an importing module peeks at all of its imports at once, then runs its body. Several importers
  of one export all wake only under rholo's corrected join cleanup (rholo#765,
  `JoinCleanupMode::PreserveWaiting`); under the legacy rule, still rholo's default, only one does;
- only named imports and exports; an import cycle is an error, since each module of one would
  wait on the next. Only the entry module may `export default` a main function.

A module with Rholang of its own is a **primitive**: `compileProgram`'s `findPrimitive` (in the
`js2rho` command, a `.rho` file beside the `.js`) supplies that Rholang, which is linked instead
of compiling the JS. It defines a contract on each name the JS exports. `jessie-lib/` holds
these.

`compileModule` compiles one module, and refuses relative imports and named exports.

## Control flow

| JavaScript | Rholang |
|---|---|
| `if (c) {…} else {…}` | `if (c) {…} else {…}`; what follows runs once, through a join channel, or in the one branch that doesn't always leave. A test that isn't surely boolean is a `match` on JS's falsy values (`false \/ Nil \/ 0 \/ ""`), since Rholang's `if` stops on anything but a Bool |
| `switch (x) { case 1: … }` | `match x { 1 => {…} _ => {…} }`; cases don't fall through |
| `c ? a : b` | an `if` that sends the chosen value on a join channel |
| recursion | recursion |
| `for (const x of xs) {…}` | a recursive contract over the list: `[]` ends it, `[x ...rest]` runs the body and goes round with `rest`; `continue`, `break` and `return` work; `x` may be a pattern |
| `console.log(x)` | `stdout!(x)`; it runs in parallel with what follows |

## Errors

Rholang has no exceptions ([#10](https://github.com/rhovision-org/js2rho/issues/10)), so js2rho
carries them on the return channel.

- `Error(msg)`, `TypeError(msg)` and `RangeError(msg)`, called without `new` as Jessie writes them,
  are data: `{"name": "TypeError", "message": msg}`.
- `throw e` sends the marked value `(*js2rhoThrow, e)` on the function's return channel instead
  of a result. `js2rhoThrow` is an unforgeable name the program declares at its top, so no value
  JS code makes can pass for a throw. A failed `Nat(x)` check throws `["not a natural number", x]`.
- Every call site matches the answer it gets. A marked value skips the rest of the calling
  function and is passed on to that function's own caller, and so on up the chain.
- `try { … } catch (err) { … }` catches it: inside the block, a throw goes to the catch clause,
  with `err` bound to the thrown value. `finally` is not supported yet.
- One process at the top catches whatever no `try` did. It prints `["uncaught", e]` on
  `rho:io:stderr`, and a `main` function answers the deploy with `{"js2rho:throw": e}`.
- An assignment interrupted by a throw puts its cell back as it was.

Results that aren't thrown stay plain values. So Rholang that calls compiled code, and compiled
code that calls Rholang contracts such as `RevVault`, see ordinary answers. The price is one
`match` per call.

A runtime fault in Rholang itself, such as `1 + "a"`, still aborts the whole deploy. That is
rholo's behaviour, and no translation can catch it.

## Not yet

- `for`/`while` loops other than `for…of` over a list, `undefined` passed for a defaulted
  parameter (only a missing argument takes the default), `class`, `this` (and so exos' `this.state`, Oros-AI/value-games#74),
  getters, object spread, and `finally`;
- namespace imports (`import * as m from './m.js'`), default imports of local modules, and
  `export … from`;
- non-integer numbers.

## Which language is a source in?

`detectLanguage(src, fileName?)` and `toRholang(src, { fileName })` let a tool accept either
language, with no change to Rholang sources:

1. a `.rho` or `.js` file name decides;
2. otherwise, a source that parses as a JavaScript module is JavaScript. Rholang's
   `new x in {`, `x!(…)`, `for (… <- …)` and `contract` are not JavaScript. A bare literal or
   name parses as both, and counts as Rholang;
3. a JavaScript source can start with `"use jessie";` to say so explicitly.

`toRholang` returns Rholang unchanged. It compiles JavaScript and starts the output with
`// generated by js2rho from FILE`.
