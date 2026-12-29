# Newspeak to Rholang: choices made

As for Smalltalk, the aim that decided most questions was: **existing code compiles and runs
unchanged.** None of these choices is final. [newspeak.md](newspeak.md) is the user's guide.

## The main choices

### 1. Primordial Soup is the reference

- **Chosen:** the language and platform of Primordial Soup, the small Newspeak system that has files
  in git, tests and actors.
- **Why:** its tests can prove "unchanged". The Newspeak IDE's own code needs mirrors, a user
  interface and a browser.

### 2. Authority comes in through `platform` only

- **Chosen:** the program gets one object, `platform`. The names of the block chain are at
  `platform rholang`, an addition of ours. The exception is `out`, which prints to stdout on any
  object. That is ambient authority. Primordial Soup has it, and its programs use it.
- **Why:** a module that did not get the platform can print, and can't reach other contracts, so what
  a library can do shows in how it is made.
- **If changed:** `platform rholang` could be split so that one can hand out `at:` without `export:`.

### 3. Actors take turns inside one program

- **Chosen:** all actors of a program share one queue of turns, and one turn runs at a time.
- **Why:** the order is the same on every node, and it is the rule js2rho has for JavaScript
  ([subset.md](subset.md), "Turns"). It also has one receiver on the queue, since rholo can lose one
  of several.
- **If changed:** a queue for each actor would let independent actors run in parallel. `enqueue`,
  `queue` and `turn` in `lib/newspeak/runtime.js` are the places.

### 4. The selector on the wire: the first keyword

- **Chosen:** in Newspeak the selector is `foo:bar:`, and it stays so inside a program. At the border
  with other Rholang code it follows the JavaScript convention: `x <-: foo: 1 bar: 2` is
  `x!("foo", 1, 2, *ret)` when `x` comes from outside. An exported object answers to both, `foo:bar:`
  and `foo` with two arguments.
- **Why:** a JavaScript method `foo(a, b)` compiled by js2rho listens for `"foo"`.
- Only eventual sends go outside. An ordinary send to an outside name raises an exception, as one to
  a far reference does.

### 5. Newspeak has its own compiler

- **Chosen:** `lib/newspeak` shares the printer, outliner and minifier with the others, but not the
  code generator or the base library of Smalltalk.
- **Why:** lookup differs too much. A name without a receiver may mean a slot, a method of an
  enclosing class or an inherited one; classes are made at run time, one for each enclosing object.
- **Cost:** exceptions, integers and closures are done in much the same way in two places.

### 6. The base library is a rewrite of Primordial Soup's

- **Chosen:** `lib/newspeak/kernel/*.ns` has the classes and selectors of Primordial Soup's library, with
  bodies written for Rholang. It is a derived work under the Apache License 2.0, which is in that
  directory. 95 methods are the original text. `git log -p` on the directory shows each change: one
  commit holds the originals, sorted into these files, and the next one our version.
- **Why:** the original rests on primitives of its virtual machine and on arrays that change in place.
  A Rholang list does the work of `List`, and a Rholang map that of `Map` and `Set`.

## Differences you can see at run time

Here the same source gives another result than on Primordial Soup.

| What | Here | Why | If it is changed |
|---|---|---|---|
| Floats | 17-digit decimals. `0.1 + 0.2 = 0.3` is true, the last digits of other results differ, and there is no `-0.0` | Rholang has no fractional numbers | Native floats in rholo would replace `Float` |
| Time | The clock stands still within a turn. Between turns, when none is ready, it jumps to the next timer | A block has no time inside, and nodes must agree. A clock that moved when somebody looked would let objects signal each other through it | |
| Waiting in a loop | A loop that looks at the clock until it moves never ends. Use a `Timer` or `await:` | Follows from the clock | |
| `DateTime now` | Raises an exception | The program gets no block time yet | `rho:block:data` could supply it |
| `Random new` | Always gives the same numbers, which anyone can predict. Never use it for secrets or lotteries | Every node must compute the same result | |
| Weak references | Are strong, and nothing is finalized. `WeakMap` and `Ephemeron` keep what they hold | Rholang has no weak references | Needs support in rholo |
| A `Message` whose selector is made at run time | Is not understood unless the program uses that selector elsewhere. The compiler warns | The program holds only what it can reach | `--keep-all` |
| Strings made from bytes | Only characters in a table: Latin, Greek, Cyrillic, kana and common signs | Rholang can't make a string from bytes or a number | A `fromCodePoint` in rholo would remove the limit |

## Other choices

| # | Choice | Why | If it is changed |
|---|---|---|---|
| 7 | A nested class is made when it is first asked for, once for each enclosing object, and may have any class as its superclass | As in Newspeak: classes are values, and modules can have several instances | |
| 8 | The program holds only what it can reach, found by selector | A deploy is limited to 128 KiB | `--keep-all` keeps everything. Following types would drop more |
| 9 | Exceptions in broken promises are shared between actors as they are | Primordial Soup does the same | Wrapping them as far references would keep actors apart strictly |
| 10 | An exception leaves abandoned continuations in the tuple space | Rholang can't cancel a waiting `for` | Needs support in rholo |

## Missing

- Mirrors, and so Minitest's own search for tests. `tools/minitest.js` finds the tests by reading the
  source instead, and runs each in a program of its own.
- Activation objects (`thisContext`), serialization of the program, `Port` and the operating system
  modules, which need a virtual machine.
- `ByteArray` with 32 and 64 bit floats.
- Reading files as `Newspeak3` categories of the old Squeak version.

## What was learned about rholo

- Two receivers that wait on the same channel are not safe, even when both are ordinary `for`s that
  take turns on one cell. The bug showed only after the names in the program became
  shorter, because the order of steps depends on the bytes of the program.
- A negative number in a pattern, such as `(_, -1)`, does not match.
- `match` as an argument in a send does not work as an expression.
