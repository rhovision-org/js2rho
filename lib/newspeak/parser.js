// @ts-check
// Parser for Newspeak. The grammar is the one of NewspeakPredictiveParsing.ns in Primordial Soup
// (https://github.com/newspeaklanguage/primordialsoup). Types are read and dropped.

/**
 * @typedef {any} Node an expression or statement: { type, line, ... }, one of
 *   num { value: bigint }, fraction { num: bigint, den: bigint }, str { value },
 *   tuple { elements }, block { params, temps, body, lazy }, return { value },
 *   self, super, outer { name }, implicit { selector, args }, setter { name, value },
 *   send { receiver, selector, args, eventual }, cascade { receiver, messages }
 * @typedef {'public' | 'protected' | 'private'} Access
 * @typedef {{ name: string, access: Access, mutable: boolean, init: Node | null, line: number }} Slot
 * @typedef {{ selector: string, params: string[], access: Access, temps: Slot[], lazy: boolean, body: Node[], pragmas: string[], line: number }} Method
 * @typedef {{
 *   name: string, access: Access, line: number, comment: string,
 *   factory: string, params: string[],
 *   superclass: Node, superSelector: string, superArgs: Node[],
 *   slots: Slot[], lazySlots: boolean, inits: Node[],
 *   classes: ClassDecl[], transients: Slot[], methods: Method[], classMethods: Method[],
 * }} ClassDecl
 */

export class NewspeakError extends SyntaxError {
  /** @param {string} message @param {string} file @param {number} line */
  constructor(message, file, line) {
    super(`${file}:${line}: ${message}`);
    this.reason = message;
    this.line = line;
  }
}

const SPECIAL = new Set('!%&*+,-/<=>?@\\|~');
const isLetter = (/** @type {string} */ c) => /[A-Za-z_]/.test(c);
const isWord = (/** @type {string} */ c) => /[A-Za-z0-9_]/.test(c);
const isDigit = (/** @type {string} */ c) => /[0-9]/.test(c);
const isXDigit = (/** @type {string} */ c) => /[0-9A-Z]/.test(c);
const digit = (/** @type {string} */ c) => parseInt(c, 36);
const MODIFIERS = ['public', 'protected', 'private'];

/** @typedef {{ kind: string, value?: any, start: number, end: number, line: number, before?: string }} Token */

