# f1r3lang to Rholang

[f1r3lang](https://f1r3lang.ai/) is F1R3FLY's successor to Rholang. It adds guards on receives
(`where`), channels typed by a declared language (`Theory`), conditions on what a term can do next,
and cost membranes. `f1r3lang2rho` translates it to plain Rholang that runs on
[rholo](https://github.com/rhovision-org/rholo) as it is.

```bash
node bin/f1r3lang2rho.js program.rho > out.rho
node bin/f1r3lang2rho.js lang.theory program.rho > out.rho     # with the theories its channels use
```

```js
import { compileF1r3lang } from '@rhovision-org/js2rho/lib/f1r3lang/index.js';
compileF1r3lang(source, { theories: [theorySource], closed: false, dropSeals: false, warn: console.error });
```

A program is translated or refused; a refusal names the line and the construct.

## What becomes of each feature

| f1r3lang | On rholo |
|---|---|
| sends, receives, joins, contracts, `new`, `let`, `if`, `match`, bundles, `!?` | the same Rholang |
| `123n` | `BigInt(123)` |
| `where x == v`, `v` a literal or known before the receive | a pattern, `@{x /\ v}` |
| any other Boolean `where` on a receive | see [Guards](#guards) |
| `where` on a `match` case | an `if` that goes on to the next case |
| `new s : T`, terms, `${x}` | see [Terms](#terms) |
| `where x matches cond`, `<\|K\|> cond` | see [Conditions](#conditions) |
| `{% P %}[s]`, seals on receives and guards | refused, as rholo charges only the deployer; `--drop-seals` leaves them out, with a warning |
| `3i32`, `1.5f64`, `2r`, `1.5p2`, PathMaps, zippers, functions, token stacks | refused: rholo has no such values |
| `rho:ai:…` and other system channels rholo does not serve | a new name that nothing answers on, with a warning |
| `agent`, `try`, collection sorts such as `List(…)` in a theory | not translated yet |

rholo itself needs no change for any of the translated rows. The refused rows do need one.

## Guards

A receive whose guard fails must leave the message where it is, and Rholang has no such receive.
Taking the message, testing it and putting it back would work only until nothing matches; then it
never stops. So the messages of a guarded channel get an id:

- What is sent on the channel goes through a contract, `f1r3_put`, that sends it with a new id and
  shows it to each guarded receive on the channel.
- A guarded receive tests what it is shown, without taking anything.
- When the test holds, it takes exactly that message by its id, in one Rholang join. For a guarded
  `&`, the join takes one message from every channel, or none.

Unguarded receives on the same channel take the message as before. Channels with no guarded receive
are not touched, and a program that has none gets no added code.

As in f1r3lang, a guard whose operands have the wrong types, that overflows or that divides by zero
does not hold, and is not an error. A method call in a guard is refused, since on F1R3FLY's node
such a guard never holds.

**The channel must be the program's own.** Every send on a guarded channel has to go through
`f1r3_put`, so the translator follows where the channel's name goes. It refuses a guard, other than
an equality, on a channel that

- has a public name such as `@"price"`. If no other program uses that name, say so with `--closed`;
- is sent to a system channel, or comes from one;
- is handed out in a bundle;
- has a computed name such as `@[*x, 1]`.

A guarded persistent receive takes a persistent send (`x!!(v)`) once, not for ever.

## Terms

Theories are compiled in. Give the `.theory` files to the translator with the program that uses
them; there is no install on chain, and `rho:f1r3lang:theory:install` is refused.

A term is a list that starts with its constructor. A bound variable is `["^", n]`, with n counting
binders outwards, so that terms equal up to renaming are the same list. On a typed channel a term
travels with its sort:

| f1r3lang | Rholang |
|---|---|
| ``s!(Lambda:Term`(lam x. x)`)`` | `s!(["Term", ["Lam", ["^", 0]]])` |
| ``for (@Lambda:Term`(${f} ${a})` <- s)`` | `for (@["Term", ["App", f, a]] <- s)` |
| ``for (@Forage:Specimen`${x}` <- s)`` | `for (@["Specimen", x] <- s)` |

The sort rules 1 to 7 of f1r3lang are checked. A hole that repeats is a guard that asks for equal
terms. As on a node today, equations are read and not applied.

## Conditions

A template is a pattern. For `<|K|> cond`, the translator writes one contract for each theory,
`f1r3_step_NAME`, that answers every term one rewrite away; the guard holds if one of them satisfies
`cond`. As on a node, conditions are refused on sorts that can hold a binder, and on a theory with a
rewrite whose left side repeats a variable.

## How it was checked

The programs in `test/f1r3lang` were run on both rholo and F1R3FLY's own interpreter
([f1r3node-rust](https://github.com/F1R3FLY-io/f1r3node-rust), branch `f1r3lang-ca/integration` at
`575e9d9`, built with `f1r3lang-ddl`). They print the same, apart from three things:

- **A receive guard that uses a variable from outside its receive**, such as
  `for (@x <- a ; @y <- b where y < x)`. F1R3FLY's
  [documentation](https://github.com/F1R3FLY-io/f1r3node-rust/blob/master/docs/rholang/08-channels-and-concurrency.md)
  says the guard sees `x`. In that build it never holds unless it is on a `match` case. The
  translation does what the documentation says. (`listen` in `channels.rho`; `sequence` and `equal`
  in `guards.rho`.)
- `seals.rho` was run on rholo only. The stand-alone interpreter accepts a seal only from a signer of
  the deployment, and it has none.
- A BigInt prints as `6n` there and `BigInt(6)` on rholo.

The examples published on f1r3lang.ai for receive guards, `match` guards, typed channels and the
Forage theory were translated and run the same way, and printed the same. They are not copied here
because of their licence. The site's condition example was run on rholo only, with `--drop-seals`,
and does what its page says. No F1R3FLY public node was used.

rholo's integers do not overflow outside a guard: they go on as BigInt, where f1r3lang's stop the
deploy.
