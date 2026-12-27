// @ts-check
// Parser for f1r3lang's control flow language: Rholang plus `where` guards, typed channels, terms
// of a theory and cost membranes. It follows the grammar of F1R3FLY-io/rholang-rs,
// rholang-tree-sitter/grammar.js. Notation that rholo has nothing like is refused here by name.

/**
 * @typedef {any} Node a process: `{ t: 'send' | 'for' | ..., at: offset, ... }`
 * @typedef {any} Name `{ n: 'var', name } | { n: 'wild' } | { n: 'quote', p: Node }`
 */

export class F1r3langError extends Error {
  /** @param {string} message @param {number} [at] offset in the source */
  constructor(message, at) {
    super(message);
    this.at = at;
  }
}

/** @param {string} src @param {number} at */
export const lineCol = (src, at) => {
  const before = src.slice(0, at).split('\n');
  return `${before.length}:${before[before.length - 1].length + 1}`;
};

const OPS = [
  '<|', '|>', '{%', '%}', '{|', '|}', '<<-', '<->', '<-', '<=', '>=', '=>', '==', '!=', '=*', '!!', '!?', '?!', '...',
  '::', '++', '--', '%%', '\\/', '/\\', '->', '{', '}', '(', ')', '[', ']', '<', '>', '=', '!', '?', '|', '&', ';', ',',
  '.', ':', '*', '+', '-', '/', '%', '~', '@', '#', '$',
];

const TYPES = new Set(['Bool', 'Int', 'BigInt', 'String', 'Uri', 'ByteArray']);
const OTHER_TYPES = new Set([
  'Int64', 'Int32', 'UInt64', 'UInt32', 'UInt16', 'UInt8', 'Float64', 'Float32', 'BigRat', 'FixedPoint', 'Type',
]);
const KEYWORDS = new Set([
  'new', 'in', 'if', 'else', 'let', 'match', 'select', 'contract', 'for', 'or', 'and', 'matches',
  'implies', 'not', 'bundle', 'bundle0', 'true', 'false', 'where', 'Nil', 'foreach',
]);

