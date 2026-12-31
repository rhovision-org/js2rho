// @ts-check
// Make compiled Rholang small: a node refuses a deploy over 128 KiB, and parsing costs by the byte.
//
// Works on the pieces of a program: contracts and processes that share only the names `free` and
// channels `@(*st, "a", "b")`. In each piece the variables get short names. A channel that is
// always written in full gets a name of its own, bound by one `new` around the program. For others
// `*st` and the first string get one together: `@(*st, "s", x)` becomes `@(*A, x)`.
//
// Two kinds of channels are written so that data can hold their names:
//   @(*st, "held", x)   is `@x`, where `x` came from the program as `*@(*st, "a")`
//   @(*st, "b", x)      is `@x` too, where `x` is the first part of a block, `("BlockClosure", ("b1", …))`
import { tokens, Unsupported } from './rho-parse.js';

/** @typedef {import('./rho-parse.js').Token} Token */

const WORDS = new Set(['new', 'in', 'for', 'contract', 'match', 'if', 'else', 'select', 'bundle', 'bundle0', 'let', 'Nil', 'true', 'false', 'not', 'and', 'or', 'matches',
  'Bool', 'Int', 'BigInt', 'BigRat', 'Float', 'String', 'Uri', 'ByteArray', 'Set', 'Map', '_']);

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const MORE = `${LETTERS}${LETTERS.toUpperCase()}0123456789`;

/** Short names: `a` to `z`, then `aa` and so on; or the same with capitals first. @param {string} first @param {Set<string>} taken */
function* shortNames(first, taken) {
  for (let layer = [...first]; ; layer = layer.flatMap((x) => [...MORE].map((y) => x + y))) {
    for (const x of layer) if (!WORDS.has(x) && !taken.has(x)) yield x;
  }
}

/** Keys with the greatest count first. @param {Map<string, number>} counts */
const byUse = (counts) => [...counts].sort((a, b) => b[1] - a[1]).map(([x]) => x);

/** @param {Map<string, number>} counts @param {string} x */
const count = (counts, x) => counts.set(x, (counts.get(x) || 0) + 1);

/** Tokens as text, with a space only where two would read as one. @param {{ text: string, kind: string, gap?: boolean }[]} ts `gap`: with space before it so far */
function join(ts) {
  let out = '';
  let before = { text: '(', kind: 'op' };
  for (const t of ts) {
    const word = (/** @type {string} */ k) => k === 'id' || k === 'int';
    const alone = /^[()[\]{},;@]$/;
    // the space before `in` is for tools/rhocheck, which takes the address of a system name away
    if ((word(before.kind) && word(t.kind)) || (before.text === ')' && t.text === 'in') || (before.kind === 'op' && t.kind === 'op' && t.gap !== false && !alone.test(before.text) && !alone.test(t.text))) out += ' ';
    out += t.text;
    before = t;
  }
  return out;
}

/** Is token `i` a name that a program can choose? @param {Token[]} ts @param {number} i */
const isName = (ts, i) => ts[i].kind === 'id' && !WORDS.has(ts[i].text) && ts[i - 1]?.text !== '.';

/**
 * A whole program with short names and without spaces and comments. System names, such as `stdout`, and the
 * line that begins the program stay, for people and for tools/rhocheck.
 * @param {string} text
 */
export function shorten(text) {
  try {
    const ts = tokens(text).slice(0, -1);
    if (ts.some((t, i) => t.text === '*' && !t.gap && ts[i - 1]?.text === '/')) throw new Unsupported('a comment in /* */');
    /** @type {Map<string, number>} */
    const uses = new Map();
    const system = new Set(ts.filter((t, i) => isName(ts, i) && ts[i + 1]?.text === '(' && ts[i + 2]?.kind === 'uri' && ts[i + 3]?.text === ')').map((t) => t.text));
    const isShort = (/** @type {number} */ i) => isName(ts, i) && !system.has(ts[i].text);
    ts.forEach((t, i) => { if (isShort(i)) count(uses, t.text); });
    const names = shortNames(LETTERS + LETTERS.toUpperCase(), system);
    const short = new Map(byUse(uses).map((x) => [x, /** @type {string} */ (names.next().value)]));
    const start = ts.findIndex((t) => t.text === '{') + 1;
    const out = ts.map((t, i) => (isShort(i) ? { kind: 'id', text: /** @type {string} */ (short.get(t.text)) } : t));
    return `${join(out.slice(0, start))}\n${join(out.slice(start))}\n`;
  } catch (e) {
    if (!(e instanceof Unsupported)) throw e;
    return text;
  }
}

/**
 * @param {string[]} pieces
 * @param {Set<string>} free the names the pieces share, `st` among them
 * @returns {{ pieces: string[], names: string[] }} the pieces, of which some may be empty, and the channel names to bind around them
 */
