// @ts-check
// Find out which parts of a compiled Smalltalk program can run.
//
// The compiler first takes every method whose selector is sent somewhere and whose class is used
// somewhere. That is far too much: `=` is sent everywhere, so every `=` of the base library comes
// along, with all it needs. This module runs the generated Rholang on sets of possible values
// instead of values (a control flow analysis) and reports what was reached: the contracts, the cases
// of each `match`, and for each send, which methods can answer it. It works on Rholang, so it needs
// to know nothing about Smalltalk, except how a dispatcher picks a method by class.
//
// The sets only grow, and each contract is run again when something it read has grown, until nothing
// changes. Every value the program can have must be in the sets, or code that is needed would be
// left out. So anything not understood throws `Unsupported`, and the compiler then keeps everything.
//
// An abstract value is a sorted array of ids of atoms. An atom stands for one or more values:
//   scalars        an integer written in the program has an atom of its own, and `int` is any integer.
//                  Strings that name classes and the like are told apart;
//                  `other` is any other known string, and `string` any string at all
//   name           what one `new` makes, told apart by the instance of the contract that ran it
//   tuple, list, map   made at one place in the code; the parts are cells, which grow
//   tail           a list without its first elements
//   outside...     values that come from outside the program. A pair could pass for an object, so it
//                  is told apart from other tuples
import { parseExpr, parseParam, parseProc, Unsupported } from '../rho-parse.js';

/**
 * @typedef {import('../rho.js').Proc} Proc
 * @typedef {import('../rho-parse.js').Expr} Expr
 * @typedef {number[]} Value
 * @typedef {{ v: Value, deps: Set<Instance>, flows?: Set<Cell>, escaped?: boolean }} Cell whatever comes into it also
 *   goes to the cells in `flows`, and the instances in `deps` run again
 * @typedef {{ arities: Map<number, Cell[]>, contracts: Installed[], changed: Cell, escaped: Cell, read?: boolean }} Channel
 * @typedef {{ params: { pat: Expr | null, rest: Expr | null }[], body: Proc, env: Env, id: number, kind: string, contexts: number, dispatch?: Dispatch }} Installed
 * @typedef {Record<string, Value>} Env
 * @typedef {{ con: Installed, ctx: string, id: number, args: Cell[], queued: boolean }} Instance
 * @typedef {{ selector: string, internal: boolean, answers: (tag: string) => string[] | null, miss: Proc, other: Proc, args: string[], used: Set<string>, natives: Set<string>, others: boolean, dynamic: boolean, found: Map<string, string> }} Dispatch
 *   `used` has the classes of the receivers that are pairs, `natives` of those that are plain values.
 *   `answers` gives the constant part of the name of the method that instances of a class run, and
 *   `found` keeps it, or '' for none
 * @typedef {{ t: string, id: number, s?: string, chan?: Channel, es?: Cell[], pre?: Cell[], gen?: Cell, of?: number, from?: number,
 *   ents?: Map<string, Cell>, keys?: Cell, vals?: Cell, derived?: boolean }} Atom
 */

/** What `match` tests with one class name each: the values that are not pairs. */
const NATIVE_TAGS = { int: 'SmallInteger', literal: 'SmallInteger', true: 'True', false: 'False', nil: 'UndefinedObject', bigint: 'LargePositiveInteger' };

/** Between the constant parts of a channel's name. */
const SEP = '\n';

/** Longer lists do not keep their elements apart. */
const MAX_LIST = 40;

/** What `match` with several values tells apart. */
const MAX_BOXES = 64;

/** How many callers of a runtime helper are told apart. */
const MAX_CONTEXTS = 12;

/** @type {Value} */
const NONE = [];

/** @param {Value} a @param {Value} b @returns {Value} `a` itself when `b` adds nothing */
function union(a, b) {
  if (a === b || !b.length) return a;
  if (!a.length) return b;
  let i = 0;
  let missing = false;
  for (const x of b) {
    while (i < a.length && a[i] < x) i += 1;
    if (a[i] !== x) {
      missing = true;
      break;
    }
  }
  if (!missing) return a;
  const out = [];
  i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (j >= b.length || a[i] < b[j]) out.push(a[(i += 1) - 1]);
    else {
      if (a[i] === b[j]) i += 1;
      out.push(b[(j += 1) - 1]);
    }
  }
  return out;
}

const STRING_METHODS = new Set(['toString', 'toUpperCase', 'toLowerCase', 'capitalize', 'trim', 'replace', 'join', 'format', 'interpolate']);
const INT_METHODS = new Set(['length', 'size', 'indexOf', 'toInt']);
const BOOL_METHODS = new Set(['contains', 'startsWith', 'endsWith']);
const BIT_METHODS = new Set(['bitAnd', 'bitOr', 'bitXor', 'shiftLeft', 'shiftRight', 'toBigInt', 'pow', 'abs']);
const BYTES_METHODS = new Set(['toByteArray', 'toUtf8Bytes']);
const COMPARISONS = new Set(['<', '<=', '>', '>=', 'matches']);

/**
 * @param {Proc[]} procs the program: contracts and the processes beside them
 * @param {object} opts
 * @param {Map<Proc, Pick<Dispatch, 'selector' | 'internal' | 'answers' | 'miss' | 'other' | 'args'>>} opts.dispatchers the contracts that pick a method
 * @param {Map<Proc, 'primitive' | 'method' | 'block'>} opts.kinds how to tell the runs of a contract apart
 * @param {Iterable<string>} opts.names strings to tell apart: the names of classes and selectors
 * @param {string[]} opts.system names bound outside, such as `stdout`
 * @param {number} [opts.budget] give up after this many runs of contracts
 */
