# Newspeak to Rholang: choices made

Dan Connolly pointed at Newspeak in
[issue 17](https://github.com/rhovision-org/js2rho/issues/17) and in
[pull request 24](https://github.com/rhovision-org/js2rho/pull/24). As for Smalltalk, the aim that
decided most questions was: **existing code compiles and runs unchanged.** None of these choices is
final. [newspeak.md](newspeak.md) is the user's guide.

## The main choices

### 1. Primordial Soup is the reference

- **Chosen:** the language and platform of Primordial Soup, the small Newspeak system that has files
  in git, tests and actors.
- **Why:** its tests can prove "unchanged". The Newspeak IDE's own code needs mirrors, a user
  interface and a browser.

### 2. Authority comes in through `platform` only

- **Chosen:** the program gets one object, `platform`. The names of the block chain are at
  `platform rholang`, an addition of ours. The only exception is `out`, which prints to stdout on any
  object, because Primordial Soup has it.
- **Why:** a module that did not get the platform can't reach other contracts, so what a library can
  do shows in how it is made.
- **If changed:** `platform rholang` could be split so that one can hand out `at:` without `export:`.

### 3. Actors take turns inside one program

- **Chosen:** all actors of a program share one queue of turns, and one turn runs at a time.
- **Why:** the order is the same on every node, and it is the rule js2rho has for JavaScript
  ([subset.md](subset.md), "Turns"). It also has one receiver on the queue, since rholo can lose one
  of several (rholo#765).
- **If changed:** a queue for each actor would let independent actors run in parallel. `enqueue`,
  `queue` and `turn` in `lib/newspeak/runtime.js` are the places.

### 4. The selector on the wire: the first keyword

- **Chosen:** as for Smalltalk, `x <-: foo: 1 bar: 2` is `x!("foo", 1, 2, *ret)` when `x` comes from
  outside. An exported object answers to `foo:bar:`, and to `foo` with two arguments.
- **Why:** a JavaScript method `foo(a, b)` compiled by js2rho listens for `"foo"`.
- Only eventual sends go outside. An ordinary send to an outside name raises an exception, as one to
  a far reference does.

### 5. Newspeak has its own compiler

- **Chosen:** `lib/newspeak` shares the printer, outliner and minifier with the others, but not the
  code generator or the base library of Smalltalk.
- **Why:** lookup differs too much. A name without a receiver may mean a slot, a method of an
  enclosing class or an inherited one; classes are made at run time, one for each enclosing object.
- **Cost:** exceptions, integers and closures are done in much the same way in two places.

## Other choices

| # | Choice | Why | If it is changed |
|---|---|---|---|
| 6 | A nested class is made when it is first asked for, once for each enclosing object, and may have any class as its superclass | As in Newspeak: classes are values, and modules can have several instances | |
| 7 | The program holds only what it can reach, found by selector | A deploy is limited to 128 KiB | `--keep-all` keeps everything. Following types would drop more |
| 8 | A `Message` whose selector is made at run time reaches only the methods that are in the program anyway, and the compiler warns | The program can't know what else to keep | `--keep-all` |
| 9 | Floats are 17-digit decimals | Rholang has no fractional numbers. `0.1 + 0.2 = 0.3` is true here | Results differ from IEEE in the last digits, and printing uses other forms for some. Native floats in rholo would replace `Float` |
| 10 | Strings are Rholang strings, handled as UTF-8 bytes for the characters in a table: Latin, Greek, Cyrillic, kana and common signs | Rholang can't make a string from bytes or a number | A `fromCodePoint` in rholo would remove the limit |
| 11 | The clock is the program's own. It jumps to the next timer when no turn is ready, and moves a millisecond each time someone looks | A block has no time inside, and nodes must agree | An uncancelled `Timer every:do:` runs until the deploy has no phlo |
| 12 | `DateTime now` raises an exception | The program gets no block time yet | `rho:block:data` could supply it |
| 13 | `Random new` always gives the same numbers | Every node must compute the same result. Anyone can predict them, so never use them for secrets or lotteries | |
| 14 | Weak references are strong, and nothing is finalized | Nobody can see garbage collection on rholo | |
| 15 | Exceptions in broken promises are shared between actors as they are | Primordial Soup does the same | Wrapping them as far references would keep actors apart strictly |
| 16 | An exception leaves abandoned continuations in the tuple space | Rholang can't cancel a waiting `for` | Needs support in rholo |

## Missing

- Mirrors, and so Minitest's own search for tests. `tools/minitest.js` finds the tests by reading the
  source instead, and runs each in a program of its own.
- Activation objects (`thisContext`), serialization of the program, `Port` and the operating system
  modules, which need a virtual machine.
- `ByteArray` with 32 and 64 bit floats.
- Reading files as `Newspeak3` categories of the old Squeak version.

## What was learned about rholo

- Two receivers that wait on the same channel are not safe, even when both are ordinary `for`s that
  take turns on one cell (rholo#765). The bug showed only after the names in the program became
  shorter, because the order of steps depends on the bytes of the program.
- A negative number in a pattern, such as `(_, -1)`, does not match.
- `match` as an argument in a send does not work as an expression.