export function minify(pieces, free) {
  const read = pieces.map((p) => tokens(p).slice(0, -1));

  /**
   * The channel `@(*st, …)` that begins at token `i`.
   * @param {Token[]} ts @param {number} i
   * @returns {{ parts: (string | null)[], end: number } | null} null in place of a part that is no literal string
   */
  const channelAt = (ts, i) => {
    if (ts[i].text !== '@' || ts[i + 1]?.text !== '(' || ts[i + 2]?.text !== '*' || ts[i + 3]?.text !== 'st') return null;
    /** @type {(string | null)[]} */
    const parts = [];
    let j = i + 4;
    while (ts[j]?.text === ',') {
      const from = (j += 1);
      for (let depth = 0; depth > 0 || !(ts[j].text === ',' || ts[j].text === ')'); j += 1) {
        if ('([{'.includes(ts[j].text)) depth += 1;
        else if (')]}'.includes(ts[j].text)) depth -= 1;
      }
      parts.push(j === from + 1 && ts[from].kind === 'str' ? ts[from].text : null);
    }
    return { parts, end: j };
  };

  const isHeld = (/** @type {(string | null)[]} */ parts) => parts.length === 2 && (parts[0] === '"held"' || parts[0] === '"b"') && parts[1] === null;
  /** The block whose code has the name at token `i`. @param {Token[]} ts @param {number} i */
  const blockAt = (ts, i) => ts[i].kind === 'str' && ts[i - 1]?.text === '(' && ts[i - 2]?.text === ',' && ts[i - 3]?.text === '"BlockClosure"' && `"b"\n${ts[i].text}`;

  /** @type {Map<string, number>} channels written in full, with their parts separated by line breaks */
  const uses = new Map();
  /** @type {(string | null)[][]} channels with a part that is worked out when the program runs */
  const open = [];
  let hidden = true;
  for (const ts of read) {
    ts.forEach((t, i) => {
      if (t.text !== 'st' || t.kind !== 'id') return;
      const c = i >= 3 && channelAt(ts, i - 3);
      if (!c) hidden = false;
      else if (isHeld(c.parts)) return;
      else if (c.parts.includes(null)) open.push(c.parts);
      else count(uses, c.parts.join('\n'));
    });
  }
  /** @param {string} key */
  const reached = (key) => {
    const parts = key.split('\n');
    return open.some((o) => o.length === parts.length && o.every((x, i) => x === null || x === parts[i]));
  };
  /** @type {Map<string, string>} */
  const named = new Map();
  const upper = shortNames(LETTERS.toUpperCase(), free);
  /** @type {Map<string, string>} for `*st` and the first string of a channel */
  const heads = new Map();
  if (hidden) {
    /** @type {Map<string, number>} */
    const all = new Map();
    const head = (/** @type {(string | null)[]} */ parts) => { if (parts.length > 1 && parts[0]) count(all, `head ${parts[0]}`); };
    open.forEach(head);
    for (const [key, n] of uses) if (reached(key)) head(key.split('\n')); else all.set(key, n);
    for (const key of byUse(all)) {
      const name = /** @type {string} */ (upper.next().value);
      if (key.startsWith('head ')) heads.set(key.slice(5), name);
      else named.set(key, name);
    }
  }
  const names = [...named.values(), ...heads.values()];
  const taken = new Set([...free, ...names]);

  const out = read.map((ts) => {
    const isVariable = (/** @type {number} */ i) => isName(ts, i) && !free.has(ts[i].text);
    /** @type {Map<string, number>} */
    const variables = new Map();
    ts.forEach((t, i) => { if (isVariable(i)) count(variables, t.text); });
    const lower = shortNames(LETTERS, taken);
    const short = new Map(byUse(variables).map((x) => [x, /** @type {string} */ (lower.next().value)]));
    const rename = (/** @type {number} */ i) => (isVariable(i) ? { kind: 'id', text: /** @type {string} */ (short.get(ts[i].text)) } : ts[i]);
    /** @type {{ text: string, kind: string, gap?: boolean }[]} */
    const to = [];
    for (let i = 0; i < ts.length; i += 1) {
      const c = channelAt(ts, i);
      const name = c && !c.parts.includes(null) && named.get(c.parts.join('\n'));
      if (c && name) {
        to.push({ kind: 'id', text: name });
        i = c.end;
      } else if (c && isHeld(c.parts) && (hidden || c.parts[0] === '"held"')) {
        to.push(ts[i]);
        for (i += 7; i < c.end; i += 1) to.push(rename(i));
      } else if (c && c.parts.length > 1 && c.parts[0] && heads.has(c.parts[0])) {
        to.push(ts[i], ts[i + 1], ts[i + 2], { kind: 'id', text: /** @type {string} */ (heads.get(c.parts[0])) });
        i += 5;
      } else if (hidden && blockAt(ts, i) && named.has(/** @type {string} */ (blockAt(ts, i)))) {
        to.push({ kind: 'op', text: '*' }, { kind: 'id', text: /** @type {string} */ (named.get(/** @type {string} */ (blockAt(ts, i)))) });
      } else to.push(rename(i));
    }
    return to;
  });

  // Contracts that say the same can be one, such as the methods that answer a second field. But two
  // blocks stay two: they are data, and programs can compare them.
  const mergeable = new Set([...named].flatMap(([key, name]) => (key.startsWith('"b"\n') ? [] : [name])));
  for (let more = true; more;) {
    more = false;
    /** @type {Map<string, string>} */
    const first = new Map();
    /** @type {Map<string, string>} */
    const same = new Map();
    out.forEach((ts, i) => {
      if (ts[0]?.text !== 'contract' || !mergeable.has(ts[1].text)) return;
      const says = join(ts.slice(2));
      const other = first.get(says);
      if (other === undefined) first.set(says, ts[1].text);
      else {
        same.set(ts[1].text, other);
        out[i] = [];
      }
    });
    if (same.size) {
      more = true;
      out.forEach((ts, i) => { out[i] = ts.map((t) => (t.kind === 'id' && same.has(t.text) ? { kind: 'id', text: /** @type {string} */ (same.get(t.text)) } : t)); });
      for (const name of same.keys()) names.splice(names.indexOf(name), 1);
    }
  }
  return { pieces: out.map(join), names };
}
