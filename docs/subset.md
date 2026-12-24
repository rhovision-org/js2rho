# The JavaScript subset js2rho translates

js2rho takes object-capability JavaScript in the style of [Jessie](https://github.com/endojs/Jessie)
and emits Rholang for the [rholo](https://github.com/rhovision-org/rholo) node. The translation is
continuation-passing, after section 3 of [Policies as Types](https://arxiv.org/abs/1307.7766).
Anything outside this subset is a compile error that names the line and the construct.

## Values and variables

| JavaScript | Rholang |
|---|---|
| `42`, `"s"`, `true`, `null` / `undefined` | `42`, `"s"`, `true`, `Nil` |
| `[a, b]` | list `[a, b]` |
| `{ k: v }` (no methods) | map `{"k": v}` |
| `{}` | a fresh unforgeable name (`new u`) |
| `` `x is ${x}` `` | `"x is ${0}" %% {"0": x}` |
| `a + b`, `-`, `*`, `/`, `%`, `<` … | the same operator; `+` with a string literal is `++` |
| `===` / `!==`, `&&` / `\|\|`, `!` | `==` / `!=`, `&&` / `\|\|`, `not`; the right side of `&&` is evaluated only if needed, as in JavaScript |
| `[a, ...xs]` | `[a] ++ xs` |
| `o.k`, `o["k"]`, `xs[0]`, `xs.length` | `o.get("k")`, `xs.nth(0)`, `xs.length()` |
| `const x = e` | `x` is a process variable bound to the value |
| `let x = e`, later assigned | a **cell**: a channel holding one value |
| `const [a, b] = e`, `const { _0: a, _1: b } = e` | `match e { [a, b] => … }`, tuple `(a, b)` |
| `const { k } = e`, a parameter `({ k })` | `k` bound to `e.get("k")` |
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
- Where js2rho can see that such a call is a mistake, it is a compile error already. That is so for
  an argument of an exo's or `Far` object's method, the answer to a message, a part of these, or a
  state field that holds one. That includes your own objects that arrive this way; use `E` for them
  too.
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
| `new Map()`, `new WeakMap()` | a cell holding a Rholang map; `get`, `set`, `has`, `delete` |
| `import x from 'rho:registry:lookup'` | `new x(`rho:registry:lookup`)` |
| `export default async function main() {…}` | the program; what it returns is sent to `rho:rchain:deployId` |

Functions and objects declared in a block are created up front, so they can call each other in
any order. Closures work the way they do in JavaScript: a method that assigns a variable of the
function that made it updates that function's cell.

`harden`, `Far`, `E`, `Nat` and `tuple` come from `@endo/*`, `@agoric/*` or `@rhovision-org/js2rho`.
`Nat(x)` checks that `x` is a natural number.

A parameter with a default, `(a, b = 1) => …`, may be left out by the caller: a small second
contract takes the shorter list of arguments and fills in `Nil`.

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

**State lasts as long as the tuple space.** Any zone's objects are durable once deployed, so which
zone it is makes no difference to an exo. Changing an exo's code after deployment (a new
incarnation of a vat) has no counterpart.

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

`x.get(k)`, `set`, `delete` and `keys` are also methods of Rholang's data. js2rho sends a message
when it can see that `x` is an object: a `const` or state field that comes from a store or a maker.
For an object that came as an argument, write `E(x).get(k)`.

### Vats

A module that exports `buildRootObject({ Far, E, M, zone })` and has no `main` deploys the vat: it
makes the root object and answers it on `rho:rchain:deployId`. Several of the examples in
value-games' `packages/toybox` compile this way unchanged.

## Control flow

| JavaScript | Rholang |
|---|---|
| `if (c) {…} else {…}` | `if (c) {…} else {…}`; what follows runs once, through a join channel |
| `switch (x) { case 1: … }` | `match x { 1 => {…} _ => {…} }`; cases don't fall through |
| `c ? a : b` | an `if` that sends the chosen value on a join channel |
| recursion | recursion (there are no loops yet) |
| `console.log(x)` | `stdout!(x)`; it runs in parallel with what follows |

## Errors

Rholang has no exceptions ([#10](https://github.com/rhovision-org/js2rho/issues/10)), so js2rho
carries them on the return channel.

- `throw e` sends the marked value `{"js2rho:throw": e}` on the function's return channel,
  instead of a result. A failed `Nat(x)` check throws `["not a natural number", x]`.
- Every call site matches the answer it gets. A marked value skips the rest of the calling
  function and is passed on to that function's own caller, and so on up the chain.
- `try { … } catch (err) { … }` catches it: inside the block, a throw goes to the catch clause,
  with `err` bound to the thrown value. `finally` is not supported yet.
- One process at the top catches whatever no `try` did. It prints `["uncaught", e]` on
  `rho:io:stderr`, and a `main` function answers the deploy with `{"js2rho:throw": e}`.
- A throw in an `async` function rejects its promise; `await` throws it again.
- An assignment interrupted by a throw puts its cell back as it was.

Results that aren't thrown stay plain values. So Rholang that calls compiled code, and compiled
code that calls Rholang contracts such as `RevVault`, see ordinary answers. The price is one
`match` per call.

A runtime fault in Rholang itself, such as `1 + "a"`, still aborts the whole deploy. That is
rholo's behaviour, and no translation can catch it.

## Long functions

rholo's parser accepts 128 levels of nesting, and each call nests a few more. Where a function
gets too deep, js2rho moves the rest of it to a contract of its own, named `rest_N`.

## Not yet

- `for`/`while` loops, `class`, `this` outside exo methods, getters, object spread and `finally`;
- in exos: `.rest` guards, options such as `finish` and `stateShape`, and methods or facets that
  are not written in place;
- modules other than `rho:` names and the built-ins above, such as the `./lib/*.js` shims that
  `CrowdFund.js` and `iddb.js` import;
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