const HEAD = /[a-zA-Z_][a-zA-Z0-9_]*:[a-zA-Z_][a-zA-Z0-9_]*(?=[`{])/y;
const IDENT = /[a-zA-Z_][a-zA-Z0-9_']*/y;
const NUMBER = /(?:\d+\.\d+|\d+)(?:[eE][+-]?\d+)?(?:f(?:32|64|128|256)|p\d+|i[1-9]\d*|u[1-9]\d*|n|r)?/y;

/** @param {string} src */
export function lex(src) {
  /** @type {any[]} */
  const toks = [];
  let i = 0;
  /** @param {RegExp} re */
  const at = (re) => {
    re.lastIndex = i;
    return re.exec(src)?.[0];
  };
  while (i < src.length) {
    if (/\s/.test(src[i])) {
      i += 1;
      continue;
    }
    if (src.startsWith('//', i)) {
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) throw new F1r3langError('a comment is not closed', i);
      i = end + 2;
      continue;
    }
    const start = i;
    const head = at(HEAD);
    // `{x:y{...}}` is a map only with a space; f1r3lang's own lexer reads a term here too
    if (head) {
      const [theory, sort] = head.split(':');
      i += head.length;
      const [open, close] = src.startsWith('```', i) ? ['```', '```'] : src[i] === '`' ? ['`', '`'] : ['{', '}'];
      i += open.length;
      const parts = [];
      let text = '';
      let depth = 0;
      for (;;) {
        if (i >= src.length) throw new F1r3langError(`the term ${head} is not closed`, start);
        if (depth === 0 && src.startsWith(close, i)) break;
        if (src.startsWith('${', i)) {
          let end = i + 2;
          for (let d = 1; ; end += 1) {
            if (end >= src.length) throw new F1r3langError('a hole is not closed', i);
            if (src[end] === '{') d += 1;
            if (src[end] === '}' && (d -= 1) === 0) break;
          }
          parts.push({ text }, { hole: src.slice(i + 2, end).trim(), at: i });
          text = '';
          i = end + 1;
          continue;
        }
        if (close === '}' && src[i] === '{') depth += 1;
        if (close === '}' && src[i] === '}') depth -= 1;
        text += src[i];
        i += 1;
      }
      parts.push({ text });
      i += close.length;
      toks.push({ k: 'flt', theory, sort, parts: parts.filter((p) => p.hole !== undefined || p.text), at: start });
      continue;
    }
    if (src[i] === '"') {
      const s = at(/"(?:[^"\\]|\\[\s\S])*"/y);
      if (!s) throw new F1r3langError('a string is not closed', i);
      i += s.length;
      toks.push({ k: 'str', v: s, at: start });
      continue;
    }
    if (src[i] === '`') {
      const s = at(/`[^`]+`/y);
      if (!s) throw new F1r3langError('a URI is not closed', i);
      i += s.length;
      toks.push({ k: 'uri', v: s, at: start });
      continue;
    }
    const num = at(NUMBER);
    if (num) {
      i += num.length;
      toks.push({ k: 'num', v: num, at: start });
      continue;
    }
    const id = at(IDENT);
    if (id) {
      i += id.length;
      toks.push({ k: id === '_' ? 'op' : 'id', v: id, at: start });
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new F1r3langError(`unexpected character ${JSON.stringify(src[i])}`, i);
    i += op.length;
    toks.push({ k: 'op', v: op, at: start });
  }
  toks.push({ k: 'end', v: 'the end of the program', at: src.length });
  return toks;
}

/** Binary operators by binding power, loosest first; `right` for the right associative ones. */
const BINARY = new Map([
  ['implies', 3], ['or', 4], ['and', 5], ['matches', 6], ['==', 6], ['!=', 6],
  ['<', 7], ['<=', 7], ['>', 7], ['>=', 7], ['++', 8], ['--', 8], ['+', 8], ['-', 8],
  ['%%', 9], ['*', 9], ['/', 9], ['%', 9], ['\\/', 13], ['/\\', 14],
]);
const RIGHT = new Set(['implies', 'matches']);
const PREFIX = 10;
const POSTFIX = 11;

/** @param {string} src @returns {Node} */
export function parse(src) {
  const toks = lex(src);
  let pos = 0;
  let fresh = 0;
  const peek = (n = 0) => toks[Math.min(pos + n, toks.length - 1)];
  /** @param {string} v */
  const is = (v, n = 0) => (peek(n).k === 'op' || peek(n).k === 'id') && peek(n).v === v;
  /** @param {string} message @param {number} [at] @returns {never} */
  const fail = (message, at = peek().at) => {
    throw new F1r3langError(message, at);
  };
  /** @param {string} v */
  const eat = (v) => {
    if (!is(v)) return false;
    pos += 1;
    return true;
  };
  const shown = () => (peek().k === 'flt' ? `a term of ${peek().theory}` : `\`${peek().v}\``);
  /** @param {string} v */
  const expect = (v) => {
    if (!eat(v)) fail(`expected \`${v}\`, found ${shown()}`);
  };
  /** @param {string} what @returns {never} */
  const refuse = (what, at = peek().at) => fail(`rholo has no ${what}`, at);
  const ident = () => {
    const t = peek();
    if (t.k !== 'id' || KEYWORDS.has(t.v)) fail(`expected a name, found ${shown()}`);
    pos += 1;
    return t.v;
  };
  /** @template T @param {() => T} item @param {string} close @returns {T[]} */
  const list = (item, close) => {
    /** @type {T[]} */
    const out = [];
    if (is(close)) return out;
    do out.push(item());
    while (eat(','));
    return out;
  };

  /** @returns {Name} */
  function name() {
    const at = peek().at;
    if (eat('_')) return { n: 'wild', at };
    if (eat('@')) return { n: 'quote', p: operand(12), at };
    return { n: 'var', name: ident(), at };
  }

  /** Names with an optional remainder, up to a token that cannot start one. */
  function names() {
    const out = { names: /** @type {Name[]} */ ([]), rem: /** @type {Node} */ (null) };
    if (!(is('_') || is('@') || is('...') || (peek().k === 'id' && !KEYWORDS.has(peek().v)))) return out;
    for (;;) {
      if (is('...')) {
        pos += 1;
        expect('@');
        out.rem = remVar();
        return out;
      }
      out.names.push(name());
      if (is('...')) continue;
      if (!eat(',')) return out;
    }
  }

  const remVar = () => {
    const at = peek().at;
    return eat('_') ? { t: 'wild', at } : { t: 'var', name: ident(), at };
  };

  function args() {
    expect('(');
    const out = list(proc, ')');
    expect(')');
    return out;
  }

  function block() {
    expect('{');
    const p = proc();
    expect('}');
    return p;
  }

  /** @returns {Node} */
  function proc() {
    const at = peek().at;
    const ps = [single()];
    while (eat('|')) ps.push(single());
    return ps.length === 1 ? ps[0] : { t: 'par', ps, at };
  }

  /** One component of a parallel composition. @returns {Node} */
  function single() {
    return expr(0);
  }

  /** @param {number} min @returns {Node} */
  function expr(min) {
    let l = prefix();
    for (;;) {
      const op = peek();
      const p = op.k === 'op' || op.k === 'id' ? BINARY.get(op.v) : undefined;
      if (p === undefined || p < min) return l;
      pos += 1;
      l = { t: 'bin', op: op.v, l, r: expr(RIGHT.has(op.v) ? p : p + 1), at: op.at };
    }
  }

  /** @returns {Node} */
  function prefix() {
    const t = peek();
    if (t.k === 'op' && t.v === '<|') return modality();
    if (eat('not')) return { t: 'un', op: 'not', e: expr(PREFIX), at: t.at };
    if (is('-')) {
      pos += 1;
      if (peek().k === 'num' && peek().at === t.at + 1) {
        const lit = operand(POSTFIX);
        if (lit.t === 'lit') return { ...lit, v: `-${lit.v}`, at: t.at };
        return { t: 'un', op: '-', e: lit, at: t.at };
      }
      return { t: 'un', op: '-', e: expr(PREFIX), at: t.at };
    }
    if (eat('~')) return { t: 'un', op: '~', e: expr(15), at: t.at };
    return operand(POSTFIX);
  }

  /** `<|K|> phi` and `<||> phi`. @returns {Node} */
  function modality() {
    const at = peek().at;
    expect('<|');
    let context = null;
    if (!is('|>')) {
      const t = peek();
      if (t.k !== 'flt') fail('expected a term of a theory after `<|`');
      pos += 1;
      context = { ...t, t: 'flt' };
      if (is(';')) fail('the set container has no thresholds: `<|K; r|>` is not accepted by f1r3lang either');
    }
    expect('|>');
    return { t: 'modality', context, body: expr(PREFIX), at };
  }

  /** An atom with its method calls. @param {number} min @returns {Node} */
  function operand(min) {
    let e = atom(min);
    while (min <= POSTFIX && is('.') && peek(1).k === 'id' && is('(', 2)) {
      const at = peek().at;
      pos += 1;
      e = { t: 'method', e, m: ident(), args: args(), at };
    }
    return e;
  }

  /** @param {Name} ch @returns {Node} what follows a name that is being sent on */
  function send(ch) {
    const at = peek().at;
    if (eat('!!')) return { t: 'send', ch, multi: true, args: args(), at };
    if (eat('!?')) return sync(ch, args(), at);
    expect('!');
    if (peek().k === 'id' && is('(', 1)) {
      const method = { t: 'lit', k: 'str', v: `"${ident()}"`, at };
      return sync(ch, [method, ...args()], at);
    }
    return { t: 'send', ch, multi: false, args: args(), at };
  }

  /** `x!?(a). ` or `x!?(a); P`: the reply channel goes first. @param {Name} ch @param {Node[]} as @param {number} at */
  function sync(ch, as, at) {
    let body = { t: 'nil', at };
    if (eat(';')) body = single();
    else expect('.');
    fresh += 1;
    const ret = `f1r3_ret${fresh}`;
    const bind = { kind: '<-', names: [{ n: 'wild', at }], rem: null, ch: { n: 'var', name: ret, at }, at };
    return {
      t: 'new', at, decls: [{ name: ret, at }],
      body: { t: 'par', at, ps: [
        { t: 'send', ch, multi: false, args: [{ t: 'eval', name: { n: 'var', name: ret, at }, at }, ...as], at },
        { t: 'for', groups: [{ binds: [bind], guard: null }], body, at },
      ] },
    };
  }

  /** @returns {Node} */
  function atom(min = POSTFIX) {
    const t = peek();
    const { at } = t;
    if (t.k === 'flt') {
      pos += 1;
      return { ...t, t: 'flt' };
    }
    if (t.k === 'str' || t.k === 'uri') {
      pos += 1;
      return { t: 'lit', k: t.k, v: t.v, at };
    }
    if (t.k === 'num') {
      pos += 1;
      if (/^\d+$/.test(t.v)) return { t: 'lit', k: 'int', v: t.v, at };
      if (/^\d+n$/.test(t.v)) return { t: 'lit', k: 'bigint', v: t.v.slice(0, -1), at };
      return refuse(`number like ${t.v}: it has only Int and BigInt`, at);
    }
    if (t.k === 'id' && !KEYWORDS.has(t.v)) {
      if (TYPES.has(t.v)) {
        pos += 1;
        return { t: 'type', name: t.v, at };
      }
      if (OTHER_TYPES.has(t.v)) return refuse(`type ${t.v}`);
      if (t.v === 'Set' && is('(', 1)) {
        pos += 1;
        return items('set', '(', ')');
      }
      if (t.v === 'agent' && (peek(1).k === 'id' || is('@', 1))) return agent();
      if (t.v === 'try' && (is('@', 1) || is('<-', 1))) return tryCatch();
      if (min <= POSTFIX && (is('!', 1) || is('!!', 1) || is('!?', 1))) return send(name());
      if (is('::', 1)) return refuse('token stacks `s :: S`', at);
      if (is('(', 1) && peek(1).at === at + t.v.length) return refuse('functions: `f(x)` applies one');
      pos += 1;
      return { t: 'var', name: t.v, at };
    }
    if (t.k === 'id') return keyword(min);
    switch (t.v) {
      case '_':
        if (is('!', 1) || is('!!', 1)) return send(name());
        pos += 1;
        return { t: 'wild', at };
      case '@': {
        const n = name();
        return send(n);
      }
      case '*':
        pos += 1;
        return { t: 'eval', name: name(), at };
      case '=':
      case '=*':
        pos += 1;
        return { t: 'varref', star: t.v === '=*', name: ident(), at };
      case '[':
        return items('list', '[', ']');
      case '(':
        return parens();
      case '{':
        return braces();
      case '{%': {
        pos += 1;
        const p = proc();
        expect('%}');
        return { t: 'signed', p, sig: seal(), at };
      }
      case '{|':
        return refuse('PathMaps, `{| |}`');
      default:
        return fail(`unexpected ${shown()}`);
    }
  }

  /** The seal `[s ; limit]` as source text. */
  function seal() {
    const { at } = peek();
    expect('[');
    for (let depth = 1; depth > 0; pos += 1) {
      if (peek().k === 'end') fail('a seal is not closed', at);
      if (is('[')) depth += 1;
      if (is(']')) depth -= 1;
    }
    return src.slice(at, toks[pos - 1].at + 1);
  }

  /** @param {'list' | 'set'} t @param {string} open @param {string} close */
  function items(t, open, close) {
    const { at } = peek();
    expect(open);
    /** @type {Node[]} */
    const out = [];
    let rem = null;
    while (!is(close)) {
      if (eat('...')) {
        rem = remVar();
        break;
      }
      out.push(proc());
      if (!is('...') && !eat(',')) break;
    }
    expect(close);
    return { t, items: out, rem, at };
  }

  /** `()`, `(P)`, `(P,)`, `(P, Q)`. */
  function parens() {
    const { at } = peek();
    expect('(');
    if (eat(')')) return { t: 'nil', at };
    const first = proc();
    if (eat(')')) {
      if (is('=>') && first.t === 'var' && !inCase) return refuse('functions, `(x) => P`', at);
      return first;
    }
    if (is(':')) return refuse('typed parameters');
    expect(',');
    const rest = list(proc, ')');
    expect(')');
    return { t: 'tuple', items: [first, ...rest], at };
  }

  /** A block or a map. */
  function braces() {
    const { at } = peek();
    expect('{');
    if (eat('}')) return { t: 'map', items: [], rem: null, at };
    /** @type {[Node, Node][]} */
    const out = [];
    let rem = null;
    if (!is('...')) {
      const first = proc();
      if (eat('}')) return first;
      expect(':');
      out.push([first, proc()]);
    }
    while (!is('}')) {
      if (eat('...')) {
        rem = remVar();
        break;
      }
      expect(',');
      const k = proc();
      expect(':');
      out.push([k, proc()]);
    }
    expect('}');
    return { t: 'map', items: out, rem, at };
  }

  let inCase = false;

  /** @param {number} min @returns {Node} */
  function keyword(min) {
    const t = peek();
    const { at } = t;
    switch (t.v) {
      case 'Nil':
        pos += 1;
        return { t: 'nil', at };
      case 'true':
      case 'false':
        pos += 1;
        return { t: 'lit', k: 'bool', v: t.v, at };
      case 'new': {
        pos += 1;
        const decls = list(() => {
          const d = { name: ident(), at: toks[pos - 1].at, theory: /** @type {any} */ (null), uri: '' };
          if (eat(':')) {
            d.theory = { name: ident(), sort: '' };
            if (eat('.')) d.theory.sort = ident();
          }
          if (eat('(')) {
            if (peek().k !== 'uri') fail('expected a URI');
            d.uri = peek().v;
            pos += 1;
            expect(')');
          }
          return d;
        }, 'in');
        expect('in');
        return { t: 'new', decls, body: single(), at };
      }
      case 'if': {
        pos += 1;
        expect('(');
        const c = proc();
        expect(')');
        const a = single();
        return { t: 'if', c, a, b: eat('else') ? single() : null, at };
      }
      case 'let': {
        pos += 1;
        const decls = [];
        let sep = '';
        for (;;) {
          const dAt = peek().at;
          if (peek().k === 'id' && is('=', 1)) {
            const x = ident();
            pos += 1;
            decls.push({ names: [{ n: 'quote', p: { t: 'var', name: x, at: dAt }, at: dAt }], rem: null, es: [proc1()], at: dAt });
          } else {
            const ns = names();
            expect('<-');
            const es = [proc1()];
            while (eat(',')) es.push(proc1());
            decls.push({ ...ns, es, at: dAt });
          }
          if (!is(';') && !is('&')) break;
          if (sep && !is(sep)) fail('a `let` joins its parts with `;` or with `&`, not both');
          sep = peek().v;
          pos += 1;
        }
        expect('in');
        return { t: 'let', decls, sep, body: single(), at };
      }
      case 'bundle':
      case 'bundle0': {
        pos += 1;
        let kind = t.v;
        if (kind === 'bundle' && (is('+') || is('-')) && peek().at === at + 6) {
          kind += peek().v;
          pos += 1;
        }
        return { t: 'bundle', kind, body: block(), at };
      }
      case 'match': {
        pos += 1;
        const e = expr(0);
        expect('{');
        const cases = [];
        while (!eat('}')) {
          const was = inCase;
          inCase = true;
          const pat = proc();
          inCase = was;
          const guard = eat('where') ? guardOf() : null;
          expect('=>');
          cases.push({ pat, guard, body: proc() });
        }
        return { t: 'match', e, cases, at };
      }
      case 'contract': {
        pos += 1;
        const ch = name();
        expect('(');
        const ns = names();
        expect(')');
        expect('=');
        return { t: 'contract', ch, ...ns, body: block(), at };
      }
      case 'for':
        return comprehension();
      case 'select':
        return fail('`select` is not translated: f1r3lang does not accept it yet either');
      case 'foreach':
        return fail('`foreach` is not translated');
      default:
        return fail(`unexpected ${shown()}`);
    }
  }

  const proc1 = () => expr(0);

  /** A guard, and the seal that pays for it, if one is written. */
  function guardOf() {
    const g = expr(0);
    return g.t === 'signed' ? { ...g.p, sealed: { sig: g.sig, at: g.at } } : g;
  }

  function comprehension() {
    const { at } = peek();
    expect('for');
    expect('(');
    const groups = [];
    /** @type {((body: Node) => Node)[]} */
    const wraps = [];
    do {
      const binds = [];
      do {
        const bAt = peek().at;
        const signed = eat('{%');
        const ns = names();
        const kind = peek().v;
        if (is('<->')) fail('a symmetric receipt `<->` is not part of f1r3lang');
        if (!eat('<-') && !eat('<=') && !eat('<<-')) fail(`expected \`<-\`, \`<=\` or \`<<-\`, found ${shown()}`);
        let ch = name();
        if (kind === '<-' && eat('?!')) {
          fresh += 1;
          const r = `f1r3_ret${fresh}`;
          ns.names.unshift({ n: 'var', name: r, at: bAt });
          wraps.push((body) => ({ t: 'par', at: bAt, ps: [{ t: 'send', ch: { n: 'var', name: r, at: bAt }, multi: false, args: [], at: bAt }, body] }));
        } else if (kind === '<-' && (is('!?') || is('!'))) {
          const method = eat('!') ? [{ t: 'lit', k: 'str', v: `"${ident()}"`, at: bAt }] : (expect('!?'), []);
          fresh += 1;
          const r = `f1r3_ret${fresh}`;
          const ret = { n: 'var', name: r, at: bAt };
          const call = { t: 'send', ch, multi: false, args: [{ t: 'eval', name: ret, at: bAt }, ...method, ...args()], at: bAt };
          groups.push({ call: { name: r, send: call } });
          ch = ret;
        }
        let sig;
        if (signed) {
          expect('%}');
          sig = { sig: seal(), at: bAt };
        }
        binds.push({ kind, ...ns, ch, sealed: sig, at: bAt });
      } while (eat('&'));
      groups.push({ binds, guard: eat('where') ? guardOf() : null });
    } while (eat(';'));
    expect(')');
    let body;
    if (is('{%')) {
      const sAt = peek().at;
      pos += 1;
      const p = proc();
      expect('%}');
      body = { t: 'signed', p, sig: is('[') ? seal() : '', at: sAt };
    } else body = block();
    body = wraps.reduce((b, w) => w(b), body);
    // Calls made to get a source come before the group that waits for it.
    for (let i = groups.length - 1; i >= 0; i -= 1) {
      const g = /** @type {any} */ (groups[i]);
      if (g.call) {
        body = { t: 'new', at, decls: [{ name: g.call.name, at }], body: { t: 'par', ps: [g.call.send, body], at } };
      } else body = { t: 'for', groups: [g], body, at: g.binds[0].at };
    }
    return body;
  }

  const agent = () => fail('an `agent` block is not translated yet; write the contract it stands for');
  const tryCatch = () => fail('a `try` block is not translated yet; write the `for` it stands for');

  const p = peek().k === 'end' ? { t: 'nil', at: 0 } : proc();
  if (peek().k !== 'end') fail(`unexpected ${shown()}`);
  return p;
}
