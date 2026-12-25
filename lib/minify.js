// @ts-check
// Make compiled Rholang small: a node refuses a deploy over 128 KiB, and parsing costs by the byte.
//
// Works on the pieces of a program: contracts and processes that share only the names `free` and
// channels `@(*st, "a", "b")`. In each piece the variables get short names. A channel that is
// always written in full gets a name of its own, bound by one `new` around the program.
import { tokens } from './rho-parse.js';

/** @typedef {import('./rho-parse.js').Token} Token */

const WORDS = new Set(['new', 'in', 'for', 'contract', 'match', 'if', 'else', 'select', 'bundle', 'let', 'Nil', 'true', 'false', 'not', 'and', 'or', 'matches',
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

/** Tokens as text, with a space only where two would read as one. @param {{ text: string, kind: string }[]} ts */
function join(ts) {
  let out = '';
  let before = { text: '(', kind: 'op' };
  for (const t of ts) {
    const word = (/** @type {string} */ k) => k === 'id' || k === 'int';
    const alone = /^[()[\]{},;@]$/;
    if ((word(before.kind) && word(t.kind)) || (before.kind === 'op' && t.kind === 'op' && !alone.test(before.text) && !alone.test(t.text))) out += ' ';
    out += t.text;
    before = t;
  }
  return out;
}

/**
 * @param {string[]} pieces
 * @param {Set<string>} free the names the pieces share, `st` among them
 * @returns {{ pieces: string[], names: string[] }} the pieces, and the channel names to bind around them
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
  if (hidden) for (const key of byUse(uses)) if (!reached(key)) named.set(key, /** @type {string} */ (upper.next().value));
  const names = [...named.values()];
  const taken = new Set([...free, ...names]);

  const out = read.map((ts) => {
    const isVariable = (/** @type {number} */ i) => ts[i].kind === 'id' && !WORDS.has(ts[i].text) && !free.has(ts[i].text) && ts[i - 1]?.text !== '.';
    /** @type {Map<string, number>} */
    const variables = new Map();
    ts.forEach((t, i) => { if (isVariable(i)) count(variables, t.text); });
    const lower = shortNames(LETTERS, taken);
    const short = new Map(byUse(variables).map((x) => [x, /** @type {string} */ (lower.next().value)]));
    const to = [];
    for (let i = 0; i < ts.length; i += 1) {
      const c = channelAt(ts, i);
      const name = c && !c.parts.includes(null) && named.get(c.parts.join('\n'));
      if (c && name) {
        to.push({ kind: 'id', text: name });
        i = c.end;
      } else to.push(isVariable(i) ? { kind: 'id', text: /** @type {string} */ (short.get(ts[i].text)) } : ts[i]);
    }
    return join(to);
  });
  return { pieces: out, names };
}
