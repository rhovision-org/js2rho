// @ts-check
// f1r3lang's data definition language: read a `Theory`, parse terms written in its syntax.
//
// A term is kept as `{ c: constructor, args }`, `{ v: n }` (a bound variable, counted outwards from
// where it stands, so that terms equal up to renaming are equal), `{ lit: text }` (a value of a
// ground type) or `{ hole, sort }`. `encode` in compile.js gives its Rholang form.
import { F1r3langError } from './parse.js';

/**
 * @typedef {{ name: string, sort: string, binder?: { name: string, sort: string } }} Arg
 * @typedef {{ label: string, sort: string, args: Arg[], syntax: (string | Arg | { binds: Arg })[],
 *   prec: number, assoc: 'left' | 'right' | 'nonassoc' | '' }} Rule
 * @typedef {any} Term
 * @typedef {{ name: string, premises: [Term, Term][], lhs: Term, rhs: Term }} Rewrite
 * @typedef {{ name: string, sorts: Map<string, string>, rules: Rule[], byLabel: Map<string, Rule>,
 *   rewrites: Rewrite[], unread: string[] }} Theory
 */

/** The ground types rholo has, by f1r3lang name; and the Rust carriers that name them. */
const GROUND = new Set(['Bool', 'Int', 'String', 'Uri', 'ByteArray', 'BigInt']);
const CARRIERS = new Map([['bool', 'Bool'], ['i64', 'Int'], ['String', 'String'], ['BigInt', 'BigInt'], ['Uri', 'Uri'], ['ByteArray', 'ByteArray']]);
const PROCESS = 'F1r3langProc';

const TOKEN = /\s+|(?:--|\/\/)[^\n]*|"(?:[^"\\]|\\.)*"|[A-Za-z_][A-Za-z0-9_]*|\d+|\|-|~>|==|->|\.\.\.|\.\*|[\s\S]/y;

