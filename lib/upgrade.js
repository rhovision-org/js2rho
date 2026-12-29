// @ts-check
// Vats whose code can be replaced after they are deployed (`--vat NAME`, then `--upgrade NAME`).
//
// A persistent contract can't be taken away, so an exo's methods can't be contracts on its own name
// if new code is to replace them. In such a vat an object's name has one contract that never changes.
// It looks in the cell of the object's class for the class's present code, and hands that the
// call, the object's state cell and its facets (INSTANCE). A class belongs to a label of a zone. When
// new code defines the label again, it puts its own code in the cell, and so in every object of the
// class (`js2rho:class` in lib/zone.js).
//
// New code runs in the vat that is there: it gets the names of the vat's runtime, with the turn, the
// zone and all, from a channel that only the deployer's key can make, [deployerId, "js2rho:vat", NAME].
// Its first turn runs the module and `buildRootObject`. If that throws, or leaves out a class that
// the last version had, the classes get their old code back.

import { raw } from './rho.js';
import { TURN, NEXT, ANSWER, SETTLE, OURS, local, thrown, thrownPattern, remoteThrow } from './vat.js';

/** `instance!(*cls, [[facet, *name], …], {facet: object, …}, *cell, answer, *ret)` puts an object's contracts on its names */
export const INSTANCE = 'js2rho_instance';
/** Which version of the code runs: a number in a cell. */
export const INCARNATION = 'js2rho_incarnation';
/** The cells of the classes in the vat's durable zone, a list in a cell. */
export const CLASSES = 'js2rho_classes';
/** The vat's durable zone, in a cell. */
export const ROOT_ZONE = 'js2rho_rootZone';
/** `commit!(root, *out)` ends the first turn of a version; `rollback!(e, *out)` undoes it. */
export const COMMIT = 'js2rho_commit';
export const ROLLBACK = 'js2rho_rollback';
/** What the deploy answered: it stays the same, and passes messages on to the present root object, in CURRENT. */
export const ROOT = 'js2rho_root';
export const CURRENT = 'js2rho_current';
/** Sends the vat's names where the next version finds them. */
export const PUBLISH = 'js2rho_publish';

/** In OURS, says that an object is an exo that looks up its calls itself. */
export const EXO = '"js2rho:exo"';

const error = (/** @type {string} */ m, name = 'Error') => thrown(`{"name": "${name}", "message": ${m}}`);

const MAX_ARGS = 10;

/**
 * @param {string} name of the vat @param {string} digest of the runtime
 * @param {string[]} names the runtime's names, for the next version
 */
export const upgradeRuntime = (name, digest, names) => raw(`// objects whose code can be replaced
new callClass in {
  contract callClass(cls, @facet, @args, ret, cell, @all) = {
    for (@c <<- cls) {
      if (c.get("calls").getOrElse(facet, Set()).contains([args.nth(0), args.length() - 1])) {
        @{c.get("code")}!(facet, args, *ret, *cell, all)
      } else {
        ret!(${error('"no such method, or not with this number of arguments, in " ++ c.get("label")', 'TypeError')})
      }
    }
  } |
  contract ${INSTANCE}(cls, @facets, @all, cell, @answer, ret) = {
    match facets {
      [[facet, self] ...rest] => {
        contract ${local('{bundle+{self}}')}(@m ...args) = {
          if (args.length() > 0) {
            callClass!(*cls, facet, [m] ++ args.slice(0, args.length() - 1), args.nth(args.length() - 1), *cell, all)
          }
        } |
        contract @self(@m ...args) = {
          if (args.length() > 0) {
            new go, r in { ${NEXT}!(*go) | for (_ <- go) {
              callClass!(*cls, facet, [m] ++ args.slice(0, args.length() - 1), *r, *cell, all) |
              for (@v <- r) { ${TURN}!(Nil) | ${ANSWER}!(v, args.nth(args.length() - 1)) }
            } }
          }
        } |
        for (@ours <- ${OURS}) {
          ${OURS}!(ours.union({{bundle+{self}}: Set(${EXO})})) |
          ${INSTANCE}!(*cls, rest, all, *cell, answer, *ret)
        }
      }
      _ => { ret!(answer) }
    }
  }
} |
// versions of the vat ${name}
${INCARNATION}!(1) | ${CLASSES}!([]) | ${CURRENT}!(Nil) |
${Array.from({ length: MAX_ARGS + 1 }, (_, n) => {
    const xs = Array.from({ length: n }, (__, i) => `a${i}`);
    return `contract ${ROOT}(${['@m', ...xs.map((x) => `@${x}`), 'ret'].join(', ')}) = { for (@o <<- ${CURRENT}) { @o!(${['m', ...xs, '*ret'].join(', ')}) } } |`;
  }).join('\n')}
contract ${PUBLISH}(at) = {
  new box in { at!("${digest}", *box) | box!(${names.map((x) => `*${x}`).join(', ')}) }
} |
new finish, missing, undo in {
  contract missing(@todo, @now, ret) = {
    match todo {
      [cls ...rest] => {
        for (@c <<- @cls) {
          if (c.get("incarnation") == now or c.get("code") == Nil) { missing!(rest, now, *ret) }
          else { ret!(c.get("label")) }
        }
      }
      _ => { ret!(Nil) }
    }
  } |
  contract finish(@root, out, at) = {
    match root {
      ${thrownPattern('e')} => { ${ROLLBACK}!(e, *out, *at) }
      _ => {
        for (@now <<- ${INCARNATION}; @all <<- ${CLASSES}) {
          new r in {
            missing!(all, now, *r) |
            for (@label <- r) {
              match label {
                Nil => {
                  for (_ <- ${CURRENT}) {
                    ${CURRENT}!(root) | ${PUBLISH}!(*at) | out!(bundle+{*${ROOT}}) | ${TURN}!(Nil)
                  }
                }
                _ => {
                  ${ROLLBACK}!({"name": "Error", "message": "this version does not define " ++ label ++ ", which objects of the last one belong to"}, *out, *at)
                }
              }
            }
          }
        }
      }
    }
  } |
  contract ${COMMIT}(@root, out, at) = {
    match root {
      {"js2rho:promise": _} => {
        new r, go in {
          ${TURN}!(Nil) | ${SETTLE}!(root, *r) |
          for (@v <- r) { ${NEXT}!(*go) | for (_ <- go) { finish!(v, *out, *at) } }
        }
      }
      _ => { finish!(root, *out, *at) }
    }
  } |
  contract undo(@todo, @now, ret) = {
    match todo {
      [cls ...rest] => {
        for (@c <- @cls) {
          if (c.get("incarnation") == now) { @cls!(c.get("last")) } else { @cls!(c) } |
          undo!(rest, now, *ret)
        }
      }
      _ => { ret!(Nil) }
    }
  } |
  contract ${ROLLBACK}(@e, out, at) = {
    for (@now <<- ${INCARNATION}; @all <<- ${CLASSES}) {
      new r in {
        undo!(all, now, *r) |
        for (_ <- r) {
          for (@root <<- ${CURRENT}) { match root { Nil => { Nil } _ => { ${PUBLISH}!(*at) } } } |
          out!(${remoteThrow('e')}) | ${TURN}!(Nil)
        }
      }
    }
  }
}`);
