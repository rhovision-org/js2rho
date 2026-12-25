// @ts-check
// A small Rholang process AST and its printer.
//
// Expressions are kept as Rholang source text; processes are a tree so the printer can indent them.

const { freeze } = Object;

/**
 * @typedef {{ t: 'nil' }
 *   | { t: 'par', ps: Proc[] }
 *   | { t: 'new', decls: Decl[], body: Proc }
 *   | { t: 'send', chan: string, args: string[] }
 *   | { t: 'for', binds: Bind[], body: Proc }
 *   | { t: 'contract', name: string, params: string[], body: Proc }
 *   | { t: 'match', expr: string, cases: { pat: string, body: Proc }[] }
 *   | { t: 'if', cond: string, then: Proc, else: Proc }
 *   | { t: 'comment', text: string, body: Proc }
 *   | { t: 'raw', text: string }
 * } Proc
 * @typedef {string | [string, string]} Decl a name, or a name with its system URI
 * @typedef {{ pats: string[], chan: string, peek?: boolean }} Bind
 */

const MAX_PAR = 64;

/** A rholo node refuses a deploy with more bytes of Rholang than this (`MAX_DEPLOY_TERM_BYTES`). */
export const MAX_DEPLOY = 128 * 1024;

/** @type {Proc} */
export const Nil = freeze({ t: 'nil' });

/** @param {Proc[]} ps @returns {Proc} */
export const par = (...ps) => {
  const flat = ps.flatMap((p) => (p.t === 'par' ? p.ps : p.t === 'nil' ? [] : [p]));
  if (flat.length === 0) return Nil;
  if (flat.length === 1) return flat[0];
  return { t: 'par', ps: flat };
};
/** @type {(decls: Decl[], body: Proc) => Proc} */
export const new_ = (decls, body) => (decls.length ? { t: 'new', decls, body } : body);
/** @type {(chan: string, args: string[]) => Proc} */
export const send = (chan, args) => ({ t: 'send', chan, args });
/** @type {(binds: Bind[], body: Proc) => Proc} */
export const for_ = (binds, body) => ({ t: 'for', binds, body });
/** @type {(name: string, params: string[], body: Proc) => Proc} */
export const contract = (name, params, body) => ({ t: 'contract', name, params, body });
/** @type {(expr: string, cases: { pat: string, body: Proc }[]) => Proc} */
export const match = (expr, cases) => ({ t: 'match', expr, cases });
/** @type {(cond: string, then: Proc, els: Proc) => Proc} */
export const if_ = (cond, then, els) => ({ t: 'if', cond, then, else: els });
/** @type {(text: string, body: Proc) => Proc} */
export const comment = (text, body) => ({ t: 'comment', text, body });

/** Rholang source text used as it is. @type {(text: string) => Proc} */
export const raw = (text) => ({ t: 'raw', text });

/**
 * Move each `new` whose names pass `movable` up to the nearest enclosing `contract` body, or to the
 * top, where they become one `new` with the names `hoisted` returns beside the process. A `new`
 * costs rholo's parser about five levels of its 128, so a chain of nested calls, each with its own
 * reply channel, reaches the limit after a dozen steps. Moving is safe only for names bound
 * nowhere else, so no other binder can capture them, and only out of processes that run at most
 * once per run of the enclosing body: `for` receives here are linear or single peeks, never `<=`.
 *
 * @param {Proc} proc
 * @param {(name: string) => boolean} movable
 * @returns {{ hoisted: string[], proc: Proc }}
 */
