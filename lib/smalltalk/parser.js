// @ts-check
// Smalltalk lexer and method parser (the syntax Pharo, Squeak and Cuis share).
//
// The parser asks the lexer for one token at a time and keeps only the current one, so the same
// class parses a bare method, a script, and a method body embedded in a Tonel file, where the
// closing `]` can only be found by parsing.

/**
 * @typedef {{ t: string, v?: any, pos: number, end: number }} Tok
 *   t: num, float, scaled, char, str, sym, id, kw, bin, assign, eof, or a punctuation mark
 * @typedef {any} Node
 * @typedef {{ selector: string, params: string[], temps: string[], body: Node[], pragmas: Pragma[], line: number }} Method
 * @typedef {{ selector: string, args: any[] }} Pragma
 */

const BIN = /[-+*/\\~<>=@%|&?,!]/;
const ID_START = /[A-Za-z_\u00c0-\uffff]/;
const ID = /[A-Za-z0-9_\u00c0-\uffff]/;

export class SmalltalkSyntaxError extends Error {}

export class Parser {
  /** @param {string} src @param {number} [pos] @param {string} [file] */
  constructor(src, pos = 0, file = '') {
    this.src = src;
    this.file = file;
    /** @type {Tok} */
    this.tok = this.lex(pos);
  }

  /** @param {number} pos */
  line(pos) {
    let n = 1;
    for (let i = 0; i < pos && i < this.src.length; i += 1) if (this.src[i] === '\n') n += 1;
    return n;
  }

  /** @param {string} msg @param {number} [pos] @returns {never} */
  fail(msg, pos = this.tok.pos) {
    throw new SmalltalkSyntaxError(`${this.file || 'source'}:${this.line(pos)}: ${msg}`);
  }

  /** Skip white space and comments. @param {number} i */
  skip(i) {
    const { src } = this;
    for (;;) {
      while (i < src.length && /[\s\ufeff]/.test(src[i])) i += 1;
      if (src[i] !== '"') return i;
      const j = src.indexOf('"', i + 1);
      if (j < 0) this.fail('unterminated comment', i);
      i = j + 1;
    }
  }

  /** @param {number} i at the opening quote */
  quoted(i) {
    const { src } = this;
    let v = '';
    let j = i + 1;
    for (;;) {
      const k = src.indexOf("'", j);
      if (k < 0) this.fail('unterminated string', i);
      v += src.slice(j, k);
      if (src[k + 1] !== "'") return { v, end: k + 1 };
      v += "'";
      j = k + 2;
    }
  }

  /** @param {number} from @returns {Tok} */
  lex(from) {
    const { src } = this;
    const pos = this.skip(from);
    /** @param {string} t @param {any} v @param {number} end @returns {Tok} */
    const tok = (t, v, end) => ({ t, v, pos, end });
    if (pos >= src.length) return tok('eof', undefined, pos);
    const c = src[pos];
    if (/[0-9]/.test(c)) return this.number(pos, false);
    if (c === '$') {
      const ch = String.fromCodePoint(/** @type {number} */ (src.codePointAt(pos + 1)));
      return tok('char', ch === '\n' ? '\r' : ch, pos + 1 + ch.length);
    }
    if (c === "'") {
      const { v, end } = this.quoted(pos);
      return tok('str', v.replace(/\r?\n/g, '\r'), end); // a line ends with CR inside an image
    }
    if (c === '#') {
      const d = src[pos + 1];
      if (d === '(' || d === '[' || d === '{') return tok(`#${d}`, undefined, pos + 2);
      if (d === '#') return { ...this.lex(pos + 1), pos };
      if (d === "'") {
        const { v, end } = this.quoted(pos + 1);
        return tok('sym', v, end);
      }
      const m = /^(?:[A-Za-z_][A-Za-z0-9_.]*[A-Za-z0-9_]:?|[A-Za-z_]:?)(?:[A-Za-z_][A-Za-z0-9_]*:)*|^[-+*/\\~<>=@%|&?,!]+/.exec(src.slice(pos + 1, pos + 400));
      if (!m) this.fail(`unexpected #${d}`, pos);
      return tok('sym', m[0], pos + 1 + m[0].length);
    }
    if (ID_START.test(c)) {
      let e = pos + 1;
      while (e < src.length && ID.test(src[e])) e += 1;
      const v = src.slice(pos, e);
      if (src[e] === ':' && src[e + 1] !== '=') return tok('kw', `${v}:`, e + 1);
      return tok('id', v, e);
    }
    if (c === ':') return src[pos + 1] === '=' ? tok('assign', ':=', pos + 2) : tok(':', undefined, pos + 1);
    if ('()[]{}.;^'.includes(c)) return tok(c, undefined, pos + 1);
    if (BIN.test(c)) {
      let e = pos + 1;
      // `3--4` and `a<-1`: a minus before a digit starts a number
      while (e < src.length && BIN.test(src[e]) && !(src[e] === '-' && /[0-9]/.test(src[e + 1] || ''))) e += 1;
      return tok('bin', src.slice(pos, e), e);
    }
    return this.fail(`unexpected character ${JSON.stringify(c)}`, pos);
  }

