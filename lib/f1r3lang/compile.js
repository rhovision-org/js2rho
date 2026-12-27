// @ts-check
// Translate f1r3lang to Rholang that rholo runs. docs/f1r3lang.md says what each construct becomes.
//
// The program is walked twice by the same code. The first walk finds which names can be the same
// channel (`Chan` below, merged by `unify`) and which channels a guarded receive listens on; the
// second writes the program. A channel with a guarded receive is *managed*: what is sent on it goes
// through the contract f1r3_put, which gives each message an id and shows it to the guarded
// receives; they test it and then take it by its id. Nothing else about the program changes.
import { F1r3langError, parse } from './parse.js';
import { parseTheory, parseTerm, holesOf, groundOf, reachesBinder } from './theory.js';

/**
 * @typedef {import('./parse.js').Node} Node
 * @typedef {import('./parse.js').Name} Name
 * @typedef {import('./theory.js').Theory} Theory
 * @typedef {import('./theory.js').Term} Term
 *
 * What is known of every value that can stand in one place. `args` are the messages sent on it, by
 * position, or all together in `flat`; `parts` is what it holds, if it is a collection; `guarded`
 * is a guarded receive that listens on it.
 * @typedef {{ up: Chan | null, args: Map<number, Chan>, flat: Chan | null, parts: Chan | null,
 *   outside: string, guarded: any, bundled: boolean }} Chan
 *
 * `boxed`: written as a name in the source, but bound as a process here.
 * @typedef {{ theory: Theory, sort: string }} Sorted
 * @typedef {{ chan: Chan, isName: boolean, boxed?: boolean, term?: Sorted, typed?: Sorted }} Binding
 * @typedef {Map<string, Binding>} Scope
 * @typedef {{ s: string, chan: Chan, term?: Sorted }} Value
 * @typedef {(v: { s: string, ty: string }) => string} K
 */

/** @returns {Chan} */
const newChan = () => ({ up: null, args: new Map(), flat: null, parts: null, outside: '', guarded: null, bundled: false });

/** @param {Chan} c @returns {Chan} */
const root = (c) => {
  while (c.up) c = c.up;
  return c;
};

/** @param {Chan} a @param {Chan} b */
function unify(a, b) {
  [a, b] = [root(a), root(b)];
  if (a === b) return;
  b.up = a;
  a.outside ||= b.outside;
  a.guarded ||= b.guarded;
  a.bundled ||= b.bundled;
  const { args, flat, parts } = b;
  // take b's nodes where a has none: making new ones would never end on a channel that holds itself
  if (flat && !a.flat) {
    const mine = [...a.args.values()];
    [a.flat, a.args] = [flat, new Map()];
    mine.forEach((c) => unify(flat, c));
  } else if (flat) unify(flatten(a), flat);
  for (const [i, c] of args) {
    const r = root(a);
    if (r.flat || r.args.has(i)) unify(argOf(r, i), c);
    else r.args.set(i, c);
  }
  const r = root(a);
  if (parts && !r.parts) r.parts = parts;
  else if (parts) unify(/** @type {Chan} */ (r.parts), parts);
}
/** @param {Chan} c */
function partsOf(c) {
  c = root(c);
  c.parts ??= newChan();
  return c.parts;
}
/** @param {Chan} c @param {number} i */
function argOf(c, i) {
  c = root(c);
  if (c.flat) return c.flat;
  if (!c.args.has(i)) c.args.set(i, newChan());
  return /** @type {Chan} */ (c.args.get(i));
}
/** One node for all the messages, for a receive with a remainder. @param {Chan} c @returns {Chan} */
function flatten(c) {
  c = root(c);
  if (c.flat) return c.flat;
  const all = newChan();
  c.flat = all;
  const args = [...c.args.values()];
  c.args = new Map();
  args.forEach((a) => unify(all, a));
  return all;
}
/** What can be reached from outside the program can be sent on or read there. @param {Chan} c */
function escape(c) {
  /** @type {Set<Chan>} */
  const seen = new Set();
  const visit = (/** @type {Chan} */ from) => {
    const r = root(from);
    if (seen.has(r)) return;
    seen.add(r);
    for (const next of [...r.args.values(), r.flat, r.parts]) {
      if (!next) continue;
      root(next).outside ||= r.outside;
      visit(next);
    }
  };
  visit(c);
}

const kindOf = (/** @type {string} */ v) => (v.startsWith('"') ? 'str' : /^-?\d+$/.test(v) ? 'int' : /^-?\d+n$/.test(v) ? 'bigint' : 'other');
const indent = (/** @type {string} */ s) => s.replace(/^(?=.)/gm, '  ');
const block = (/** @type {string} */ s) => (s.length < 60 && !s.includes('\n') ? `{ ${s} }` : `{\n${indent(s)}\n}`);
const par = (/** @type {string[]} */ ps) => ps.filter((p) => p !== 'Nil').join(' |\n') || 'Nil';
const NIL = 'Nil';
const I64 = 2n ** 63n;

/** URIs this rholo version serves, apart from `rho:id:…`. */
const URIS = /^rho:(id:.*|block:data|crypto:(blake2b256Hash|ed25519Verify|keccak256Hash|p256Verify|secp256k1Verify|sha256Hash)|gov:\w+|io:(http|stdout|stdoutAck|stderr|stderrAck)|qucalc:\w+|rchain:.*|registry:.*|rev:address|txn)$/;

const RUNTIME = [
  `// f1r3_put(x, args, keep): send args on x, and show the message to the guarded receives on x.
// The state of a channel x is on @[*x, *f1r3_state]: its messages by id, and by group the
// private channels of the receives that watch it.
contract f1r3_put(x, @args, @keep) = {
  new id in {
    for (@messages, @watchers <- @[*x, *f1r3_state]) {
      @[*x, *f1r3_state]!(messages.set(*id, [args, keep]), watchers) |
      if (keep) { x!!(args, *id, keep) } else { x!(args, *id, keep) } |
      f1r3_tell!(watchers.toList(), [(*id, [args, keep])])
    }
  }
}`,
  `// every message in a list, to every watcher in a list
contract f1r3_tell(@watchers, @messages) = {
  match watchers {
    [(_, [watcher ...more]) ...rest] => {
      f1r3_show!(watcher, messages) | f1r3_tell!([(Nil, more)] ++ rest, messages)
    }
    [_ ...rest] => { f1r3_tell!(rest, messages) }
    _ => { Nil }
  }
}`,
  `contract f1r3_show(watcher, @messages) = {
  match messages {
    [(id, [args, keep]) ...rest] => { watcher!(args, id, keep) | f1r3_show!(*watcher, rest) }
    _ => { Nil }
  }
}`,
  `// f1r3_watch(x, watcher, group): show the watcher every message on x, now and later
contract f1r3_watch(x, watcher, @group) = {
  for (@messages, @watchers <- @[*x, *f1r3_state]) {
    @[*x, *f1r3_state]!(messages, watchers.set(group, watchers.getOrElse(group, []) ++ [*watcher])) |
    f1r3_show!(*watcher, messages.toList())
  }
}`,
  `// f1r3_done(x, ids, group): these messages are gone, and this group watches no more
contract f1r3_done(x, @id, @keep, @group) = {
  for (@messages, @watchers <- @[*x, *f1r3_state]) {
    if (keep) { @[*x, *f1r3_state]!(messages, watchers.delete(group)) }
    else { @[*x, *f1r3_state]!(messages.delete(id), watchers.delete(group)) }
  }
}`,
];
const RUNTIME_NAMES = ['f1r3_state', 'f1r3_put', 'f1r3_tell', 'f1r3_show', 'f1r3_watch', 'f1r3_done'];

/**
 * @param {string} source an f1r3lang program
 * @param {{ theories?: string[], closed?: boolean, dropSeals?: boolean, warn?: (w: string) => void }} [opts]
 *   theories: sources of the theories its channels are typed by.
 *   closed: no other program uses the public names, such as `@"price"`, that this one uses.
 *   dropSeals: leave out cost membranes; the deployer pays for everything.
 */
