// @ts-check
// A parser for the Rholang that js2rho works with: what lib/rho.js prints, and the hand-written parts
// of the Smalltalk runtime. It is not a full parser: it throws `Unsupported` for the rest.
import { par, new_, send, for_, contract, match, if_, Nil } from './rho.js';

/**
 * @typedef {import('./rho.js').Proc} Proc
 * @typedef {{ id: number } & (
 *   { k: 'int', v: string } | { k: 'str', v: string } | { k: 'uri' } | { k: 'bool', v: boolean } | { k: 'nil' }
 *   | { k: 'var', n: string } | { k: 'type', n: string }
 *   | { k: 'tuple', es: Expr[] } | { k: 'list', es: Expr[], rest: Expr | null } | { k: 'set', es: Expr[] }
 *   | { k: 'map', kvs: [Expr, Expr][], rest: Expr | null }
 *   | { k: 'call', o: Expr, m: string, args: Expr[] }
 *   | { k: 'bin', op: string, a: Expr, b: Expr } | { k: 'un', op: string, a: Expr }
 * )} Expr an expression or a pattern. `@x` and `*x` are read as `x`: names and processes are told
 *   apart by where they stand.
 * @typedef {{ text: string, start: number, gap: boolean, kind: 'str' | 'uri' | 'int' | 'id' | 'op' | 'end' }} Token
 */

export class Unsupported extends Error {}