/** @param {string} src */
export function parseTheory(src) {
  /** @type {{ v: string, at: number }[]} */
  const toks = [];
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(src); m; m = TOKEN.exec(src)) {
    if (!/^(\s|--|\/\/)/.test(m[0])) toks.push({ v: m[0], at: m.index });
  }
  let pos = 0;
  const peek = (n = 0) => toks[pos + n]?.v ?? '';
  /** @param {string} m @param {number} [at] @returns {never} */
  const fail = (m, at = toks[Math.min(pos, toks.length - 1)]?.at) => {
    throw new F1r3langError(m, at);
  };
  const eat = (/** @type {string} */ v) => peek() === v && Boolean((pos += 1));
  const expect = (/** @type {string} */ v) => eat(v) || fail(`expected \`${v}\`, found \`${peek()}\``);
  const ident = () => (/^[A-Za-z_]/.test(peek()) ? toks[pos++].v : fail(`expected a name, found \`${peek()}\``));

  if (peek() === 'Module' || peek() === 'module') fail('only a closed `Theory` is translated: a node installs no `Module` either');
  expect('Theory');
  const name = ident();
  expect('(');
  if (!eat(')')) fail(`the theory ${name} has parameters: only a closed theory is translated, as only one installs on a node`);
  expect('{');
  /** @type {Theory} */
  const theory = { name, sorts: new Map(), rules: [], byLabel: new Map(), rewrites: [], unread: [] };

  const sort = () => {
    const s = ident();
    if (peek() === '(') fail(`the collection sort ${s}(…) is not translated yet`);
    return s;
  };

  /** @returns {Arg} */
  const arg = () => {
    if (eat('^')) {
      if (peek() === '[') fail('a binder of several names is not accepted: a node refuses it too (TD-05)');
      const x = ident();
      expect('.');
      const b = ident();
      expect(':');
      expect('[');
      const from = sort();
      expect('->');
      const to = sort();
      expect(']');
      return { name: b, sort: to, binder: { name: x, sort: from } };
    }
    const a = ident();
    expect(':');
    return { name: a, sort: sort() };
  };

  const termRule = () => {
    const at = toks[pos].at;
    const label = ident();
    expect('.');
    /** @type {Arg[]} */
    const args = [];
    while (peek() !== '|-') {
      args.push(arg());
      if (!eat(',')) break;
    }
    expect('|-');
    /** @type {Rule['syntax']} */
    const syntax = [];
    while (peek() !== ':') {
      if (peek().startsWith('"')) syntax.push(JSON.parse(toks[pos++].v));
      else {
        const x = ident();
        if (peek() === '.*') fail(`${label} uses a repeated part \`.*\`: a node refuses it too (TD-05)`);
        const a = args.find((b) => b.name === x);
        const b = args.find((c) => c.binder?.name === x);
        if (!a && !b) fail(`${label}: \`${x}\` is not one of its arguments`, at);
        syntax.push(a ?? { binds: /** @type {Arg} */ (b) });
      }
    }
    expect(':');
    const result = sort();
    /** @type {Rule} */
    const rule = { label, sort: result, args, syntax, prec: 0, assoc: '' };
    if (/^(left|right|nonassoc)$/.test(peek())) {
      rule.assoc = /** @type {any} */ (ident());
      expect('prefix');
      expect('(');
      rule.prec = Number(toks[pos++].v);
      expect(')');
    }
    if (theory.byLabel.has(label)) fail(`the constructor ${label} is declared twice`, at);
    for (const a of args) {
      if (!syntax.includes(a)) fail(`${label}: the argument ${a.name} is not in its syntax`, at);
    }
    theory.rules.push(rule);
    theory.byLabel.set(label, rule);
  };

  /** A term over constructors, as equations and rewrites write it. @returns {Term} */
  const metaTerm = () => {
    if (peek().startsWith('"') || /^\d/.test(peek()) || /^(true|false)$/.test(peek())) return { lit: toks[pos++].v };
    if (!eat('(')) return { hole: ident() };
    const label = ident();
    const rule = theory.byLabel.get(label);
    if (!rule) fail(`no constructor ${label}`);
    const args = [];
    while (!eat(')')) args.push(metaTerm());
    if (args.length !== /** @type {Rule} */ (rule).args.length) fail(`${label} takes ${/** @type {Rule} */ (rule).args.length} arguments`);
    return { c: label, args };
  };
  /** Skip to the `;` that ends a declaration. */
  const skip = () => {
    for (let depth = 0; depth > 0 || peek() !== ';'; pos += 1) {
      if (pos >= toks.length) fail('a declaration is not closed');
      if (/^[({[]$/.test(peek())) depth += 1;
      if (/^[)}\]]$/.test(peek())) depth -= 1;
    }
  };

  const rewrite = () => {
    const at = pos;
    const label = ident();
    expect(':');
    try {
      /** @type {[Term, Term][]} */
      const premises = [];
      if (eat('if')) {
        do {
          const s = metaTerm();
          expect('~>');
          premises.push([s, metaTerm()]);
        } while (eat(','));
        expect('then');
      }
      const lhs = metaTerm();
      expect('~>');
      const rhs = metaTerm();
      if (peek() !== ';') fail('not a first-order rule');
      theory.rewrites.push({ name: label, premises, lhs, rhs });
    } catch (err) {
      if (!(err instanceof F1r3langError)) throw err;
      // A rule with a binder or a substitution. Only a condition needs the rewrites, so say so there.
      pos = at;
      skip();
      theory.unread.push(label);
    }
  };

  while (!eat('}')) {
    const at = toks[Math.min(pos, toks.length - 1)].at;
    const section = ident();
    expect('{');
    while (!eat('}')) {
      if (pos >= toks.length) fail(`the section ${section} is not closed`, at);
      if (eat(';')) continue;
      if (section === 'Types') {
        const words = [ident()];
        while (/^[A-Za-z_]/.test(peek())) words.push(ident());
        const s = /** @type {string} */ (words.pop());
        theory.sorts.set(s, eat('=') ? CARRIERS.get(ident()) ?? '' : '');
      } else if (section === 'Exports') ident();
      else if (section === 'Terms') termRule();
      else if (section === 'Equations') skip(); // a node stores these and does not apply them
      else if (section === 'Rewrites') rewrite();
      else fail(`the section ${section} is not accepted: a node refuses it too`, at);
      if (peek() !== '}') expect(';');
    }
  }
  if (pos < toks.length) fail(`unexpected \`${peek()}\` after the theory`);

  const known = (/** @type {string} */ s, /** @type {string} */ where) => {
    if (theory.sorts.has(s) || GROUND.has(s) || s === PROCESS) return;
    fail(`${where}: the sort ${s} is not declared`, 0);
  };
  for (const r of theory.rules) {
    known(r.sort, r.label);
    for (const a of r.args) {
      known(a.sort, r.label);
      if (a.binder) known(a.binder.sort, r.label);
    }
  }
  return theory;
}

/**
 * The Rholang type a sort stands for, `'process'`, or ''. A sort with constructors is the theory's
 * own, whatever its name.
 * @param {Theory} th @param {string} sort
 */