  /** @param {number} pos @param {boolean} negative @returns {Tok} */
  number(pos, negative) {
    const rest = this.src.slice(pos, pos + 2000);
    const start = negative ? pos - 1 : pos;
    const s = negative ? -1n : 1n;
    let m = /^([0-9]+)r(-?)([0-9A-Z]+)/.exec(rest);
    if (m) {
      const radix = BigInt(m[1]);
      let v = 0n;
      for (const ch of m[3]) v = v * radix + BigInt(parseInt(ch, 36));
      return { t: 'num', v: v * s * (m[2] ? -1n : 1n), pos: start, end: pos + m[0].length };
    }
    m = /^([0-9][0-9_]*)(?:\.([0-9]+))?(?:s([0-9]*)(?![A-Za-z])|[edq](-?[0-9]+))?/.exec(rest);
    if (!m) return this.fail('bad number', pos);
    const end = pos + m[0].length;
    const digits = m[1].replace(/_/g, '');
    const frac = m[2] || '';
    const mantissa = BigInt(digits + frac) * s;
    if (m[3] !== undefined) {
      const scale = m[3] === '' ? frac.length : Number(m[3]);
      return { t: 'scaled', v: { num: mantissa, den: 10n ** BigInt(frac.length), scale }, pos: start, end };
    }
    const exp = Number(m[4] || 0) - frac.length;
    if (m[2] === undefined && exp >= 0) return { t: 'num', v: mantissa * 10n ** BigInt(exp), pos: start, end };
    return { t: 'float', v: { mantissa, exp, negativeZero: negative && mantissa === 0n }, pos: start, end };
  }

  next() {
    const { tok } = this;
    this.tok = this.lex(tok.end);
    return tok;
  }

  /** @param {string} t @param {any} [v] */
  at(t, v) {
    return this.tok.t === t && (v === undefined || this.tok.v === v);
  }

  /** @param {string} t @param {any} [v] */
  expect(t, v) {
    if (!this.at(t, v)) this.fail(`expected ${v || t}, found ${this.tok.v === undefined ? this.tok.t : this.tok.v}`);
    return this.next();
  }

  // ------------------------------------------------------------------ methods

  /** The message pattern a method starts with. */
  pattern() {
    if (this.at('id')) return { selector: this.next().v, params: [] };
    if (this.at('bin')) {
      const selector = this.next().v;
      return { selector, params: [this.expect('id').v] };
    }
    let selector = '';
    const params = [];
    while (this.at('kw')) {
      selector += this.next().v;
      params.push(this.expect('id').v);
    }
    if (!selector) this.fail('expected a method pattern');
    return { selector, params };
  }

