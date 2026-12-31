# Smalltalk to Rholang: choices made

The prototype for [issue 17](https://github.com/rhovision-org/js2rho/issues/17) had to settle the
questions below. The aim that decided most of them: **existing libraries compile and run
unchanged.** Each entry says what was chosen, why, what else was considered, and what changing it
later would take. None is final.

## The three questions asked in the issue

### 1. Which dialect first: Pharo, in its file formats

- **Chosen:** Pharo's language and class library, read from Tonel, chunk fileouts and FileTree.
  Cuis fileouts are read too.
- **Why:** nearly all Smalltalk libraries with tests on GitHub are in these formats, so they can
  prove "unchanged".
- **Instead:** Newspeak modules. They fit object capabilities better: no globals, and a module gets
  its authority as arguments. There are few libraries to test with.
- **To change:** Newspeak needs its own parser and lookup of enclosing objects. The code generator,
  exceptions, numbers and collections can be reused. The two can live side by side.

### 2. Do primitive selectors always become operators: no, only for integers

- **Chosen:** `a + b`, `-`, `*`, `<`, `>`, `<=`, `>=`, `=`, `~=` compile to a test: if both are
  integers (or strings, for equality) use the Rholang operator, otherwise send the message.
- **Why:** libraries define `+`, `=` and `,` on their own classes. PetitParser is built on that.
  Always using the operator would break them; never using it would make loops far slower.
- **Exceptions:** `ifTrue:`, `and:`, `or:`, `whileTrue:`, `to:do:`, `timesRepeat:`, `==` and
  `ifNil:` are compiled in place, as Pharo does. A receiver that is not a boolean gets
  `mustBeBoolean`. `isNil` and `notNil` are in place unless a loaded class overrides them.
- **To change:** the table `FAST` in `lib/smalltalk/compiler.js`.

### 3. The selector on the wire: the first keyword, as JavaScript calls it

- **Chosen:** outgoing, `x foo: 1 bar: 2` is `x!("foo", 1, 2, *ret)`. Incoming, an exported object
  answers `"foo:bar:"` and also `"foo"` with two arguments.
- **Why:** a JavaScript method `foo(a, b)` compiled by js2rho listens for `"foo"`, so each side can
  call the other with no wrapper. Amber Smalltalk uses the same rule for JavaScript.
- **Cost:** `at:put:` and `at:ifAbsentPut:` have the same short name and argument count. If a class
  has both, the first in alphabetical order gets the short name, the compiler warns, and callers
  use the full selector for the other.
- **Instead:** full selectors only (JavaScript would write `x["foo:bar:"](1, 2)`), or `foo_bar_`.
- **To change:** `foreignSend` and `proxyTable` in the compiler. Inside a program, full selectors
  are always used, so only the boundary changes.

## Other choices

| # | Choice | Why | If it is changed |
|---|---|---|---|
| 4 | One program per compile, holding only what is reachable | A library with its base classes is too big to deploy for each script | Deploying a library once and sharing it needs the runtime names in the registry, and a rule for extension methods from several programs |
| 5 | All code sits under one private name; only exported objects are visible outside | The Smalltalk image has globals, the block chain has other people | Exporting classes, or per-class capabilities |
| 6 | Only methods of the user's own classes can be called on an exported object | Otherwise anyone could call `instVarAt:put:` or `perform:` | An `<export>` pragma would let a class choose method by method |
| 7 | Method lookup is worked out at compile time | A lookup at run time costs several more steps for each send | Adding methods at run time would need it |
| 8 | A selector built from strings at run time works if a live loaded class has a method of that name | NeoCSV builds `writeQuotedField:` this way. The compiler keeps all methods of live classes when loaded code uses `asSymbol` or `asMutator` | `--keep-all` keeps every class too |
| 9 | Exceptions pass the chain of handlers with every call | Gives real Smalltalk behaviour: resume, retry, ensure | JavaScript's compiler uses a throw channel. A shared one would let errors cross languages with their type; now they cross as text |
| 10 | An error leaves abandoned continuations in the tuple space | Rholang cannot cancel a waiting `for` | On a chain they cost storage. Needs support in rholo |
| 11 | Loops and blocks are named contracts, not closures | Running a program adds no persistent contracts | |
| 12 | Literal strings are immutable values, and `==` on them compares contents | Strings are Rholang strings: fast, and data for others | Making every string an object would allow `at:put:` on literals and cost several steps per operation |
| 13 | Characters are made from numbers with a table: Latin, Greek, Cyrillic, kana and common signs | Rholang has no way to turn a number or bytes into a string. | A `fromCodePoint` in rholo would remove the limit |
| 14 | Floats are 17-digit decimals | Rholang has no fractional numbers. `0.1 + 0.2 = 0.3` is true here | Results differ from IEEE in the last digit. Native floats in rholo would replace `Float` |
| 15 | Integers grow without limit | As in Smalltalk. rholo switches to `BigInt` by itself | |
| 16 | A Set or Dictionary is ordered by its keys | It is a Rholang map underneath. Smalltalk promises no order | `OrderedDictionary` keeps insertion order |
| 17 | `do:` goes through a copy of the elements | One read of the state instead of one for each element | Code that adds to a collection while looping sees the difference |
| 18 | `now` is the block's time, plus what the processes have waited (24); for random numbers see 32 | Every validator must compute the same result | |
| 19 | Names that are not defined read as `nil`, with a warning | As Pharo does, so a library loads when an optional part is missing | |
| 20 | `initialize` on the class side runs at start, superclasses first | Loading a package in Pharo does this | |
| 21 | Missing: `become:`, `thisContext`, compiling at run time | They need an image or access to the stack | `become:` could be done with one more indirection for each object. PetitParser's `PPUnresolvedParser` needs it |
| 22 | The base library is our own code, following Pharo's behaviour | Pharo's kernel relies on virtual machine primitives | Methods that are missing raise `MessageNotUnderstood` and are easy to add in `lib/smalltalk/kernel` |
| 23 | A line break inside a literal string is a carriage return | Pharo converts line endings when it loads a file, and libraries compare such literals with what `cr` writes | Text for the outside may want `withUnixLineEndings` |
| 24 | One process runs at a time, by priority, and changes only where one waits, yields, ends or wakes a higher one | Pharo's libraries count on it: `n := n + 1` in two processes is safe there. It gives the same order on every node, and it is the rule js2rho has for JavaScript (docs/subset.md, "Turns") | Blocks running in parallel, as `fork` did at first, would suit pure computations. It could be a new message |
| 25 | A call from outside is a process of priority 40, and starts when no other process is ready | One turn at a time, as in JavaScript. The difference: Smalltalk gives up its turn at every call to an outside object, where JavaScript does so only at `await` | To keep the turn during such calls would block when the other side calls back |
| 26 | The clock jumps to the next timer when all wait, and a yield with nobody else ready takes a millisecond | Libraries use `Delay` and time limits everywhere, and nodes must agree. The millisecond ends loops that yield until something happens | Real delays need a later block, so someone who sends a deploy to wake the program |
| 27 | The clock stops when no main program or outside call is left | Otherwise a watchdog such as TaskIt's would run until the deploy has no phlo | A program that wants its services to go on waits for them |
| 28 | An unhandled error in a forked process ends that process and runs its `ensure:` blocks | In Pharo a debugger opens and the process stays, with its locks held. Nobody can use a debugger here | `Exception>>unhandledErrorAction` |
| 29 | A process that is terminated after it got a semaphore's signal, but before it ran, gives the signal back | Makes `critical:` safe. Pharo does it for `critical:` only, by looking at the stack | |
| 30 | Programs without processes or outside names carry no scheduler | It adds about 16 KB of Rholang | |
| 31 | TaskIt is not part of the base library | It is maintained elsewhere, runs as it is, and is big for one deploy | A small future class of our own would start faster |
| 32 | `Random` always starts from a seed. `Random new`, `atRandom` and `shuffled` take one from a count, and the compiler warns that anyone can predict them | SkipList and Treap need random numbers to stay balanced, and many tests use them; the same program gives the same numbers on every validator | A source of real randomness, such as a commit and reveal contract or a value from the block, would be a separate class, so that a lottery cannot use this one by mistake |
| 33 | A class with indexed slots (`variableSubclass:`) keeps them in a list, and storing one element copies the list | A heap or a B-tree node is such a list. It is simple, and the nodes are small | Large arrays that change often would do better as a Rholang map |
| 34 | `Float32Array` holds the same 17-digit floats as any other collection | See 14 | Rounding to 24 bits would match Pharo's results |
| 35 | Container libraries are copied into `smalltalk/`, unchanged, at the commits in `libraries.json` | A program can import them without a network, and the copy that is tested is the copy that is used. `tools/vendor-smalltalk.js` updates it and `--check` compares | Fetching them at build time, or a package of their own |
| 36 | Only libraries with a licence file are copied. Grid, LinkedList, SkipList and OrderedMultiMap have just an MIT badge, so they are tested but not copied | The MIT licence asks that its text goes with the code | Their authors could add the file |
| 37 | Weak collections, such as `CTWeakHashSet`, keep what they hold | Rholang does not tell when an object is no longer used | |

## Fitting in a deploy

A rholo node refuses a deploy of more than 128 KiB, and charges for parsing by the byte.

| # | Choice | Why | If it is changed |
|---|---|---|---|
| 38 | The compiler follows the whole program (`lib/smalltalk/flow.js`) and leaves out every method, case and branch that no value can reach | The base library is 600 KB, and a selector like `=` or `printOn:` leads to most of it. Following the values, `3 + 4` needs under 1 KB | It must never leave out what is needed: what it does not understand makes it keep everything, with a warning, and `--check` in `tools/sunit.js` reports a mistake |
| 39 | It follows the generated Rholang, not the Smalltalk | One set of rules covers methods, primitives and the runtime, and new library code needs no annotations | Rholang that a primitive uses and `lib/rho-parse.js` does not read makes the compiler keep everything |
| 40 | Names are shortened and spaces removed | Halves the size | `--readable` keeps them |
| 41 | A call is written `for (@x <- f!?(a)) { … }`, so on the program's own channels the reply channel comes first (`lib/smalltalk/compact.js`). Methods that say the same share one contract | Programs are mostly calls. This also needs less nesting, so fewer methods are cut in pieces | The channels are private, so nothing outside depends on the order |
| 42 | An integer operation with something that is no integer goes to `adaptToInteger:andSend:` of that object. Messages like `isFloat` to something from outside answer false | The analysis knows classes, not what a test like `n isNumber` has shown, so plain integers brought in all number classes: about 40 KB in `CTNewArray2D` | A library that defines its own numbers can define `adaptToInteger:andSend:`, as in Pharo |
| 43 | A program that is still too big becomes several deploys. Each passes the private names to the next on a channel made from the signer's `rho:rchain:deployerId` | Nobody else can name that channel, and nothing is published | The deploys need one key and one order. A library that stays on the chain for many programs (see 4) could use the same way |
| 44 | A pair from outside becomes an `Array` | A Smalltalk object is a pair inside the program, so a pair from outside could pass for any object or block | |

## What was learned about rholo

These shaped the output, and fixing them in rholo would help every compiler that targets it.

- The parser accepts 128 levels of nesting. Code in continuation-passing style reaches that after
  about 15 calls, so the compiler moves the rest of a long method to a contract of its own.
- A string literal has no escapes, so a `"` in it needs a URI literal and `.toString()`. js2rho
  wrote `\"`, which rholo rejects; this change fixes that for JavaScript too.
- Loading takes time quadratic in the number of contracts in one parallel composition. Groups of
  16 inside a `new` cut the start from 9 seconds to 1.
- The event log adds each event at the front of a vector, so long runs slow down as they go.
- There is no conversion from bytes or a code point to a string.
- One of several receivers that wait on one channel can be lost (rholo#765). Waiting processes are
  kept in lists instead, and one receiver takes all messages from outside.
- Limits met: 512 parts in one `|`, 100,000 reduction steps for a deploy.
