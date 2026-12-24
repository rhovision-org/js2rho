// @ts-check
// Split deeply nested processes.
//
// A method in continuation-passing style nests one level per message it sends, and rholo's parser
// stops at 128 levels, which a method of about 15 statements reaches. Where the nesting passes a
// limit, the rest of the process moves to a contract of its own that takes the variables it uses.
// This also keeps waiting continuations small, and rholo copies and hashes those at every step.
import { contract, send } from './rho.js';

/** @typedef {import('./rho.js').Proc} Proc */

/** What each construct costs of the parser's nesting limit, measured. */
const COST = { par: 0, new: 6, send: 0, for: 2.5, contract: 3, match: 4.5, if: 4.5, comment: 0, nil: 0, raw: 0 };
const BUDGET = 50; // leaves room for expressions and for what is around the piece

const strings = /"[^"]*"|`[^`]*`/g;
/** Identifiers in Rholang text. @param {string} text @returns {string[]} */
const idents = (text) => text.replace(strings, '""').match(/[A-Za-z_][A-Za-z0-9_']*/g) || [];

/** Words in a pattern that are not variables. */
const WORDS = new Set(['_', 'true', 'false', 'Nil', 'Bool', 'Int', 'String', 'Uri', 'ByteArray', 'Set', 'bundle']);
/** @param {string} pat @returns {Array<[string, 'proc']>} */
const procs = (pat) => idents(pat).filter((x) => !WORDS.has(x)).map((x) => [x, 'proc']);

/**
 * Variables a pattern binds: a bare name binds a name, `@pattern` binds processes.
 * @param {string} pat @returns {Array<[string, 'name' | 'proc']>}
 */
function bound(pat) {
  if (/^[A-Za-z_]\w*$/.test(pat)) return pat === '_' ? [] : [[pat, 'name']];
  return procs(pat);
}

/**
 * @param {Proc} proc the body of a contract
 * @param {Map<string, 'name' | 'proc'>} scope variables bound around it
 * @param {() => string} freshChannel
 * @param {(p: Proc) => void} emit receives the contracts that were split off
 * @param {number} [budget] how deep a piece may nest
 * @returns {Proc}
 */
export function outline(proc, scope, freshChannel, emit, budget = BUDGET) {
  /** @param {Proc} p @param {Set<string>} out free identifiers */
  const free = (p, out) => {
    const text = (/** @type {string} */ t) => idents(t).forEach((x) => out.add(x));
    switch (p.t) {
      case 'par': p.ps.forEach((q) => free(q, out)); break;
      case 'new': free(p.body, out); break;
      case 'send': text(p.chan); p.args.forEach(text); break;
      case 'for': p.binds.forEach((b) => { text(b.chan); }); free(p.body, out); break;
      case 'contract': text(p.name); free(p.body, out); break;
      case 'match': text(p.expr); p.cases.forEach((c) => free(c.body, out)); break;
      case 'if': text(p.cond); free(p.then, out); free(p.else, out); break;
      case 'comment': free(p.body, out); break;
      case 'raw': text(p.text); break;
      default:
    }
    return out;
  };

  /** @param {Proc} p @returns {boolean} */
  const small = (p) => p.t === 'send' || p.t === 'nil' || p.t === 'raw' || (p.t === 'par' && p.ps.every(small)) ||
    (p.t === 'match' && p.cases.every((c) => c.body.t === 'send'));

  /** @param {Proc} p @param {Map<string, 'name' | 'proc'>} env @param {number} depth @returns {Proc} */
  const go = (p, env, depth) => {
    if (depth > budget && !small(p)) {
      const used = [...free(p, new Set())].filter((x) => env.has(x));
      const chan = freshChannel();
      emit(contract(chan, used.map((x) => (env.get(x) === 'name' ? x : `@${x}`)), go(p, env, 0)));
      return send(chan, used.map((x) => (env.get(x) === 'name' ? `*${x}` : x)));
    }
    const d = depth + COST[p.t];
    /** @param {Array<[string, 'name' | 'proc']>} vars */
    const extend = (vars) => (vars.length ? new Map([...env, ...vars]) : env);
    switch (p.t) {
      case 'par':
        return { ...p, ps: p.ps.map((q) => go(q, env, d)) };
      case 'new':
        return { ...p, body: go(p.body, extend(p.decls.map((x) => [typeof x === 'string' ? x : x[0], 'name'])), d) };
      case 'for':
        return { ...p, body: go(p.body, extend(p.binds.flatMap((b) => b.pats.flatMap(bound))), d) };
      case 'contract':
        return { ...p, body: go(p.body, extend(p.params.flatMap(bound)), d) };
      case 'match':
        return { ...p, cases: p.cases.map((c) => ({ pat: c.pat, body: go(c.body, extend(procs(c.pat)), d) })) };
      case 'if':
        return { ...p, then: go(p.then, env, d), else: go(p.else, env, d) };
      case 'comment':
        return { ...p, body: go(p.body, env, d) };
      default:
        return p;
    }
  };
  return go(proc, scope, 0);
}
