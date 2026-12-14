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

compileModule(jsSource);              // Rholang source
toRholang(source, { fileName });      // either language in, Rholang out (Rholang unchanged)
```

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

CI runs both.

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
