# js2rho - JavaScript to Rholang

**work in progress** by [Dan Connolly][dckc]

[dckc]: http://www.madmode.com/

In the Agoric architecture, a JavaScript dialect is used to write [secure smart contracts
using object capabilities](https://agoric.com/documentation/ertp/guide/#introduction).
In the RChain architecture, [Rholang](https://rholang.github.io/) is used likewise.

Section 3. **INTERPRETING CAPABILITIES** of [Policies as Types][1307]
sketches compiling JavaScript to RHO-calculus.

`js2rho` is an exploration into the feasibility of taking smart contracts
written in JavaScript and compiling them to Rholang for interoperability
with RChain.


## Getting Started with js2rho.js

With [Node.js](https://nodejs.org/) 20 or later:

```bash
git clone https://github.com/rhovision-org/js2rho.git
cd js2rho
npm install
npm test
node bin/js2rho.js examples/hello_world.js
```

js2rho.js parses with [acorn](https://github.com/acornjs/acorn) (ESTree) and prints Rholang
for the [rholo](https://github.com/rhovision-org/rholo) node. [docs/subset.md](docs/subset.md)
lists the JavaScript it accepts and what each construct becomes.

```js
import { compileModule, toRholang } from 'js2rho';
import { linkFile } from 'js2rho/lib/link.js';

compileModule(jsSource);              // Rholang source
linkFile('main.js');                  // Rholang for a file and the modules it imports
toRholang(source, { fileName });      // either language in, Rholang out (Rholang unchanged)
```

### Smalltalk

`smalltalk2rho` compiles Smalltalk the same way. It reads Pharo and Cuis source files as they are:
libraries such as NeoCSV and NeoJSON run on rholo unmodified, checked with their own tests.

```bash
node bin/smalltalk2rho.js -e '(1 to: 10) inject: 0 into: [ :a :b | a + b ]'
node bin/smalltalk2rho.js path/to/library/src -e 'MyClass new run' > program.rho
```

See [docs/smalltalk.md](docs/smalltalk.md), and [docs/smalltalk-decisions.md](docs/smalltalk-decisions.md)
for the design choices.

### Newspeak

`newspeak2rho` compiles [Newspeak](https://newspeaklanguage.org/), the dialect of Smalltalk where
modules get everything they may use as arguments. It reads `.ns` files as they are, checked with
the tests of Newspeak's own class library.

```bash
node bin/newspeak2rho.js -e '3 + 4'
node bin/newspeak2rho.js test/newspeak/actors.ns > program.rho
```

See [docs/newspeak.md](docs/newspeak.md), and [docs/newspeak-decisions.md](docs/newspeak-decisions.md)
for the design choices.

### Libraries

Programs can import the libraries that come with js2rho, and Smalltalk classes. See
[Modules and libraries](docs/subset.md#modules-and-libraries).

```js
import { makeIssuerKit } from '@rhovision-org/js2rho/ertp/issuerKit.js';
import { Stack } from './stack.st';
```

A library can also be deployed once, for programs to share:
[Sharing the code of a library](docs/subset.md#sharing-the-code-of-a-library).

### Tests

`npm test` compiles every `examples/*.js`. [test/status.json](test/status.json) records how far
each one gets:

| status | meaning |
|---|---|
| `compiles` | translated completely; output must equal `test/golden/NAME.rho` |
| `invalid` | translated, but rholo's Rholang front end rejects the output |
| `partial` | translated with `TODO@@` placeholders for constructs not handled yet |
| `fails` | js2rho throws |

A status that changes in either direction fails the test, so progress is recorded on purpose:
run `npm run update-golden` and commit the new golden files and `status.json`.

`test/programs/*.js` are complete programs. With `RHOCHECK` set, each one is compiled and **run
on a fresh in-memory rholo runtime**. What it prints and returns must equal `NAME.out`.

To check and run the output with rholo's own parser, normalizer and runtime, build
[tools/rhocheck](tools/rhocheck) (Rust; needs `protoc`) and point `RHOCHECK` at it:

```bash
cargo build --release --manifest-path tools/rhocheck/Cargo.toml
RHOCHECK=tools/rhocheck/target/release/rhocheck npm test
```

`test/smalltalk/*.st` are Smalltalk programs, checked the same way. To run the tests of a published
Smalltalk library: `node tools/sunit.js --library NeoCSV`.
`test/newspeak/*.ns` are Newspeak programs; `node tools/minitest.js --library Collections` runs
Newspeak's own tests.

CI runs all of these.

## Getting started with tinyses.Parser

For the [Jessie][] dialect, we have a parser and abstract syntax tree
(AST) as a scala sum-of-products type.

[Jessie]: https://github.com/Agoric/Jessie/

```bash
sbt console
scala> tinyses.TestSimpleParser.main(Array())
/home/connolly/projects/tinyses2rho
trying statement at CharSequenceReader('[', ...)
trying block at CharSequenceReader('[', ...)
block --> [1.1] failure: '{' expected but '[' found
...
```

We're evaluating escalima for await syntax.


## Cross-chain iteroperability: IBC?

Another RChain interoperability approach is to use waterken / Q style message passing
between TinySES and RChain nodes.


## Static Types

Scala should provide a good platform to explore the hypothesis that Jessie
can be easily statically typed.

## Fuzz testing Jessie

A "fuzzer" to generate arbitrary Jessie programs should be straightforward using property testing libraries.


## Background

See also [bounty issue 427][427].

[427]: https://github.com/rchain/bounties/issues/427
[1307]: https://arxiv.org/pdf/1307.7766.pdf
