// @ts-check
// Say the same with less Rholang, once the program is final. A node refuses a deploy over 128 KiB.
//
// A Smalltalk program is mostly calls. The compiler writes a call as
//     new r in { X!(a, *r) | for (@x <- r) { … } }
// and here it becomes
//     for (@x <- X!?(a)) { … }
// which Rholang defines as the same thing with the reply channel in front: X!(*r, a). So in all
// messages on the program's own channels the last part moves to the front, on both sides.
import { par, new_, for_, match, if_, contract } from '../rho.js';
import { tokens, parseProc } from '../rho-parse.js';

/** @typedef {import('../rho.js').Proc} Proc */

/** The first string of one of the program's channels: `s` of `@(*st, "s", x)`. @param {string} chan */
const head = (chan) => /^@\(\*st,\s*("[^"]*"|\w+)/.exec(chan)?.[1];

/** The last part first. @template T @param {T[]} xs @returns {T[]} */
const rotate = (xs) => [...xs.slice(-1), ...xs.slice(0, -1)];

/** Do patterns like this one bind no variable? */
const PLAIN = /^(?:true|false|Nil|Int|BigInt|String|_|-?\d+|"[^"]*")$/;

/** @type {Map<string, Set<string>>} */
const seen = new Map();
/** The names in a text. @param {string} text */
const words = (text) => {
  let found = seen.get(text);
  if (!found) seen.set(text, (found = new Set(tokens(text).filter((t) => t.kind === 'id').map((t) => t.text))));
  return found;
};

/** Is `name` anywhere in `p`? Names bound again in it count too, which is on the safe side. @param {Proc} p @param {string} name @returns {boolean} */
function mentions(p, name) {
  const any = (/** @type {string[]} */ texts) => texts.some((x) => words(x).has(name));
  switch (p.t) {
    case 'par': return p.ps.some((q) => mentions(q, name));
    case 'new': return p.decls.some((d) => d === name || d[0] === name) || mentions(p.body, name);
    case 'send': return any([p.chan, ...p.args]);
    case 'for': return any(p.binds.flatMap((b) => [b.chan, ...b.pats])) || mentions(p.body, name);
    case 'contract': return any([p.name, ...p.params]) || mentions(p.body, name);
    case 'match': return any([p.expr, ...p.cases.map((c) => c.pat)]) || p.cases.some((c) => mentions(c.body, name));
    case 'if': return any([p.cond]) || mentions(p.then, name) || mentions(p.else, name);
    case 'comment': return mentions(p.body, name);
    case 'raw': return any([p.text]);
    default: return false;
  }
}

/** What `p` receives from without a contract, by the first string. @param {Proc} p @param {Set<string | undefined>} heads @returns {void} */
function received(p, heads) {
  switch (p.t) {
    case 'par': return p.ps.forEach((q) => received(q, heads));
    case 'for': p.binds.forEach((b) => heads.add(head(b.chan))); return received(p.body, heads);
    case 'match': return p.cases.forEach((c) => received(c.body, heads));
    case 'if': received(p.then, heads); return received(p.else, heads);
    case 'new': case 'contract': case 'comment': return received(p.body, heads);
    default:
  }
}

/** @param {Proc} p @returns {Proc} without `raw` in it */
function parsed(p) {
  switch (p.t) {
    case 'raw': return parseProc(p.text);
    case 'comment': return parsed(p.body);
    case 'par': return par(...p.ps.map(parsed));
    case 'new': return new_(p.decls, parsed(p.body));
    case 'for': case 'contract': return { ...p, body: parsed(p.body) };
    case 'match': return match(p.expr, p.cases.map((c) => ({ pat: c.pat, body: parsed(c.body) })));
    case 'if': return if_(p.cond, parsed(p.then), parsed(p.else));
    default: return p;
  }
}

/** @param {Proc[]} procs the parts of a program, which share the name `st` @returns {Proc[]} */
export function compact(procs) {
  const program = procs.map(parsed);
  // channels that hold values, such as the fields of an object, stay as they are
  /** @type {Set<string | undefined>} */
  const values = new Set([undefined]);
  program.forEach((p) => received(p, values));
  const isCalled = (/** @type {string} */ chan) => !values.has(head(chan));

  /**
   * `p`, which answers on `r` with a value or by a call, with the receive `get` in the place of that: it goes where the
   * call is, inside what `p` receives before. @param {Proc} p @param {string} r @param {Extract<Proc, { t: 'for' }>} get
   * @returns {Proc | null} null if `r` is used in another way
   */
  function answered(p, r, get) {
    // a variable of `p` must not take the place of one that `get` uses
    const hides = (/** @type {string[]} */ texts) => texts.some((x) => [...words(x)].some((v) => v !== '_' && mentions(get, v)));
    /** @param {Proc} q @param {(q: Proc) => Proc} wrap */
    const inside = (q, wrap) => {
      const found = answered(q, r, get);
      return found && wrap(found);
    };
    switch (p.t) {
      case 'send': {
        const [first, ...args] = p.args;
        const { pats } = get.binds[0];
        const x = pats.length === 1 && /^(?:_|@([a-zA-Z_]\w*))$/.exec(pats[0]);
        // a value that is already there
        if (p.chan === r && p.args.length === 1 && x && !words(first).has(r)) return x[1] ? match(first, [{ pat: x[1], body: get.body }]) : get.body;
        if (!isCalled(p.chan) || first !== `*${r}` || [p.chan, ...args].some((x) => words(x).has(r))) return null;
        return for_([{ pats, chan: `${p.chan}!?(${args.join(', ')})` }], get.body);
      }
      case 'for':
        if (p.binds.some((b) => words(b.chan).has(r)) || hides(p.binds.flatMap((b) => b.pats))) return null;
        return inside(p.body, (body) => for_(p.binds, body));
      case 'new':
        if (hides(p.decls.flat())) return null;
        return inside(p.body, (body) => new_(p.decls, body));
      case 'par': {
        const [q, other] = p.ps.filter((x) => mentions(x, r));
        return other ? null : inside(q, (body) => par(...p.ps.map((x) => (x === q ? body : x))));
      }
      default: return null;
    }
  }

  /** `new r in { X!(*r, a) | for (P <- r) { Q } }` as `for (P <- X!?(a)) { Q }`, for each such `r`. @param {Extract<Proc, { t: 'new' }>} p @returns {Proc} */
  function calls(p) {
    let ps = p.body.t === 'par' ? p.body.ps : [p.body];
    const decls = p.decls.filter((r) => {
      if (typeof r !== 'string') return true;
      const users = ps.filter((q) => mentions(q, r));
      if (users.length !== 2) return true;
      for (const [ask, get] of [users, [users[1], users[0]]]) {
        if (get.t !== 'for' || get.binds.length > 1 || get.binds[0].chan !== r || get.binds[0].peek) continue;
        if (get.binds[0].pats.some((x) => words(x).has(r)) || mentions(get.body, r)) continue;
        const both = answered(ask, r, get);
        if (!both) continue;
        ps = ps.flatMap((q) => (q === get ? [both] : q === ask ? [] : [q]));
        return false;
      }
      return true;
    });
    return new_(decls, par(...ps));
  }

  /** @param {Proc} p @returns {Proc} */
  function walk(p) {
    switch (p.t) {
      case 'par': return par(...p.ps.map(walk));
      case 'new': {
        const q = new_(p.decls, walk(p.body));
        return q.t === 'new' ? calls(q) : q;
      }
      case 'for': return for_(p.binds, walk(p.body));
      case 'send': return isCalled(p.chan) ? { ...p, args: rotate(p.args) } : p;
      case 'contract': return contract(p.name, isCalled(p.name) ? rotate(p.params) : p.params, walk(p.body));
      case 'if': return if_(p.cond, walk(p.then), walk(p.else));
      case 'match': {
        /** @type {{ pat: string, body: Proc }[]} */
        const cases = [];
        for (const c of p.cases) {
          const body = walk(c.body);
          const last = cases[cases.length - 1];
          // `_` in a tuple binds nothing either
          const plain = (/** @type {string} */ pat) => PLAIN.test(pat) || /^\((?:(?:_|[A-Z]\w*|"[^"]*"|\("[^"]*", _\)), )+(?:_|[A-Z]\w*|"[^"]*")\)$/.test(pat);
          if (last && last.pat !== '_' && c.pat !== '_' && last.pat.split(' \\/ ').every(plain) && plain(c.pat) && JSON.stringify(last.body) === JSON.stringify(body)) {
            last.pat = `${last.pat} \\/ ${c.pat}`;
          } else cases.push({ pat: c.pat, body });
        }
        const [a, b] = cases;
        if (cases.length === 2 && a.pat === 'true' && b.pat === 'false') return if_(p.expr, a.body, b.body);
        if (cases.length === 2 && a.pat === 'false' && b.pat === 'true') return if_(p.expr, b.body, a.body);
        return match(p.expr, cases);
      }
      default: return p;
    }
  }

  return program.map(walk);
}
