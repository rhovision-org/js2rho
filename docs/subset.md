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
| `===` / `!==`, `&&` / `\|\|`, `!` | `==` / `!=`, `&&` / `\|\|`, `not`. Of other values than booleans, `&&` and `\|\|` answer one side and `!` tests for `false`, `null`, `0` and `""`, as in JavaScript; the right side is evaluated only if needed |
| `o.k`, `o["k"]`, `xs[0]`, `xs.length` | `o.get("k")`, `xs.nth(0)`, `xs.length()` |
| `const x = e` | `x` is a process variable bound to the value |
| `let x = e`, later assigned | a **cell**: a channel holding one value |
| `const [a, b, ...r] = e`, `const { _0: a, _1: b } = e` | `match e { [a, b ...r] => … }` (a shorter list throws; extra elements are ignored), tuple `(a, b)` |
| `const { k } = e` | `k` bound to `e.get("k")` |
| `([k, n]) => …`, `({ a, b }) => …` | the same patterns, matched against the argument |
| `Error(m)`, `new Error(m)` | `{"name": "Error", "message": m}`; also `TypeError`, `RangeError` |
| `Number.isInteger(x)`, `Number.isSafeInteger(x)` | `x matches Int`, with bounds for the second |

A cell is read with a peek (`for (@v <<- cell)`), and assigned by consuming its value and sending
the new one. `x += await f()` reads `x` before it calls `f`, as JavaScript does.

## Turns

A compiled program is a **vat**: it runs one turn at a time, as a JavaScript event loop does.
Messages that arrive meanwhile wait. To run things concurrently, deploy another program.

- A message from outside, or `E(x).m()` from inside, gets a turn of its own. It ends when the
  method returns.
- A call without `E` runs in the caller's turn: `f()`, `this.self.m()`, `store.get(k)`.
- `await` ends the turn, and the rest of the function runs in a later one. So others may have
  changed things after an `await`, and only then.
- An `async` function runs up to its first `await` and answers a promise. So does `E(x).m()`, at once.

In Rholang, the turn is one message, and one process hands it to whoever is next
([lib/vat.js](../lib/vat.js)). Three differences from JavaScript to know about:

- **`E` is needed for anything outside the vat** (names imported from `rho:` work without it).
- Calling another vat's object without `E` throws a TypeError, as in JavaScript. The same goes for a
  number, a method that one of your own objects does not have, or another number of arguments than
  it takes. The vat keeps a map of its own functions and objects and the calls they take
  (`js2rho_ours`, see `lib/ours.js`), and a call to a value that js2rho does not know looks there
  first. That costs one peek per such call, and the map grows with each object made: nothing is ever
  taken out. A program that only calls functions and objects by the names it gave them has no map.
- js2rho warns, on stderr, of a call without `E` to a value that can come from another vat: an
  argument of an exo's or `Far` object's method, the answer to a message, a part of these, or a
  state field that holds one. It is no error, because your own objects can arrive this way too, and
  calling those works, as in JavaScript. `E` works for both.
- Calling an object made here by its name, with a method it doesn't have or too few arguments, is a
  compile error.
- Messages from one sender may be taken in another order than they were sent.
- Promises work with `await`, `return` and `await Promise.all([…])`. `.then` is a compile error, and
  a promise can't be sent to another program: `await` it first.

## Functions and objects

| JavaScript | Rholang |
|---|---|
| `const f = (a, b) => …`, `function f(a, b) {…}` | `contract F(@a, @b, ret) = { … ret!(result) }`, where `F` is `@{[*js2rho_vat, *f]}`, a channel only this program can make |
| `f(1, 2)` | `new r in { F!(1, 2, *r) \| for (@v <- r) { … } }` |
| `harden({ m(a) {…} })`, `Far('x', {…})` | a name `o` with two contracts per method: `O(@"m", @a, ret)` for calls in the vat, and `o(@"m", @a, ret)` for messages, which waits for a turn and then calls the first |
| `o.m(a)` | `O!("m", a, *r)`, then wait on `r` |
| `await E(o).m(a)` | `o!("m", a, *r)`, give up the turn, wait on `r`, and wait for a turn |
| `E(o).m(a)` | the same send, and go on with a promise for the answer |
| `E(ch)(a);` as a statement | `ch!(a)`: a send without a return channel |
| `await Promise.all([f(), g()])` | start both, give up the turn, then `for (@a <- r1; @b <- r2)` |
| `xs.contains(x)`, `m.union(n)` … (not awaited) | Rholang's own method on the data value |
| `xs.map(f)`, `forEach`, `filter`, `every`, `some`, `find`, `findIndex`, `reduce(f, init)`, `sort(f)`, `includes(x)`, `indexOf(x)` | a call on the array prelude (`lib/arrays.js`), linked in when used: callbacks run one at a time, a throw ends the call, a callback's answer counts as true only if it is `true`, and `sort` answers a new list |
| `new Map()`, `new WeakMap()` | a cell holding a Rholang map; `get`, `set`, `has`, `delete` |
| `import x from 'rho:registry:lookup'` | `new x(`rho:registry:lookup`)` |
| `import { f } from './m.js'`, `export const f = …`, `export { g as f }` | one program, in which the import is the exporting module's own variable (see below) |
| `export default async function main() {…}` | the program; what it returns is sent to `rho:rchain:deployId` |