  /**
   * A method: pattern, then pragmas, temporaries and statements up to `close`.
   * @param {string} [close] 'eof' or ']' @returns {Method}
   */
  method(close = 'eof') {
    const line = this.line(this.tok.pos);
    const { selector, params } = this.pattern();
    if (close === ']') this.expect('[');
    const { temps, body, pragmas } = this.statementsUpTo(close);
    return { selector, params, temps, body, pragmas, line };
  }

  /** @param {string} close */
  statementsUpTo(close) {
    /** @type {Pragma[]} */
    const pragmas = [];
    /** @type {string[]} */
    const temps = [];
    const header = () => {
      for (;;) {
        if (this.at('bin', '<')) pragmas.push(this.pragma());
        else if (this.at('bin', '|')) {
          this.next();
          while (this.at('id')) temps.push(this.next().v);
          this.expect('bin', '|');
        } else if (this.at('bin', '||')) this.next();
        else return;
      }
    };
    header();
    /** @type {Node[]} */
    const body = [];
    while (!this.at(close)) {
      if (this.at('.')) {
        this.next();
        continue;
      }
      if (this.at('bin', '|')) header(); // Squeak allows temporaries between statements
      if (this.at(close)) break;
      body.push(this.statement());
      if (!this.at(close)) this.expect('.');
    }
    return { temps, body, pragmas };
  }

  pragma() {
    this.expect('bin', '<');
    let selector = '';
    const args = [];
    if (this.at('id')) selector = this.next().v;
    while (this.at('kw')) {
      selector += this.next().v;
      if (this.at('id')) args.push(this.next().v);
      else args.push(this.primary());
    }
    this.expect('bin', '>');
    return { selector, args };
  }

  // -------------------------------------------------------------- expressions

  /** @returns {Node} */
  statement() {
    if (this.at('^')) {
      const { pos } = this.next();
      return { type: 'return', value: this.expression(), pos };
    }
    return this.expression();
  }

  /** @returns {Node} */
  expression() {
    const { pos } = this.tok;
    if (this.at('id')) {
      const saved = this.tok;
      this.next();
      if (this.at('assign') || this.at('id', '_')) { // `_` is Squeak's old assignment arrow
        this.next();
        return { type: 'assign', name: saved.v, value: this.expression(), pos };
      }
      this.tok = saved;
    }
    const first = this.primary();
    const e = this.keywordTail(this.binaryTail(this.unaryTail(first)));
    if (!this.at(';')) return e;
    if (e.type !== 'send') this.fail('a cascade needs a message before it');
    const messages = [{ selector: e.selector, args: e.args }];
    while (this.at(';')) {
      this.next();
      const target = { type: 'cascadeReceiver' };
      let m;
      if (this.at('id')) m = this.unaryOnce(target);
      else if (this.at('bin')) m = this.binaryOnce(target);
      else if (this.at('kw')) m = this.keywordTail(target);
      else m = this.fail('expected a message after ;');
      messages.push({ selector: m.selector, args: m.args });
    }
    return { type: 'cascade', receiver: e.receiver, messages, pos };
  }

  /** @param {Node} receiver */
  unaryOnce(receiver) {
    const { v, pos } = this.expect('id');
    return { type: 'send', receiver, selector: v, args: [], pos };
  }

  /** @param {Node} e */
  unaryTail(e) {
    while (this.at('id')) e = this.unaryOnce(e);
    return e;
  }

  /** @param {Node} receiver */
  binaryOnce(receiver) {
    const { v, pos } = this.expect('bin');
    return { type: 'send', receiver, selector: v, args: [this.unaryTail(this.primary())], pos };
  }

  /** @param {Node} e */
  binaryTail(e) {
    while (this.at('bin')) e = this.binaryOnce(e);
    return e;
  }

  /** @param {Node} e */
  keywordTail(e) {
    if (!this.at('kw')) return e;
    const { pos } = this.tok;
    let selector = '';
    const args = [];
    while (this.at('kw')) {
      selector += this.next().v;
      args.push(this.binaryTail(this.unaryTail(this.primary())));
    }
    return { type: 'send', receiver: e, selector, args, pos };
  }

