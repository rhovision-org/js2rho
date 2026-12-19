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
 *   | { t: 'for', binds: Bind[], body: Proc, join?: boolean }
 *   | { t: 'contract', name: string, params: string[], body: Proc }
 *   | { t: 'match', expr: string, cases: { pat: string, body: Proc }[] }
 *   | { t: 'if', cond: string, then: Proc, else: Proc }
 *   | { t: 'comment', text: string, body: Proc }
 *   | { t: 'raw', text: string }
 * } Proc
 * @typedef {string | [string, string]} Decl a name, or a name with its system URI
 * @typedef {{ pats: string[], chan: string, peek?: boolean }} Bind
 */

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
/**
 * A receive on `binds` in sequence (`;`), or, with `join`, all at once (`&`).
 *
 * @type {(binds: Bind[], body: Proc, join?: boolean) => Proc}
 */
export const for_ = (binds, body, join = false) => ({ t: 'for', binds, body, join });
/** @type {(name: string, params: string[], body: Proc) => Proc} */
export const contract = (name, params, body) => ({ t: 'contract', name, params, body });
/** @type {(expr: string, cases: { pat: string, body: Proc }[]) => Proc} */
export const match = (expr, cases) => ({ t: 'match', expr, cases });
/** @type {(cond: string, then: Proc, els: Proc) => Proc} */
export const if_ = (cond, then, els) => ({ t: 'if', cond, then, else: els });
/** @type {(text: string, body: Proc) => Proc} */
export const comment = (text, body) => ({ t: 'comment', text, body });
/** @type {(text: string) => Proc} Rholang source, used as is */
export const raw = (text) => ({ t: 'raw', text });

/** Rholang string literal. @param {string} s */
export const str = (s) =>
  `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;

/**
 * @param {Proc} proc
 * @returns {string}
 */
export function print(proc) {
  /** @type {string[]} */
  const lines = [];
  /** @param {number} d @param {string} s */
  const line = (d, s) => lines.push('  '.repeat(d) + s);

  /** @param {Proc} p @param {number} d */
  function block(p, d) {
    switch (p.t) {
      case 'nil':
        line(d, 'Nil');
        return;
      case 'par':
        p.ps.forEach((q, i) => {
          if (i > 0) line(d, '|');
          block(q, d);
        });
        return;
      case 'new': {
        const decls = p.decls.map((x) => (typeof x === 'string' ? x : `${x[0]}(\`${x[1]}\`)`));
        line(d, `new ${decls.join(', ')} in {`);
        block(p.body, d + 1);
        line(d, '}');
        return;
      }
      case 'send':
        line(d, `${p.chan}!(${p.args.join(', ')})`);
        return;
      case 'for': {
        const binds = p.binds.map((b) => `${b.pats.join(', ')} ${b.peek ? '<<-' : '<-'} ${b.chan}`);
        line(d, `for (${binds.join(p.join ? ' & ' : '; ')}) {`);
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
        for (const l of p.text.replace(/\n+$/, '').split('\n')) line(d, l);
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