/** @param {string} src @param {string} file @returns {Token[]} */
function scan(src, file) {
  /** @type {Token[]} */
  const tokens = [];
  let i = 0;
  let line = 1;
  let start = 0;
  let startLine = 1;
  /** @param {string} m @returns {never} */
  const fail = (m) => { throw new NewspeakError(m, file, line); };
  /** @param {string} kind @param {any} [value] */
  const push = (kind, value) => tokens.push({ kind, value, start, end: i, line: startLine });

  const comment = () => { // at `(*`
    const from = i;
    i += 2;
    for (;;) {
      if (i + 1 >= src.length) fail('unterminated comment');
      if (src[i] === '*' && src[i + 1] === ')') { i += 2; return src.slice(from + 2, i - 2); }
      if (src[i] === '(' && src[i + 1] === '*') comment();
      else { if (src[i] === '\n') line += 1; i += 1; }
    }
  };
  /** After a backslash. @returns {number} */
  const escape = () => {
    i += 1;
    const c = src[i];
    const simple = { b: 8, t: 9, n: 10, f: 12, r: 13, '"': 34, "'": 39, '\\': 92 }[/** @type {'b'} */ (c)];
    if (simple !== undefined) return simple;
    if (c === 'x') {
      const hex = src.slice(i + 1, i + 3);
      if (!/^[0-9A-F]{2}$/.test(hex)) fail('invalid string escape');
      i += 2;
      return parseInt(hex, 16);
    }
    return fail('invalid escape sequence');
  };
  /** Source characters and byte escapes as one string. @param {Array<string | number>} parts */
  const join = (parts) => {
    if (!parts.some((p) => typeof p === 'number' && p > 127)) return parts.map((p) => (typeof p === 'number' ? String.fromCharCode(p) : p)).join('');
    const bytes = Buffer.concat(parts.map((p) => (typeof p === 'number' ? Buffer.from([p]) : Buffer.from(p))));
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      return fail('a string whose bytes are not UTF-8 cannot be written in Rholang');
    }
  };
  const double = () => { // after the opening quote
    /** @type {Array<string | number>} */
    const parts = [];
    for (;;) {
      if (i >= src.length) fail('unterminated string literal');
      const c = src[i];
      if (c === '"') { i += 1; return join(parts); }
      if (c === '\\') parts.push(escape());
      else { if (c === '\n') line += 1; parts.push(c); }
      i += 1;
    }
  };
  const single = () => {
    let s = '';
    for (;;) {
      if (i >= src.length) fail('unterminated string literal');
      if (src[i] === "'") {
        i += 1;
        if (src[i] !== "'") return s;
      }
      if (src[i] === '\n') line += 1;
      s += src[i];
      i += 1;
    }
  };
  const number = () => {
    let v = 0n;
    let den = 1n;
    while (i < src.length && isDigit(src[i])) { v = v * 10n + BigInt(src[i]); i += 1; }
    let radix = 10n;
    /** @param {string} c */
    const next = (c) => {
      const d = BigInt(digit(c));
      if (d >= radix) fail('digit exceeds radix');
      return d;
    };
    if (src[i] === 'r' && i + 1 < src.length && isXDigit(src[i + 1])) {
      radix = v;
      v = 0n;
      i += 1;
      while (i < src.length && isXDigit(src[i])) { v = v * radix + next(src[i]); i += 1; }
    }
    if (src[i] === '.' && i + 1 < src.length && isXDigit(src[i + 1])) {
      i += 1;
      while (i < src.length && isXDigit(src[i])) { v = v * radix + next(src[i]); den *= radix; i += 1; }
    }
    if (src[i] === 'e' && /^e-?[0-9]/.test(src.slice(i, i + 3))) {
      i += 1;
      const neg = src[i] === '-';
      if (neg) i += 1;
      let e = 0;
      while (i < src.length && isDigit(src[i])) { e = e * 10 + Number(src[i]); i += 1; }
      if (neg) den *= 10n ** BigInt(e); else v *= 10n ** BigInt(e);
    }
    push('number', { num: v, den });
  };

  let before = '';
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line += 1; i += 1; continue; }
    if (c <= ' ' || c === '\ufeff') { i += 1; continue; }
    start = i;
    startLine = line;
    if (c === '(' && src[i + 1] === '*') { before = comment(); continue; }
    const n = tokens.length;
    if (isLetter(c)) {
      while (i < src.length && isWord(src[i])) i += 1;
      if (src[i] === ':') {
        const word = src.slice(start, i + 1);
        if (src[i + 1] === ':') { i += 2; push('setter', word.slice(0, -1)); } else { i += 1; push('keyword', word); }
      } else push('identifier', src.slice(start, i));
    } else if (isDigit(c)) number();
    else if (SPECIAL.has(c)) {
      while (i < src.length && SPECIAL.has(src[i])) i += 1;
      if (src.slice(start, i) === '<-' && src[i] === ':') { i += 1; push('<-:'); } else push('binary', src.slice(start, i));
    } else if (c === ':') {
      if (src.startsWith('::=', i)) { i += 3; push('::='); } else { i += 1; push(':'); }
    } else if (c === '"') { i += 1; const s = double(); push('string', s); }
    else if (c === "'") { i += 1; const s = single(); push('string', s); }
    else if (c === '$') {
      i += 1;
      if (i >= src.length) fail('unterminated character literal');
      const v = src[i] === '\\' ? escape() : /** @type {number} */ (src.codePointAt(i));
      if (v > 127 && src[i - 1] === '$') fail('a character literal is one byte');
      if (src[i] === '\n') line += 1;
      i += 1;
      push('character', v);
    } else if (c === '#') {
      i += 1;
      const d = src[i];
      if (d === '"') { i += 1; push('symbol', double()); }
      else if (d === "'") { i += 1; push('symbol', single()); }
      else if (d !== undefined && SPECIAL.has(d)) {
        while (i < src.length && SPECIAL.has(src[i])) i += 1;
        push('symbol', src.slice(start + 1, i));
      } else {
        const m = /^[A-Za-z_][A-Za-z0-9_]*(:([A-Za-z0-9_]+:)*)?/.exec(src.slice(i, i + 500));
        if (!m) return fail('invalid symbol literal');
        i += m[0].length;
        push('symbol', m[0]);
      }
    } else if ('().;[]^{}'.includes(c)) { i += 1; push(c); } else fail(`unknown token ${c}`);
    if (before && tokens.length > n) { tokens[n].before = before; before = ''; }
  }
  start = i;
  startLine = line;
  push('end');
  return tokens;
}