  /** @returns {Node} */
  primary() {
    const { tok } = this;
    const { pos } = tok;
    switch (tok.t) {
      case 'id':
        this.next();
        return { type: 'var', name: tok.v, pos };
      case 'num':
      case 'float':
      case 'scaled':
      case 'char':
      case 'str':
      case 'sym':
        this.next();
        return { type: 'literal', kind: tok.t, value: tok.v, pos };
      case 'bin':
        if (tok.v === '-' && /[0-9]/.test(this.src[tok.end] || '')) {
          const n = this.number(tok.end, true);
          this.tok = this.lex(n.end);
          return { type: 'literal', kind: n.t, value: n.v, pos };
        }
        return this.fail(`unexpected ${tok.v}`);
      case '#(':
        return this.literalArray();
      case '#[':
        return this.byteArray();
      case '(': {
        this.next();
        const e = this.expression();
        this.expect(')');
        return e;
      }
      case '[':
        return this.block();
      case '{': {
        this.next();
        const elements = [];
        while (!this.at('}')) {
          if (this.at('.')) {
            this.next();
            continue;
          }
          elements.push(this.expression());
          if (!this.at('}')) this.expect('.');
        }
        this.next();
        return { type: 'array', elements, pos };
      }
      default:
        return this.fail(`unexpected ${tok.v === undefined ? tok.t : tok.v}`);
    }
  }

  /** @returns {Node} */
  block() {
    const { pos } = this.expect('[');
    const params = [];
    while (this.at(':')) {
      this.next();
      params.push(this.expect('id').v);
    }
    if (params.length) {
      if (this.at('bin', '||')) {
        // `[:x || t | ...]`: the end of the parameters and the start of the temporaries
        this.tok = { t: 'bin', v: '|', pos: this.tok.pos + 1, end: this.tok.end };
      } else if (!this.at(']')) this.expect('bin', '|');
    }
    const { temps, body } = this.statementsUpTo(']');
    this.expect(']');
    return { type: 'block', params, temps, body, pos };
  }

  /** @returns {Node} */
  byteArray() {
    const { pos } = this.next();
    const value = [];
    while (!this.at(']')) value.push(Number(this.expect('num').v));
    this.next();
    return { type: 'literal', kind: 'bytes', value, pos };
  }

  /** @returns {Node} */
  literalArray() {
    const { pos } = this.next();
    const value = [];
    while (!this.at(')')) value.push(this.literalElement());
    this.next();
    return { type: 'literal', kind: 'array', value, pos };
  }

  /** @returns {Node} */
  literalElement() {
    const { tok } = this;
    const { pos } = tok;
    if (tok.t === '(') return this.literalArray();
    if (tok.t === '[') return this.byteArray();
    if (tok.t === 'id') {
      this.next();
      if (['true', 'false', 'nil'].includes(tok.v)) return { type: 'var', name: tok.v, pos };
      return { type: 'literal', kind: 'sym', value: tok.v, pos };
    }
    if (tok.t === 'kw') {
      let v = '';
      let { end } = tok;
      do {
        const k = this.next();
        v += k.v;
        end = k.end;
      } while (this.at('kw') && this.tok.pos === end);
      return { type: 'literal', kind: 'sym', value: v, pos };
    }
    if (tok.t === 'bin' && !(tok.v === '-' && /[0-9]/.test(this.src[tok.end] || ''))) {
      this.next();
      return { type: 'literal', kind: 'sym', value: tok.v, pos };
    }
    return this.primary();
  }
}

/** @param {string} src @param {string} [file] @returns {Method} */
export function parseMethod(src, file) {
  return new Parser(src, 0, file).method();
}

/** Statements with no method around them. @param {string} src @param {string} [file] */
export function parseScript(src, file) {
  return new Parser(src, 0, file).statementsUpTo('eof');
}