export function followProgram(procs, { dispatchers, kinds, names, system, budget = 60000 }) {
  /** @type {Atom[]} */
  const atoms = [];
  /** @type {Map<string, Atom>} */
  const interned = new Map();
  /** @param {string} key @param {string} t @param {(a: Atom) => void} [fill] @returns {Atom} */
  const atom = (key, t, fill) => {
    let a = interned.get(key);
    if (!a) {
      a = { t, id: atoms.length };
      atoms.push(a);
      interned.set(key, a);
      if (fill) fill(a);
    }
    return a;
  };
  /** @param {string} t @returns {Value} */
  const scalar = (t) => [atom(t, t).id];
  const INT = scalar('int');
  const BIGINT = scalar('bigint');
  const TRUE = scalar('true');
  const FALSE = scalar('false');
  const NIL = scalar('nil');
  const BYTES = scalar('bytes');
  const URI = scalar('uri');
  const OTHER = scalar('other'); // a string that is none of `known`
  const STRING = scalar('string');
  const ST = scalar('st');
  const OUT_NAME = scalar('outsideName');
  const BOOL = union(TRUE, FALSE);
  const NUMBER = union(INT, BIGINT);
  const OUTSIDE = [INT, BIGINT, BOOL, NIL, BYTES, URI, STRING, OUT_NAME, scalar('outsideList'), scalar('outsideMap'), scalar('outsidePair'), scalar('outsideTuple')].reduce(union, NONE);

  /** @param {string} n */
  const literalInt = (n) => [atom(`int ${n}`, 'literal', (a) => { a.s = n; }).id];
  const isInt = (/** @type {Atom} */ a) => a.t === 'int' || a.t === 'literal';

  const known = new Set(names);
  /** @param {string} s @returns {Value} */
  const constant = (s) => (known.has(s) ? [atom(`"${s}`, 'const', (a) => { a.s = s; }).id] : OTHER);

  // ------------------------------------------------------------------- cells

  /** @type {Instance[]} */
  let queue = [];
  /** @type {Instance} the instance that runs */
  let current;
  /** @param {Instance} i */
  const wake = (i) => {
    if (!i.queued) {
      i.queued = true;
      queue.push(i);
    }
  };
  /** @param {Value} [v] @returns {Cell} */
  const cell = (v = NONE) => ({ v, deps: new Set() });
  /** @param {Cell} c @returns {Value} */
  const read = (c) => {
    c.deps.add(current);
    return c.v;
  };
  /** @param {Cell} c @param {Value} v */
  const add = (c, v) => {
    const all = union(c.v, v);
    if (all === c.v) return;
    c.v = all;
    c.deps.forEach(wake);
    if (c.escaped) escape(v);
    if (!c.flows) return;
    moving.push(c);
    if (moving.length > 1) return; // the loop below, in a caller, comes to it
    for (let i = 0; i < moving.length; i += 1) for (const to of moving[i].flows || []) add(to, moving[i].v);
    moving.length = 0;
  };
  /** @type {Cell[]} cells that grew and have yet to pass it on */
  const moving = [];
  /** From now on `to` holds all that `from` holds. @param {Cell} from @param {Cell} to */
  const link = (from, to) => {
    if (from === to || from.flows?.has(to)) return;
    if (!from.flows) from.flows = new Set();
    from.flows.add(to);
    add(to, from.v);
  };

  /** @returns {Channel} */
  const channel = () => ({ arities: new Map(), contracts: [], changed: cell(), escaped: cell() });
  /** @type {Map<string, Channel>} channels with a compound name, by its constant parts */
  const keyed = new Map();
  /** @param {string} key */
  const keyedChannel = (key) => {
    let c = keyed.get(key);
    if (!c) keyed.set(key, (c = channel()));
    return c;
  };
  /** @param {Channel} c @param {number} n */
  const contents = (c, n) => {
    let cs = c.arities.get(n);
    if (!cs) {
      cs = Array.from({ length: n }, () => cell());
      if (c.escaped.v.length) for (const x of cs) escapeCell(x);
      c.arities.set(n, cs);
    }
    return cs;
  };

  // --------------------------------------------------- what outside can reach

  /** @param {Cell} c */
  const escapeCell = (c) => {
    if (c.escaped) return;
    c.escaped = true;
    escape(c.v);
  };
  /** Outside gets `v`: it can read what is in it, and use the names. @param {Value} v */
  const escape = (v) => {
    for (const id of v) {
      const a = atoms[id];
      if (a.t === 'st') throw new Unsupported('the private name leaves the program');
      if (a.chan) {
        if (a.chan.escaped.v.length) continue;
        add(a.chan.escaped, TRUE);
        for (const cs of a.chan.arities.values()) cs.forEach(escapeCell);
        for (const con of a.chan.contracts) fromOutside(con);
      }
      if (a.t === 'tail') escape([/** @type {number} */ (a.of)]);
      for (const cs of [a.es, a.pre, a.ents && [...a.ents.values()]]) if (cs) cs.forEach(escapeCell);
      for (const c of [a.gen, a.keys, a.vals]) if (c) escapeCell(c);
    }
  };
  /** @param {Installed} con */
  const fromOutside = (con) => invoke(con, con.params.map(() => OUTSIDE), 'outside', con.params.some((p) => p.rest) ? atomOf('outsideList') : undefined);
  /** @param {string} t */
  const atomOf = (t) => [/** @type {Atom} */ (interned.get(t)).id];

  // --------------------------------------------------------- lists and maps

  // A list has either `pre`, one cell for each element, or `gen`, one cell for all of them.

  /** The cells that hold the elements of a list. @param {number} id @returns {Cell[]} */
  const elementCells = (id) => {
    const a = atoms[id];
    if (a.t === 'outsideList') return [outside];
    if (a.gen) return [a.gen];
    return a.of === undefined ? a.pre || [] : (atoms[a.of].pre || []).slice(Math.max(0, a.from || 0));
  };
  const outside = cell(OUTSIDE);
  /** The cells for element `i`. @param {number} id @param {number} i */
  const cellsAt = (id, i) => {
    const a = atoms[id];
    const from = a.from || 0;
    const { pre } = a.of === undefined ? a : atoms[a.of];
    return !pre || from < 0 ? elementCells(id) : pre.slice(i + from, i + from + 1);
  };
  /** @param {Cell[]} cs @returns {Value} */
  const readAll = (cs) => cs.reduce((v, c) => union(v, read(c)), NONE);
  /** @param {number} id */
  const elements = (id) => readAll(elementCells(id));
  /** @param {number} id @param {number} i */
  const elementAt = (id, i) => readAll(cellsAt(id, i));
  /** The least and greatest length of a list. @param {number} id @returns {[number, number]} */
  const lengths = (id) => {
    const a = atoms[id];
    if (a.t === 'outsideList') return [0, Infinity];
    if (a.gen) return [0, read(a.gen).length ? Infinity : 0];
    const from = a.from || 0;
    const n = /** @type {Cell[]} */ (a.of === undefined ? a.pre : atoms[a.of].pre).length;
    return from < 0 ? [0, n] : [n - from, n - from];
  };
  /** The list without its first `n` elements; without any of its elements when `n` is negative. @param {number} id @param {number} n @returns {number} */
  const tail = (id, n) => {
    const a = atoms[id];
    if (a.t === 'outsideList' || n === 0 || a.gen) return id;
    const of = a.of === undefined ? id : a.of;
    const from = n < 0 || (a.from || 0) < 0 ? -1 : n + (a.from || 0);
    return atom(`tail ${of} ${from}`, 'tail', (t) => {
      t.of = of;
      t.from = from;
    }).id;
  };
  const isList = (/** @type {Atom} */ a) => a.t === 'list' || a.t === 'tail' || a.t === 'outsideList';
  const isMap = (/** @type {Atom} */ a) => a.t === 'map' || a.t === 'outsideMap';
  const isString = (/** @type {Atom} */ a) => a.t === 'const' || a.t === 'other' || a.t === 'string';

  /**
   * What a map holds under the keys `ks`, and whether it surely holds something for each.
   * @param {number} id @param {Value | null} ks null for all keys @returns {{ v: Value, sure: boolean }}
   */
  const mapGet = (id, ks) => {
    const a = atoms[id];
    if (a.t === 'outsideMap') return { v: OUTSIDE, sure: false };
    const ents = /** @type {Map<string, Cell>} */ (a.ents);
    let v = read(/** @type {Cell} */ (a.vals));
    let sure = !!ks && !a.derived;
    if (!ks || ks.some((k) => atoms[k].t !== 'const')) for (const c of ents.values()) v = union(v, read(c));
    for (const k of ks || []) {
      const c = atoms[k].t === 'const' && ents.get(/** @type {string} */ (atoms[k].s));
      if (c) v = union(v, read(c));
      else sure = false;
    }
    return { v, sure };
  };
  /** @param {number} id @returns {Value} */
  const mapKeys = (id) => {
    const a = atoms[id];
    if (a.t === 'outsideMap') return OUTSIDE;
    read(/** @type {Cell} */ (a.vals)); // which changes when a key is added
    return [.../** @type {Map<string, Cell>} */ (a.ents).keys()].reduce((v, k) => union(v, constant(k)), read(/** @type {Cell} */ (a.keys)));
  };

  // ------------------------------------------------------------- expressions

  /** The place in the code that makes a value: its process, which part of it, and the instance. */
  let place = '';
  /** @type {WeakMap<object, number>} */
  const numbers = new WeakMap();
  let numbered = 0;
  /** @param {object} o */
  const number = (o) => {
    let n = numbers.get(o);
    if (n === undefined) numbers.set(o, (n = numbered += 1));
    return n;
  };
  /** @param {Value} v */
  const simple = (v) => v.length === 1 && !atoms[v[0]].chan && ['int', 'literal', 'bigint', 'true', 'false', 'nil', 'const', 'other', 'string', 'st'].includes(atoms[v[0]].t);

  /** @param {string} key @param {Value[]} es @returns {Value} */
  const tuple = (key, es) => {
    if (es.some((e) => !e.length)) return NONE;
    const k = es.every(simple) ? `tuple ${es.join(',')}` : `tuple ${key}/${es.length}`;
    const a = atom(k, 'tuple', (t) => { t.es = es.map(() => cell()); });
    es.forEach((e, i) => add(/** @type {Cell[]} */ (a.es)[i], e));
    return [a.id];
  };
  /** A list that begins with `es` and goes on with one of the lists `rest`. @param {string} key @param {Value[]} es @param {Value | null} rest @returns {Value} */
  const list = (key, es, rest) => {
    if (es.some((e) => !e.length)) return NONE;
    const EMPTY = atom('empty list', 'list', (t) => { t.pre = []; }).id;
    let out = NONE;
    for (const r of rest || [EMPTY]) {
      const [lo, hi] = lengths(r);
      const n = es.length + lo;
      if (lo !== hi || n > MAX_LIST) out = union(out, listOf(key, es.reduce(union, NONE), elementCells(r)));
      else if (!n) out = union(out, [EMPTY]);
      else {
        const a = atom(`list ${n} ${key}`, 'list', (t) => { t.pre = Array.from({ length: n }, () => cell()); });
        /** @type {Cell[]} */ (a.pre).forEach((c, i) => {
          if (i < es.length) add(c, es[i]);
          else cellsAt(r, i - es.length).forEach((x) => link(x, c));
        });
        out = union(out, [a.id]);
      }
    }
    return out;
  };
  /** A list of any length. @param {string} key @param {Value} v @param {Cell[]} [more] what else is in it @returns {Value} */
  const listOf = (key, v, more = []) => {
    const a = atom(`list ${key}`, 'list', (t) => { t.gen = cell(); });
    add(/** @type {Cell} */ (a.gen), v);
    for (const c of more) link(c, /** @type {Cell} */ (a.gen));
    return [a.id];
  };
  /** A map, or one made from the maps `base` by adding to it or taking away. @param {string} key @param {[Value, Value][]} kvs @param {Value} [base] @returns {Value} */
  const map = (key, kvs, base) => {
    if (kvs.some(([k, v]) => !k.length || !v.length) || (base && !base.length)) return NONE;
    const a = atom(`map ${key}`, 'map', (t) => {
      t.ents = new Map();
      t.keys = cell();
      t.vals = cell();
      t.derived = !!base;
    });
    const [ents, keys, vals] = [/** @type {Map<string, Cell>} */ (a.ents), /** @type {Cell} */ (a.keys), /** @type {Cell} */ (a.vals)];
    /** @param {string} s */
    const at = (s) => {
      if (!ents.has(s)) {
        ents.set(s, cell());
        vals.deps.forEach(wake);
        if (vals.escaped) escapeCell(/** @type {Cell} */ (ents.get(s)));
      }
      return /** @type {Cell} */ (ents.get(s));
    };
    for (const [k, v] of kvs) {
      if (k.length === 1 && atoms[k[0]].t === 'const') add(at(/** @type {string} */ (atoms[k[0]].s)), v);
      else {
        add(keys, k);
        add(vals, v);
      }
    }
    for (const id of base || NONE) {
      const b = atoms[id];
      if (b === a) continue;
      if (b.t === 'outsideMap') {
        add(keys, OUTSIDE);
        add(vals, OUTSIDE);
        continue;
      }
      link(/** @type {Cell} */ (b.keys), keys);
      link(/** @type {Cell} */ (b.vals), vals);
      read(/** @type {Cell} */ (b.vals)); // which wakes this when a key is added
      for (const [k, c] of /** @type {Map<string, Cell>} */ (b.ents)) link(c, at(k));
    }
    return [a.id];
  };

  /** Can the two be equal? Must they? @param {Value} a @param {Value} b @returns {Value} */
  const equal = (a, b) => {
    if (!a.length || !b.length) return NONE;
    if (a.length === 1 && b.length === 1 && a[0] === b[0] && ['nil', 'true', 'false', 'const', 'literal'].includes(atoms[a[0]].t)) return TRUE;
    const num = (/** @type {Atom} */ x) => isInt(x) || x.t === 'bigint';
    for (const x of a) {
      for (const y of b) {
        const [p, q] = [atoms[x], atoms[y]];
        if (p.chan && q.t === 'outsideName' && read(p.chan.escaped).length) return BOOL;
        if (q.chan && p.t === 'outsideName' && read(q.chan.escaped).length) return BOOL;
        if (p === q || (num(p) && num(q) && !(p.t === 'literal' && q.t === 'literal')) || (isList(p) && isList(q)) || (isMap(p) && isMap(q))) return BOOL;
        if (isString(p) && isString(q) && (p.t === 'string' || q.t === 'string')) return BOOL;
        if ([p, q].some((x) => x.t === 'outsideTuple' || x.t === 'outsidePair') && [p, q].every((x) => /^outside|^tuple/.test(x.t))) return BOOL;
        if (p.t === 'tuple' && q.t === 'tuple' && p.es && q.es && p.es.length === q.es.length) return BOOL;
      }
    }
    return FALSE;
  };

  /** @param {string} key @param {Value} a @param {Value} b @returns {Value} `a ++ b` */
  const concat = (key, a, b) => {
    let v = NONE;
    const [as, bs] = [a.map((x) => atoms[x]), b.map((x) => atoms[x])];
    const [s, t] = [as.filter(isString), bs.filter(isString)];
    if (s.length * t.length > 400) v = STRING;
    else for (const x of s) for (const y of t) v = union(v, x.s !== undefined && y.s !== undefined ? constant(x.s + y.s) : STRING);
    if (as.some(isList) && bs.some(isList)) {
      v = union(v, listOf(key, NONE, [...a, ...b].flatMap(elementCells)));
    }
    if (as.some((x) => x.t === 'bytes')) v = union(v, BYTES);
    if (as.some(isMap) && bs.some(isMap)) v = union(v, map(key, [], [...a, ...b].filter((x) => isMap(atoms[x])).reduce((m, x) => union(m, [x]), NONE)));
    return v;
  };

  /** @param {Expr} e @param {Env} env @returns {Value} empty when the program does not get here */
  const evaluate = (e, env) => {
    const key = () => `${e.id} ${place}`;
    switch (e.k) {
      case 'int':
        return literalInt(e.v);
      case 'str':
        return constant(e.v);
      case 'uri':
        return URI;
      case 'bool':
        return e.v ? TRUE : FALSE;
      case 'nil':
        return NIL;
      case 'var': {
        const v = env[e.n];
        if (v === undefined) throw new Unsupported(`${e.n} is not bound`);
        return v;
      }
      case 'tuple':
        return tuple(key(), e.es.map((x) => evaluate(x, env)));
      case 'list':
        return list(key(), e.es.map((x) => evaluate(x, env)), e.rest && evaluate(e.rest, env));
      case 'set':
        return map(key(), e.es.map((x) => [evaluate(x, env), TRUE]));
      case 'map':
        return map(key(), e.kvs.map(([k, v]) => [evaluate(k, env), evaluate(v, env)]), e.rest ? evaluate(e.rest, env) : undefined);
      case 'un': {
        const a = evaluate(e.a, env);
        if (!a.length) return a;
        if (e.op === '-') return NUMBER;
        if (e.op === 'not') return a.reduce((v, x) => union(v, atoms[x].t === 'true' ? FALSE : atoms[x].t === 'false' ? TRUE : NONE), NONE);
        throw new Unsupported(`operator ${e.op}`);
      }
      case 'bin': {
        const a = evaluate(e.a, env);
        const b = evaluate(e.b, env);
        if (!a.length || !b.length) return NONE;
        if (e.op === '==') return equal(a, b);
        if (e.op === '!=') return equal(a, b).reduce((v, x) => union(v, x === TRUE[0] ? FALSE : TRUE), NONE);
        if (COMPARISONS.has(e.op)) return BOOL;
        if (e.op === 'and' || e.op === 'or') {
          const [stop, go] = e.op === 'and' ? [FALSE, TRUE] : [TRUE, FALSE];
          return union(a.includes(stop[0]) ? stop : NONE, a.includes(go[0]) ? b.filter((x) => BOOL.includes(x)) : NONE);
        }
        if (e.op === '++') {
          // a list with known first elements keeps them apart: the instance variables of an object
          if (e.a.k === 'list' && !e.a.rest) {
            const rest = b.filter((x) => isList(atoms[x]));
            return rest.length ? list(key(), e.a.es.map((x) => evaluate(x, env)), rest) : NONE;
          }
          return concat(key(), a, b);
        }
        if (['+', '-', '*', '/', '%'].includes(e.op)) {
          const all = [...a, ...b].map((x) => atoms[x]);
          const big = all.some((x) => x.t === 'bigint');
          if (!big && !all.some(isInt)) return NONE;
          return big || !['/', '%'].includes(e.op) ? NUMBER : INT;
        }
        throw new Unsupported(`operator ${e.op}`);
      }
      case 'call': {
        const o = evaluate(e.o, env);
        const args = e.args.map((x) => evaluate(x, env));
        if (!o.length || args.some((x) => !x.length)) return NONE;
        return method(e, o, args, key);
      }
      default:
        throw new Unsupported(`expression ${/** @type {any} */ (e).k}`);
    }
  };

  /** @param {Extract<Expr, { k: 'call' }>} e @param {Value} o @param {Value[]} args @param {() => string} key @returns {Value} */
  const method = (e, o, args, key) => {
    const { m } = e;
    const lists = o.filter((x) => isList(atoms[x]));
    const maps = o.filter((x) => isMap(atoms[x]));
    if (STRING_METHODS.has(m)) return STRING;
    if (INT_METHODS.has(m)) return INT;
    if (BOOL_METHODS.has(m)) return BOOL;
    if (BIT_METHODS.has(m)) return NUMBER;
    if (BYTES_METHODS.has(m)) return BYTES;
    let v = NONE;
    switch (m) {
      case 'split':
        return listOf(key(), STRING);
      case 'reverse':
      case 'slice': {
        if (o.some((x) => isString(atoms[x]))) v = STRING;
        if (o.includes(BYTES[0])) v = union(v, BYTES);
        for (const x of lists) v = union(v, [tail(x, -1)]);
        return v;
      }
      case 'nth': {
        if (o.includes(BYTES[0])) v = INT;
        for (const x of lists) v = union(v, elements(x));
        for (const x of o) for (const c of atoms[x].es || []) v = union(v, read(c));
        return v;
      }
      case 'get':
      case 'getOrElse': {
        const other = m === 'get' ? NIL : args[1];
        for (const x of maps) {
          const got = mapGet(x, args[0]);
          v = union(v, got.v);
          if (!got.sure) v = union(v, other);
        }
        return v;
      }
      case 'set':
        return maps.length ? map(key(), [[args[0], args[1]]], maps) : NONE;
      case 'delete':
        return maps.length ? map(key(), [], maps) : NONE;
      case 'keys':
      case 'toList': {
        let [ks, vs] = [NONE, NONE];
        for (const x of maps) {
          ks = union(ks, mapKeys(x));
          vs = union(vs, mapGet(x, null).v);
        }
        if (lists.length) throw new Unsupported('toList of a list');
        return listOf(key(), m === 'keys' ? ks : tuple(`pair ${key()}`, [ks, vs]));
      }
      default:
        throw new Unsupported(`method ${m}`);
    }
  };

  // ---------------------------------------------------------------- patterns

  /** @param {Env} binds @param {string} x @param {Value} v */
  const bind = (binds, x, v) => {
    if (x !== '_') binds[x] = Object.hasOwn(binds, x) ? union(binds[x], v) : v;
  };

  /** Which of the atoms `v` may match, with what the pattern then binds added to `binds`. @param {Expr} p @param {Value} v @param {Env} binds @param {Env} env @returns {Value} */
  const may = (p, v, binds, env) => {
    if (p.k === 'var') {
      if (v.length) bind(binds, p.n, v);
      return v;
    }
    /** @type {Value} */
    const out = [];
    for (const id of v) if (mayAtom(p, id, binds, env)) out.push(id);
    return out;
  };
  /** @param {Env} into @param {Env} from */
  const merge = (into, from) => {
    for (const x of Object.keys(from)) bind(into, x, from[x]);
    return true;
  };
  /** @param {Expr} p @param {number} id @param {Env} binds @param {Env} env @returns {boolean} */
  const mayAtom = (p, id, binds, env) => {
    const a = atoms[id];
    switch (p.k) {
      case 'var':
        bind(binds, p.n, [id]);
        return true;
      case 'int':
        return a.t === 'int' || (a.t === 'literal' && a.s === p.v);
      case 'nil':
        return a.t === 'nil';
      case 'bool':
        return a.t === String(p.v);
      case 'str':
        return a.t === 'string' || (a.t === 'const' && a.s === p.v);
      case 'type':
        switch (p.n) {
          case 'Int': return isInt(a);
          case 'BigInt': return a.t === 'bigint';
          case 'String': return isString(a);
          case 'Bool': return a.t === 'true' || a.t === 'false';
          case 'Uri': return a.t === 'uri';
          default: return a.t === 'bytes';
        }
      case 'tuple': {
        /** @type {Env} */
        const b = Object.create(null);
        if (a.t === (p.es.length === 2 ? 'outsidePair' : 'outsideTuple')) return p.es.every((q) => may(q, OUTSIDE, b, env).length) && merge(binds, b);
        if (a.t !== 'tuple' || !a.es || a.es.length !== p.es.length) return false;
        const { es } = a;
        return p.es.every((q, i) => may(q, read(es[i]), b, env).length) && merge(binds, b);
      }
      case 'list': {
        if (!isList(a)) return false;
        const [lo, hi] = lengths(id);
        if (hi < p.es.length || (!p.rest && lo > p.es.length)) return false;
        /** @type {Env} */
        const b = Object.create(null);
        if (!p.es.every((q, i) => may(q, elementAt(id, i), b, env).length)) return false;
        if (p.rest) may(p.rest, [tail(id, p.es.length)], b, env);
        return merge(binds, b);
      }
      case 'map':
        if (p.kvs.length) throw new Unsupported('a map pattern with keys');
        if (p.rest) may(p.rest, [id], binds, env);
        return isMap(a);
      case 'bin':
        if (p.op === '/\\') return mayAtom(p.a, id, binds, env) && mayAtom(p.b, id, binds, env);
        if (p.op === '\\/') {
          const l = mayAtom(p.a, id, binds, env);
          return mayAtom(p.b, id, binds, env) || l;
        }
        throw new Unsupported(`pattern with ${p.op}`);
      case 'un':
        if (p.op === '=') return equal(evaluate(p.a, env), [id]).includes(TRUE[0]);
        if (p.op === '-') return isInt(a);
        throw new Unsupported(`pattern with ${p.op}`);
      default:
        throw new Unsupported(`pattern ${p.k}`);
    }
  };
  /** Does every value of the atom match? @param {Expr} p @param {number} id @returns {boolean} */
  const must = (p, id) => {
    const a = atoms[id];
    switch (p.k) {
      case 'var':
        return true;
      case 'nil':
      case 'bool':
      case 'type':
        return mayAtom(p, id, Object.create(null), {});
      case 'int':
        return a.t === 'literal' && a.s === p.v;
      case 'str':
        return a.t === 'const' && a.s === p.v;
      case 'tuple':
        if (a.t === 'outsidePair') return p.es.length === 2 && p.es.every((q) => OUTSIDE.every((x) => must(q, x)));
        return a.t === 'tuple' && !!a.es && a.es.length === p.es.length && p.es.every((q, i) => read(/** @type {Cell[]} */ (a.es)[i]).every((x) => must(q, x)));
      case 'list': {
        if (!isList(a)) return false;
        const [lo, hi] = lengths(id);
        return lo >= p.es.length && (!!p.rest || hi === p.es.length) && p.es.every((q, i) => elementAt(id, i).every((x) => must(q, x)));
      }
      case 'map':
        return isMap(a) && !p.kvs.length && !!p.rest;
      case 'bin':
        return p.op === '/\\' ? must(p.a, id) && must(p.b, id) : p.op === '\\/' && (must(p.a, id) || must(p.b, id));
      default:
        return false;
    }
  };

  // --------------------------------------------------------------- processes

  /** @type {Set<Proc>} contracts, and `for`s whose body runs */
  const reached = new Set();
  /** @type {Map<Proc, Set<number>>} which cases of a `match`, or branches of an `if`, run */
  const cases = new Map();
  /** @type {Map<Proc, Set<string>>} the methods a send to a dispatcher can run, or '' for something else */
  const targets = new Map();
  /** @type {Map<string, Instance>} */
  const instances = new Map();
  /** @type {Dispatch[]} */
  const allDispatch = [];
  /** @type {Map<Installed, Proc>} */
  const source = new Map();
  let runs = 0;

  /** @template K, V @param {Map<K, Set<V>>} m @param {K} k @param {V} v */
  const note = (m, k, v) => {
    const s = m.get(k);
    if (s) s.add(v);
    else m.set(k, new Set([v]));
  };

  /** @param {Installed} con @param {Value[]} args @param {string} site where the message is sent @param {Value} [more] the arguments that `...rest` takes */
  const invoke = (con, args, site, more) => {
    if (args.some((v) => !v.length)) return;
    let ctx = '';
    const from = current ? current.con.kind : '';
    if (con.kind === 'helper') ctx = from === 'helper' ? current.ctx : `${site}/${current ? current.id : ''}`;
    else if (con.kind === 'loop') ctx = from === 'loop' ? current.ctx : String(current.id);
    else if (con.kind === 'method') ctx = tagsOf(args[0]).join();
    else if (con.kind === 'primitive') ctx = `${tagsOf(args[0]).join()} ${site} ${from === 'primitive' || from === 'helper' ? '' : current.id}`;
    else if (con.kind === 'block' && args[0].length > 1) {
      for (const caps of args[0]) invoke(con, [[caps], ...args.slice(1)], site, more);
      return;
    } else if (con.kind === 'block') [ctx] = args[0].map(String);
    let key = `${con.id} ${ctx}`;
    if (con.kind === 'helper' && !instances.has(key)) {
      // Runs of what takes no values are not told apart. With very many callers the class of the
      // first argument tells them apart, or copying a Dictionary would seem to fill an Array.
      if (args.length && con.contexts < MAX_CONTEXTS) con.contexts += 1;
      else if (!args.length) key = `${con.id} ${(ctx = '')}`;
      else {
        if (args[0].length > 1) {
          for (const id of args[0]) invoke(con, [[id], ...args.slice(1)], site, more);
          return;
        }
        ctx = `of ${sort(args[0][0])}`;
        key = `${con.id} ${ctx}`;
      }
    }
    let i = instances.get(key);
    if (!i) {
      i = { con, ctx, id: instances.size, args: con.params.map(() => cell()), queued: false };
      if (con.params.some((p) => p.rest)) i.args.push(cell());
      instances.set(key, i);
      for (const c of i.args) c.deps.add(i);
      wake(i);
    }
    args.forEach((v, n) => add(/** @type {Instance} */ (i).args[n], v));
    if (more) add(i.args[args.length], more);
  };

  /** A string or symbol the program names, or the class of a value, and for a list whether it holds Smalltalk values or what a Dictionary is made of. @param {number} id */
  const sort = (id) => {
    const a = atoms[id];
    if (a.t === 'const' || (a.t === 'tuple' && a.es?.every((c) => simple(c.v) && atoms[c.v[0]].t === 'const'))) return `value ${id}`;
    if (!isList(a)) return tagsOfAtom(id).join();
    const raw = elements(id).some((x) => isList(atoms[x]) || (atoms[x].t === 'tuple' && tagsOfAtom(x).some((t) => t === '' || t === '*')));
    return raw ? 'raw list' : 'list';
  };

  /** The classes the values belong to; `*` stands for every class, and '' for none. @param {Value} v @returns {string[]} */
  const tagsOf = (v) => {
    const out = new Set();
    for (const id of v) for (const t of tagsOfAtom(id)) out.add(t);
    return [...out].sort();
  };
  /** @param {number} id @returns {string[]} */
  const tagsOfAtom = (id) => {
    const a = atoms[id];
    const native = NATIVE_TAGS[/** @type {'int'} */ (a.t)];
    if (native) return [native];
    if (isString(a)) return ['String'];
    if (a.t === 'outsidePair') return ['*'];
    if (a.t !== 'tuple' || !a.es || a.es.length !== 2) return [''];
    return read(a.es[0]).map((x) => (atoms[x].t === 'const' ? /** @type {string} */ (atoms[x].s) : atoms[x].t === 'string' ? '*' : ''));
  };

  /** Send to the method that the class of the receiver has. @param {Dispatch} d @param {Value[]} args @param {Proc} p @param {string} site */
  const dispatch = (d, args, p, site) => {
    /** @type {Map<string, Value>} */
    const byTag = new Map();
    for (const id of args[0]) {
      for (const t of tagsOfAtom(id)) {
        const same = byTag.get(t);
        if (same) same.push(id);
        else byTag.set(t, [id]);
      }
    }
    if (byTag.has('*')) throw new Unsupported(`a pair whose class is not known gets ${d.selector}`);
    for (const [tag, self] of byTag) {
      const env = () => {
        /** @type {Env} */
        const e = Object.create(top);
        ['self', ...d.args, 'ctx', 'ret'].forEach((x, i) => { e[x] = i ? args[i] : self; });
        return e;
      };
      if (tag === '') {
        d.others = true;
        note(targets, p, '');
        run(d.other, env());
        continue;
      }
      for (const id of self) (atoms[id].t === 'tuple' ? d.used : d.natives).add(tag);
      let key = d.found.get(tag);
      if (key === undefined) d.found.set(tag, (key = d.answers(tag)?.join(SEP) || ''));
      if (!key) {
        note(targets, p, '');
        run(d.miss, env());
        continue;
      }
      note(targets, p, key);
      const [con] = keyedChannel(key).contracts;
      if (!con) throw new Unsupported(`no contract for ${key}`);
      invoke(con, [self, ...args.slice(1)], site);
    }
  };

  /**
   * The channels a name stands for. A string that is not known may stand after a first part that no
   * contract has: it is the payload of a symbol, where other objects have the name of their cell.
   * @param {Expr} e @param {Env} env @returns {{ chans: Channel[], outside: boolean }}
   */
  const resolve = (e, env) => {
    if (e.k === 'tuple' && e.es.length && evaluate(e.es[0], env) === ST) {
      let keys = [''];
      let any = false;
      e.es.slice(1).forEach((x, i) => {
        const v = evaluate(x, env);
        const parts = v.map((id) => (atoms[id].t === 'const' ? /** @type {string} */ (atoms[id].s) : `#${id}`));
        if (v.some((id) => atoms[id].t === 'string')) {
          if (!i) any = true;
          else if (keys.some((k) => heads.has(k))) throw new Unsupported('a contract named at run time');
        }
        keys = keys.flatMap((k) => parts.map((s) => (i ? k + SEP + s : s)));
      });
      if (any) {
        // a selector made at run time can be any of those that `perform:` finds
        if (e.es.length !== 2) throw new Unsupported('a method named at run time');
        return { chans: [...keyed.values()].filter((c) => c.contracts.some((x) => x.dispatch && !x.dispatch.internal)), outside: false };
      }
      return { chans: keys.map(keyedChannel), outside: false };
    }
    const chans = [];
    let outside = false;
    for (const id of evaluate(e, env)) {
      const a = atoms[id];
      if (a.chan) chans.push(a.chan);
      else if (a.t === 'st') throw new Unsupported('the private name is used as a channel');
      else if (a.t !== 'nil') outside = true; // a public name, or one from outside
    }
    return { chans, outside };
  };

  /** @param {Proc} p @param {Env} env @returns {void} */
  const run = (p, env) => {
    switch (p.t) {
      case 'nil':
        return;
      case 'par':
        for (const q of p.ps) run(q, env);
        return;
      case 'comment':
        run(p.body, env);
        return;
      case 'raw':
        run(parseProc(p.text), env);
        return;
      case 'new': {
        const inner = Object.create(env);
        for (const d of p.decls) {
          if (typeof d === 'string') inner[d] = [atom(`new ${number(p)} ${d} ${current.id}`, 'name', (a) => { a.chan = channel(); }).id];
          else inner[d[0]] = OUT_NAME;
        }
        run(p.body, inner);
        return;
      }
      case 'send': {
        const args = p.args.map((x, i) => {
          place = `${number(p)}.${i} ${current.id}`;
          return evaluate(parseExpr(x), env);
        });
        place = `${number(p)} ${current.id}`;
        const to = parseExpr(p.chan);
        const { chans, outside } = resolve(to, env);
        const fixed = to.k === 'tuple' && to.es[1]?.k === 'str';
        if (args.some((v) => !v.length)) return;
        if (outside) args.forEach(escape);
        for (const c of chans) {
          read(c.changed);
          const cs = contents(c, args.length);
          for (const con of c.contracts) {
            const rest = con.params.some((x) => x.rest);
            const n = con.params.length;
            if (con.dispatch) {
              if (args.length !== n) continue;
              if (!fixed) con.dispatch.dynamic = true;
              dispatch(con.dispatch, args, p, String(number(p)));
            } else if (rest ? args.length >= n : args.length === n) {
              invoke(con, args.slice(0, n), String(number(p)), rest ? list(`rest ${place}`, args.slice(n), null) : undefined);
            }
          }
          if (read(c.escaped).length || !c.contracts.length) args.forEach((v, i) => add(cs[i], v));
        }
        return;
      }
      case 'for': {
        /** @type {Env} */
        const binds = Object.create(null);
        for (const b of p.binds) {
          const { chans, outside } = resolve(parseExpr(b.chan), env);
          const pats = b.pats.map((x) => parseParam(x));
          if (pats.some((x) => x.rest)) throw new Unsupported('a receive of any number of values');
          let got = false;
          /** @param {Value[]} vs */
          const take = (vs) => {
            /** @type {Env} */
            const bs = Object.create(null);
            if (vs.every((v) => v.length) && pats.every((x, i) => may(/** @type {Expr} */ (x.pat), vs[i], bs, env).length)) {
              got = merge(binds, bs);
            }
          };
          if (outside) take(pats.map(() => OUTSIDE));
          for (const c of chans) {
            c.read = true;
            take(contents(c, pats.length).map((x) => read(x)));
            if (read(c.escaped).length) take(pats.map(() => OUTSIDE));
          }
          if (!got) return;
        }
        reached.add(p);
        run(p.body, Object.assign(Object.create(env), binds));
        return;
      }
      case 'contract': {
        // One entry for each place in the code, whatever ran it: a program can export objects that
        // export objects, without end.
        let con = nested.get(p);
        if (!con) nested.set(p, (con = makeInstalled(p, Object.create(top), '')));
        let grown = false;
        for (const x in env) {
          const v = union(con.env[x] || NONE, env[x]);
          if (v !== con.env[x]) grown = true;
          con.env[x] = v;
        }
        if (grown) for (const i of instances.values()) if (i.con === con) wake(i);
        for (const c of resolve(parseExpr(p.name), env).chans) {
          if (c.contracts.includes(con)) continue;
          c.contracts.push(con);
          c.changed.deps.forEach(wake);
          if (c.escaped.v.length) fromOutside(con);
        }
        return;
      }
      case 'if':
      case 'match':
        place = `${number(p)} ${current.id}`;
        if (p.t === 'if') {
          const c = evaluate(parseExpr(p.cond), env);
          [[TRUE, p.then], [FALSE, p.else]].forEach(([v, body], i) => {
            if (!c.includes(/** @type {Value} */ (v)[0])) return;
            note(cases, p, i);
            run(/** @type {Proc} */ (body), env);
          });
        } else runMatch(p, env);
        return;
      default:
        throw new Unsupported(`process ${/** @type {any} */ (p).t}`);
    }
  };

  /** How many variables a pattern binds. @param {Expr} p @returns {number} */
  const variables = (p) => (p.k === 'var' ? Number(p.n !== '_')
    : p.k === 'tuple' || p.k === 'list' ? p.es.reduce((n, q) => n + variables(q), p.k === 'list' && p.rest ? variables(p.rest) : 0)
      : p.k === 'bin' ? variables(p.a) + variables(p.b) : 0);

  /** @param {Extract<Proc, { t: 'match' }>} p @param {Env} env */
  const runMatch = (p, env) => {
    const e = parseExpr(p.expr);
    const pats = p.cases.map((c) => parseExpr(c.pat));
    // `match (a, b)` is followed part by part, which tells which pairs are left for a later case
    const parts = e.k === 'tuple' && e.es.length && pats.every((q) => (q.k === 'tuple' && q.es.length === e.es.length) || (q.k === 'var' && q.n === '_')) ? e.es : [e];
    const split = parts[0] !== e;
    const here = place;
    let boxes = [parts.map((x, i) => {
      place = `${here}.${i}`;
      return evaluate(x, env);
    })];
    pats.forEach((pat, n) => {
      const ps = !split ? [pat] : pat.k === 'tuple' ? pat.es : parts.map(() => pat);
      const left = [];
      /** @type {Env} */
      const binds = Object.create(null);
      /** @type {Value[]} what of each part gets here */
      const got = parts.map(() => NONE);
      let hit = false;
      for (const box of boxes) {
        if (box.some((v) => !v.length)) continue;
        /** @type {Env} */
        const bs = Object.create(null);
        const some = ps.map((q, i) => may(q, box[i], bs, env));
        if (some.some((v) => !v.length)) {
          left.push(box);
          continue;
        }
        hit = merge(binds, bs);
        some.forEach((v, i) => { got[i] = union(got[i], v); });
        if (boxes.length > MAX_BOXES) {
          left.push(box);
          continue;
        }
        // what may still go on: some part that does not surely match
        const sure = ps.map((q, i) => some[i].filter((x) => must(q, x)));
        const before = [...box];
        sure.forEach((v, i) => {
          const not = box[i].filter((x) => !v.includes(x));
          if (not.length) left.push([...before.slice(0, i), not, ...box.slice(i + 1)]);
          before[i] = v;
        });
      }
      boxes = left;
      if (!hit) return;
      note(cases, p, n);
      /** @param {Value[]} vs @param {Env} bs */
      const go = (vs, bs) => {
        const inner = Object.create(env);
        parts.forEach((x, i) => { if (x.k === 'var') inner[x.n] = vs[i]; });
        run(p.cases[n].body, Object.assign(inner, bs));
      };
      // the code of a block and what it captured belong together, so follow blocks one by one
      const pair = ps.findIndex((q, i) => q.k === 'tuple' && got[i].length > 1 && variables(q) > 1);
      if (pair < 0) go(got, binds);
      else {
        for (const x of got[pair]) {
          /** @type {Env} */
          const bs = Object.create(null);
          const vs = got.map((v, i) => (i === pair ? [x] : v));
          ps.forEach((q, i) => may(q, vs[i], bs, env));
          go(vs, bs);
        }
      }
    });
  };

  // --------------------------------------------------------------- the program

  /** @type {Env} */
  const top = Object.create(null);
  top.st = ST;
  for (const n of system) top[n] = OUT_NAME;

  let installed = 0;
  /** @param {Extract<Proc, { t: 'contract' }>} p @param {Env} env @param {string} kind @returns {Installed} */
  const makeInstalled = (p, env, kind) => {
    const con = { params: p.params.map((x) => parseParam(x)), body: p.body, env, id: (installed += 1), kind, contexts: 0 };
    source.set(con, p);
    return con;
  };
  /** @type {Map<Proc, Installed>} contracts that code installs when it runs */
  const nested = new Map();

  /** The constant parts of the name of a contract. @param {string} name */
  const nameOf = (name) => {
    const e = parseExpr(name);
    if (e.k !== 'tuple' || !e.es.slice(1).every((x) => x.k === 'str')) throw new Unsupported(`contract ${name}`);
    return e.es.slice(1).map((x) => (x.k === 'str' ? x.v : ''));
  };

  /** First parts of the names of contracts whose names have more parts. @type {Set<string>} */
  const heads = new Set();
  const others = [];
  for (const p of procs) {
    if (p.t !== 'contract') {
      others.push(p);
      continue;
    }
    const parts = nameOf(p.name);
    parts.forEach((s) => known.add(s));
    if (parts.length > 1) heads.add(parts[0]);
    const d = dispatchers.get(p);
    const kind = kinds.get(p) || (['rt', 'new'].includes(parts[0]) && parts.length > 1 ? 'helper' : parts[0] === 'l' && parts.length > 1 ? 'loop' : '');
    /** @type {Installed} */
    const con = makeInstalled(p, top, kind);
    keyedChannel(parts.join(SEP)).contracts.push(con);
    if (d) {
      con.dispatch = { ...d, used: new Set(), natives: new Set(), others: false, dynamic: false, found: new Map() };
      allDispatch.push(con.dispatch);
    }
  }
  // strings that patterns look for must be told apart too
  /** @param {string} text */
  const quoted = (text) => { for (const [, s] of text.matchAll(/"([^"]*)"/g)) known.add(s); };
  /** @param {Proc} p */
  const scan = (p) => {
    switch (p.t) {
      case 'raw': quoted(p.text); break;
      case 'par': p.ps.forEach(scan); break;
      case 'match': p.cases.forEach((c) => { quoted(c.pat); scan(c.body); }); break;
      case 'if': scan(p.then); scan(p.else); break;
      case 'for': p.binds.forEach((b) => b.pats.forEach(quoted)); scan(p.body); break;
      case 'new': case 'contract': case 'comment': scan(p.body); break;
      default:
    }
  };
  procs.forEach(scan);

  const main = { con: /** @type {Installed} */ ({ params: [], body: { t: 'par', ps: others }, env: top, id: 0, kind: '', contexts: 0 }), ctx: '', id: 0, args: [], queued: false };
  instances.set('', main);
  wake(main);
  while (queue.length) {
    const batch = queue;
    queue = [];
    for (const i of batch) {
      i.queued = false;
      runs += 1;
      if (runs > budget) throw new Unsupported('the program is too big to follow');
      current = i;
      const { con } = i;
      if (con !== main.con) reached.add(/** @type {Proc} */ (source.get(con)));
      const env = Object.create(con.env);
      let ok = true;
      con.params.forEach(({ pat, rest }, n) => {
        /** @type {Env} */
        const bs = Object.create(null);
        if (pat && !may(pat, i.args[n].v, bs, con.env).length) ok = false;
        if (rest) may(rest, i.args[i.args.length - 1].v, bs, con.env);
        Object.assign(env, bs);
      });
      if (ok) run(con.body, env);
    }
  }

  return {
    reached,
    cases,
    targets,
    dispatchers: allDispatch,
    /** Does anything receive from the channel `@(*st, ...parts)`? @param {string} name */
    isRead: (name) => !!keyedChannel(keyOf(parseExpr(name))).read,
    stats: { runs, instances: instances.size, atoms: atoms.length },
  };

  /** @param {Expr} e */
  function keyOf(e) {
    current = main;
    return e.k === 'tuple' ? e.es.slice(1).map((x) => (x.k === 'str' ? x.v : `#${evaluate(x, top)}`)).join(SEP) : '';
  }
}