export const hoistNews = (proc, movable) => {
  /** @type {string[]} */
  const hoisted = [];
  /** @type {(p: Proc) => Proc} */
  const walk = (p) => {
    switch (p.t) {
      case 'new': {
        const keep = p.decls.filter((x) => typeof x !== 'string' || !movable(x));
        for (const x of p.decls) if (typeof x === 'string' && movable(x)) hoisted.push(x);
        return new_(keep, walk(p.body));
      }
      case 'par':
        return par(...p.ps.map(walk));
      case 'for':
        return { ...p, body: walk(p.body) };
      case 'match':
        return { ...p, cases: p.cases.map((c) => ({ ...c, body: walk(c.body) })) };
      case 'if':
        return { ...p, then: walk(p.then), else: walk(p.else) };
      case 'comment':
        return { ...p, body: walk(p.body) };
      case 'contract': {
        const inner = hoistNews(p.body, movable);
        return { ...p, body: new_(inner.hoisted, inner.proc) };
      }
      default:
        return p;
    }
  };
  return { proc: walk(proc), hoisted };
};

/**
 * Rholang string literal. Rholang strings have no escapes: every character up to the closing `"`
 * stands for itself. A string that contains `"` is written as a URI literal and converted.
 * @param {string} s
 */
export const str = (s) => {
  if (!s.includes('"')) return `"${s}"`;
  if (!s.includes('`')) return `\`${s}\`.toString()`;
  return `(${s.split('"').map((x) => `"${x}"`).join(' ++ `"`.toString() ++ ')})`;
};

/**
 * @param {Proc} proc
 * @param {{ indent?: string }} [opts] what each level adds before a line. A deploy pays for each
 *   byte of its text, so big programs do without.
 * @returns {string}
 */
export function print(proc, { indent = '  ' } = {}) {
  /** @type {string[]} */
  const lines = [];
  /** @param {number} d @param {string} s */
  const line = (d, s) => lines.push(indent.repeat(d) + s);

  /** @param {Proc} p @param {number} d */
  function block(p, d) {
    switch (p.t) {
      case 'nil':
        line(d, 'Nil');
        return;
      case 'par': {
        if (p.ps.length > MAX_PAR) {
          // rholo's parser limits how many processes one chain of `|` may join
          const groups = [];
          for (let i = 0; i < p.ps.length; i += MAX_PAR) groups.push(p.ps.slice(i, i + MAX_PAR));
          groups.forEach((g, i) => {
            line(d, i > 0 ? '| {' : '{');
            block({ t: 'par', ps: g }, d + 1);
            line(d, '}');
          });
          return;
        }
        p.ps.forEach((q, i) => {
          if (i > 0) line(d, '|');
          block(q, d);
        });
        return;
      }
      case 'new': {
        const decls = p.decls.map((x) => (typeof x === 'string' ? x : `${x[0]}(\`${x[1]}\`)`));
        line(d, `new ${decls.join(indent ? ', ' : ',')} in {`);
        block(p.body, d + 1);
        line(d, '}');
        return;
      }
      case 'send':
        line(d, `${p.chan}!(${p.args.join(', ')})`);
        return;
      case 'for': {
        const binds = p.binds.map((b) => `${b.pats.join(', ')} ${b.peek ? '<<-' : '<-'} ${b.chan}`);
        line(d, `for (${binds.join('; ')}) {`);
        block(p.body, d + 1);
        line(d, '}');
        return;
      }
      case 'contract':
        line(d, `contract ${p.name}(${p.params.join(', ')}) = {`);
        block(p.body, d + 1);
        line(d, '}');
        return;
      case 'match':
        line(d, `match ${p.expr} {`);
        for (const c of p.cases) {
          line(d + 1, `${c.pat} => {`);
          block(c.body, d + 2);
          line(d + 1, '}');
        }
        line(d, '}');
        return;
      case 'if':
        line(d, `if (${p.cond}) {`);
        block(p.then, d + 1);
        if (p.else.t === 'nil') {
          line(d, '}');
        } else {
          line(d, '} else {');
          block(p.else, d + 1);
          line(d, '}');
        }
        return;
      case 'raw':
        lines.push(p.text);
        return;
      case 'comment':
        line(d, `// ${p.text}`);
        block(p.body, d);
        return;
      default:
        throw Error(`unknown proc ${JSON.stringify(p)}`);
    }
  }
  block(proc, 0);
  return lines.join('\n') + '\n';
}
