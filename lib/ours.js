// @ts-check
// Which functions and objects are this vat's own.
//
// A call without `E` goes to a channel that only the vat can make, `local(value)`. If nobody
// listens there, no answer comes and the turn never ends. So a call to a value that the compiler
// does not know looks first in OURS, a map from each function and object that the program passes
// around to the calls it takes: `[2]` for a function of two arguments, `["get", 1]` for a method.
// (JavaScript ignores extra arguments, and has undefined for missing ones; these are refused here.)

import { par, send, for_, str } from './rho.js';
import { OURS, VAT, local } from './vat.js';

/** @typedef {import('./rho.js').Proc} Proc */

/** The call of method `m`, or of a function if it is null, with n arguments. @param {string | null} m @param {number} n */
export const shape = (m, n) => (m === null ? `[${n}]` : `[${str(m)}, ${n}]`);

/** The map in `s` with more entries. @param {string} s @param {string} entries */
const adding = (s, entries) => `${s}.union({${entries}})`;
const entry = (/** @type {string} */ value, /** @type {Iterable<string>} */ shapes) => `${value}: Set(${[...shapes].join(', ')})`;

/**
 * Rholang text that goes on with `body` once the vat knows these objects as its own.
 * @param {Array<[string, Record<string, number>]>} objects values, and their methods with the number of arguments
 * @param {string} body
 */
export const enrolled = (objects, body) => {
  const entries = objects.map(([v, methods]) => entry(v, Object.entries(methods).map(([m, n]) => shape(m, n))));
  return `for (@ours <- ${OURS}) { ${OURS}!(${adding('ours', entries.join(', '))}) | ${body} }`;
};

const PREFIX = local('');
const START = PREFIX.slice(0, -2);
/** The value a local channel belongs to, and its name if it has one. @param {string} chan */
function target(chan) {
  if (!chan.startsWith(START)) return null;
  const value = chan.slice(START.length, -2);
  const m = value.match(/^(?:\*(\w+)|\{bundle\+\{\*(\w+)\}\})$/);
  return m ? { value, name: m[1] || m[2] } : null;
}

/** The parts of a process: its text, and the processes in it. @param {Proc} p @returns {{ text: string[], in: Proc[] }} */
function parts(p) {
  switch (p.t) {
    case 'par': return { text: [], in: p.ps };
    case 'new': case 'comment': return { text: [], in: [p.body] };
    case 'send': return { text: target(p.chan) ? p.args : [p.chan, ...p.args], in: [] };
    case 'for': return { text: p.binds.map((b) => b.chan), in: [p.body] };
    case 'contract': return { text: [], in: [p.body] };
    case 'match': return { text: [p.expr], in: p.cases.map((c) => c.body) };
    case 'if': return { text: [p.cond], in: [p.then, p.else] };
    case 'raw': return { text: [p.text], in: [] };
    default: return { text: [], in: [] };
  }
}

/** @param {Proc} p @param {(p: Proc) => Proc} f @returns {Proc} p with f applied to the processes in it */
function mapIn(p, f) {
  switch (p.t) {
    case 'par': return { ...p, ps: p.ps.map(f) };
    case 'new': case 'comment': case 'for': case 'contract': return { ...p, body: f(p.body) };
    case 'match': return { ...p, cases: p.cases.map((c) => ({ ...c, body: f(c.body) })) };
    case 'if': return { ...p, then: f(p.then), else: f(p.else) };
    default: return p;
  }
}

/**
 * Refuse calls that a function or object of the program doesn't take, and, if `enroll`, add those
 * that are used as values to OURS where they are made.
 * @param {Proc} proc @param {boolean} enroll @param {(stem: string) => string} fresh
 * @param {(what: string) => Error} refuse
 * @param {Map<string, Set<string>>} [elsewhere] names of functions and objects that a module
 *   compiled apart from this one makes, and the calls they take
 * @returns {{ proc: Proc, shapes: (name: string) => Set<string> | undefined }} the calls that what
 *   a name stands for takes
 */
export function ours(proc, enroll, fresh, refuse, elsewhere = new Map()) {
  /** @type {Map<string, { value: string, shapes: Set<string> }>} */
  const made = new Map([...elsewhere].map(([name, shapes]) => [name, { value: '', shapes: new Set(shapes) }]));
  const shapesOf = (/** @type {string} */ name) => {
    const it = made.get(name);
    return it && it.shapes;
  };
  /** @type {Set<string>} */
  const values = new Set();
  /** @type {Array<{ name: string, args: string[] }>} */
  const calls = [];
  /** @param {Proc} p */
  const look = (p) => {
    const t = p.t === 'contract' ? target(p.name) : p.t === 'send' ? target(p.chan) : null;
    if (t && p.t === 'contract') {
      const { shapes } = made.get(t.name) || { shapes: new Set() };
      const xs = p.params.slice(0, -1);
      const m = xs.length && xs[0].match(/^@("[^"]*")$/);
      shapes.add(m ? `[${m[1]}, ${xs.length - 1}]` : `[${xs.length}]`);
      made.set(t.name, { value: t.value, shapes });
    }
    if (t && p.t === 'send') calls.push({ name: t.name, args: p.args.slice(0, -1) });
    const { text, in: ps } = parts(p);
    for (const x of text) for (const [, name] of x.matchAll(/\*(\w+)/g)) values.add(name);
    ps.forEach(look);
  };
  look(proc);

  for (const { name, args } of calls) {
    const { shapes } = made.get(name) || { shapes: new Set() };
    const n = args.length;
    if (shapes.has(`[${n}]`) || (n > 0 && shapes.has(`[${args[0]}, ${n - 1}]`))) continue;
    const m = n > 0 && [...shapes].every((s) => s.startsWith('["')) && args[0].match(/^"([^"]*)"$/);
    throw refuse(m ? `calling ${name.replace(/_\d+$/, '')}.${m[1]} with ${n - 1} arguments: it has no such method`
      : `calling ${name.replace(/_\d+$/, '')} with ${n} arguments: it takes another number of them`);
  }
  if (!enroll) return { proc, shapes: shapesOf };

  /** @param {Proc} p @returns {Proc} */
  const add = (p) => {
    const q = mapIn(p, add);
    if (q.t !== 'new') return q;
    const entries = q.decls.flatMap((d) => {
      const it = typeof d === 'string' && values.has(d) && made.get(d);
      return it ? [entry(it.value, it.shapes)] : [];
    });
    if (!entries.length) return q;
    const s = fresh('ours');
    return { ...q, body: for_([{ pats: [`@${s}`], chan: OURS }], par(send(OURS, [adding(s, entries.join(', '))]), q.body)) };
  };
  return { proc: add(proc), shapes: shapesOf };
}
