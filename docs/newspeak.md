# Newspeak to Rholang

`newspeak2rho` compiles [Newspeak](https://newspeaklanguage.org/) to one Rholang program for the
[rholo](https://github.com/rhovision-org/rholo) node. It reads the `.ns` files that
[Primordial Soup](https://github.com/newspeaklanguage/primordialsoup) keeps in git as they are, with
no edits. [newspeak-decisions.md](newspeak-decisions.md) records the design choices and the limits.

Newspeak is a dialect of Smalltalk with no global names. A top-level class is a module definition: it
can use only what its factory gets as arguments. So a module holds exactly the authority it was
handed, the rule that Rholang has for names and Jessie has for objects.

```bash
node bin/newspeak2rho.js -e '3 + 4' > sum.rho
node bin/newspeak2rho.js app.ns module.ns > program.rho
node bin/newspeak2rho.js JSON.ns -e "(JSON usingPlatform: platform) decode: '[1, 2]'" > program.rho
```

```js
import { compileNewspeak } from 'js2rho/lib/newspeak/index.js';
const { rholang, warnings } = compileNewspeak([{ src, fileName: 'app.ns' }]);
```

## A program

An application is a class with the factory `packageUsing:` and a method `main:args:`, as in
Primordial Soup. The factory gets the manifest, which has the other top-level classes in the files.
`main:args:` gets the platform, which is all the authority there is, but for `out`: any object can
print, as in Primordial Soup.

```smalltalk
class Greeter packageUsing: manifest = () (
	public main: platform args: args = ('hello' out)
) : ()
```

`out` prints to `rho:io:stdout`. An exception that nobody handles goes to `rho:io:stderr`, and to
`rho:rchain:deployId` as `{"js2rho:throw": text}`, as in the JavaScript compiler. With `-e CODE` that
code runs instead of an application. It can name the top-level classes and `platform`, and the value
of its last statement goes to `rho:rchain:deployId`.

| Option | |
|---|---|
| `--app NAME` | the application to run, when the files have several |
| `--readable` | keep line breaks, indentation and long names |
| `--stats` | print the size of the result |
| `--keep-all` | compile every loaded class, not only what the program can reach |

## The language

Everything in the language is supported except mirrors and activation objects: nested classes,
mixins and inheritance from a nested class, lazy slots (`|| ... ||`), `outer`, implicit receivers,
`public`, `protected` and `private`, setter sends, cascades, exceptions with `resume:`, `retry`,
`return:` and `ensure:`, and `^` from inside a closure. Types in angle brackets are comments.

## Actors and promises

`x <-: foo: 1` is an eventual send, which answers a promise. Each actor runs one turn at a time.
Objects of other actors are far references, which take eventual sends only.

```smalltalk
bank = ((platform actors Actor named: 'bank') seed: Bank) <-: new.
bank <-: deposit: 10.
Promise when: (bank <-: balance) fulfilled: [:n | n out].
Promise when: (bank <-: withdraw: 100) fulfilled: [:n | n out] broken: [:e | e messageText out].
```

See [test/newspeak/actors.ns](../test/newspeak/actors.ns) for a program that runs. In
`platform actors` are `Actor`, `Promise`, `Resolver` and `Timer`.

## Other Rholang programs

`platform rholang` is an addition for programs on the block chain:

| | |
|---|---|
| `platform rholang at: 'rho:io:stdout'` | a system name, or a name in the registry |
| `platform rholang export: object` | a name that code outside can send messages to |
| `platform rholang tell: name with: {a. b}` | send data to a name that does not answer |

A name from outside takes eventual sends: `purse <-: deposit: payment` is
`purse!("deposit", payment, *ret)`, the way a JavaScript method `deposit(payment)` compiled by js2rho is
called, and the answer resolves the promise. An exported object answers to its public methods, by the
full selector and by the first keyword. See [test/newspeak/outside.ns](../test/newspeak/outside.ns).

## What was checked

Newspeak's own tests, unmodified, from Primordial Soup, each test in a program of its own:

```bash
node tools/minitest.js --library Collections
```

| Suite | Tests | Pass | Left out because |
|---|---|---|---|
| AccessModifiers | 87 | 87 |  |
| Actors | 81 | 78 | 2 wait in a loop for the clock, 1 selector made at run time |
| Collections | 65 | 63 | loops over 10,000 elements |
| JSON | 20 | 20 |  |
| Kernel | 317 | 292 | 16 for decimal floats, 5 fill the heap, 2 for floats in a ByteArray, 1 selector made at run time, 1 slow |
| Random | 5 | 5 |  |
| Time | 15 | 9 | 4 wait in a loop for the clock, 2 ask for the date |

[test/newspeak/libraries.json](../test/newspeak/libraries.json) names the tests that are left out,
with the reason for each. CI runs all the others.

## Size

rholo refuses a deploy over 128 KiB. The output holds only the methods that the program can reach,
with short names and no spaces (`lib/minify.js`).

| Program | KB |
|---|---|
| `3 + 4` | 14 |
| `HelloApp` | 14 |
| `test/newspeak/*.ns` | 14 to 95 |
| Splay, Richards, DeltaBlue (Primordial Soup's benchmarks) | 90, 107, 130 |
| `JSON decode:` | 115 |
| the tests above | 44 to 137; a few of the JSON ones are over the limit |

`platform rholang export:` and a selector made at run time keep more methods, since anybody may call
them. DeltaBlue, Richards and the other benchmarks compile, but did not finish in 50 seconds each.
