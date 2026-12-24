// @ts-check
// Interface guards: `M.interface('Purse', { deposit: M.call(M.nat()).returns(M.nat()) })`.
//
// A guard is read when the program is compiled, and becomes tests at the start of each method and
// on each answer. A call that fails one gets a throw, and the method does not run. A pattern
// js2rho can't test is a compile error, never a guard that is silently weaker than it looks.

import { par, match, if_, str } from './rho.js';

/**
 * @typedef {import('./rho.js').Proc} Proc
 * @typedef {any} Node
 * @typedef {Map<string, any>} Env
 * @typedef {(why: string) => Proc} Refuse throws an error with this message
 * @typedef {(hint: string) => string} Fresh
 *
 * @typedef {{
 *   args: Node[],
 *   min: number,
 *   when: boolean,
 *   anyResult: (v: string) => boolean,
 *   args_: (vs: string[], ok: () => Proc, refuse: Refuse, fresh: Fresh) => Proc,
 *   result: (v: string, ok: () => Proc, refuse: Refuse, fresh: Fresh) => Proc,
 * }} MethodGuard
 * @typedef {{
 *   checkMethods: (n: Node, names: string[]) => void,
 *   method: (name: string) => MethodGuard | null,
 * }} Interface
 */

/** Everything that is not data is an object: Rholang has no pattern for a name. */
const REMOTABLE = '{~Nil /\\ ~Bool /\\ ~Int /\\ ~String /\\ ~ByteArray /\\ ~Uri /\\ ~[..._] /\\ ~{..._} /\\ ~Set(..._)}';

/**
 * @param {{
 *   unsupported: (n: Node, what: string) => Error,
 *   literal: (n: Node) => string,
 *   isBuiltin: (env: Env, name: string, builtin: string) => boolean,
 *   keyOf: (p: Node) => string,
 * }} compiler
 */
