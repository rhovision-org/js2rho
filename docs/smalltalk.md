# Smalltalk to Rholang

`smalltalk2rho` compiles Smalltalk source to one Rholang program for the
[rholo](https://github.com/rhovision-org/rholo) node. It reads the files that Pharo and Cuis
projects keep in git, so a library compiles as it is, with no edits.
[smalltalk-decisions.md](smalltalk-decisions.md) records the design choices and what could change.

```bash
node bin/smalltalk2rho.js -e '3 + 4' > sum.rho
node bin/smalltalk2rho.js path/to/library/src -e 'MyClass new run' > program.rho
node bin/smalltalk2rho.js < program.st > program.rho
node bin/smalltalk2rho.js path/to/library/src -e 'MyClass new run' -o program.rho
```

```js
import { compileSmalltalk } from 'js2rho/lib/smalltalk/index.js';
const { rholang, warnings } = compileSmalltalk(source);
```

The value of the last statement goes to `rho:rchain:deployId`, `Transcript` goes to
`rho:io:stdout`, and an error nobody handles goes to `rho:io:stderr` and to `deployId` as
`{"js2rho:throw": text}`, as in the JavaScript compiler.

## What it reads

| Format | Files |
|---|---|
| Tonel | `Foo.class.st`, `Foo.extension.st`, `Foo.trait.st`, a directory of packages |
| Chunk fileouts | `.st` from Pharo or Squeak, `.pck.st` from Cuis |
| FileTree | `Foo.class/instance/bar.st` directories |
| Scripts | statements, with class definitions in Tonel or `Object subclass: #Foo ...` form |

Traits, class-side methods, class variables, class instance variables, extension methods and
pragmas are supported. `BaselineOf...` and `ConfigurationOf...` packages are skipped: name the
packages you need on the command line. GNU Smalltalk syntax and Newspeak are not read yet.

## How it is translated

Everything lives under one private name, `st`.

| Smalltalk | Rholang |
|---|---|
| `x at: 1 put: 2` | `` @(*st, "at:put:")!(x, 1, 2, ctx, *ret) `` |
| method `Foo >> bar` | `` contract @(*st, "bar", "Foo")(@self, @ctx, ret) = { ... } `` |
| object | `("Foo", *o)`, with its variables in a cell at `@(*st, "s", *o)` |
| integers, strings, booleans, `nil` | the Rholang values |
| symbol, character | `("Symbol", "foo")`, `("Character", "a")` |
| block | data: an id, the argument count and the captured values |
| `ctx` | the chain of active handlers and `ensure:` blocks |

Each selector has a dispatcher, which finds the method by the receiver's class. `3 + 4` and
comparisons are done in place when both sides are integers, and sent otherwise, so classes can
define `+`. The program holds only the classes and methods it can reach. The output has short names
and no spaces; `--readable` shows it as in this table.

**Exceptions** behave as in Smalltalk: the handler runs before the stack unwinds, so `resume:`,
`retry`, `pass`, `outer`, `return:` and `ensure:` work, and so does `^` from inside a block.

**Base library**: `lib/smalltalk/kernel/*.st` is written in Smalltalk: numbers, strings,
collections, streams, exceptions, dates and times, a small SUnit. A method body
`<rholang: '...'>` is Rholang source.

## Size, and several deploys

A rholo node accepts at most 128 KiB (131,072 bytes) of Rholang in a deploy. The compiler follows
which values can get where, and leaves out all code that cannot run. Then it writes calls in Rholang's short form,
`for (@x <- f!?(a)) { … }`, and gives everything short names:

| Program | Size |
|---|---|
| `3 + 4` | 309 bytes |
| JavaScript with a small stack class (`test/linked/smalltalk`) | 51 KB |
| The tests of this compiler, such as `test/smalltalk/collections.st` | 3 to 66 KB |

A program that is still too big is written as several deploys with `-o`:

```bash
node bin/smalltalk2rho.js big/src -e 'Big new run' -o big.rho    # big.rho, or big-1.rho, big-2.rho ...
node bin/js2rho.js main.js -o main.rho                           # also for JavaScript that imports Smalltalk
```

Deploy them in that order, signed with the same key. All but the last install code, and the last
one runs the program and gives the answer. The private names go from one to the next on a channel that only
that key can use. Only Smalltalk code can move to another deploy, not JavaScript.

`-o` writes nothing and fails when a deploy would still be over the limit, or when files of an earlier run
(`big.rho`, `big-3.rho`) would be left among the new ones. Files with the same names are replaced.

Each installation gets its own private names, so installing a program twice makes two that share nothing, even if
their deploys mix. A deploy that comes before the one it needs waits for it. This gives simple rules for trouble:

- **A deploy failed.** It had no effect, so send it again.
- **You don't know what was sent.** Start again from the first. What was left behind does no harm.
- **A deploy was sent once too often.** The extra one waits, and takes its turn in the next installation of the same
  program. For the last deploy that means that the next answer comes under the id of the extra one.
- **Another key signed one.** It waits for a program of that key. Send it again with the right key.

These cases, other than a failed deploy, are tested with rhocheck, where the signer is a stand-in, and not yet on a live node.

A class whose methods JavaScript can call with any argument needs more than one that only the program itself uses.
Numbers are an example: integers alone need no other number classes, but `/` or `0.5` brings in `Fraction` or `Float`.

What makes programs big is code that sends a selector made at run time, as `perform:` with a string that was
put together: any method with that many arguments can answer. When a program is too big to follow, or a primitive
uses Rholang that the compiler does not read, it keeps everything that might be needed and says so in a
warning.

## Processes

Processes work as in Pharo, with its classes: `Process`, `Processor`, `Semaphore`, `Mutex`,
`Monitor`, `Delay`, `SharedQueue`, `AtomicSharedQueue`, and variables with a value for each process.

```smalltalk
| orders done |
orders := SharedQueue new.
done := Semaphore new.
[ 3 timesRepeat: [ Transcript show: orders next printString ]. done signal ] fork.
1 to: 3 do: [ :i | orders nextPut: i. (Delay forSeconds: 1) wait ].
done waitTimeoutSeconds: 60
```

- **One process runs at a time.** It keeps its turn until it waits, yields, ends, or makes a
  process with a higher priority ready. Code between those points needs no lock, and every node
  runs the processes in the same order.
- **Calls from outside take turns too.** Each call to an exported object is a process. While
  Smalltalk waits for the answer of an outside object, other processes and calls run. So a call
  can find an object changed after `seller price`, but not in the middle of plain code.
- **Time is not real.** A block has no time inside, so when every process waits, the clock jumps
  to the next `Delay` or time limit. Waiting a day takes no time and costs little. `DateAndTime
  now` moves along with this clock. A `Delay` can't wait for a later block.
- **The clock stops** while an outside object has not yet answered a call, and when the main
  program and all calls from outside have ended. So a service that loops with a `Delay` does not
  keep a program going for ever: wait for the work you need.
- **Errors.** An error that nobody handles ends its process, after its `ensure:` blocks, and the
  other processes go on. In a call from outside, the error goes back to the caller. In a forked
  process it goes to `rho:io:stderr`. If the main program waits for something that can
  never come, it answers `{"js2rho:throw": "deadlock: every process is waiting"}`. A program that
  uses the `Rholang` class does not report this, because a message may still come.

For futures, worker pools and services use [TaskIt](https://github.com/pharo-contributions/taskit),
which runs unmodified. It starts slowly: the first future takes about 5,000 message sends, which
fits in one deploy but takes some 20 seconds. The classes above cost a few sends each. Of TaskIt,
stopping a task that is already running does not work, because it edits the stack.

## Calling between languages

A name from outside answers messages. `counter add: 2 times: 10` becomes
`counter!("add", 2, 10, *ret)`, the call the JavaScript compiler makes for `counter.add(2, 10)`.

```smalltalk
| registry | registry := Rholang at: 'rho:registry:lookup'.   "a system name"
Rholang export: Purse new.                                    "a name others can call"
```

Others can call an exported object by the whole selector, `purse!("deposit:from:", 5, me, *r)`,
or by its first keyword, `purse!("deposit", 5, me, *r)`. Arrays, dictionaries, strings and
numbers cross as Rholang data.

## Libraries that run unmodified

`node tools/sunit.js PATH...` runs a project's own SUnit tests on rholo, each in a program of its
own. `node tools/sunit.js --library NAME` does it for the published libraries in
[test/smalltalk/libraries.json](../test/smalltalk/libraries.json), at the commits named there.

| Library | Tests run | Pass | Left out |
|---|---|---|---|
| Containers-Stack | 41 | 41 | 4 slow |
| Containers-Queue | 36 | 36 | 1 slow |
| Containers-OrderedSet | 86 | 86 | 1 slow |
| Containers-Trie | 41 | 41 | |
| Containers-KeyedTree | 30 | 30 | |
| NeoCSV | 66 | 66 | |
| NeoJSON | 88 | 88 | 6 slow, 2 with characters Rholang cannot make |
| Pharo's tests of processes | 88 | 88 | 2 slow, 4 need the stack or the virtual machine, 2 of its execution environments |
| TaskIt | 94 | 94 | 18 wait for garbage collection, 4 slow, 4 use random numbers, 1 stops a running task, 1 expects callbacks earlier than TaskIt promises |
| PetitParser | 204 of 246 | 170 | 30 took more than 120 to 200 seconds, 3 need `become:`, 1 expects equal strings not to be identical, 42 not tried |

PetitParser's own parsers work, but a test that builds a whole grammar takes about 90 seconds or
more, so most of its arithmetic, JSON and CSV grammar tests did not finish. CI runs all but
PetitParser. `test/smalltalk/libraries.json` names every test left out and why.

## Limits

- **Speed.** rholo does about a thousand messages a second on such programs, and one deploy on a
  node is limited to 100,000 reduction steps, about 30,000 message sends. Parsing a small CSV file
  with NeoCSV takes under 2,000 of them.
- **No images.** `become:`, `thisContext`, method compilation at run time, files, sockets and
  random numbers are not there.
- **Characters** can be made from a number for Latin, Greek, Cyrillic and Japanese kana, common
  punctuation, currency signs and arrows. Any character can appear in source.
- **Literal strings are values.** `at:put:` works on `String new: 5` and on copies made by it, not
  on a literal.
- **Floats** are decimal with 17 digits, not IEEE binary, because Rholang has no fractional
  numbers.
- `now` and `today` are the time of the block, plus what the program has waited.