export const groundOf = (th, sort) => {
  if (sort === PROCESS) return 'process';
  if (th.rules.some((r) => r.sort === sort)) return '';
  return th.sorts.get(sort) || (GROUND.has(sort) ? sort : '');
};

/** Sorts reachable from a sort. @param {Theory} th @param {string} sort */
const reach = (th, sort) => {
  const seen = new Set([sort]);
  for (const s of seen) {
    for (const r of th.rules) if (r.sort === s) r.args.forEach((a) => seen.add(a.sort));
  }
  return seen;
};

/** Whether a term of this sort can hold a binder. @param {Theory} th @param {string} sort */
export const reachesBinder = (th, sort) => {
  const seen = reach(th, sort);
  return th.rules.some((r) => seen.has(r.sort) && r.args.some((a) => a.binder));
};

const WORD = /[A-Za-z0-9_]/;
const GROUND_LITERAL = {
  Bool: /true(?![A-Za-z0-9_])|false(?![A-Za-z0-9_])/y,
  Int: /-?\d+(?![A-Za-z0-9_.])/y,
  BigInt: /-?\d+n(?![A-Za-z0-9_])/y,
  String: /"(?:[^"\\]|\\.)*"/y,
  Uri: /`[^`]+`/y,
};

/**
 * Parse a term. Several readings are possible only through holes with no sort; then the reading
 * whose holes have the most general sorts is taken, as a node does.
 *
 * @param {Theory} th @param {string} sort
 * @param {({ text: string } | { hole: string, sort?: string, ground?: boolean })[]} parts
 * @returns {Term}
 */
export function parseTerm(th, sort, parts) {
  if (!th.sorts.has(sort)) throw new F1r3langError(`the theory ${th.name} has no sort ${sort}`);
  // One string, with a private-use character for each hole.
  const holes = parts.filter((p) => 'hole' in p);
  const HOLE = 0xe000;
  let h = 0;
  const s = parts.map((p) => ('text' in p ? p.text : String.fromCharCode(HOLE + h++))).join('');
  const shown = parts.map((p) => ('text' in p ? p.text : `\${${p.hole}}`)).join('').trim();
  const words = new Set(th.rules.flatMap((r) => r.syntax.filter((x) => typeof x === 'string')));
  const binding = new Set(th.rules.flatMap((r) => r.args.flatMap((a) => (a.binder ? [a.binder.sort] : []))));

  const skip = (/** @type {number} */ i) => {
    while (i < s.length && /\s/.test(s[i])) i += 1;
    return i;
  };
  const back = (/** @type {number} */ j) => {
    while (j > 0 && /\s/.test(s[j - 1])) j -= 1;
    return j;
  };
  /** The end of a terminal that starts at i, or -1. */
  const terminal = (/** @type {string} */ t, /** @type {number} */ i) => {
    if (!s.startsWith(t, i)) return -1;
    const end = i + t.length;
    return WORD.test(t[t.length - 1]) && WORD.test(s[end] ?? '') ? -1 : end;
  };
  const identAt = (/** @type {number} */ i) => {
    const m = /[A-Za-z_][A-Za-z0-9_']*/y;
    m.lastIndex = i;
    const x = m.exec(s)?.[0];
    return x && !words.has(x) ? x : '';
  };

  /** @type {Map<string, Term[]>} */
  const memo = new Map();
  /** All readings of s[i, j) at a sort; both ends are trimmed. @returns {Term[]} */
  const at = (/** @type {string} */ srt, /** @type {number} */ i, /** @type {number} */ j, /** @type {string[]} */ scope) => {
    if (i >= j) return [];
    const key = `${srt} ${i} ${j} ${scope.join(' ')}`;
    const known = memo.get(key);
    if (known) return known;
    memo.set(key, []); // a cycle of rules with no syntax of their own reads nothing new
    /** @type {Term[]} */
    const out = [];
    const code = s.charCodeAt(i) - HOLE;
    if (j === i + 1 && code >= 0 && code < holes.length) {
      const hole = /** @type {any} */ (holes[code]);
      if ((!hole.sort || hole.sort === srt) && (!hole.ground || groundOf(th, srt))) out.push({ hole: hole.hole, sort: srt, at: code, under: scope.length });
    }
    const ground = groundOf(th, srt);
    const lit = /** @type {any} */ (GROUND_LITERAL)[ground];
    if (lit) {
      lit.lastIndex = i;
      const m = lit.exec(s);
      if (m && m.index + m[0].length === j) out.push({ lit: m[0] });
    }
    if (binding.has(srt)) {
      const x = identAt(i);
      if (x && i + x.length === j) {
        const n = scope.lastIndexOf(`${x}:${srt}`);
        const any = scope.findLastIndex((b) => b.startsWith(`${x}:`));
        if (n >= 0 && n === any) out.push({ v: scope.length - 1 - n });
      }
    }
    for (const r of th.rules) if (r.sort === srt) out.push(...rule(r, i, j, scope));
    memo.set(key, out);
    return out;
  };

  /** @returns {Term[]} */
  const rule = (/** @type {Rule} */ r, /** @type {number} */ i0, /** @type {number} */ j0, /** @type {string[]} */ scope) => {
    const n = r.syntax.length;
    /** @type {Term[]} */
    const out = [];
    const step = (/** @type {number} */ k, /** @type {number} */ i, /** @type {Map<Arg, Term>} */ got, /** @type {Map<Arg, string>} */ bound) => {
      if (k === n) {
        if (i === j0) out.push({ c: r.label, args: r.args.map((a) => got.get(a)) });
        return;
      }
      const x = r.syntax[k];
      const from = skip(i);
      if (typeof x === 'string') {
        const end = terminal(x, from);
        if (end >= 0 && end <= j0) step(k + 1, end, got, bound);
        return;
      }
      if ('binds' in x) {
        const id = identAt(from);
        if (id && from + id.length <= j0) step(k + 1, from + id.length, got, new Map(bound).set(x.binds, id));
        return;
      }
      const inner = x.binder ? [...scope, `${bound.get(x)}:${x.binder.sort}`] : scope;
      const last = k === n - 1;
      for (let end = last ? j0 : from + 1; end <= j0; end += 1) {
        if (back(end) !== end) continue;
        const next = r.syntax[k + 1];
        if (typeof next === 'string' && terminal(next, skip(end)) < 0) continue;
        for (const t of at(x.sort, from, end, inner)) {
          if ((k === 0 && !fits(r, t, 'left')) || (last && !fits(r, t, 'right'))) continue;
          step(k + 1, end, new Map(got).set(x, t), bound);
        }
      }
    };
    step(0, i0, new Map(), new Map());
    return out;
  };

  /** Whether the declared grouping lets a term stand at the left or right edge of a rule. */
  const fits = (/** @type {Rule} */ r, /** @type {Term} */ t, /** @type {'left' | 'right'} */ side) => {
    const q = t.c && th.byLabel.get(t.c);
    if (!q || !r.assoc || !q.assoc) return true;
    const open = side === 'left' ? q.syntax[q.syntax.length - 1] : q.syntax[0];
    if (typeof open === 'string') return true;
    return q.prec === r.prec ? r.assoc === side : q.prec > r.prec;
  };

  const found = at(sort, skip(0), back(s.length), []);
  if (!found.length) throw new F1r3langError(`\`${shown}\` does not read as ${th.name}:${sort}`);
  return found.length === 1 ? found[0] : mostGeneral(th, found, shown);
}