const TOKEN = /(?:\s+|\/\/[^\n]*)*(?:("[^"]*")|(`[^`]*`)|(\d+)|([A-Za-z_][\w']*)|(\.\.\.|<<-|<=|<-|>=|=>|==|!=|!!|!\?|\+\+|--|\/\\|\\\/|%%|[-+*/%<>=!@(){}[\],;:.|~]))/y;

/** @param {string} text @returns {Token[]} the tokens, and an empty one for the end */
export function tokens(text) {
  /** @type {Token[]} */
  const out = [];
  TOKEN.lastIndex = 0;
  let end = 0;
  for (;;) {
    const m = TOKEN.exec(text);
    if (!m) break;
    const [all, s, u, i, id, op] = m;
    const t = s ?? u ?? i ?? id ?? op;
    out.push({ text: t, start: m.index, gap: all.length > t.length, kind: s !== undefined ? 'str' : u !== undefined ? 'uri' : i !== undefined ? 'int' : id !== undefined ? 'id' : 'op' });
    end = TOKEN.lastIndex;
  }
  if (!/^(?:\s+|\/\/[^\n]*)*$/.test(text.slice(end))) throw new Unsupported(`cannot read Rholang at: ${text.slice(end, end + 40)}`);
  out.push({ text: '', start: text.length, gap: false, kind: 'end' });
  return out;
}

/** Binary operators, loosest first. */
const LEVELS = [['\\/'], ['/\\'], ['or'], ['and'], ['matches', '==', '!='], ['<', '<=', '>', '>='], ['+', '-', '++', '--'], ['*', '/', '%', '%%']];
const TYPES = new Set(['Int', 'BigInt', 'String', 'Bool', 'Uri', 'ByteArray']);

let ids = 0;
/** @template T @param {T} e @returns {T & { id: number }} */
const node = (e) => ({ id: (ids += 1), ...e });

class Parser {
  /** @param {string} text */
  constructor(text) {
    this.ts = tokens(text);
    this.i = 0;
  }

  get t() {
    return this.ts[this.i];
  }

  /** @param {string} text */
  is(text) {
    return this.t.text === text && this.t.kind !== 'str';
  }

  /** @param {string} text */
  take(text) {
    if (!this.is(text)) return false;
    this.i += 1;
    return true;
  }

  /** @param {string} text */
  need(text) {
    if (!this.take(text)) throw new Unsupported(`expected ${text} in Rholang, not ${this.t.text || 'the end'}`);
  }

  /** The text of the tokens from `from` up to here, without comments. @param {number} from */
  since(from) {
    return this.ts.slice(from, this.i).map((t, i) => (i > 0 && t.gap ? ' ' : '') + t.text).join('');
  }

  /** @template T @param {string} close @param {() => T} item @returns {{ items: T[], rest: Expr | null }} */
  list(close, item) {
    const items = [];
    let rest = null;
    while (!this.take(close)) {
      if (this.take('...')) {
        rest = this.primary();
        this.need(close);
        break;
      }
      items.push(item());
      if (!this.is(close) && !this.is('...')) this.need(',');
    }
    return { items, rest };
  }

  /** @returns {Expr} */
  expr(level = 0) {
    if (level === LEVELS.length) return this.unary();
    let a = this.expr(level + 1);
    while (this.t.kind !== 'str' && LEVELS[level].includes(this.t.text)) {
      const op = this.t.text;
      this.i += 1;
      a = node({ k: 'bin', op, a, b: this.expr(level + 1) });
    }
    return a;
  }

  /** @returns {Expr} */
  unary() {
    if (this.take('not')) return node({ k: 'un', op: 'not', a: this.unary() });
    if (this.take('-')) return node({ k: 'un', op: '-', a: this.unary() });
    let e = this.primary();
    while (this.is('.')) {
      this.i += 1;
      const m = this.t.text;
      this.i += 1;
      this.need('(');
      e = node({ k: 'call', o: e, m, args: this.list(')', () => this.expr()).items });
    }
    return e;
  }

  /** @returns {Expr} */
  primary() {
    const { t } = this;
    this.i += 1;
    if (t.kind === 'int') return node({ k: 'int', v: t.text });
    if (t.kind === 'str') return node({ k: 'str', v: t.text.slice(1, -1) });
    if (t.kind === 'uri') return node({ k: 'uri' });
    if (t.kind === 'id') {
      if (t.text === 'true' || t.text === 'false') return node({ k: 'bool', v: t.text === 'true' });
      if (t.text === 'Nil') return node({ k: 'nil' });
      if (TYPES.has(t.text)) return node({ k: 'type', n: t.text });
      if (t.text === 'Set') {
        this.need('(');
        return node({ k: 'set', es: this.list(')', () => this.expr()).items });
      }
      if (t.text === 'bundle') throw new Unsupported('bundle');
      return node({ k: 'var', n: t.text });
    }
    if (t.text === '@' || t.text === '*') return this.primary();
    if (t.text === '=') return node({ k: 'un', op: '=', a: this.primary() });
    if (t.text === '(') {
      const { items } = this.list(')', () => this.expr());
      return items.length === 1 ? items[0] : node({ k: 'tuple', es: items });
    }
    if (t.text === '[') {
      const { items, rest } = this.list(']', () => this.expr());
      return node({ k: 'list', es: items, rest });
    }
    if (t.text === '{') {
      const { items, rest } = this.list('}', () => {
        const k = this.expr();
        this.need(':');
        return /** @type {[Expr, Expr]} */ ([k, this.expr()]);
      });
      return node({ k: 'map', kvs: items, rest });
    }
    throw new Unsupported(`Rholang expression at ${t.text || 'the end'}, after ${this.since(Math.max(0, this.i - 12))}`);
  }

  /** The text of an expression. */
  text() {
    const from = this.i;
    this.expr();
    return this.since(from);
  }

  /** A name: `x` or `@expr`. */
  name() {
    const from = this.i;
    this.primary();
    return this.since(from);
  }

  /** Patterns up to `close`, where `...rest` belongs to the text of the pattern before it. @param {string[]} close */
  patterns(close) {
    /** @type {string[]} */
    const out = [];
    while (!close.some((c) => this.is(c))) {
      const from = this.i;
      if (!this.is('...')) this.expr();
      if (this.take('...')) this.primary();
      out.push(this.since(from));
      if (!close.some((c) => this.is(c))) this.need(',');
    }
    return out;
  }

  /** @returns {Proc} */
  block() {
    this.need('{');
    const p = this.is('}') ? Nil : this.proc();
    this.need('}');
    return p;
  }

  /** @returns {Proc} */
  proc() {
    const ps = [this.one()];
    while (this.take('|')) ps.push(this.one());
    return par(...ps);
  }

  /** @returns {Proc} */
  one() {
    if (this.is('{')) return this.block();
    if (this.take('Nil')) return Nil;
    if (this.take('new')) {
      /** @type {import('./rho.js').Decl[]} */
      const decls = [];
      do {
        const n = this.t.text;
        this.i += 1;
        if (this.take('(')) {
          decls.push([n, this.t.text.slice(1, -1)]);
          this.i += 1;
          this.need(')');
        } else decls.push(n);
      } while (this.take(','));
      this.need('in');
      return new_(decls, this.one());
    }
    if (this.take('for')) {
      this.need('(');
      const binds = [];
      do {
        const pats = this.patterns(['<-', '<<-']);
        const peek = this.is('<<-');
        this.i += 1;
        const source = this.i;
        this.name();
        if (this.take('!?')) {
          this.need('(');
          this.list(')', () => this.expr());
        }
        binds.push({ pats, chan: this.since(source), ...(peek ? { peek } : {}) });
      } while (this.take(';'));
      this.need(')');
      return for_(binds, this.block());
    }
    if (this.take('contract')) {
      const n = this.name();
      this.need('(');
      const params = this.patterns([')']);
      this.need(')');
      this.need('=');
      return contract(n, params, this.block());
    }
    if (this.take('match')) {
      const e = this.text();
      this.need('{');
      const cases = [];
      while (!this.take('}')) {
        const pat = this.text();
        this.need('=>');
        cases.push({ pat, body: this.one() });
      }
      return match(e, cases);
    }
    if (this.take('if')) {
      this.need('(');
      const c = this.text();
      this.need(')');
      const then = this.block();
      return if_(c, then, this.take('else') ? this.one() : Nil);
    }
    const n = this.name();
    this.need('!');
    this.need('(');
    const args = [];
    while (!this.take(')')) {
      args.push(this.text());
      if (!this.is(')')) this.need(',');
    }
    return send(n, args);
  }

  end() {
    if (this.t.kind !== 'end') throw new Unsupported(`Rholang left over at ${this.t.text}`);
  }
}

/** @template T @param {(p: Parser) => T} read @returns {(text: string) => T} */
const cached = (read) => {
  /** @type {Map<string, T>} */
  const seen = new Map();
  return (text) => {
    let e = seen.get(text);
    if (e === undefined) {
      const p = new Parser(text);
      e = read(p);
      p.end();
      seen.set(text, e);
    }
    return e;
  };
};

/** An expression, a name or a pattern. */
export const parseExpr = cached((p) => p.expr());

/** A parameter or a pattern of a `for`, which may end in `...rest`. */
export const parseParam = cached((p) => {
  const pat = p.is('...') ? null : p.expr();
  return { pat, rest: p.take('...') ? p.primary() : null };
});

/** A process. Text that is read twice gives the same objects, so do not change them. */
export const parseProc = cached((p) => p.proc());