Functions and objects declared in a block are created up front, so they can call each other in
any order. Closures work the way they do in JavaScript: a method that assigns a variable of the
function that made it updates that function's cell.

`harden`, `Far`, `E`, `Nat` and `tuple` come from `@endo/*`, `@agoric/*` or `@rhovision-org/js2rho`.
`Nat(x)` checks that `x` is a natural number.

A parameter with a default, `(a, b = 1) => …`, may be left out by the caller: a small second
contract takes the shorter list of arguments and fills in `Nil`, for which the function takes the
default. So `undefined` takes it too, as in JS, and a default can use the parameters before it.

## Exos

Objects with state, as `@endo/exo` and `@agoric/zone` make them
([value-games#74](https://github.com/Oros-AI/value-games/issues/74)):

```js
const makePurse = zone.exoClass('Purse', PurseI, (balance = 0) => ({ balance }), {
  withdraw(amount) {
    if (amount > this.state.balance) throw Error('insufficient funds');
    this.state.balance -= amount;
    return amount;
  },
});
```

| JavaScript | Rholang |
|---|---|
| `zone.exoClass(tag, guard, init, methods)`, `defineExoClass(…)` | a contract that makes an instance: a new name with a contract per method, and one **state cell** holding a map of its fields |
| `zone.exoClassKit(tag, guards, init, facets)`, `defineExoClassKit(…)` | the same with a name per facet, which share the state cell; the maker answers `{"facet": name, …}` |
| `zone.exo(tag, guard, methods)`, `makeExo(…)` | one object without state |
| `this.state.f`, `const { f } = this.state`, `const { state } = this` | `st.get("f")`, where `st` is the map from the cell |
| `this.state.f = e`, `+=`, `++` | `st.set("f", e)` |
| `this.self`, `this.facets.x` | the object's or facet's name |

**The state is safe between awaits**, because only one turn runs at a time. Of two `withdraw(60)`
messages that arrive together at a purse of 100, one is refused, also if the method calls other
objects of the vat in between. Within a turn a method takes the state out of its cell when it first uses it and
puts it back before it calls anything, so several uses cost one read and one write.

**Others get `bundle+{*name}`**, which lets them send to an exo, but not listen in its place.

**State lasts as long as the tuple space does**, whichever zone it is in. The code can be replaced only
in a vat compiled for that: see [Upgrading a vat](#upgrading-a-vat).

An instance has contracts of its own for its methods, two for each, which costs storage for each instance.
Smalltalk objects compiled by this project also keep their state in one cell, but their methods
belong to the class and find the cell by the object's identity. The two layouts are separate.

### Interface guards

`M.interface(…)` guards are checked at the start of each method and on each result. A call that
doesn't fit gets a throw such as `In "withdraw" method of (Purse): arg 0: must be nat`, and the
method doesn't run. `M.call`, `M.callWhen`, `M.await`, `.optional` and `.returns` work, with these
patterns: `any`, `undefined`, `null`, `boolean`, `number`, `bigint`, `nat`, `string`, `remotable`,
`promise`, `record`, `array`, `eq`, `gt`, `gte`, `lt`, `lte`, `opt`, `or`, `and`, `splitRecord`,
literals, records and arrays of patterns, and `arrayOf` and `recordOf` for a whole argument or
result. A guard can be a `const`, but has to be written in the same file. Any other pattern is a
compile error. `number`, `bigint` and `nat` all mean Rholang's integers. `remotable` means anything that isn't data.

### Zones and stores

`makeHeapZone()` from `@agoric/zone/heap.js` gives a zone with `makeOnce`, `mapStore`,
`weakMapStore`, `subZone` and `detached`. A store has `init`, `set`, `get`, `has`, `delete`, `keys`,
`values`, `entries`, `getSize` and `readOnly`; the listing methods answer lists, ordered by key.

What `makeHeapZone()` builds in Rholang ([lib/zone.js](../lib/zone.js)) is an unforgeable name with a
contract for each of these methods, and three cells that hold maps: what `makeOnce` made, the
stores by label, and the sub-zones by label. A store is a name with contracts and one cell that
holds a map. `exoClass`, `exoClassKit` and `exo` are compiled where they are written and leave no
trace in the zone. So, compared with Agoric's zones:

| | heap zone in JS | durable zone in JS | `makeHeapZone()` in Rholang | `zone` of a vat with `--vat` |
|---|---|---|---|---|
| data outlasts the vat's process | no | yes | yes | yes |
| new code can take over the objects | no | yes | no | yes |

In Rholang, using the label of a store or sub-zone twice answers the same one again, and so does
`makeOnce`. In Agoric's zones that is an error.

`x.get(k)`, `set`, `delete` and `keys` are also methods of Rholang's data. js2rho sends a message
when it can see that `x` is an object, such as a `const` or state field that comes from a store or
a maker. It uses the data method when no object of the program has a method of that name, or not
with that number of arguments. When neither settles it, the program looks when it runs. Array
methods such as `find` work the same way.

### Vats

A module that exports `buildRootObject({ Far, E, M, zone })` and has no `main` deploys the vat: it
makes the root object and answers it on `rho:rchain:deployId`. Several of the examples in
value-games' `packages/toybox` compile this way unchanged.

### Upgrading a vat

```bash
js2rho --vat counter counter.js > counter.rho            # deploy this first
js2rho --upgrade counter counter-v2.js > counter-v2.rho  # and this later, with the same key
```

The JavaScript is as for any vat, and as in Agoric's SwingSet: `buildRootObject({ zone })` runs again,
with the same `zone`. `exoClass`, `exoClassKit` and `exo` give the objects of that label the new code,
`makeOnce`, `mapStore` and `subZone` answer what is there, and the objects keep their identity and
state. What the first deploy answered stays the root object, and passes messages on to the new one.

- **Who can upgrade** is whoever holds the key that deployed the vat. The vat's inner names are on a
  channel made from `rho:rchain:deployerId` and the vat's name, which no other key can make. A vat
  compiled without `--vat` can't be upgraded by anyone. Give each vat of a key its own name.
- **An upgrade that fails changes no code.** That is if `buildRootObject` throws, leaves out a class
  that the last version defined in `zone`, or gives one other facets. The deploy answers
  `{"js2rho:throw": e}`. But changes that it made to state and stores stay.
- **Only what is in `zone` gets new code.** `Far` objects, functions, exos of `makeExo`,
  `defineExoClass` and `makeHeapZone()`, and methods that wait at an `await` go on with the old code.
  In SwingSet they would be gone. So don't hand out a `Far` object that has to be fixable.
- State that the last version made has no new fields until something sets them; they read as `undefined`.
- Both have to be compiled by versions of js2rho with the same runtime, or the upgrade is refused.
  If the key has no vat of that name, the deploy answers nothing.
- A library that such a vat uses is compiled with `--library --upgradable`.
- The root object takes messages of up to 10 arguments. Smalltalk can't be imported.

An object of such a vat has one contract on its name that never changes. It looks in a cell of the
object's class for the present code; see [lib/upgrade.js](../lib/upgrade.js).

## Modules and libraries

The `js2rho` command, and `linkFile(entry)` in `lib/link.js`, link the entry module and every module
it imports into one Rholang program, which is one vat:

- each module is compiled once, however many modules import it, as ES modules are singletons;
- a module runs after those it imports, in the same turn. Its Rholang encloses that of the later
  modules, so an import is the exporting module's own variable;
- only named imports and exports; an import cycle is an error. Only the entry module may
  `export default` a main function.

js2rho comes with libraries, which any program can import by name:

```js
import { makeIssuerKit } from '@rhovision-org/js2rho/ertp/issuerKit.js';
import { makeCopyBagTools } from '@rhovision-org/js2rho/endo/copyBag.js';
import { passStyleOf } from '@rhovision-org/js2rho/jessie-lib/passStyle.js';
```

`ertp/` has issuers, mints, purses and payments ([ertp/README.md](../ertp/README.md)), `endo/` has
CopyBags and `Nat`, and `jessie-lib/` has what these stand on: pass styles, tagged values, sealers.
Only what a program imports becomes part of it.

The name is that of the js2rho package, so the same program also runs under Node once the package is
installed: `npm install github:rhovision-org/js2rho`. There, as with Endo, what you pass to these
libraries must be frozen; in Rholang all data is. A program that imports Smalltalk runs only on
Rholang.

A module with Rholang of its own, a `.rho` file beside the `.js`, is a **primitive**: that Rholang is
linked instead of the compiled JS. It defines a contract on each function the JS exports, and
runs in the caller's turn. An object it makes has to be announced with
`js2rhoOwn!(object, Set(["method", 1]), *done)` before it is answered, so that the vat can call it.

### Sharing the code of a library

A program carries a compiled copy of every module it imports. To have the copy once on the chain
instead, deploy the modules as a library, and have programs use that:

```bash
js2rho --library @rhovision-org/js2rho/ertp/issuerKit.js > ertp.rho   # its deploy answers a URI
js2rho --use rho:id:…=@rhovision-org/js2rho/ertp/issuerKit.js shop.js > shop.rho
```

The JavaScript stays the same. `--library` takes files or library names, and includes the modules
they import. `--use` can be given more than once; modules that no library has are linked in.

- **Only code is shared.** Deploying a library runs none of it. Each program sets the modules up in
  its own vat, so they are called without `E`, and every program has its own instances: its own
  module variables, and issuers and brands that other programs' are not equal to. To share one
  running object between programs, deploy it, and call it with `E`.
- **A program names the exact code.** The library registers each module under a hash of its compiled
  code. js2rho compiles the module again from your source to find that hash, so if the source or the
  version of js2rho differs from the library's, the program throws an Error when it starts.
- **You rely on the library for the integrity of your whole vat.** Its code runs inside the vat, with
  all that the vat can do. And you rely on whoever deployed it for that code being what its hash
  says, since the [registry](https://github.com/rhovision-org/rholo/blob/5832ef10b5bf4efd97422ed07a69b1652edde062/docs/src/rholang/smart-contracts.md#the-name-registry)
  stores any value and checks nothing about it. So use a URI that you deployed, or can trace to its
  deploy.
- The program gets smaller, about 250 KB to 32 KB for one that uses ERTP. Running it costs about
  the same, since it still sets the modules up.
- A library can't import Smalltalk.

`linkLibrary(files)` and `linkFile(entry, { use: [{ uri, files }] })` in `lib/link.js` do the same.

**Smalltalk classes** can be imported too, by name, from a `.st` file or a directory of Tonel files:

```js
import { Stack } from './stack.st';

const s = await E(Stack).new();
await E(s).push(1);
```

All the Smalltalk a program imports is one part that runs beside the vat, not in its turns. So every
call takes `E`, and calls without `await` may arrive in another order. JS calls a method by the
first keyword of its selector, or by all of it: `E(map)['at:put:'](k, v)`. An error that Smalltalk
doesn't handle is thrown at the caller, as text. Importing Smalltalk adds its base library to the
program, several hundred kilobytes of Rholang.

`compileModule`, for one source in memory, refuses these imports and named exports.
`compileProgram(entry, readModule, { findPrimitive, compileSmalltalk })` in `lib/js2rho.js` reads no
files itself, so it also works in a browser.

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
- Another vat can't recognize `js2rhoThrow`, so an answer that leaves the vat carries a throw as the data
  `{"js2rho:throw": e}`, and the answer to an `E(x).m()` is read that way.
- A throw in an `async` function rejects its promise; `await` throws it again.
- An assignment interrupted by a throw puts its cell back as it was.

Results that aren't thrown stay plain values. So Rholang that calls compiled code, and compiled
code that calls Rholang contracts such as `RevVault`, see ordinary answers. The price is one
`match` per call.

A runtime fault in Rholang itself, such as `1 + "a"`, still aborts the whole deploy. That is
rholo's behaviour, and no translation can catch it.

## Long functions

rholo's parser accepts 128 levels of nesting, and each call nests a few more. So the channels a
function uses are declared together at its top, which saves some levels. Where it still gets too deep, js2rho moves the rest of it to a contract of its own, named `rest_N`.

## Not yet

- `while` loops and `for` loops other than `for…of` over a list, `class`, `this` outside exo methods,
  getters, object spread and `finally`;
- in exos: `.rest` guards, options such as `finish` and `stateShape`, and methods or facets that
  are not written in place;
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