/** @param {Term} t @returns {{ hole: string, sort: string, at: number }[]} */
export const holesOf = (t) => (t.hole !== undefined ? [t] : (t.args ?? []).flatMap(holesOf));

/** @param {Theory} th @param {Term[]} readings @param {string} shown */
function mostGeneral(th, readings, shown) {
  // a sort is below another when a rule with no syntax of its own turns one into the other
  const below = (/** @type {string} */ a, /** @type {string} */ b) => {
    const seen = new Set([a]);
    for (const s of seen) {
      for (const r of th.rules) {
        const only = r.syntax.length === 1 ? r.syntax[0] : '';
        if (typeof only === 'object' && 'sort' in only && only.sort === s) seen.add(r.sort);
      }
    }
    return seen.has(b);
  };
  const sorts = (/** @type {Term} */ t) => new Map(holesOf(t).map((h) => [h.at, h.sort]));
  const best = readings.filter((t) => readings.every((u) => {
    const [mine, theirs] = [sorts(t), sorts(u)];
    return [...mine].every(([k, s]) => below(/** @type {string} */ (theirs.get(k)), s));
  }));
  if (best.length === 1) return best[0];
  const [a, b] = readings.map(holesOf);
  const k = a.findIndex((h, i) => h.sort !== b[i]?.sort);
  if (k < 0) throw new F1r3langError(`\`${shown}\` can be read in ${readings.length} ways: the grammar of ${th.name} is ambiguous`);
  throw new F1r3langError(`\`${shown}\`: the hole ${a[k].hole} may be a ${a[k].sort} or a ${b[k].sort}; write its sort, \${${a[k].hole}:${a[k].sort}}`);
}