export function compileF1r3lang(source, opts = {}) {
  /** @type {Map<string, Theory>} */
  const theories = new Map();
  for (const src of opts.theories ?? []) {
    const th = parseTheory(src);
    if (theories.has(th.name)) throw new F1r3langError(`the theory ${th.name} is given twice`);
    theories.set(th.name, th);
  }
  const ast = parse(source);
  const reserved = /\bf1r3_\w*/.exec(source);
  if (reserved) throw new F1r3langError(`names that start with f1r3_ are kept for the translation`, reserved.index);

  /** @type {Map<any, Chan>} */
  const chans = new Map();
  /** @type {Map<string, Chan>} */
  const publics = new Map();
  let writing = false;
  let count = 0;
  /** @type {Set<string>} */
  const warnings = new Set();
  /** @type {Set<string>} */
  const steppers = new Set();
  /** @type {Map<string, string>} numbers that patterns use, and their variables */
  const constants = new Map();
  /** Tests of the values that fill holes of ground sorts, for the statement being written. */
  let checks = /** @type {{ s: string, type: string }[]} */ ([]);

  /** @param {string} m @param {any} [node] @returns {never} */
  const fail = (m, node) => {
    throw new F1r3langError(m, node?.at);
  };
  const warn = (/** @type {string} */ w) => warnings.add(w);
  const fresh = (/** @type {string} */ base) => `f1r3_${base}${(count += 1)}`;
  /** The same node in both walks. @param {any} key */
  const chanFor = (key) => {
    let c = chans.get(key);
    if (!c) chans.set(key, (c = newChan()));
    return c;
  };
  const outside = (/** @type {any} */ key, /** @type {string} */ why) => {
    const c = chanFor(key);
    root(c).outside ||= why;
    return c;
  };
  const managed = (/** @type {Chan} */ c) => writing && Boolean(root(c).guarded);

  /** @param {string} name @param {string} sort @param {any} node @returns {Sorted} */
  const sorted = (name, sort, node) => {
    const theory = theories.get(name);
    if (!theory) fail(`the theory ${name} is not given: add its source file`, node);
    if (sort && !(/** @type {Theory} */ (theory).sorts.has(sort))) fail(`the theory ${name} has no sort ${sort}`, node);
    return { theory: /** @type {Theory} */ (theory), sort };
  };

  // ---- literals, names and variables

  /** rholo's strings have no escapes. @param {string} v @param {any} node */
  const string = (v, node) => {
    const s = v.slice(1, -1).replace(/\\([0-9]+|[\s\S])/g, (_, c) => {
      if (c === 'n') return '\n';
      if (c === 't') return '\t';
      if (c === 'r') return '\r';
      if (c === '\\') return '\\';
      if (c === '"') return fail('a string with a double quote in it cannot be written in Rholang: rholo has no escapes', node);
      return fail(`the escape \\${c} cannot be written in Rholang`, node);
    });
    return `"${s}"`;
  };
  /** rholo's lexer refuses digits outside i64, but its BigInt arithmetic is exact. @param {bigint} n */
  const bigint = (n) => {
    const digits = [];
    for (let r = n < 0n ? -n : n; r > 0n || !digits.length; r /= 2n ** 32n) digits.unshift(r % 2n ** 32n);
    const s = n > -I64 && n < I64 ? `BigInt(${n < 0n ? -n : n})`
      : digits.slice(1).reduce((acc, d) => `(${acc} * ${2n ** 32n} + ${d})`, `BigInt(${digits[0]})`);
    return n < 0n ? `(-${s})` : s;
  };
  /** @param {string} v @param {any} node */
  const int = (v, node) => {
    const n = BigInt(v);
    if (n >= I64 || n < -I64) fail(`${v} is not an Int: write ${v}n for a BigInt`, node);
    return n === -I64 ? `(${1n - I64} - 1)` : v;
  };
  const literal = (/** @type {Node} */ p) => {
    if (p.k === 'str') return string(p.v, p);
    if (p.k === 'int') return int(p.v, p);
    return p.k === 'bigint' ? bigint(BigInt(p.v)) : p.v;
  };
  /**
   * A literal in a pattern. A negative or a very large number is an expression in Rholang, which a
   * pattern cannot hold, so the whole program is put where a variable has its value.
   * @param {string} s
   */
  const inPattern = (s) => {
    if (!/^(-|\()/.test(s)) return s;
    if (!constants.has(s)) constants.set(s, `f1r3_number${constants.size + 1}`);
    return `{=${constants.get(s)}}`;
  };

  /** @param {string} name @param {Scope} sc @param {any} node */
  const lookup = (name, sc, node) => sc.get(name) ?? fail(`${name} is not bound`, node);

  /** A name, as a process: `x` is `*x`, and `@P` is `P`. @param {Name} n @param {Scope} sc @returns {Value & { typed?: Sorted }} */
  function quoted(n, sc) {
    if (n.n === 'wild') return fail('`_` is only a pattern', n);
    if (n.n === 'quote') {
      if (n.p.t === 'eval') return quoted(n.p.name, sc);
      const v = value(n.p, sc);
      if (v.term) return fail('a term of a theory cannot be used as a channel', n);
      if (n.p.t === 'lit') {
        const key = v.s;
        if (!publics.has(key)) publics.set(key, newChan());
        const c = /** @type {Chan} */ (publics.get(key));
        if (!opts.closed) root(c).outside ||= `any program can use the public name @${key}`;
        return { s: v.s, chan: c };
      }
      if (n.p.t === 'var') return v;
      return { s: v.s, chan: outside(n, 'its name is computed, so what else uses it is not known') };
    }
    const b = lookup(n.name, sc, n);
    if (b.term) return fail(`${n.name} is a term of ${b.term.theory.name}, not a channel (rule 4)`, n);
    if (!b.isName) fail(`${n.name} is a process: write @${n.name} to use it as a name`, n);
    return { s: b.boxed ? n.name : `*${n.name}`, chan: b.chan, typed: b.typed };
  }

  /** A name, where Rholang wants one. @param {Name} n @param {Scope} sc */
  function name(n, sc) {
    const v = quoted(n, sc);
    if (n.n === 'var' && !v.s.startsWith('*')) return { ...v, s: `@${v.s}` };
    if (n.n === 'var') return { ...v, s: n.name };
    return { ...v, s: v.s.startsWith('*') && /^\*\w+$/.test(v.s) ? v.s.slice(1) : `@${atomic(v.s)}` };
  }
  const atomic = (/** @type {string} */ s) => (/^([\w']+|"[^"]*"|`[^`]*`|\[[\s\S]*\]|\{[\s\S]*\}|\([\s\S]*\))$/.test(s) ? s : `{${s}}`);

  // ---- terms of a theory

  /** @param {Term} t @param {(h: any) => string} hole @param {any} node @param {boolean} [asPat] @returns {string} */
  function encode(t, hole, node, asPat = false) {
    if (t.hole !== undefined) {
      if (t.under) return fail(`the hole ${t.hole} is under a binder: f1r3lang refuses it`, node);
      return hole(t);
    }
    if (t.v !== undefined) return `["^", ${t.v}]`;
    if (t.lit !== undefined) {
      const s = literal(/** @type {Node} */ ({ k: kindOf(t.lit), v: t.lit.replace(/^(-?\d+)n$/, '$1'), at: node?.at }));
      return asPat ? inPattern(s) : s;
    }
    return `[${[`"${t.c}"`, ...t.args.map((/** @type {Term} */ a) => encode(a, hole, node, asPat))].join(', ')}]`;
  }

  /** A term being built: its holes are filled from variables. @param {Node} p @param {Scope} sc @returns {Value} */
  function built(p, sc) {
    const { theory } = sorted(p.theory, p.sort, p);
    const parts = p.parts.map((/** @type {any} */ part) => {
      if (part.hole === undefined) return part;
      const [x, srt] = holeText(part);
      const b = lookup(x, sc, part);
      if (b.term && b.term.theory !== theory) fail(`${x} is a term of ${b.term.theory.name}, not of ${theory.name}`, part);
      if (b.isName) fail(`${x} is a name: a hole takes a process`, part);
      if (srt && b.term && b.term.sort !== srt) fail(`${x} is a ${b.term.sort}, not a ${srt}`, part);
      return b.term ? { hole: x, sort: b.term.sort } : { hole: x, sort: srt, ground: true };
    });
    const t = at(p, () => parseTerm(theory, p.sort, parts));
    for (const h of holesOf(t)) {
      const ty = groundOf(theory, h.sort);
      if (ty && ty !== 'process') checks.push({ s: h.hole, type: ty });
    }
    return { s: encode(t, (h) => h.hole, p), chan: chanFor(p), term: { theory, sort: p.sort } };
  }

  /** `${x}` or `${x:Sort}`. @param {any} part @returns {[string, string | undefined]} */
  const holeText = (part) => {
    const m = /^([A-Za-z_][\w']*)\s*(?::\s*([A-Za-z_]\w*))?$/.exec(part.hole);
    if (!m) return fail(`the hole \${${part.hole}} is not a single name (rule 7)`, part);
    return [m[1], m[2]];
  };

  /** Give an error of the term parser its place. @template T @param {any} node @param {() => T} f @returns {T} */
  const at = (node, f) => {
    try {
      return f();
    } catch (err) {
      if (err instanceof F1r3langError && err.at === undefined) err.at = node.at;
      throw err;
    }
  };

  /** Run the tests that a statement's holes need before it. @param {() => string} f */
  const checked = (f) => {
    const saved = checks;
    checks = [];
    const s = f();
    const mine = checks;
    checks = saved;
    return mine.reduceRight((body, c) => (
      // adding a number to a string is an error, and stops the deploy as f1r3lang does
      `match ${c.s} {\n  ${c.type} => ${indent(block(body)).trimStart()}\n  _ => { @Nil!("${c.s} is not a value of type ${c.type}" + 1) }\n}`
    ), s);
  };

  // ---- values and processes

  /** A value that is not a term. @param {Node} p @param {Scope} sc */
  function rho(p, sc) {
    const v = value(p, sc);
    if (v.term) fail(`a term of ${v.term.theory.name} can go only on a channel typed by it; match on it and send plain data (rules 1 and 4)`, p);
    return v;
  }

  /** @param {Node} p @param {Scope} sc @returns {Value} */
  function value(p, sc) {
    const chan = chanFor(p);
    const inside = (/** @type {Node} */ q) => {
      const v = rho(q, sc);
      unify(partsOf(chan), v.chan);
      return v.s;
    };
        if (p.rem) return fail('a remainder `...x` is only for a pattern: use `++`, or `union`', p.rem);
    switch (p.t) {
      case 'lit':
        return { s: literal(p), chan };
      case 'var': {
        const b = lookup(p.name, sc, p);
        if (b.isName) fail(`${p.name} is a name: write *${p.name} to use it as a process`, p);
        return { s: p.name, chan: b.chan, term: b.term };
      }
      case 'eval': {
        const v = quoted(p.name, sc);
        if (v.typed) fail(`the typed channel ${p.name.name} can only be sent on and received from (rule 5)`, p);
        return v;
      }
      case 'flt':
        return built(p, sc);
      case 'list':
        return { s: `[${p.items.map(inside).join(', ')}]`, chan };
      case 'set':
        return { s: `Set(${p.items.map(inside).join(', ')})`, chan };
      case 'tuple':
        return { s: `(${p.items.map(inside).join(', ')}${p.items.length === 1 ? ',' : ''})`, chan };
      case 'map':
        return { s: `{${p.items.map((/** @type {[Node, Node]} */ [k, v]) => `${inside(k)}: ${inside(v)}`).join(', ')}}`, chan };
      case 'bundle': {
        const v = rho(p.body, sc);
        root(v.chan).bundled = true;
        return { s: `{${p.kind}{${v.s}}}`, chan: v.chan };
      }
      case 'method': {
        const v = rho(p.e, sc);
        // what comes back is one of the parts, or a collection of them
        const parts = partsOf(v.chan);
        const as = p.args.map((/** @type {Node} */ a) => {
          const w = rho(a, sc);
          unify(parts, w.chan);
          return w.s;
        });
        unify(chan, parts);
        unify(partsOf(chan), parts);
        return { s: `${/^[\w'"[(]/.test(v.s) ? v.s : `(${v.s})`}.${p.m}(${as.join(', ')})`, chan };
      }
      case 'un': {
        if (p.op === '~') return fail('`~` is only a pattern', p);
        return { s: p.op === 'not' ? `(not ${rho(p.e, sc).s})` : `(-${rho(p.e, sc).s})`, chan };
      }
      case 'bin': {
        if (p.op === 'implies') return fail('`implies` is only for a condition on a term in a `where`', p);
        if (p.op === '\\/' || p.op === '/\\') return fail(`\`${p.op}\` is only a pattern`, p);
        if (p.op === 'matches') {
          const l = value(p.l, sc);
          if (l.term) return fail('a condition on a term goes in the `where` of a receive', p);
          return { s: `(${l.s} matches ${pattern(p.r, l.chan, new Map(sc), {}).s})`, chan };
        }
        if (p.op === '==' || p.op === '!=') {
          const [l, r] = [value(p.l, sc), value(p.r, sc)];
          if (Boolean(l.term) !== Boolean(r.term) || l.term?.theory !== r.term?.theory) fail('a term can be compared only with a term of the same theory', p);
          return { s: `(${l.s} ${p.op} ${r.s})`, chan };
        }
        const [l, r] = [rho(p.l, sc), rho(p.r, sc)];
        if (/^(\+\+|--|%%)$/.test(p.op)) {
          unify(chan, l.chan);
          unify(chan, r.chan);
        }
        return { s: `(${l.s} ${p.op} ${r.s})`, chan };
      }
      case 'type':
      case 'varref':
      case 'wild':
        return fail('this is only a pattern', p);
      case 'modality':
        return fail('`<|K|>` is only for a condition on a term in a `where`', p);
      default:
        return { s: process(p, sc), chan };
    }
  }

  /** @param {Node} p @param {Scope} sc @returns {string} */
  function process(p, sc) {
    switch (p.t) {
      case 'nil':
        return NIL;
      case 'par':
        return par(p.ps.map((/** @type {Node} */ q) => process(q, sc)));
      case 'send':
        return checked(() => send(p, sc));
      case 'new':
        return declare(p, sc);
      case 'for':
        return receive(p, sc);
      case 'contract': {
        const bind = { kind: '<=', names: p.names, rem: p.rem, ch: p.ch, at: p.at, contract: true };
        return receive({ t: 'for', groups: [chanGroup(p, bind)], body: p.body, at: p.at }, sc);
      }
      case 'if':
        return checked(() => {
          const c = rho(p.c, sc).s;
          const then = `if (${bare(c)}) ${block(process(p.a, sc))}`;
          return p.b ? `${then} else ${block(process(p.b, sc))}` : then;
        });
      case 'match':
        return checked(() => cases(p, sc));
      case 'let':
        return checked(() => bindings(p, sc));
      case 'signed':
        seal(p.sig, p);
        return process(p.p, sc);
      default:
        return rho(p, sc).s;
    }
  }
  /** One object per contract, so that both walks see the same nodes. */
  const groups = new Map();
  const chanGroup = (/** @type {Node} */ p, /** @type {any} */ bind) => {
    if (!groups.has(p)) groups.set(p, { binds: [bind], guard: null });
    return groups.get(p);
  };

  /** Without the parentheses around a whole expression; a tuple keeps its own. */
  const bare = (/** @type {string} */ s) => {
    if (!s.startsWith('(')) return s;
    let depth = 0;
    for (let i = 0; i < s.length; i += 1) {
      if (s[i] === '"') i = s.indexOf('"', i + 1);
      else if (s[i] === ',' && depth === 1) return s;
      else if (s[i] === '(') depth += 1;
      else if (s[i] === ')' && (depth -= 1) === 0) return i === s.length - 1 ? s.slice(1, -1) : s;
    }
    return s;
  };

  const seal = (/** @type {string} */ sig, /** @type {any} */ node) => {
    if (!sig) return;
    if (!opts.dropSeals) fail(`the cost membrane ${sig} says who pays, and rholo charges only the deployer. Choose to drop seals (--drop-seals) to let the deployer pay`, node);
    warn(`the deployer pays for what the seal ${sig} would have paid for`);
  };

  /** @param {Node} p @param {Scope} sc */
  function send(p, sc) {
    const ch = name(p.ch, sc);
    const args = p.args.map((/** @type {Node} */ a, /** @type {number} */ i) => {
      const v = value(a, sc);
      if (ch.typed) return onTyped(ch.typed, v, a);
      if (v.term) fail(`a term of ${v.term.theory.name} cannot be sent on a channel that is not typed by it (rule 1)`, a);
      unify(argOf(ch.chan, i), v.chan);
      return bare(v.s);
    });
    if (!managed(ch.chan)) return `${ch.s}${p.multi ? '!!' : '!'}(${args.join(', ')})`;
    return `f1r3_put!(${quoted(p.ch, sc).s}, [${args.join(', ')}], ${p.multi})`;
  }

  /** What stands for a term on a channel: its sort, and the term. @param {Sorted} typed @param {Value} v @param {any} node */
  const onTyped = (typed, v, node) => {
    if (!v.term) return fail(`only a term of ${typed.theory.name} can be sent on this channel (rule 2)`, node);
    if (v.term.theory !== typed.theory) return fail(`a term of ${v.term.theory.name} is sent on a channel of ${typed.theory.name} (rule 2)`, node);
    if (typed.sort && typed.sort !== v.term.sort) return fail(`a ${v.term.sort} is sent on a channel of ${typed.sort} (rule 2)`, node);
    return `["${v.term.sort}", ${v.s}]`;
  };

  /** @param {Node} p @param {Scope} sc */
  function declare(p, sc) {
    const inner = new Map(sc);
    /** @type {string[]} */
    const states = [];
    const decls = p.decls.map((/** @type {any} */ d) => {
      const chan = d.uri ? outside(d, `it can be reached through ${d.uri}`) : chanFor(d);
      if (d.uri && d.theory) fail(`${d.name} cannot be both typed and bound to a URI (rule 6)`, d);
      if (d.uri === '`rho:f1r3lang:theory:install`') fail('a theory is not installed on rholo: give its source file to the translator with the program that uses it', d);
      const missing = d.uri && !URIS.test(d.uri.slice(1, -1));
      if (missing) warn(`rholo has no ${d.uri.slice(1, -1)}: ${d.name} is a new name that nothing answers on`);
      const typed = d.theory ? sorted(d.theory.name, d.theory.sort, d) : undefined;
      inner.set(d.name, { chan, isName: true, typed });
      if (managed(chan) && !d.uri) states.push(`@[*${d.name}, *f1r3_state]!({}, {})`);
      return d.uri && !missing ? `${d.name}(${d.uri})` : d.name;
    });
    const body = par([...states, process(p.body, inner)]);
    // the system names of a program are on a line of their own, for tools/rhocheck
    return `new ${decls.join(', ')} in ${sc.size ? block(body) : `{\n${indent(body)}\n}`}`;
  }

  /** @param {Node} p @param {Scope} sc */
  function bindings(p, sc) {
    const inner = new Map(sc);
    const decls = p.decls.map((/** @type {any} */ d) => {
      const from = p.sep === '&' ? sc : inner;
      const vs = d.es.map((/** @type {Node} */ e) => value(e, from));
      if (d.names.length !== vs.length && !d.rem) fail('a `let` needs a name for each value', d);
      const next = new Map(inner);
      const names = d.names.map((/** @type {Name} */ n, /** @type {number} */ i) => {
        const v = vs[i];
        if (!v) return fail('a `let` needs a value for each name', n);
        if (!v.term) return namePattern(n, v.chan, next, {}).s;
        if (n.n === 'quote' && n.p.t === 'var') {
          next.set(n.p.name, { chan: chanFor(n), isName: false, term: v.term });
          return `@${n.p.name}`;
        }
        if (n.n === 'quote' && n.p.t === 'flt') {
          const got = termPattern(n.p, next);
          if (got.eqs.length) fail('a hole cannot repeat in a `let`', n);
          return `@${got.s}`;
        }
        return fail('a term is bound to @x or to a term pattern', n);
      });
      if (d.rem) {
        vs.slice(names.length).forEach((/** @type {Value} */ v) => unify(partsOf(chanFor(d.rem)), v.chan));
        names.push(`...${bindRem(d.rem, chanFor(d.rem), next)}`);
      }
      next.forEach((b, x) => inner.set(x, b));
      return `${names.join(', ')} <- ${vs.map((/** @type {Value} */ v) => bare(v.s)).join(', ')}`;
    });
    return `let ${decls.join(` ${p.sep} `)} in ${block(process(p.body, inner))}`;
  }

  // ---- patterns

  /** @param {Node} rem @param {Chan} chan @param {Scope} sc */
  const bindRem = (rem, chan, sc) => {
    if (rem.t === 'wild') return '_';
    sc.set(rem.name, { chan, isName: false });
    return rem.name;
  };

  /**
   * A pattern for a process; its variables go in `sc`. `refine` gives variables a further pattern.
   * @param {Node} p @param {Chan} chan @param {Scope} sc @param {Record<string, string>} refine
   * @returns {{ s: string, eqs: [string, string][] }}
   */
  function pattern(p, chan, sc, refine) {
    const inside = (/** @type {Node} */ q) => pattern(q, partsOf(chan), sc, refine).s;
    const joined = (/** @type {string[]} */ xs) => {
      const s = xs.join(', ');
      return p.rem ? `${s}${s ? ' ' : ''}...${bindRem(p.rem, chan, sc)}` : s;
    };
    const plain = (/** @type {string} */ s) => ({ s, eqs: /** @type {[string, string][]} */ ([]) });
    switch (p.t) {
      case 'wild':
        return plain('_');
      case 'nil':
        return plain(NIL);
      case 'lit':
        return plain(inPattern(literal(p)));
      case 'type':
        return plain(p.name);
      case 'var':
        sc.set(p.name, { chan, isName: false });
        return plain(refine[p.name] ? `{${p.name} /\\ ${refine[p.name]}}` : p.name);
      case 'varref': {
        const b = lookup(p.name, sc, p);
        unify(chan, b.chan);
        return plain(p.star && !b.boxed ? `=*${p.name}` : `=${p.name}`);
      }
      case 'list':
        return plain(`[${joined(p.items.map(inside))}]`);
      case 'set':
        return plain(`Set(${joined(p.items.map(inside))})`);
      case 'tuple':
        return plain(`(${p.items.map(inside).join(', ')}${p.items.length === 1 ? ',' : ''})`);
      case 'map':
        return plain(`{${joined(p.items.map((/** @type {[Node, Node]} */ [k, v]) => `${inside(k)}: ${inside(v)}`))}}`);
      case 'bin':
        if (p.op !== '\\/' && p.op !== '/\\') return fail(`\`${p.op}\` cannot stand in a pattern`, p);
        return plain(`{${pattern(p.l, chan, sc, refine).s} ${p.op} ${pattern(p.r, chan, sc, refine).s}}`);
      case 'un':
        if (p.op !== '~') return fail(`\`${p.op}\` cannot stand in a pattern`, p);
        return plain(`~{${pattern(p.e, chan, sc, refine).s}}`);
      case 'par':
        return plain(`{${p.ps.map((/** @type {Node} */ q) => pattern(q, chan, sc, refine).s).join(' | ')}}`);
      case 'send': {
        // a send inside a process that is data: the parts of that data
        const ch = namePattern(p.ch, partsOf(chan), sc, refine).s;
        return plain(`${ch}${p.multi ? '!!' : '!'}(${p.args.map(inside).join(', ')})`);
      }
      case 'eval':
        return plain(`*${namePattern(p.name, chan, sc, refine).s}`);
      case 'bundle':
        return plain(`${p.kind}{${pattern(p.body, chan, sc, refine).s}}`);
      case 'flt':
        return fail('a term pattern is only for a typed channel, or a `match` on a term (rule 3)', p);
      default:
        return fail('a pattern of this kind is not translated yet', p);
    }
  }

  /** @param {Name} n @param {Chan} chan @param {Scope} sc @param {Record<string, string>} refine */
  function namePattern(n, chan, sc, refine) {
    if (n.n === 'wild') return { s: '_' };
    if (n.n === 'quote') return { s: `@${atomic(pattern(n.p, chan, sc, refine).s)}` };
    sc.set(n.name, { chan, isName: true });
    return { s: n.name };
  }

  /** A term as a pattern. @param {Node} p @param {Scope} sc */
  function termPattern(p, sc) {
    const { theory } = sorted(p.theory, p.sort, p);
    /** @type {any[]} */
    const read = p.parts.map((/** @type {any} */ part) => {
      if (part.hole === undefined) return part;
      const [hole, sort] = holeText(part);
      if (hole === '_') fail('`${_}` is only for a condition: give the hole a name (rule 7)', part);
      return { hole, sort };
    });
    const t = at(p, () => parseTerm(theory, p.sort, read));
    /** @type {[string, string][]} */
    const eqs = [];
    const seen = new Set();
    const s = encode(t, (h) => {
      if (seen.has(h.hole)) {
        const again = fresh('same');
        eqs.push([h.hole, again]);
        return again;
      }
      seen.add(h.hole);
      const ground = groundOf(theory, h.sort);
      sc.set(h.hole, { chan: chanFor(`${p.at} ${h.hole}`), isName: false, term: ground ? undefined : { theory, sort: h.sort } });
      return h.hole;
    }, p, true);
    return { s, eqs, sort: p.sort };
  }

  /**
   * The patterns of one bind. `boxed`: as elements of a list rather than as names.
   * @param {any} bind @param {Chan} chan @param {Sorted | undefined} typed @param {Scope} sc
   * @param {Record<string, string>} refine @param {boolean} boxed
   */
  function patterns(bind, chan, typed, sc, refine, boxed) {
    /** @type {[string, string][]} */
    const eqs = [];
    const out = bind.names.map((/** @type {Name} */ n, /** @type {number} */ i) => {
      if (typed) {
        if (n.n !== 'quote' || n.p.t !== 'flt') return fail(`a pattern on a channel of ${typed.theory.name} is a term of it: write @${typed.theory.name}:Sort\`\${x}\` to take a whole term (rule 3)`, n);
        if (n.p.theory !== typed.theory.name) return fail(`a pattern of ${n.p.theory} on a channel of ${typed.theory.name} (rule 3)`, n);
        const got = termPattern(n.p, sc);
        eqs.push(...got.eqs);
        return `${boxed ? '' : '@'}["${got.sort}", ${got.s}]`;
      }
      const arg = argOf(chan, i);
      if (!boxed) return namePattern(n, arg, sc, refine).s;
      if (n.n === 'wild') return '_';
      if (n.n === 'quote') return pattern(n.p, arg, sc, refine).s;
      sc.set(n.name, { chan: arg, isName: true, boxed: true });
      return n.name;
    });
    let s = out.join(', ');
    if (bind.rem) {
      if (typed) fail('a receive on a typed channel takes no remainder (rule 3)', bind.rem);
      const rest = chanFor(bind.rem);
      unify(partsOf(rest), flatten(chan));
      s += `${s ? ' ' : ''}...${bindRem(bind.rem, rest, sc)}`;
    }
    return { s, eqs };
  }

  // ---- receives

  /** Every variable a bind's patterns bind. @param {any} bind */
  const boundBy = (bind) => {
    const names = new Set();
    const visit = (/** @type {any} */ p) => {
      if (!p || typeof p !== 'object') return;
      if (Array.isArray(p)) p.forEach(visit);
      else if (p.t === 'varref') return;
      else if (p.t === 'flt') p.parts.forEach((/** @type {any} */ x) => x.hole && names.add(holeText(x)[0]));
      else {
        if (p.t === 'var' || p.n === 'var') names.add(p.name);
        for (const k of ['names', 'rem', 'p', 'items', 'ps', 'l', 'r', 'e', 'ch', 'args', 'body', 'name']) {
          if (k !== 'name' || typeof p.name === 'object') visit(p[k]);
        }
      }
    };
    visit(bind.names);
    visit(bind.rem);
    return names;
  };

  /**
   * A guard that only asks for `x == v`, with v known before the receive, is a pattern: Rholang
   * then needs no help. @param {Node} guard @param {any[]} binds @param {Scope} sc
   * @returns {Record<string, string> | null}
   */
  function asPattern(guard, binds, sc) {
    const bound = new Set(binds.flatMap((b) => [...boundBy(b)]));
    const plain = new Set(binds.flatMap((b) => b.names.flatMap((/** @type {Name} */ n) => (n.n === 'quote' && n.p.t === 'var' ? [n.p.name] : []))));
    /** @type {Record<string, string>} */
    const out = {};
    /** @type {(g: Node) => boolean} */
    const visit = (g) => {
      if (g.t !== 'bin') return false;
      if (g.op === 'and') return visit(g.l) && visit(g.r);
      if (g.op !== '==') return false;
      const [x, v] = g.l.t === 'var' && plain.has(g.l.name) ? [g.l, g.r] : [g.r, g.l];
      if (x.t !== 'var' || !plain.has(x.name) || out[x.name]) return false;
      if (v.t === 'lit') out[x.name] = inPattern(literal(v));
      else if (v.t === 'var' && !bound.has(v.name) && sc.get(v.name) && !sc.get(v.name)?.term && !sc.get(v.name)?.isName) out[x.name] = `{=${v.name}}`;
      else return false;
      return true;
    };
    return visit(guard) ? out : null;
  }

  /** @param {Node} p @param {Scope} sc @returns {string} */
  function receive(p, sc) {
    const [{ binds, guard }] = p.groups;
    const { kind } = binds[0];
    if (binds.some((/** @type {any} */ b) => b.kind !== kind)) fail('the receives joined by `&` must all use the same arrow', p);
    binds.forEach((/** @type {any} */ b) => b.sealed && seal(b.sealed.sig, b));
    if (guard?.sealed) seal(guard.sealed.sig, guard.sealed);
    const chs = binds.map((/** @type {any} */ b) => name(b.ch, sc));
    const refine = guard ? asPattern(guard, binds, sc) : {};

    const inner = new Map(sc);
    const boxed = chs.map((/** @type {any} */ c) => managed(c.chan));
    const pats = binds.map((/** @type {any} */ b, /** @type {number} */ i) => patterns(b, chs[i].chan, chs[i].typed, inner, refine ?? {}, boxed[i]));
    const eqs = pats.flatMap((/** @type {any} */ q) => q.eqs);
    const tests = Boolean(eqs.length || !refine);
    if (tests) chs.forEach((/** @type {any} */ c) => { root(c.chan).guarded ??= guard ?? p; });

    if (!writing || !boxed.some(Boolean)) {
      const body = process(p.body, inner);
      const [b] = binds;
      if (b.contract) return `contract ${chs[0].s}(${pats[0].s}) = ${block(body)}`;
      return `for (${binds.map((/** @type {any} */ _, /** @type {number} */ i) => `${pats[i].s} ${kind} ${chs[i].s}`.trim()).join(' & ')}) ${block(body)}`;
    }

    // A channel whose name a pattern hides gets another name around the receive.
    /** @type {[string, string][]} */
    const hidden = [];
    const taken = new Set(binds.flatMap((/** @type {any} */ b) => [...boundBy(b)]));
    const procs = binds.map((/** @type {any} */ b, /** @type {number} */ i) => {
      const { s } = quoted(b.ch, sc);
      if (!boxed[i] || !(s.match(/[A-Za-z_][\w']*/g) ?? []).some((w) => taken.has(w))) return s;
      const alias = fresh('chan');
      hidden.push([s, alias]);
      chs[i] = { ...chs[i], s: `@${alias}` };
      return alias;
    });
    const wrap = (/** @type {string} */ s) => hidden.reduceRight((body, [e, x]) => `match ${e} {\n  ${x} => ${indent(block(body)).trimStart()}\n}`, s);

    const ids = binds.map((/** @type {any} */ _, /** @type {number} */ i) => (boxed[i] ? fresh('id') : ''));
    const keeps = binds.map((/** @type {any} */ _, /** @type {number} */ i) => (boxed[i] ? fresh('keep') : ''));
    const peek = kind === '<<-';

    if (!tests) {
      const done = peek ? [] : binds.flatMap((/** @type {any} */ _, /** @type {number} */ i) => (boxed[i] ? [`f1r3_done!(${procs[i]}, ${ids[i]}, ${keeps[i]}, Nil)`] : []));
      const body = par([...done, process(p.body, inner)]);
      const from = binds.map((/** @type {any} */ _, /** @type {number} */ i) => (
        boxed[i] ? `@[${pats[i].s}], @${ids[i]}, @${keeps[i]} ${kind} ${chs[i].s}` : `${pats[i].s} ${kind} ${chs[i].s}`.trim()));
      return wrap(`for (${from.join(' & ')}) ${block(body)}`);
    }

    // Guarded: watch each channel, one inside the other; test; then take exactly what was tested.
    const once = fresh('once');
    const again = kind === '<=';
    const body = process(p.body, inner);
    const done = (/** @type {string} */ group) => binds.map((/** @type {any} */ _, /** @type {number} */ i) => (
      `f1r3_done!(${procs[i]}, ${peek ? NIL : ids[i]}, ${peek ? 'true' : keeps[i]}, ${group})`));
    const arrow = peek ? '<<-' : '<-';
    const from = binds.map((/** @type {any} */ _, /** @type {number} */ i) => `_, @{=${ids[i]}}, _ ${arrow} ${chs[i].s}`);
    let take;
    if (again) take = `for (${from.join(' & ')}) ${block(par([...done(NIL), body]))}`;
    else if (peek) take = `for (${from.join(' & ')}) {\n${indent(`for (_ <- ${once}) ${block(par([...done(`*${once}`), body]))}`)}\n}`;
    else take = `for (${[...from, `_ <- ${once}`].join(' & ')}) ${block(par([...done(`*${once}`), body]))}`;

    let code = test([...eqs.map((/** @type {[string, string]} */ [a, b]) => ({ eq: `(${a} == ${b})` })), ...(guard && !refine ? [guard] : [])], inner, take, NIL, binds);
    for (let i = binds.length - 1; i >= 0; i -= 1) {
      const watcher = fresh('watcher');
      const args = fresh('args');
      code = `new ${watcher} in {\n${indent(par([
        `f1r3_watch!(${procs[i]}, *${watcher}, *${once})`,
        `for (@${args}, @${ids[i]}, @${keeps[i]} <= ${watcher}) {\n${indent(`match ${args} {\n  [${pats[i].s}] => ${indent(block(code)).trimStart()}\n  _ => { Nil }\n}`)}\n}`,
      ]))}\n}`;
    }
    return wrap(`new ${once} in {\n${indent(par([...(again ? [] : [`${once}!(Nil)`]), code]))}\n}`);
  }

  // ---- match

  /** @param {Node} p @param {Scope} sc */
  function cases(p, sc) {
    const target = value(p.e, sc);
    const parts = p.cases.map((/** @type {any} */ c) => {
      const inner = new Map(sc);
      let got;
      if (target.term) {
        if (c.pat.t !== 'flt') fail('every case of a `match` on a term is a term pattern', c.pat);
        if (c.pat.theory !== target.term.theory.name) fail(`a pattern of ${c.pat.theory} for a term of ${target.term.theory.name}`, c.pat);
        got = termPattern(c.pat, inner);
      } else got = pattern(c.pat, target.chan, inner, {});
      if (c.guard?.sealed) fail('a sealed guard on a `match` case is not recognised by f1r3lang either (CA-12)', c.guard.sealed);
      if (c.guard && isLogic(c.guard)) fail('a condition on a term goes in the `where` of a receive, not on a `match` case', c.guard);
      const tests = [...got.eqs.map(([a, b]) => ({ eq: `(${a} == ${b})` })), ...(c.guard ? [c.guard] : [])];
      return { s: got.s, tests, inner, body: process(c.body, inner) };
    });
    const simple = parts.every((/** @type {any} */ c) => !c.tests.length);
    const head = simple || /^[\w']+$/.test(target.s) ? bare(target.s) : fresh('value');
    /** @type {(i: number) => string} */
    const from = (i) => {
      if (i >= parts.length) return NIL;
      let end = i;
      while (end < parts.length && !parts[end].tests.length) end += 1;
      const lines = parts.slice(i, end).map((/** @type {any} */ c) => `${c.s} => ${block(c.body)}`);
      if (end === parts.length) return `match ${head} {\n${indent(lines.join('\n'))}\n}`;
      const c = parts[end];
      const rest = from(end + 1);
      const next = fresh('next');
      const other = rest === NIL ? NIL : `${next}!(Nil)`;
      lines.push(`${c.s} => ${block(test(c.tests, c.inner, c.body, other, []))}`, `_ => ${block(other)}`);
      const s = `match ${head} {\n${indent(lines.join('\n'))}\n}`;
      return rest === NIL ? s : `new ${next} in {\n${indent(par([s, `for (_ <- ${next}) ${block(rest)}`]))}\n}`;
    };
    const s = from(0);
    return head === bare(target.s) ? s : `match ${bare(target.s)} {\n  ${head} => ${indent(block(s)).trimStart()}\n}`;
  }

  // ---- guards

  /** @param {Node} g @returns {boolean} */
  const isLogic = (g) => {
    if (!g || typeof g !== 'object') return false;
    if (g.t === 'modality' || (g.t === 'bin' && g.op === 'implies')) return true;
    if (g.t === 'bin' && g.op === 'matches' && hasTerm(g.r)) return true;
    return [g.l, g.r, g.e].some(isLogic);
  };
  /** @param {Node} g @returns {boolean} */
  const hasTerm = (g) => Boolean(g) && (g.t === 'flt' || g.t === 'modality' || [g.l, g.r, g.e, g.body].some(hasTerm));

  /** `yes` if every test holds, `no` if one does not or cannot be decided. */
  function test(/** @type {any[]} */ tests, /** @type {Scope} */ sc, /** @type {string} */ yes, /** @type {string} */ no, /** @type {any[]} */ binds) {
    return tests.reduceRight((body, g) => {
      if (g.eq) return branch(g.eq, body, no);
      if (isLogic(g)) {
        if (tests.length > 1) fail('a condition on a term cannot go with a hole that repeats', g);
        return logic(g, sc, body, no, binds);
      }
      return checked(() => evaluate(g, sc, no, ({ s, ty }) => (
        ty === 'Bool' ? branch(s, body, no) : `match ${bare(s)} {\n  true => ${indent(block(body)).trimStart()}\n  _ => ${block(no)}\n}`)));
    }, yes);
  }
  const branch = (/** @type {string} */ c, /** @type {string} */ yes, /** @type {string} */ no) => (
    `if (${bare(c)}) ${block(yes)}${no === NIL ? '' : ` else ${block(no)}`}`);

  /**
   * A Boolean guard. An operand of the wrong type, or an overflow, is an error that stops a deploy on
   * rholo; in a guard it only means that the guard does not hold, so types are tested first.
   * @param {Node} g @param {Scope} sc @param {string} no @param {K} k @returns {string}
   */
  function evaluate(g, sc, no, k) {
    const need = (/** @type {{ s: string, ty: string }[]} */ vs, /** @type {string[]} */ types, /** @type {() => string} */ then) => {
      const known = vs.find((v) => v.ty)?.ty;
      if (vs.some((v) => v.ty && (!types.includes(v.ty) || v.ty !== known))) {
        return fail('this guard can never hold: its operands have the wrong types', g);
      }
      const open = vs.filter((v) => !v.ty);
      if (!open.length) return then();
      const ts = known ? [known] : types;
      const one = (/** @type {string} */ t) => (open.length === 1 ? t : `[${open.map(() => t).join(', ')}]`);
      const pat = ts.length === 1 ? one(ts[0]) : `{${ts.map(one).join(' \\/ ')}}`;
      const head = open.length === 1 ? bare(open[0].s) : `[${open.map((v) => v.s).join(', ')}]`;
      return `match ${head} {\n  ${pat} => ${indent(block(then())).trimStart()}\n  _ => ${block(no)}\n}`;
    };
    if (g.t === 'lit') return k({ s: literal(g), ty: { int: 'Int', bool: 'Bool', str: 'String', bigint: 'BigInt' }[/** @type {'int'} */ (g.k)] ?? 'Uri' });
    if (g.t === 'var') {
      const v = rho(g, sc);
      return k({ s: v.s, ty: '' });
    }
    if (g.t === 'eval' || g.t === 'list' || g.t === 'tuple' || g.t === 'set' || g.t === 'map' || g.t === 'nil') return k({ s: value(g, sc).s, ty: 'other' });
    if (g.t === 'un' && g.op === 'not') return evaluate(g.e, sc, no, (v) => need([v], ['Bool'], () => k({ s: `(not ${v.s})`, ty: 'Bool' })));
    if (g.t === 'un' && g.op === '-') {
      return evaluate(g.e, sc, no, (v) => need([v], ['Int'], () => k({ s: `(-${v.s})`, ty: 'Int' })));
    }
    if (g.t === 'bin') {
      const { op } = g;
      if (op === '==' || op === '!=') {
        const isTerm = [g.l, g.r].some((q) => q.t === 'flt' || (q.t === 'var' && sc.get(q.name)?.term));
        if (isTerm) return k({ s: value(g, sc).s, ty: 'Bool' });
        return evaluate(g.l, sc, no, (l) => evaluate(g.r, sc, no, (r) => k({ s: `(${l.s} ${op} ${r.s})`, ty: 'Bool' })));
      }
      const both = (/** @type {string[]} */ types, /** @type {(l: any, r: any) => string} */ then) => (
        evaluate(g.l, sc, no, (l) => evaluate(g.r, sc, no, (r) => need([l, r], types, () => then(l, r)))));
      if (op === 'and' || op === 'or') return both(['Bool'], (l, r) => k({ s: `(${l.s} ${op} ${r.s})`, ty: 'Bool' }));
      if (/^[<>]=?$/.test(op)) return both(['Int', 'String', 'Bool'], (l, r) => k({ s: `(${l.s} ${op} ${r.s})`, ty: 'Bool' }));
      if (/^[-+*/%]$/.test(op)) {
        return both(['Int'], (l, r) => {
          const v = fresh('n');
          // rholo goes on to a BigInt where f1r3lang overflows
          const result = `match ${l.s} ${op} ${r.s} {\n  {Int /\\ ${v}} => ${indent(block(k({ s: v, ty: 'Int' }))).trimStart()}\n  _ => ${block(no)}\n}`;
          if (!/[/%]/.test(op) || /^-?0*[1-9]\d*$/.test(r.s)) return result;
          return `match ${r.s} {\n  0 => ${block(no)}\n  _ => ${indent(block(result)).trimStart()}\n}`;
        });
      }
    }
    const what = g.t === 'method' ? `the method ${g.m}` : g.t === 'bin' ? `\`${g.op}\`` : 'this';
    return fail(`${what} cannot be used in a guard: on an f1r3lang node such a guard never holds`, g);
  }

  /** `x matches cond`. */
  function logic(/** @type {Node} */ g, /** @type {Scope} */ sc, /** @type {string} */ yes, /** @type {string} */ no, /** @type {any[]} */ binds) {
    if (g.t !== 'bin' || g.op !== 'matches') return fail('mixed guard: a guard is a Boolean expression, or a condition `x matches …`, not both', g);
    const b = g.l.t === 'var' && binds.some((/** @type {any} */ c) => boundBy(c).has(g.l.name)) ? sc.get(g.l.name) : undefined;
    if (!b?.term) return fail('the subject of a condition is a variable bound to a term by this receive', g.l);
    const { theory, sort } = b.term;
    const answer = fresh('answer');
    const s = holds(g.l.name, theory, sort, g.r, sc, `${answer}!(true)`, `${answer}!(false)`);
    return `new ${answer} in {\n${indent(par([s, `for (@${answer}v <- ${answer}) ${block(branch(`${answer}v`, yes, no))}`]))}\n}`;
  }

  /** @returns {string} */
  function holds(/** @type {string} */ v, /** @type {Theory} */ th, /** @type {string} */ sort, /** @type {Node} */ c, /** @type {Scope} */ sc, /** @type {string} */ yes, /** @type {string} */ no) {
    if (reachesBinder(th, sort)) return fail(`a condition on ${sort} is refused: its terms can hold a binder (TD-06)`, c);
    const sub = (/** @type {Node} */ d, /** @type {string} */ y, /** @type {string} */ n) => holds(v, th, sort, d, sc, y, n);
    if (c.t === 'lit' && c.v === 'true') return yes;
    if (c.t === 'un' && c.op === 'not') return sub(c.e, no, yes);
    if (c.t === 'bin' && c.op === 'and') return sub(c.l, sub(c.r, yes, no), no);
    if (c.t === 'bin' && c.op === 'or') return sub(c.l, yes, sub(c.r, yes, no));
    if (c.t === 'bin' && c.op === 'implies') return sub(c.l, sub(c.r, yes, no), yes);
    if (c.t === 'flt') {
      const t = template(c, th, sc);
      if (t.holes.some((h) => h.hole === '[]')) fail('`${[]}` is only for the context of `<|K|>`', c);
      /** @type {[string, string][]} */
      const eqs = [];
      const seen = new Map();
      const s = encode(t.term, (h) => {
        if (h.hole === '_') return '_';
        if (t.bound.has(h.hole)) return `{=${h.hole}}`;
        const x = fresh('local');
        if (seen.has(h.hole)) eqs.push([seen.get(h.hole), x]);
        else seen.set(h.hole, x);
        return x;
      }, c, true);
      const then = eqs.reduceRight((body, [a, b]) => branch(`(${a} == ${b})`, body, no), yes);
      return `match ${v} {\n  ${s} => ${block(then)}\n  _ => ${block(no)}\n}`;
    }
    if (c.t === 'modality') {
      let from = { s: v, sort };
      if (c.context) {
        const t = template(c.context, th, sc, sort);
        const contexts = t.holes.filter((h) => h.hole === '[]').length;
        if (contexts !== 1) fail('the context of `<|K|>` has exactly one `${[]}`', c.context);
        if (t.holes.some((h) => h.hole === '_')) fail('the context of `<|K|>` has no wildcard', c.context);
        from = { s: encode(t.term, (h) => (h.hole === '[]' ? v : h.hole), c.context), sort: c.context.sort };
      }
      if (reachesBinder(th, from.sort)) fail(`a condition on ${from.sort} is refused: its terms can hold a binder (TD-06)`, c);
      if (th.unread.length) fail(`a condition cannot look at the steps of ${th.name}: its rewrite ${th.unread[0]} is not a first-order rule`, c);
      if (writing) steppers.add(th.name);
      const [steps, all, some, next, rest] = ['steps', 'all', 'some', 'next', 'rest'].map(fresh);
      const each = holds(next, th, from.sort, c.body, sc, yes, `${some}!(${rest})`);
      return `new ${steps}, ${some} in {\n${indent(par([
        `f1r3_step_${th.name}!(${from.s}, *${steps})`,
        `for (@${all} <- ${steps}) { ${some}!(${all}) }`,
        `contract ${some}(@${all}) = {\n${indent(`match ${all} {\n  [${next} ...${rest}] => ${indent(block(each)).trimStart()}\n  _ => ${block(no)}\n}`)}\n}`,
      ]))}\n}`;
    }
    return fail('where-condition: expected a term of the theory, `<|K|>`, `not`, `and`, `or`, `implies` or `true`', c);
  }

  /** A template: `${_}`, `${x:Sort}` local, `${x}` bound by the receive, `${[]}`. */
  function template(/** @type {Node} */ c, /** @type {Theory} */ th, /** @type {Scope} */ sc, context = '') {
    if (c.theory !== th.name) fail(`where-condition: a term of ${c.theory} in a condition on a term of ${th.name}`, c);
    const bound = new Set();
    const parts = c.parts.map((/** @type {any} */ part) => {
      if (part.hole === undefined) return part;
      if (part.hole === '[]') return { hole: '[]', sort: context };
      if (/^_\s*:/.test(part.hole)) return fail('a condition inside a hole, `${_ : φ}`, is not accepted by f1r3lang either', part);
      const [x, srt] = holeText(part);
      if (x === '_' || srt) return { hole: x, sort: srt };
      const b = lookup(x, sc, part);
      if (b.term?.theory !== th) return fail(`${x} is not a term of ${th.name}`, part);
      bound.add(x);
      return { hole: x, sort: b.term?.sort };
    });
    const term = at(c, () => parseTerm(th, c.sort, parts));
    return { term, bound, holes: holesOf(term) };
  }

  /** The contract that answers every term one rewrite away. @param {Theory} th */
  function stepper(th) {
    const me = `f1r3_step_${th.name}`;
    const node = { at: undefined };
    /** @type {Map<string, any[]>} */
    const byHead = new Map();
    for (const r of th.rewrites) {
      if (r.lhs.c === undefined || r.premises.length > 1) fail(`the rewrite ${r.name} of ${th.name} is not translated yet`, node);
      byHead.set(r.lhs.c, [...(byHead.get(r.lhs.c) ?? []), r]);
    }
    /** A left side: a pattern that binds variables not yet in `known`. A node refuses a repeat too. */
    const left = (/** @type {Term} */ t, /** @type {Set<string>} */ known, /** @type {string} */ rule) => encode(t, (h) => {
      if (known.has(h.hole)) fail(`a condition cannot look at the steps of ${th.name}: the variable ${h.hole} occurs twice on the left of its rewrite ${rule}`, node);
      known.add(h.hole);
      return `v_${h.hole}`;
    }, node, true);
    const right = (/** @type {Term} */ t, /** @type {Set<string>} */ known, /** @type {string} */ rule) => encode(t, (h) => (
      known.has(h.hole) ? `v_${h.hole}` : fail(`the rewrite ${rule} of ${th.name} uses ${h.hole}, which its left side does not bind`, node)), node);

    const heads = [...byHead].map(([c, rules]) => {
      const outs = rules.map(() => fresh('out'));
      const lists = outs.map((o) => `${o}l`);
      const runs = rules.map((r, i) => {
        const known = new Set();
        const l = left(r.lhs, known, r.name);
        // the variables of a rule with a premise that its left side does not bind come from the premise
        const none = `${outs[i]}!([])`;
        let found;
        if (!r.premises.length) found = `${outs[i]}!([${right(r.rhs, known, r.name)}])`;
        else {
          const [[from, to]] = r.premises;
          const start = right(from, known, r.name);
          const p = left(to, known, r.name);
          const [steps, loop, all, acc, rest] = ['steps', 'loop', 'all', 'acc', 'rest'].map(fresh);
          const more = `${loop}!(${rest}, ${acc} ++ [${right(r.rhs, known, r.name)}])`;
          const next = fresh('next');
          found = `new ${steps}, ${loop} in {\n${indent(par([
            `${me}!(${start}, *${steps})`,
            `for (@${all} <- ${steps}) { ${loop}!(${all}, []) }`,
            `contract ${loop}(@${all}, @${acc}) = {\n${indent(`match ${all} {\n  [${next} ...${rest}] => {\n    match ${next} {\n      ${p} => ${block(more)}\n      _ => { ${loop}!(${rest}, ${acc}) }\n    }\n  }\n  _ => { ${outs[i]}!(${acc}) }\n}`)}\n}`,
          ]))}\n}`;
        }
        return `// ${r.name}\nmatch term {\n  ${l} => ${indent(block(found)).trimStart()}\n  _ => { ${none} }\n}`;
      });
      const arity = /** @type {any} */ (th.byLabel.get(c)).args.map(() => ', _').join('');
      return `["${c}"${arity}] => {\n  new ${outs.join(', ')} in {\n${indent(indent(par([
        ...runs,
        `for (${outs.map((o, i) => `@${lists[i]} <- ${o}`).join(' & ')}) { ret!(${lists.join(' ++ ')}) }`,
      ])))}\n  }\n}`;
    });
    return `// the terms of ${th.name} one rewrite away from a term\ncontract ${me}(@term, ret) = {\n${indent(`match term {\n${indent([...heads, '_ => { ret!([]) }'].join('\n'))}\n}`)}\n}`;
  }

  // ---- the two walks

  process(ast, new Map());
  for (const c of [...chans.values(), ...publics.values()]) if (root(c).outside) escape(c);
  for (const c of [...chans.values(), ...publics.values()]) {
    const r = root(c);
    if (!r.guarded || !(r.outside || r.bundled)) continue;
    const why = r.outside || 'it is handed out in a bundle';
    const hint = /public name/.test(why) ? '. If no other program uses it, say so with --closed' : '';
    fail(`a \`where\` that is not an equality needs a channel that only this program uses, but ${why}${hint}`, r.guarded);
  }

  writing = true;
  count = 0;
  warnings.clear();
  constants.clear();
  let out = process(ast, new Map());
  const usesRuntime = [...chans.values(), ...publics.values()].some((c) => root(c).guarded);
  const decls = [
    ...(usesRuntime ? RUNTIME_NAMES : []),
    ...[...steppers].map((n) => `f1r3_step_${n}`),
  ];
  if (decls.length || constants.size) {
    const states = [...publics].filter(([, c]) => root(c).guarded).map(([s]) => `@[${s}, *f1r3_state]!({}, {})`);
    const support = [
      ...(usesRuntime ? RUNTIME : []),
      ...[...steppers].map((n) => stepper(/** @type {Theory} */ (theories.get(n)))),
      ...states,
    ].join(' |\n\n');
    // The program's own `new` stays on the first line, with its system names.
    const m = ast.t === 'new' ? /^new (.*) in \{\s*([\s\S]*?)\s*\}$/.exec(out) : null;
    const [mine, body] = m ? [`${m[1]}, `, m[2].replace(/^ {2}/gm, '')] : ['', out];
    const whole = support ? `${body} |\n\n${support}` : body;
    const inside = constants.size
      ? `match [${[...constants.keys()].join(', ')}] {\n  [${[...constants.values()].join(', ')}] => {\n${indent(indent(whole))}\n  }\n}` : whole;
    const all = `${mine}${decls.join(', ')}`.replace(/, $/, '');
    out = all ? `new ${all} in {\n${indent(inside)}\n}` : inside;
  }
  warnings.forEach((w) => opts.warn?.(w));
  return `${out}\n`;
}