/** @param {string} src @param {string} [file] */
function parser(src, file = 'source') {
  const tokens = scan(src, file);
  let p = 0;
  const kind = () => tokens[p].kind;
  const value = () => tokens[p].value;
  const line = () => tokens[p].line;
  /** @param {string} k @param {any} [v] @param {number} [q] */
  const is = (k, v, q = p) => q < tokens.length && tokens[q].kind === k && (v === undefined || tokens[q].value === v);
  /** @param {string} m @returns {never} */
  const fail = (m) => { throw new NewspeakError(m, file, line()); };
  /** @param {string} k @param {any} [v] @param {string} [what] */
  const eat = (k, v, what) => {
    if (!is(k, v)) fail(`expected ${what || v || (k === 'end' ? 'end of input' : k)}`);
    p += 1;
    return tokens[p - 1];
  };
  /** @param {string} k @param {any} [v] */
  const skip = (k, v) => (is(k, v) ? ((p += 1), true) : false);

  // ------------------------------------------------------------------- types
  const type = () => {
    eat('binary', '<');
    typeExpr();
    if (is('binary') && /^>+$/.test(value())) p += 1;
    else fail('expected >');
  };
  const typeExpr = () => {
    do typeTerm(); while (skip('binary', '|') || skip(';') || skip('binary', '/'));
  };
  const typeTerm = () => {
    if (skip('[')) {
      while (skip(':')) {
        typeTerm();
        if (skip(']')) return trail();
        if (skip('binary', '|')) break;
      }
      if (!is(']')) typeExpr();
      eat(']');
    } else if (skip('{')) {
      while (!is('}')) { typeExpr(); skip('.'); }
      p += 1;
    } else if (skip('(')) { typeExpr(); eat(')'); } else {
      eat('identifier');
      typeArgs();
    }
    trail();
  };
  const typeArgs = () => {
    if (skip('[')) {
      do typeExpr(); while (skip('binary', ','));
      eat(']');
    }
  };
  const trail = () => { while (skip('identifier')) typeArgs(); };
  const returnType = () => { if (skip('^')) type(); };

  const variable = () => {
    const name = eat('identifier').value;
    if (is('binary', '<')) type();
    return name;
  };

  // ------------------------------------------------------------- expressions
  /** @param {string} t @param {any} o @param {number} [l] @returns {Node} */
  const node = (t, o, l = line()) => ({ type: t, line: l, ...o });

  /** @param {{ num: bigint, den: bigint }} v @param {number} l */
  const numeral = ({ num, den }, l) => {
    let [a, b] = [num < 0n ? -num : num, den];
    while (b) [a, b] = [b, a % b];
    if (a) { num /= a; den /= a; }
    if (den === 1n) return node('num', { value: num }, l);
    return node('fraction', { num, den }, l);
  };

  /** @returns {Node} */
  const literal = () => {
    const t = tokens[p];
    if (skip('number')) return numeral(t.value, t.line);
    if (is('binary', '-') && is('number', undefined, p + 1)) {
      p += 2;
      const v = tokens[p - 1].value;
      return numeral({ ...v, num: -v.num }, t.line);
    }
    if (is('binary', '-')) { p += 1; fail('expected number'); }
    if (skip('symbol') || skip('string')) return node('str', { value: t.value }, t.line);
    if (skip('character')) return node('num', { value: BigInt(t.value) }, t.line);
    if (skip('{')) {
      const elements = [];
      while (!is('}')) { elements.push(expression()); if (!skip('.') && !is('}')) fail('expected }'); }
      p += 1;
      return node('tuple', { elements }, t.line);
    }
    return fail('expected literal');
  };

  /** @returns {Node} */
  const primary = () => {
    const t = tokens[p];
    if (skip('identifier')) {
      if (t.value === 'self' || t.value === 'super') return node(t.value, {}, t.line);
      if (t.value === 'outer') {
        if (!is('identifier')) fail('outer needs the name of an enclosing class');
        return node('outer', { name: eat('identifier').value }, t.line);
      }
      return node('implicit', { selector: t.value, args: [] }, t.line);
    }
    if (is('[')) return closure();
    if (skip('(')) {
      const e = expression();
      eat(')');
      return e.type === 'cascade' || e.type === 'send' ? { ...e, paren: true } : e;
    }
    return literal();
  };

  /** @param {'identifier' | 'binary' | 'keyword'} k */
  const has = (k) => is(k) || (is('<-:') && is(k, undefined, p + 1));

  const unaryMessage = () => {
    const eventual = skip('<-:');
    return { selector: eat('identifier', undefined, 'unary selector').value, args: /** @type {Node[]} */ ([]), eventual };
  };
  const binaryMessage = () => {
    const eventual = skip('<-:');
    const selector = eat('binary', undefined, 'binary selector').value;
    return { selector, args: [unary()], eventual };
  };
  const keywordMessage = () => {
    const eventual = skip('<-:');
    let selector = '';
    const args = [];
    do {
      selector += eat('keyword').value;
      args.push(binary());
    } while (is('keyword'));
    return { selector, args, eventual };
  };
  /** @param {Node} receiver @param {{ selector: string, args: Node[], eventual: boolean }} m */
  const send = (receiver, m) => node('send', { receiver, ...m }, receiver.line);

  const unary = () => {
    let r = primary();
    while (has('identifier')) r = send(r, unaryMessage());
    return r;
  };
  const binary = () => {
    let r = unary();
    while (has('binary')) r = send(r, binaryMessage());
    return r;
  };
  const sendExpression = () => {
    const l = line();
    if (is('keyword')) {
      const { selector, args } = keywordMessage();
      return node('implicit', { selector, args }, l);
    }
    let r = binary();
    if (has('keyword')) r = send(r, keywordMessage());
    if (r.type !== 'send' || !is(';')) return r;
    const messages = [{ selector: r.selector, args: r.args, eventual: r.eventual }];
    while (skip(';')) {
      if (has('identifier')) messages.push(unaryMessage());
      else if (has('binary')) messages.push(binaryMessage());
      else if (has('keyword')) messages.push(keywordMessage());
      else fail('expected message');
    }
    return node('cascade', { receiver: r.receiver, messages }, r.line);
  };
  /** @returns {Node} */
  const expression = () => {
    const l = line();
    if (is('setter')) {
      const name = eat('setter').value;
      return node('setter', { name, value: expression() }, l);
    }
    return sendExpression();
  };

  const statements = () => {
    const out = [];
    while (!is(']') && !is(')') && !is('}') && !is('end')) {
      const l = line();
      if (skip('^')) {
        out.push(node('return', { value: expression() }, l));
        skip('.');
        break;
      }
      out.push(expression());
      if (!skip('.')) break;
    }
    return out;
  };

  /** @returns {Slot} */
  const slot = () => {
    const l = line();
    const access = modifier();
    const name = variable();
    const mutable = !is('binary', '=');
    let init = null;
    if (skip('::=') || skip('binary', '=')) {
      init = expression();
      eat('.', undefined, '.');
    }
    return { name, access, mutable, init, line: l };
  };
  /** @returns {{ slots: Slot[], lazy: boolean }} */
  const slots = () => {
    /** @type {Slot[]} */
    const out = [];
    for (const [mark, lazy] of /** @type {[string, boolean][]} */ ([['||', true], ['|', false]])) {
      if (!skip('binary', mark)) continue;
      if (lazy && !is('identifier')) return { slots: out, lazy: false };
      while (!skip('binary', mark)) out.push(slot());
      return { slots: out, lazy };
    }
    return { slots: out, lazy: false };
  };

  const closure = () => {
    const l = eat('[').line;
    const params = [];
    if (is(':')) {
      while (skip(':')) params.push(variable());
      eat('binary', '|');
    }
    const { slots: temps, lazy } = slots();
    const body = statements();
    eat(']');
    return node('block', { params, temps, lazy, body }, l);
  };

  // ------------------------------------------------------------ declarations
  /** @returns {Access} */
  const modifier = () => {
    if (is('identifier') && MODIFIERS.includes(value())) {
      p += 1;
      return tokens[p - 1].value;
    }
    return 'protected';
  };
  const peekWord = (/** @type {string} */ w) => {
    const q = is('identifier') && MODIFIERS.includes(value()) ? p + 1 : p;
    return is('identifier', w, q) && is('identifier', undefined, q + 1);
  };

  const pattern = () => {
    const params = [];
    let selector = '';
    if (is('identifier')) selector = eat('identifier').value;
    else if (is('binary')) { selector = eat('binary').value; params.push(variable()); } else if (is('keyword')) {
      while (is('keyword')) { selector += eat('keyword').value; params.push(variable()); }
    } else fail('expected message pattern');
    returnType();
    return { selector, params };
  };

  /** @returns {Method} */
  const method = () => {
    const l = line();
    const access = modifier();
    const { selector, params } = pattern();
    eat('binary', '=');
    eat('(');
    const { slots: temps, lazy } = slots();
    const body = statements();
    eat(')');
    return { selector, params, access, temps, lazy, body, pragmas: [], line: l };
  };

  /** @returns {Slot} */
  const transient = () => {
    const l = line();
    let access = modifier();
    p += 1; // `transient` or `lazy`
    if (is('identifier') && MODIFIERS.includes(value())) access = modifier();
    const name = variable();
    const mutable = skip('::=');
    if (!mutable) eat('binary', '=', '= or ::=');
    const init = expression();
    eat('.', undefined, '.');
    return { name, access, mutable, init, line: l };
  };

  /** @returns {ClassDecl} */
  const classDecl = () => {
    if (is('identifier') && value().startsWith('New') && is('string', undefined, p + 1)) p += 2;
    const l = line();
    const doc = tokens[p].before || '';
    const access = modifier();
    eat('identifier', 'class');
    const name = eat('identifier').value;
    typeArgs();
    const { selector: factory, params } = is('identifier') || is('keyword') ? pattern() : { selector: 'new', params: [] };
    eat('binary', '=');
    const sl = line();
    let superclass = node('implicit', { selector: 'Object', args: [] }, sl);
    let superSelector = 'new';
    /** @type {Node[]} */
    let superArgs = [];
    if (is('identifier')) {
      const first = value();
      /** @type {Node | null} */
      let receiver = null;
      if (['self', 'super', 'outer'].includes(first)) receiver = primary();
      const word = eat('identifier').value;
      superclass = receiver ? node('send', { receiver, selector: word, args: [], eventual: false }, sl) : node('implicit', { selector: word, args: [] }, sl);
      if (is('identifier') || is('binary') || is('keyword')) {
        const m = is('identifier') ? unaryMessage() : is('binary') ? binaryMessage() : keywordMessage();
        superSelector = m.selector;
        superArgs = m.args;
      }
    }
    eat('(');
    const comment = tokens[p].before || doc;
    const { slots: own, lazy } = slots();
    const inits = [];
    while (!is(')') && !is('^') && !is(']') && !is('}') && !is('.') && !is(':') && !is(';') && !is('binary') && !is('end')) {
      inits.push(expression());
      skip('.');
    }
    eat(')');
    /** @type {ClassDecl} */
    const c = {
      name, access, line: l, comment: comment.trim(), factory, params, superclass, superSelector, superArgs,
      slots: own, lazySlots: lazy, inits, classes: [], transients: [], methods: [], classMethods: [],
    };
    eat('(');
    while (!skip(')')) {
      if (is('end')) fail('expected )');
      if (peekWord('class')) c.classes.push(classDecl());
      else if (peekWord('transient') || peekWord('lazy')) c.transients.push(transient());
      else c.methods.push(method());
    }
    if (skip(':')) {
      eat('(');
      while (!skip(')')) {
        if (is('end')) fail('expected )');
        c.classMethods.push(method());
      }
    }
    return c;
  };

  return {
    classes: () => {
      const out = [];
      while (!is('end')) out.push(classDecl());
      return out;
    },
    code: () => {
      const { slots: temps, lazy } = slots();
      const body = statements();
      eat('end');
      return { temps, lazy, body };
    },
  };
}

/** The top-level classes of a file. @param {string} src @param {string} [file] @returns {ClassDecl[]} */
export const parseClasses = (src, file) => parser(src, file).classes();

/** Statements with optional temporaries, as given to `-e`. @param {string} src @param {string} [file] */
export const parseCode = (src, file) => parser(src, file).code();