export function makeGuards({ unsupported, literal, isBuiltin, keyOf }) {
  /**
   * `M.name(...)`, or a call on such: its method name. @param {Node} n @param {Env} env
   * @returns {string | null}
   */
  const matcher = (n, env) =>
    n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed &&
    n.callee.object.type === 'Identifier' && isBuiltin(env, n.callee.object.name, 'M')
      ? n.callee.property.name : null;

  /** Is `n` a guard or pattern, that is, does it use M? @param {Node} n @param {Env} env @returns {boolean} */
  const isGuard = (n, env) => {
    if (!n) return false;
    switch (n.type) {
      case 'CallExpression':
        if (matcher(n, env)) return true;
        if (n.callee.type === 'Identifier') return isBuiltin(env, n.callee.name, 'harden') && isGuard(n.arguments[0], env);
        return n.callee.type === 'MemberExpression' && isGuard(n.callee.object, env);
      case 'ObjectExpression':
        return n.properties.some((/** @type {Node} */ p) => p.type === 'Property' && isGuard(p.value, env));
      case 'ArrayExpression':
        return n.elements.some((/** @type {Node} */ e) => isGuard(e, env));
      case 'Identifier':
        return env.get(n.name)?.kind === 'guard';
      default:
        return false;
    }
  };

  /** Follow names and `harden`. @param {Node} n @param {Env} env @returns {[Node, Env]} */
  const resolve = (n, env) => {
    if (n.type === 'Identifier') {
      const b = env.get(n.name);
      if (b && b.kind === 'guard') return resolve(b.node, b.env);
    }
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && isBuiltin(env, n.callee.name, 'harden')) {
      return resolve(n.arguments[0], env);
    }
    return [n, env];
  };

  /** @param {Node} n @param {Env} env */
  const isNil = (n, env) =>
    (n.type === 'Literal' && n.value === null) ||
    (n.type === 'Identifier' && n.name === 'undefined' && !env.has('undefined'));

  /**
   * What a pattern asks of `v`, as Rholang tests to be joined with `&&`; each may rely on the
   * ones before it. @param {Node} n0 @param {Env} env0 @param {string} v @returns {string[]}
   */
  const tests = (n0, env0, v) => {
    const [n, env] = resolve(n0, env0);
    if (isNil(n, env)) return [`(${v} == Nil)`];
    if (n.type === 'Literal') return [`(${v} == ${literal(n)})`];
    if (n.type === 'ObjectExpression') return recordTests(n, env, v, false);
    if (n.type === 'ArrayExpression') {
      return [`(${v} matches [..._])`, `(${v}.length() == ${n.elements.length})`,
        ...n.elements.flatMap((/** @type {Node} */ e, /** @type {number} */ i) => tests(e, env, `${v}.nth(${i})`))];
    }
    const name = matcher(n, env);
    const args = n.arguments;
    const kind = (/** @type {string} */ pat) => [`(${v} matches ${pat})`];
    const compare = (/** @type {string} */ op) => {
      const [bound] = resolve(args[0], env);
      if (bound.type !== 'Literal' || !['number', 'bigint'].includes(typeof bound.value)) {
        throw unsupported(n, `M.${name} with a bound that is not a number`);
      }
      return [...kind('Int'), `(${v} ${op} ${literal(bound)})`];
    };
    switch (name) {
      case 'any':
      case 'promise': // by the time a value arrives here it has settled
        return [];
      case 'undefined':
      case 'null':
        return [`(${v} == Nil)`];
      case 'boolean':
        return kind('Bool');
      case 'number':
      case 'bigint':
        return kind('Int');
      case 'nat':
        return [...kind('Int'), `(${v} >= 0)`];
      case 'string':
        return kind('String');
      case 'remotable':
        return kind(REMOTABLE);
      case 'record':
        return kind('{..._}');
      case 'array':
        return kind('[..._]');
      case 'eq':
        return tests(args[0], env, v);
      case 'gte':
        return compare('>=');
      case 'gt':
        return compare('>');
      case 'lte':
        return compare('<=');
      case 'lt':
        return compare('<');
      case 'opt':
        return either([[`(${v} == Nil)`], tests(args[0], env, v)]);
      case 'or':
        return either(args.map((/** @type {Node} */ a) => tests(a, env, v)));
      case 'and':
        return args.flatMap((/** @type {Node} */ a) => tests(a, env, v));
      case 'splitRecord': {
        if (args.length > 2) throw unsupported(n, 'M.splitRecord with a pattern for the rest');
        const [req, reqEnv] = resolve(args[0], env);
        const out = recordTests(req, reqEnv, v, true);
        if (args.length < 2) return out;
        const [opt, optEnv] = resolve(args[1], env);
        for (const p of opt.properties) {
          const x = `${v}.get(${str(keyOf(p))})`;
          out.push(...either([[`(${x} == Nil)`], tests(p.value, optEnv, x)]));
        }
        return out;
      }
      default:
        throw unsupported(n, name ? `the pattern M.${name}${name.endsWith('Of') ? ' here' : ''}` : 'this pattern');
    }
  };

  /** @param {string[][]} alternatives */
  const either = (alternatives) =>
    alternatives.some((a) => a.length === 0) ? [] : [all(alternatives.map((a) => all(a)), '||')];

  /** @param {string[]} ts */
  const all = (ts, op = '&&') => ts.reduce((a, b) => `(${a} ${op} ${b})`);

  /**
   * (Not `matches {"a": _}`: rholo can't substitute into a pattern with `_` in it.)
   * @param {Node} n @param {Env} env @param {string} v @param {boolean} rest may it have other fields?
   */
  const recordTests = (n, env, v, rest) => {
    if (n.type !== 'ObjectExpression') throw unsupported(n, 'a record pattern not written in place');
    const keys = n.properties.map(keyOf);
    return [`(${v} matches {..._})`, ...(rest ? [] : [`(${v}.size() == ${keys.length})`]),
      ...keys.map((/** @type {string} */ k) => `${v}.contains(${str(k)})`),
      ...n.properties.flatMap((/** @type {Node} */ p, /** @type {number} */ i) =>
        tests(p.value, env, `${v}.get(${str(keys[i])})`))];
  };

  /**
   * Go on with `ok` if `v` fits; otherwise `no`. `M.arrayOf` and `M.recordOf` go through the
   * elements one by one. @param {Node} n0 @param {Env} env0 @param {string} v @param {() => Proc} ok
   * @param {Proc} no @param {Fresh} fresh @returns {Proc}
   */
  const elements = (n0, env0, v, ok, no, fresh) => {
    const [n, env] = resolve(n0, env0);
    const list = matcher(n, env) === 'arrayOf';
    const [h, t] = [fresh('h'), fresh('t')];
    const loop = fresh('each');
    const xs = fresh('xs');
    const done = fresh('ok');
    const ts = list ? tests(n.arguments[0], env, h)
      : [...tests(n.arguments[0], env, `${h}.nth(0)`), ...tests(n.arguments[1], env, `${h}.nth(1)`)];
    /** @type {Proc} */
    const next = { t: 'send', chan: loop, args: [t] };
    return if_(`(${v} matches ${list ? '[..._]' : '{..._}'})`,
      { t: 'new', decls: [loop, done], body: par(
        { t: 'contract', name: loop, params: [`@${xs}`], body: match(xs, [
          { pat: `[${h} ...${t}]`, body: ts.length ? if_(all(ts), next, no) : next },
          { pat: '_', body: { t: 'send', chan: done, args: ['Nil'] } },
        ]) },
        { t: 'send', chan: loop, args: [list ? v : `${v}.toList()`] },
        { t: 'for', binds: [{ pats: ['_'], chan: done }], body: ok() },
      ) }, no);
  };

  /** @param {Node} n0 @param {Env} env0 */
  const isLoop = (n0, env0) => {
    const [n, env] = resolve(n0, env0);
    return ['arrayOf', 'recordOf'].includes(matcher(n, env) || '');
  };

  /** What a pattern is called in an error. @param {Node} n0 @param {Env} env0 @returns {string} */
  const describe = (n0, env0) => {
    const [n, env] = resolve(n0, env0);
    const name = matcher(n, env);
    if (!name) return n.type === 'Literal' ? String(n.value) : isNil(n, env) ? 'undefined' : n.type === 'ArrayExpression' ? 'array' : 'record';
    if (['or', 'and'].includes(name)) return n.arguments.map((/** @type {Node} */ a) => describe(a, env)).join(` ${name} `);
    if (name === 'eq') return describe(n.arguments[0], env);
    if (name === 'opt') return `${describe(n.arguments[0], env)} or undefined`;
    const [label] = n.arguments;
    if (name === 'remotable') return label && typeof label.value === 'string' ? `remotable ${label.value}` : 'remotable';
    if (['gte', 'gt', 'lte', 'lt'].includes(name)) return `${{ gte: '>=', gt: '>', lte: '<=', lt: '<' }[/** @type {'gt'} */ (name)]} ${literal(label)}`;
    return name;
  };

  /**
   * `M.call(a).optional(b).returns(c)` @param {Node} n0 @param {Env} env0 @param {string} where
   * @returns {MethodGuard}
   */
  const methodGuard = (n0, env0, where) => {
    let [n, env] = resolve(n0, env0);
    const whole = n;
    /** @type {Node | null} */
    let returns = null;
    /** @type {Node[]} */
    let optional = [];
    while (!matcher(n, env)) {
      const step = n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && n.callee.property.name;
      if (step === 'returns') [returns = null] = n.arguments;
      else if (step === 'optional') optional = n.arguments;
      else throw unsupported(whole, step ? `.${step} in a method guard` : 'this method guard');
      [n, env] = resolve(n.callee.object, env);
    }
    const form = matcher(n, env);
    if (form !== 'call' && form !== 'callWhen') throw unsupported(whole, `M.${form} as a method guard`);
    /** M.await(p): a call waits for its arguments anyway. @param {Node} a */
    const settled = (a) => (matcher(a, env) === 'await' ? a.arguments[0] : a);
    const min = n.arguments.length;
    const args = [...n.arguments, ...optional].map(settled);
    if (returns) returns = settled(returns);

    /** @param {string} v @param {number} i */
    const argTests = (v, i) => {
      const ts = tests(args[i], env, v);
      return i < min || ts.length === 0 ? ts : either([[`(${v} == Nil)`], ts]);
    };
    return {
      args,
      min,
      when: form === 'callWhen',
      anyResult: (v) => {
        if (!returns) return v === 'Nil';
        return !isLoop(returns, env) && tests(returns, env, v).length === 0;
      },
      args_: (vs, ok, refuse, fresh) => {
        const why = (/** @type {number} */ i) => `${where}: arg ${i}: must be ${describe(args[i], env)}`;
        const plain = args.map((_, i) => i).filter((i) => !isLoop(args[i], env))
          .map((i) => ({ i, ts: argTests(vs[i], i) })).filter(({ ts }) => ts.length > 0);
        const loops = args.map((_, i) => i).filter((i) => isLoop(args[i], env));
        const checked = loops.reduceRight((/** @type {() => Proc} */ next, i) => () => {
          if (i >= min) throw unsupported(args[i], 'an optional argument with M.arrayOf or M.recordOf');
          return elements(args[i], env, vs[i], next, refuse(why(i)), fresh);
        }, ok);
        if (plain.length === 0) return checked();
        const last = plain[plain.length - 1];
        const report = plain.slice(0, -1).reduceRight(
          (rest, { i, ts }) => if_(all(ts), rest, refuse(why(i))), refuse(why(last.i)));
        return if_(all(plain.map(({ ts }) => all(ts))), checked(), report);
      },
      result: (v, ok, refuse, fresh) => {
        const no = refuse(`${where}: result: must be ${returns ? describe(returns, env) : 'undefined'}`);
        if (!returns) return if_(`(${v} == Nil)`, ok(), no);
        if (isLoop(returns, env)) return elements(returns, env, v, ok, no, fresh);
        return if_(all(tests(returns, env, v)), ok(), no);
      },
    };
  };

  /**
   * The guard an exo is made with, or null for `undefined`. @param {Node} n0 @param {Env} env0
   * @returns {Interface | null}
   */
  const interfaceOf = (n0, env0) => {
    const [n, env] = resolve(n0, env0);
    if (isNil(n, env)) return null;
    if (matcher(n, env) !== 'interface') throw unsupported(n, 'a guard that is not M.interface(…) defined in this file');
    const [tag, suite0, options] = n.arguments;
    const [suite, suiteEnv] = resolve(suite0, env);
    if (suite.type !== 'ObjectExpression') throw unsupported(suite, 'an interface with methods not written in place');
    /** may a method have no guard? */
    const loose = !!options && options.type === 'ObjectExpression' && options.properties.some((/** @type {Node} */ p) =>
      (keyOf(p) === 'defaultGuards' && p.value.value === 'passable') || (keyOf(p) === 'sloppy' && p.value.value === true));
    const name = tag.type === 'Literal' ? tag.value : 'exo';
    /** @type {Map<string, Node>} */
    const guards = new Map(suite.properties.map((/** @type {Node} */ p) => [keyOf(p), p.value]));
    return {
      checkMethods: (at, names) => {
        for (const m of guards.keys()) {
          if (!names.includes(m)) throw unsupported(at, `the interface ${name} has a method ${m}, which is not defined`);
        }
      },
      method: (m) => {
        const g = guards.get(m);
        if (g) return methodGuard(g, suiteEnv, `In "${m}" method of (${name})`);
        if (loose) return null;
        throw unsupported(n, `the interface ${name} has no guard for the method ${m}`);
      },
    };
  };

  return { interfaceOf, isGuard };
}
