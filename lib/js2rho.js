// @ts-check
// js2rho: translate a subset of JavaScript (Jessie-style object-capability code) to Rholang.
//
// The translation is continuation-passing, in the style of section 3 of "Policies as Types"
// (Meredith, Stay, Drossopoulou, https://arxiv.org/abs/1307.7766):
//
// - Every JS variable is a Rholang process variable (bound with `@x`), except objects and
//   functions defined in the program, which are unforgeable names created with `new`.
// - A function is a contract that takes its arguments and a return channel:
//   `contract f(@a, @b, ret) = { ... ret!(result) }`. A call sends on it and waits:
//   `new r in { f!(1, 2, *r) | for (@v <- r) { ...rest... } }`.
// - An object with methods is a name with one contract per method, dispatched on the method
//   name: `contract obj(@"deposit", @amount, ret) = { ... }`.
// - `let` variables that are reassigned live in a cell: a channel holding one value, read with
//   a peek and written by consuming and restoring it.
//
// See docs/subset.md for what is supported and how each construct translates.

import { posix } from 'node:path';
import { parse as acornParse } from 'acorn';
import { ARRAY_METHODS, ARRAYS_RHO } from './arrays.js';
import {
  Nil,
  par,
  new_,
  send,
  for_,
  contract,
  match,
  if_,
  comment,
  raw,
  hoistNews,
  str,
  print,
} from './rho.js';

/**
 * @typedef {import('./rho.js').Proc} Proc
 * @typedef {import('./rho.js').Decl} Decl
 * @typedef {any} Node an ESTree node
 *
 * @typedef {{ kind: 'name', rho: string, arity?: number, minArity?: number }
 *   | { kind: 'proc', rho: string }
 *   | { kind: 'cell', rho: string }
 *   | { kind: 'store', rho: string }
 *   | { kind: 'builtin', name: string }
 * } Binding
 * @typedef {Map<string, Binding>} Env
 * @typedef {(v: string) => Proc} K
 * @typedef {import('./rho.js').Bind} Bind
 * @typedef {{
 *   importChan: (spec: string, name: string, node: Node) => string,
 *   exportChan: (name: string) => string,
 *   isEntry: boolean,
 * }} Link how a module being linked reaches the export channels of the program
 */

const { hasOwn } = Object;

/** The name of the array prelude's contract, `lib/arrays.js`. */
const ARRAYS = 'js2rhoArrays';

/** The name a program declares at its top to mark thrown values; see `thrown` in makeCompiler. */
const THROW_MARK = 'js2rhoThrow';

/** The name a program declares at its top to mark tagged values; see jessie-lib/tagged.rho. */
const TAGGED_MARK = 'js2rhoTagged';

/**
 * The declarations of the marks `proc` uses: the throw mark, and the tagged mark that
 * primitives such as tagged.rho use.
 *
 * @param {Proc} proc
 * @returns {Decl[]}
 */
const throwMarkFor = (proc) => {
  const text = JSON.stringify(proc);
  return [THROW_MARK, TAGGED_MARK].filter((mark) => text.includes(mark));
};

/**
 * `proc`, with the array prelude beside it if it uses it.
 *
 * @param {Proc} proc
 * @returns {{ decls: Decl[], proc: Proc }}
 */
const withPrelude = (proc) => {
  if (!JSON.stringify(proc).includes(`"${ARRAYS}"`)) return { decls: [], proc };
  return { decls: [ARRAYS], proc: par(raw(ARRAYS_RHO), proc) };
};

/** Error constructors js2rho compiles, called without `new`, as Jessie writes them. */
const ERRORS = ['Error', 'TypeError', 'RangeError'];

/** The builtin that serves an exported value on its channel; not a JS identifier, so no clash. */
const EXPORT = 'js2rho:export';

/** Modules whose named imports js2rho implements itself. */
export const builtinModules = {
  '@rhovision-org/js2rho': ['bundlePlus', 'tuple', 'console'],
  // former name of the organization; kept so older sources still compile
  '@rchain-community/js2rho': ['bundlePlus', 'tuple', 'console'],
  '@agoric/harden': ['harden'],
  '@endo/harden': ['harden'],
  '@endo/far': ['Far', 'E'],
  '@endo/eventual-send': ['E'],
  '@agoric/eventual-send': ['E'],
  '@agoric/nat': ['Nat'],
  '@endo/nat': ['Nat'],
};

/**
 * Methods of Rholang's own data types (lists, maps, sets, strings, byte arrays), with how many
 * arguments each takes. A call with another count, such as an amountMath's `add(x, y)`, is a
 * message to an object.
 */
const DATA_METHODS = new Map([
  ['nth', 1], ['toByteArray', 0], ['hexToBytes', 0], ['toUtf8Bytes', 0], ['union', 1],
  ['diff', 1], ['add', 1], ['delete', 1], ['contains', 1], ['get', 1], ['getOrElse', 2],
  ['set', 2], ['keys', 0], ['size', 0], ['length', 0], ['slice', 2], ['toList', 0],
  ['toSet', 0], ['toMap', 0], ['take', 1],
]);
/** @param {string} m @param {number} argc */
const isDataMethod = (m, argc) => DATA_METHODS.get(m) === argc;

/** Words that are reserved in Rholang but legal JS identifiers. */
const RHO_RESERVED = new Set([
  'new', 'in', 'contract', 'for', 'match', 'matches', 'if', 'else', 'select', 'case',
  'bundle', 'bundle0', 'Nil', 'true', 'false', 'not', 'and', 'or', 'Set', 'Bool', 'Int',
  'String', 'Uri', 'ByteArray', 'let',
]);

const I64_MAX = 2n ** 63n - 1n;
const DIGIT = 2n ** 32n;

/**
 * Rholang for an integer. rholo's lexer refuses a literal outside i64 and has no BigInt literal,
 * but its arithmetic promotes to BigInt exactly, so a large magnitude is written as base-2³²
 * digits combined by `*` and `+`.
 *
 * @param {bigint} v
 * @returns {string}
 */
const intLiteral = (v) => {
  const m = v < 0n ? -v : v;
  if (m <= I64_MAX) return String(v);
  /** @type {bigint[]} */
  const digits = [];
  for (let r = m; r > 0n; r /= DIGIT) digits.unshift(r % DIGIT);
  const expr = digits.slice(1).reduce((acc, d) => `(${acc} * ${DIGIT} + ${d})`, String(digits[0]));
  return v < 0n ? `(-1 * ${expr})` : expr;
};

/** @param {string} name */
const sanitize = (name) => {
  const s = name.replace(/\$/g, '_S');
  return RHO_RESERVED.has(s) ? `${s}_` : s;
};

const VAR = /^[A-Za-z_][\w']*$/;

/** @param {string} v */
const paren = (v) => (/^\(.*\)$/.test(v) && balanced(v.slice(1, -1)) ? v : `(${v})`);
/** @param {string} s are the parentheses in s balanced? */
const balanced = (s) => {
  let d = 0;
  for (const ch of s) {
    if (ch === '(') d += 1;
    if (ch === ')') d -= 1;
    if (d < 0) return false;
  }
  return d === 0;
};

/** @param {string} v a Rholang expression @returns {string} it used as a channel */
const asChan = (v) => {
  if (v.startsWith('*') && VAR.test(v.slice(1))) return v.slice(1);
  if (VAR.test(v)) return `@${v}`;
  return `@{${v}}`;
};

const isFunctionNode = (/** @type {Node} */ n) =>
  !!n && (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression');

/**
 * Compile a JavaScript module to Rholang source.
 *
 * @param {string} src
 * @param {{ write: (s: string) => void }} out
 */
export function js2rho(src, out) {
  out.write(compileModule(src).replace(/\n$/, ''));
}

/**
 * @param {string} src
 * @returns {string} Rholang source
 */
export function compileModule(src) {
  const compiler = makeCompiler();
  const { imports, proc: body } = compiler.module(parseModule(src));
  const { decls, proc: whole } = withPrelude(body);
  const { hoisted, proc } = hoistNews(whole, compiler.isFresh);
  return print(new_([...declsWith(imports, compiler.systemNames()), ...throwMarkFor(proc), ...decls, ...hoisted], proc));
}

/** @param {string} src */
const parseModule = (src) =>
  acornParse(src, { ecmaVersion: 'latest', sourceType: 'module', locations: true });

/** @param {string} spec */
const isRelative = (spec) => spec.startsWith('./') || spec.startsWith('../');

/**
 * Names declared by `new` at the top of a program: a module's imports, then the system names
 * it uses that it didn't import.
 *
 * @param {Decl[]} imports
 * @param {Decl[]} sys
 * @returns {Decl[]}
 */
const declsWith = (imports, sys) => [
  ...imports,
  ...sys.filter(([name]) => !imports.some((d) => d[0] === name)),
];

/**
 * The names a module exports with `export const`, `export function` or `export { … }`.
 *
 * @param {Node} prog
 * @returns {string[]}
 */
const exportedNames = (prog) =>
  prog.body.flatMap((/** @type {Node} */ s) => {
    if (s.type !== 'ExportNamedDeclaration') return [];
    if (s.declaration) return declaredNames(s.declaration);
    return s.specifiers.map((/** @type {Node} */ sp) => sp.exported.name);
  });

/**
 * @param {Node} decl a FunctionDeclaration or VariableDeclaration
 * @returns {string[]}
 */
const declaredNames = (decl) => {
  if (decl.type === 'FunctionDeclaration') return [decl.id.name];
  if (decl.type === 'VariableDeclaration') {
    return decl.declarations
      .filter((/** @type {Node} */ d) => d.id.type === 'Identifier')
      .map((/** @type {Node} */ d) => d.id.name);
  }
  return [];
};

/**
 * Compile a program of several modules, linked into one Rholang process.
 *
 * Each module reachable from `entry` by relative imports (`./x.js`, `../y.js`) is compiled
 * once, however many modules import it, as ES modules are singletons. Each export is a channel
 * bound by one `new` at the top: once its declaration has run, the exporting module answers
 * every request on that channel with the value, and each importer asks once before its body
 * runs. So imports may not form a cycle: each module of one would wait on the next.
 *
 * A module with a Rholang version, found by `findPrimitive`, is linked as that Rholang instead
 * of compiled: such a primitive is written in JS for JS and in Rholang for Rholang. Its Rholang
 * defines a contract on each name the JS exports; its JS gives the export names, and its own
 * imports are not followed.
 *
 * @param {string} entry path of the entry module, which may `export default` a main function
 * @param {(path: string) => string} readModule source of the module at a path
 * @param {(path: string) => string | undefined} [findPrimitive] Rholang for the module at a
 *   path, if it is a primitive
 * @returns {string} Rholang source
 */
export function compileProgram(entry, readModule, findPrimitive = () => undefined) {
  /** @type {Map<string, Node>} */
  const progs = new Map();
  /** @type {Map<string, string>} Rholang of each primitive module */
  const primitives = new Map();
  /** @param {string} file @param {string[]} path the importers of `file`, entry first */
  const load = (file, path) => {
    if (path.includes(file)) throw Error(`import cycle: ${[...path, file].join(' → ')}`);
    if (progs.has(file)) return;
    const prog = parseModule(readModule(file));
    progs.set(file, prog);
    // the entry is the program, never a primitive, even with a .rho beside it (say, its output)
    const rho = file === entry ? undefined : findPrimitive(file);
    if (rho !== undefined) {
      primitives.set(file, rho);
      return;
    }
    for (const s of prog.body) {
      if (s.type === 'ImportDeclaration' && isRelative(s.source.value)) {
        load(posix.join(posix.dirname(file), s.source.value), [...path, file]);
      }
    }
  };
  load(entry, []);

  const files = [...progs.keys()];
  /** @type {Map<string, string>} export key -> channel */
  const chans = new Map();
  files.forEach((file, i) => {
    for (const name of exportedNames(progs.get(file))) {
      chans.set(`${file}#${name}`, `export${i}_${sanitize(name)}`);
    }
  });

  const compiler = makeCompiler();
  /** @type {Decl[]} */
  const imports = [];
  const procs = files.map((file) => {
    const rho = primitives.get(file);
    if (rho !== undefined) {
      const names = exportedNames(progs.get(file));
      const serve = names.map((n) => {
        const ret = `ret_${sanitize(n)}`;
        return contract(/** @type {string} */ (chans.get(`${file}#${n}`)), [ret], send(ret, [`*${sanitize(n)}`]));
      });
      return { imports: [], proc: new_(names.map(sanitize), par(raw(rho), ...serve)) };
    }
    return compiler.module(progs.get(file), {
      importChan: (spec, name, node) => {
        const chan = chans.get(`${posix.join(posix.dirname(file), spec)}#${name}`);
        if (!chan) {
          throw Error(`${file}:${node.loc.start.line}:${node.loc.start.column}: ${spec} has no export named ${name}`);
        }
        return chan;
      },
      exportChan: (name) => /** @type {string} */ (chans.get(`${file}#${name}`)),
      isEntry: file === entry,
    });
  });
  for (const { imports: ds } of procs) {
    for (const d of ds) {
      const same = imports.find((e) => e[0] === d[0]);
      if (same && same[1] !== d[1]) throw Error(`${d[0]} is imported from both ${same[1]} and ${d[1]}`);
      if (!same) imports.push(d);
    }
  }
  const { decls, proc: whole } = withPrelude(par(...procs.map((m) => m.proc)));
  const { hoisted, proc } = hoistNews(whole, compiler.isFresh);
  return print(new_(
    [...declsWith(imports, compiler.systemNames()), ...throwMarkFor(proc), ...decls, ...chans.values(), ...hoisted],
    proc,
  ));
}

/**
 * Which language is `src` written in? Rholang needs no marker: `new x in {`, `x!(...)`,
 * `for (... <- ...)` and `contract` are not JavaScript, so a source that parses as a JS module
 * is JavaScript, unless it is trivially also Rholang (a bare literal or name), in which case
 * Rholang wins. A `.js` / `.rho` file name, when given, decides first.
 *
 * @param {string} src
 * @param {string} [fileName]
 * @returns {'js' | 'rholang'}
 */
export function detectLanguage(src, fileName) {
  if (fileName) {
    if (/\.(rho|rholang)$/.test(fileName)) return 'rholang';
    if (/\.(js|mjs|jessie)$/.test(fileName)) return 'js';
  }
  let prog;
  try {
    prog = acornParse(src, { ecmaVersion: 'latest', sourceType: 'module' });
  } catch (_notJs) {
    return 'rholang';
  }
  const trivial = prog.body.every(
    (/** @type {Node} */ s) =>
      s.type === 'ExpressionStatement' &&
      (s.directive === undefined || s.directive !== 'use jessie') &&
      (s.expression.type === 'Literal' || s.expression.type === 'Identifier'),
  );
  return trivial ? 'rholang' : 'js';
}

/**
 * Rholang for a source in either language: Rholang passes through unchanged; JavaScript is
 * compiled, with a comment naming where it came from.
 *
 * @param {string} src
 * @param {{ fileName?: string }} [opts]
 * @returns {string}
 */
export function toRholang(src, { fileName } = {}) {
  if (detectLanguage(src, fileName) === 'rholang') return src;
  return `// generated by js2rho${fileName ? ` from ${fileName}` : ''}\n${compileModule(src)}`;
}

export function makeCompiler() {
  let counter = 0;
  /** names made by `fresh`: each is bound once, so `hoistNews` may move its `new` */
  const made = new Set();
  /** @param {string} hint */
  const fresh = (hint) => {
    const name = `${hint}_${++counter}`;
    made.add(name);
    return name;
  };
  /** system names used: rho name -> URI */
  const sys = new Map();
  /** @param {string} name @param {string} uri */
  const useSys = (name, uri) => {
    sys.set(name, uri);
    return name;
  };

  /** cells consumed by the assignment being compiled: [cell, old value] */
  /** @type {Array<[string, string]>} */
  const held = [];

  // Exceptions. A thrown value `e` travels as the tuple (*js2rhoThrow, e): a function sends it on
  // its return channel instead of a result, and every call site checks the answer it gets and
  // passes a thrown value on to its own handler. js2rhoThrow is an unforgeable name the program
  // declares at its top, so no value JS code makes can pass for a throw. Plain results stay
  // plain, so Rholang that calls compiled code, and compiled code that calls Rholang, see
  // ordinary values.
  /** @param {string} e */
  const thrown = (e) => `(*${THROW_MARK}, ${e})`;
  /** @param {string} e a variable to bind */
  const thrownPattern = (e) => `(=*${THROW_MARK}, ${e})`;
  /** what a throw does where the code being compiled is: set per function and try block */
  /** @type {(e: string) => Proc} */
  let handler = (e) => send(useSys('stderr', 'rho:io:stderr'), [`["uncaught", ${e}]`]);
  /**
   * Compile with `h` as the handler.
   * @template T @param {(e: string) => Proc} h @param {() => T} thunk @returns {T}
   */
  const withHandler = (h, thunk) => {
    const saved = handler;
    handler = h;
    try {
      return thunk();
    } finally {
      handler = saved;
    }
  };
  /**
   * Throw `e`: put back any cell being updated, then hand `e` to the handler.
   * @param {string} why @param {string} e
   */
  const raise = (why, e) =>
    comment(why, par(...held.map(([cell, old]) => send(cell, [old])), handler(e)));

  /** @param {Node} n @param {string} what */
  const unsupported = (n, what) =>
    Error(`${n && n.loc ? `${n.loc.start.line}:${n.loc.start.column}: ` : ''}not supported: ${what}`);

  /** @param {Env} env @param {Node} id @returns {Binding} */
  function lookup(env, id) {
    const b = env.get(id.name);
    if (!b) {
      if (id.name === 'undefined') return { kind: 'proc', rho: 'Nil' };
      throw unsupported(id, `unknown identifier ${id.name}`);
    }
    return b;
  }

  /** @param {Env} env @param {string} name @param {string} builtin */
  const isBuiltin = (env, name, builtin) => {
    const b = env.get(name);
    return !!b && b.kind === 'builtin' && b.name === builtin;
  };

  // ---------------------------------------------------------------- expressions

  /**
   * Evaluate `node`, then continue with its value.
   *
   * @param {Node} node
   * @param {Env} env
   * @param {K} k
   * @param {{ awaited?: boolean }} [opts]
   * @returns {Proc}
   */
  function expr(node, env, k, opts = {}) {
    switch (node.type) {
      case 'Literal':
        return k(literal(node));
      case 'TemplateLiteral':
        return exprs(node.expressions, env, (vs) => {
          let tmpl = '';
          node.quasis.forEach((/** @type {Node} */ q, /** @type {number} */ i) => {
            tmpl += q.value.cooked;
            if (i < vs.length) tmpl += '${' + i + '}';
          });
          if (vs.length === 0) return k(str(tmpl));
          const m = vs.map((v, i) => `${str(String(i))}: ${v}`).join(', ');
          return k(`(${str(tmpl)} %% {${m}})`);
        });
      case 'Identifier': {
        const b = lookup(env, node);
        switch (b.kind) {
          case 'name':
            return k(`*${b.rho}`);
          case 'proc':
            return k(b.rho);
          case 'cell':
          case 'store': {
            const v = fresh('v');
            return for_([{ pats: [`@${v}`], chan: b.rho, peek: true }], k(v));
          }
          default:
            throw unsupported(node, `${node.name} as a value`);
        }
      }
      case 'ArrayExpression': {
        // [a, ...xs, b] is [a] ++ xs ++ [b]: Rholang has no spread, but concatenates lists
        const els = node.elements;
        if (els.some((/** @type {Node} */ el) => !el)) throw unsupported(node, 'array hole');
        const parts = els.map((/** @type {Node} */ el) => (el.type === 'SpreadElement' ? el.argument : el));
        return exprs(parts, env, (vs) => {
          /** @type {string[]} */
          const segments = [];
          /** @type {string[]} */
          let run = [];
          els.forEach((/** @type {Node} */ el, /** @type {number} */ i) => {
            if (el.type !== 'SpreadElement') {
              run.push(vs[i]);
              return;
            }
            if (run.length) segments.push(`[${run.join(', ')}]`);
            run = [];
            segments.push(paren(vs[i]));
          });
          if (run.length || segments.length === 0) segments.push(`[${run.join(', ')}]`);
          return k(segments.length === 1 ? segments[0] : `(${segments.join(' ++ ')})`);
        });
      }
      case 'ObjectExpression':
        return objectExpr(node, env, k);
      case 'UnaryExpression': {
        const op = { '!': 'not ', '-': '-' }[/** @type {'!' | '-'} */ (node.operator)];
        if (!op) throw unsupported(node, `unary ${node.operator}`);
        return expr(node.argument, env, (v) => k(`(${op}${v})`));
      }
      case 'LogicalExpression':
        if (!(isBoolean(node, env) && isPure(node.right))) {
          // `&&` and `||` evaluate the right side only when the left doesn't decide
          const and = node.operator === '&&';
          if (!and && node.operator !== '||') throw unsupported(node, `operator ${node.operator}`);
          return join(k, (j) => expr(node.left, env, (l) => {
            const left = () => send(j, [l]);
            const right = () => expr(node.right, env, (r) => send(j, [r]));
            const [yes, no] = and ? [right, left] : [left, right];
            return isBoolean(node.left, env)
              ? if_(l, yes(), no())
              : match(paren(l), [{ pat: 'false \\/ Nil \\/ 0 \\/ ""', body: no() }, { pat: '_', body: yes() }]);
          }));
        }
      // falls through: both sides are values, so Rholang's `and` / `or` will do
      case 'BinaryExpression': {
        const op = binop(node);
        return expr(node.left, env, (l) => expr(node.right, env, (r) => k(`(${l} ${op} ${r})`)));
      }
      case 'ConditionalExpression':
        return join(k, (j) =>
          choose(
            node.test,
            env,
            () => expr(node.consequent, env, (v) => send(j, [v])),
            () => expr(node.alternate, env, (v) => send(j, [v])),
          ),
        );
      case 'MemberExpression':
        return expr(node.object, env, (o) => k(member(node, o)));
      case 'AwaitExpression':
        if (isPromiseAll(node.argument)) return promiseAll(node.argument, env, k);
        return expr(node.argument, env, k, { awaited: true });
      case 'CallExpression':
        return call(node, env, k, !!opts.awaited);
      case 'ArrowFunctionExpression':
      case 'FunctionExpression': {
        const f = fresh('fn');
        return new_([f], par(fn(node, f, new Map(env)), k(`*${f}`)));
      }
      default:
        throw unsupported(node, node.type);
    }
  }

  /**
   * Evaluate expressions left to right.
   * @param {Node[]} nodes @param {Env} env @param {(vs: string[]) => Proc} k
   */
  function exprs(nodes, env, k) {
    /** @param {number} i @param {string[]} acc @returns {Proc} */
    const go = (i, acc) =>
      i === nodes.length ? k(acc) : expr(nodes[i], env, (v) => go(i + 1, [...acc, v]));
    return go(0, []);
  }

  /**
   * Run `body` with a fresh join channel; the value sent on it continues with `k`.
   * @param {K} k @param {(j: string) => Proc} body
   */
  function join(k, body) {
    const j = fresh('j');
    const v = fresh('v');
    return new_([j], par(body(j), for_([{ pats: [`@${v}`], chan: j }], k(v))));
  }

  /** @param {Node} n */
  function literal(n) {
    const v = n.value;
    if (v === null) return 'Nil';
    if (typeof v === 'string') return str(v);
    if (typeof v === 'boolean') return String(v);
    if (typeof v === 'number') {
      if (!Number.isInteger(v)) throw unsupported(n, 'non-integer number');
      return intLiteral(BigInt(v));
    }
    if (typeof v === 'bigint') return intLiteral(v);
    throw unsupported(n, `literal ${n.raw}`);
  }

  /** @param {{ operator: string, left: Node, right: Node }} n */
  function binop(n) {
    /** @type {Record<string, string>} */
    const ops = {
      '&&': 'and', '||': 'or', '===': '==', '==': '==', '!==': '!=', '!=': '!=',
      '<': '<', '<=': '<=', '>': '>', '>=': '>=', '-': '-', '*': '*', '/': '/', '%': '%',
    };
    if (n.operator === '+') {
      const isStr = (/** @type {Node} */ x) =>
        (x.type === 'Literal' && typeof x.value === 'string') || x.type === 'TemplateLiteral';
      return isStr(n.left) || isStr(n.right) ? '++' : '+';
    }
    const op = ops[n.operator];
    if (!op) throw unsupported(n, `operator ${n.operator}`);
    return op;
  }

  /** Property read on a data value. @param {Node} n @param {string} o */
  function member(n, o) {
    if (n.computed) {
      if (n.property.type === 'Literal' && typeof n.property.value === 'number') {
        return `${o}.nth(${n.property.value})`;
      }
      if (n.property.type === 'Literal') return `${o}.get(${literal(n.property)})`;
      throw unsupported(n, 'computed property with a non-literal key');
    }
    const p = n.property.name;
    if (p === 'length') return `${o}.length()`;
    if (p === 'size') return `${o}.size()`;
    return `${o}.get(${str(p)})`;
  }

  /** @param {Node} n */
  const isPromiseAll = (n) =>
    n.type === 'CallExpression' && n.callee.type === 'MemberExpression' &&
    n.callee.object.name === 'Promise' && n.callee.property.name === 'all';

  /**
   * `await Promise.all([...])`: start every call at once, then wait for all the answers.
   * @param {Node} n @param {Env} env @param {K} k
   */
  function promiseAll(n, env, k) {
    const arr = n.arguments[0];
    if (!arr || arr.type !== 'ArrayExpression') throw unsupported(n, 'Promise.all without an array');
    const rs = arr.elements.map(() => fresh('r'));
    const vs = arr.elements.map(() => fresh('v'));
    const starts = arr.elements.map((/** @type {Node} */ e, /** @type {number} */ i) =>
      expr(e, env, (v) => send(rs[i], [v]), { awaited: true }),
    );
    return new_(rs, par(...starts,
      for_(rs.map((r, i) => ({ pats: [`@${vs[i]}`], chan: r })), k(`[${vs.join(', ')}]`))));
  }

  /**
   * Send `args` and a fresh return channel on `chan`, then continue with the answer.
   * @param {string} chan @param {string[]} args @param {K} k
   */
  function invoke(chan, args, k) {
    const r = fresh('r');
    const v = fresh('v');
    const e = fresh('err');
    const onThrow = handler(e);
    return new_([r], par(send(chan, [...args, `*${r}`]), for_([{ pats: [`@${v}`], chan: r }],
      match(v, [{ pat: thrownPattern(e), body: onThrow }, { pat: '_', body: k(v) }]))));
  }

  /**
   * `xs.m(…)` for an array method in the prelude (`lib/arrays.js`): a call on js2rhoArrays. The
   * callback goes through an adapter that takes the two arguments the prelude passes and hands
   * the callback as many as it declares, since a contract matches only its own arity.
   *
   * @param {Node} n @param {keyof typeof ARRAY_METHODS} m @param {Node} obj @param {Node[]} args
   * @param {Env} env @param {K} k
   * @returns {Proc}
   */
  function arrayMethod(n, m, obj, args, env, k) {
    const want = ARRAY_METHODS[m];
    if (want === 0) {
      return expr(obj, env, (xs) => exprs(args, env, (vs) => invoke(ARRAYS, [str(m), xs, ...vs], k)));
    }
    const [cb, ...more] = args;
    if (!cb) throw unsupported(n, `${m} without a callback`);
    if (m === 'sort' ? more.length > 0 : m === 'reduce' ? more.length !== 1 : more.length > 0) {
      throw unsupported(n, `${m} with these arguments`);
    }
    const declared = isFunctionNode(cb)
      ? cb.params.length
      : cb.type === 'Identifier' && env.get(cb.name)?.kind === 'name'
        ? /** @type {{ arity?: number }} */ (env.get(cb.name)).arity
        : undefined;
    const arity = declared === undefined ? (m === 'sort' || m === 'reduce' ? 2 : 1) : declared;
    if (arity > want) throw unsupported(cb, `a ${m} callback of more than ${want} parameters`);
    return expr(obj, env, (xs) => expr(cb, env, (f) => exprs(more, env, (vs) => {
      const w = fresh('cb');
      const ps = Array.from({ length: want }, () => fresh('a'));
      const r = fresh('ret');
      const adapter = contract(w, [...ps.map((p) => `@${p}`), r], send(asChan(f), [...ps.slice(0, arity), `*${r}`]));
      return new_([w], par(adapter, invoke(ARRAYS, [str(m), xs, `*${w}`, ...vs], k)));
    })));
  }

  /** Is `n` the expression `E(x)`? @param {Node} n @param {Env} env */
  const isE = (n, env) =>
    n.type === 'CallExpression' && n.callee.type === 'Identifier' && isBuiltin(env, n.callee.name, 'E');

  /**
   * @param {Node} n
   * @param {Env} env
   * @param {K} k
   * @param {boolean} awaited
   * @returns {Proc}
   */
  function call(n, env, k, awaited) {
    const { callee } = n;
    const args = n.arguments;

    if (callee.type === 'Identifier') {
      const b = lookup(env, callee);
      if (b.kind === 'builtin') {
        switch (b.name) {
          case 'harden':
            return expr(args[0], env, k);
          case 'Nat':
            // natural number check: go on with the value, or report and stop
            return expr(args[0], env, (v) => {
              const x = fresh('nat');
              return match(paren(v), [{
                pat: x,
                body: if_(`${x} >= 0`, k(x), raise('Nat: not a natural number', `["not a natural number", ${x}]`)),
              }]);
            });
          case 'Far':
            if (args[1].type === 'ObjectExpression' && args[1].properties.length === 0) {
              // an identity and nothing more: a fresh unforgeable name
              const u = fresh('unf');
              return new_([u], k(`*${u}`));
            }
            return expr(args[1], env, k);
          case 'tuple':
            return exprs(args, env, (vs) => k(vs.length === 1 ? `(${vs[0]},)` : `(${vs.join(', ')})`));
          case 'bundlePlus':
            return expr(args[0], env, (v) => k(`bundle+{${v}}`));
          case 'Error':
          case 'TypeError':
          case 'RangeError':
            // an error is data: its constructor's name and its message
            return expr(args[0], env, (msg) => k(`{"name": ${str(b.name)}, "message": ${msg}}`));
          case EXPORT: {
            // A contract rather than a datum to peek at: in rholo, a send made inside `new` can
            // wake only one of several peeks already waiting on its channel.
            const ret = fresh('ret');
            return expr(args[1], env, (v) => par(contract(args[0].value, [ret], send(ret, [v])), k('Nil')));
          }
          default:
            throw unsupported(n, `calling ${b.name}`);
        }
      }
      if (b.kind === 'store') throw unsupported(n, 'calling a Map');
      return expr(callee, env, (f) => exprs(args, env, (vs) => invoke(asChan(f), vs, k)));
    }

    if (callee.type === 'CallExpression' && isE(callee, env)) {
      // E(x)(args)
      return expr(callee.arguments[0], env, (x) =>
        exprs(args, env, (vs) => invoke(asChan(x), vs, k)));
    }

    if (callee.type === 'MemberExpression' && !callee.computed) {
      const m = callee.property.name;
      const obj = callee.object;
      if (obj.type === 'Identifier') {
        const b = env.get(obj.name);
        if (b && b.kind === 'builtin') {
          if (b.name === 'console' && m === 'log') {
            return exprs(args, env, (vs) =>
              par(send(useSys('stdout', 'rho:io:stdout'), [vs.length === 1 ? vs[0] : `[${vs.join(', ')}]`]), k('Nil')));
          }
          if (b.name === 'Object' && m === 'freeze') return expr(args[0], env, k);
          throw unsupported(n, `${obj.name}.${m}`);
        }
        if (b && b.kind === 'store') return storeOp(n, b.rho, m, env, k);
      }
      if (isE(obj, env)) {
        // E(x).m(args)
        return expr(obj.arguments[0], env, (x) =>
          exprs(args, env, (vs) => invoke(asChan(x), [str(m), ...vs], k)));
      }
      if (hasOwn(ARRAY_METHODS, m) && !(obj.type === 'Identifier' && env.get(obj.name)?.kind === 'name')) {
        return arrayMethod(n, m, obj, args, env, k);
      }
      return expr(obj, env, (o) =>
        exprs(args, env, (vs) => {
          if (!awaited && !o.startsWith('*') && isDataMethod(m, vs.length)) {
            return k(`${o}.${m}(${vs.join(', ')})`);
          }
          return invoke(asChan(o), [str(m), ...vs], k);
        }));
    }

    // any other callee: evaluate it to a value, then call that
    return expr(callee, env, (f) => exprs(args, env, (vs) => invoke(asChan(f), vs, k)));
  }

  /**
   * Map / WeakMap methods on a store cell.
   * @param {Node} n @param {string} cell @param {string} m @param {Env} env @param {K} k
   */
  function storeOp(n, cell, m, env, k) {
    const s = fresh('m');
    return exprs(n.arguments, env, (vs) => {
      switch (m) {
        case 'get':
          return for_([{ pats: [`@${s}`], chan: cell, peek: true }], k(`${s}.getOrElse(${vs[0]}, Nil)`));
        case 'has':
          return for_([{ pats: [`@${s}`], chan: cell, peek: true }], k(`${s}.contains(${vs[0]})`));
        case 'set':
          return for_([{ pats: [`@${s}`], chan: cell }], par(send(cell, [`${s}.set(${vs[0]}, ${vs[1]})`]), k('Nil')));
        case 'delete':
          return for_([{ pats: [`@${s}`], chan: cell }], par(send(cell, [`${s}.delete(${vs[0]})`]), k('Nil')));
        default:
          throw unsupported(n, `Map method ${m}`);
      }
    });
  }

  /**
   * An object with methods is an object; otherwise, `{}` included, a map: a record, as
   * passStyleOf has it. For an identity with no methods, `Far('x', {})` is a fresh name.
   * @param {Node} n @param {Env} env @param {K} k
   */
  function objectExpr(n, env, k) {
    if (hasMethods(n, env)) {
      const o = fresh('obj');
      return new_([o], par(object(n, o, env), k(`*${o}`)));
    }
    const keys = n.properties.map((/** @type {Node} */ p) => {
      if (p.type !== 'Property' || p.computed) throw unsupported(p, 'computed or spread property');
      return p.key.type === 'Identifier' ? p.key.name : String(p.key.value);
    });
    return exprs(n.properties.map((/** @type {Node} */ p) => p.value), env, (vs) =>
      k(`{${vs.map((v, i) => `${str(keys[i])}: ${v}`).join(', ')}}`));
  }

  /** @param {Node} n @param {Env} env */
  const hasMethods = (n, env) =>
    n.type === 'ObjectExpression' &&
    n.properties.some((/** @type {Node} */ p) => p.type === 'Property' && (p.method || isFunctionNode(p.value) ||
      (p.value.type === 'Identifier' && env.get(p.value.name)?.arity !== undefined)));

  /**
   * harden({...}) / Far('x', {...}) / {...} with methods: the object literal; `Far('x', {})`: 'unf'.
   * @param {Node} init @param {Env} env @returns {Node | 'unf' | null}
   */
  function methodSuite(init, env) {
    if (!init) return null;
    if (init.type === 'ObjectExpression') {
      return hasMethods(init, env) ? init : null;
    }
    if (init.type === 'CallExpression' && init.callee.type === 'Identifier') {
      if (isBuiltin(env, init.callee.name, 'harden')) return methodSuite(init.arguments[0], env);
      if (isBuiltin(env, init.callee.name, 'Far')) {
        const suite = init.arguments[1];
        return suite.type === 'ObjectExpression' && suite.properties.length === 0 ? 'unf' : methodSuite(suite, env);
      }
    }
    return null;
  }

  /**
   * One contract per method on the name `o`.
   * @param {Node} n ObjectExpression @param {string} o @param {Env} env
   * @returns {Proc}
   */
  function object(n, o, env) {
    return par(...n.properties.map((/** @type {Node} */ p) => {
      if (p.type !== 'Property' || p.computed) throw unsupported(p, 'computed or spread property');
      const name = p.key.type === 'Identifier' ? p.key.name : String(p.key.value);
      if (isFunctionNode(p.value)) {
        return fn(p.value, o, new Map(env), [`@${str(name)}`]);
      }
      // shorthand reference to a function defined in the program: forward to it
      if (p.value.type === 'Identifier') {
        const b = lookup(env, p.value);
        if (b.kind === 'name' && b.arity !== undefined) {
          // one forwarder per arity the function accepts, as its defaults allow
          const arities = [];
          for (let n = b.minArity ?? b.arity; n <= b.arity; n += 1) arities.push(n);
          return par(...arities.map((n) => {
            const ps = Array.from({ length: n }, () => fresh('a'));
            const r = fresh('ret');
            return contract(o, [`@${str(name)}`, ...ps.map((x) => `@${x}`), r],
              send(b.rho, [...ps, `*${r}`]));
          }));
        }
      }
      throw unsupported(p, `data property ${name} on an object with methods`);
    }));
  }

  // ---------------------------------------------------------------- functions

  /**
   * Names assigned anywhere under `node` (nested functions included).
   * @param {any} node @returns {Set<string>}
   */
  function assignedNames(node) {
    const out = new Set();
    /** @param {any} x */
    const walk = (x) => {
      if (!x || typeof x !== 'object') return;
      if (Array.isArray(x)) {
        x.forEach(walk);
        return;
      }
      if (x.type === 'AssignmentExpression' && x.left.type === 'Identifier') out.add(x.left.name);
      if (x.type === 'UpdateExpression' && x.argument.type === 'Identifier') out.add(x.argument.name);
      for (const key of Object.keys(x)) {
        if (key !== 'loc') walk(x[key]);
      }
    };
    walk(node);
    return out;
  }

  /**
   * Contract for a function, or for a method with `prefix` patterns before the parameters.
   *
   * @param {Node} f
   * @param {string} name the contract's channel
   * @param {Env} env
   * @param {string[]} [prefix]
   * @returns {Proc}
   */
  function fn(f, name, env, prefix = []) {
    const firstDefault = f.params.findIndex((/** @type {Node} */ p) => p.type === 'AssignmentPattern');
    if (firstDefault >= 0) return withDefaults(f, firstDefault, name, env, prefix);
    const assigned = assignedNames(f.body);
    const explicitRet = f.params.some((/** @type {Node} */ p) => p.type === 'Identifier' && p.name === '__return');
    const ret = explicitRet ? '__return' : fresh('ret');
    /** @type {string[]} */
    const params = [];
    /** @type {Array<(body: Proc) => Proc>} */
    const wraps = [];
    /** @type {Array<[Node, string]>} destructuring parameters, and the name each arrives as */
    const patterns = [];
    for (const p of f.params) {
      if (p.type === 'ArrayPattern' || p.type === 'ObjectPattern') {
        const x = fresh('arg');
        params.push(`@${x}`);
        patterns.push([p, x]);
        continue;
      }
      if (p.type !== 'Identifier') throw unsupported(p, `parameter ${p.type}`);
      if (p.name === '__return') {
        // js2rho convention: an explicit return channel parameter
        params.push('__return');
        env.set('__return', { kind: 'name', rho: '__return' });
        continue;
      }
      const x = sanitize(p.name);
      if (assigned.has(p.name)) {
        const cell = fresh(`${x}Cell`);
        const x0 = fresh(x);
        params.push(`@${x0}`);
        env.set(p.name, { kind: 'cell', rho: cell });
        wraps.push((body) => new_([cell], par(send(cell, [x0]), body)));
      } else {
        params.push(`@${x}`);
        env.set(p.name, { kind: 'proc', rho: x });
      }
    }
    if (!explicitRet) params.push(ret);
    /** @type {Ctx} */
    const ctx = { ret };
    const compileBody = () =>
      f.body.type === 'BlockStatement'
        ? block(f.body.body, env, ctx, () => send(ret, ['Nil']))
        : expr(f.body, env, (v) => send(ret, [v]));
    // bind destructuring parameters by pattern, inside the handler so a mismatch throws
    const body = withHandler((e) => send(ret, [thrown(e)]), () =>
      patterns.reduceRight(
        (/** @type {() => Proc} */ k, [pat, x]) => () => bindPattern(pat, x, env, k),
        compileBody,
      )());
    return contract(name, [...prefix, ...params], wraps.reduceRight((b, w) => w(b), body));
  }

  /**
   * A function with default parameters: one contract taking every parameter, and one more for
   * each number of arguments from the first default on, which fills in the defaults left out
   * and forwards. Contracts on one name match by arity, so a caller needn't know which it gets.
   * Unlike JS, an argument passed as `undefined` doesn't take the default.
   *
   * @param {Node} f @param {number} firstDefault @param {string} name @param {Env} env
   * @param {string[]} prefix
   * @returns {Proc}
   */
  function withDefaults(f, firstDefault, name, env, prefix) {
    const params = f.params.map((/** @type {Node} */ p) => (p.type === 'AssignmentPattern' ? p.left : p));
    if (f.params.slice(firstDefault).some((/** @type {Node} */ p) => p.type !== 'AssignmentPattern')) {
      throw unsupported(f, 'a parameter without a default after one with');
    }
    const full = fn({ ...f, params }, name, new Map(env), prefix);
    const prefixValues = prefix.map((p) => p.replace(/^@/, ''));
    const partial = [];
    for (let n = firstDefault; n < params.length; n += 1) {
      const xs = params.slice(0, n).map(() => fresh('arg'));
      const r = fresh('ret');
      const denv = new Map(env);
      params.slice(0, n).forEach((/** @type {Node} */ p, /** @type {number} */ i) => {
        if (p.type === 'Identifier') denv.set(p.name, { kind: 'proc', rho: xs[i] });
      });
      // each default sees the parameters before it, as in JS
      const rest = f.params.slice(n);
      /** @param {number} i @param {string[]} vs @returns {Proc} */
      const fill = (i, vs) => {
        if (i === rest.length) return send(name, [...prefixValues, ...xs, ...vs, `*${r}`]);
        return expr(rest[i].right, denv, (v) => {
          const x = fresh('dflt');
          return match(paren(v), [{ pat: x, body: (() => {
            if (rest[i].left.type === 'Identifier') denv.set(rest[i].left.name, { kind: 'proc', rho: x });
            return fill(i + 1, [...vs, x]);
          })() }]);
        });
      };
      const body = withHandler((e) => send(r, [thrown(e)]), () => fill(0, []));
      partial.push(contract(name, [...prefix, ...xs.map((x) => `@${x}`), r], body));
    }
    return par(full, ...partial);
  }

  // ---------------------------------------------------------------- statements

  /**
   * @typedef {{ ret: string | null, loop?: { next: string, done: string } }} Ctx
   *   `loop`, inside a for…of body: `next` is what `continue` does, `done` what `break` does
   * @typedef {() => Proc} Next what runs after a statement that falls through
   */

  /**
   * Bind the value `v` to the JS pattern `pat`.
   * @param {Node} pat @param {string} v @param {Env} env @param {() => Proc} body
   * @returns {Proc}
   */
  function bindPattern(pat, v, env, body) {
    switch (pat.type) {
      case 'Identifier': {
        if (v.startsWith('*') && VAR.test(v.slice(1))) {
          env.set(pat.name, { kind: 'name', rho: v.slice(1) });
          return body();
        }
        if (VAR.test(v) && !['Nil', 'true', 'false'].includes(v)) {
          env.set(pat.name, { kind: 'proc', rho: v });
          return body();
        }
        const x = sanitize(pat.name);
        env.set(pat.name, { kind: 'proc', rho: x });
        return match(paren(v), [{ pat: x, body: body() }]);
      }
      case 'ArrayPattern': {
        // [a, b, ...rest] is the Rholang list pattern [a, b ...rest]
        const els = pat.elements;
        const last = els[els.length - 1];
        const restEl = last && last.type === 'RestElement' ? last : null;
        const fixed = restEl ? els.slice(0, -1) : els;
        const xs = fixed.map(() => fresh('e'));
        const r = fresh('rest');
        const bindRest = restEl ? () => bindPattern(restEl.argument, r, env, body) : body;
        const inner = fixed.reduceRight(
          (/** @type {() => Proc} */ rest, /** @type {Node} */ el, /** @type {number} */ i) =>
            el ? () => bindPattern(el, xs[i], env, rest) : rest,
          bindRest,
        );
        // as in JS, elements past the pattern's are ignored; unlike JS, a list too short to fill
        // it throws rather than binding undefined
        const listPat = `[${xs.join(', ')} ...${restEl ? r : '_'}]`;
        return match(paren(v), [
          { pat: listPat, body: inner() },
          // JS throws when a value doesn't fit the pattern; a match with no case would just stop
          { pat: '_', body: raise('destructuring', `{"name": "TypeError", "message": "not a list of at least ${fixed.length} elements"}`) },
        ]);
      }
      case 'ObjectPattern': {
        const props = pat.properties;
        // { _0: a, _1: b } is a tuple pattern (js2rho convention)
        const isTuple = props.length > 0 && props.every(
          (/** @type {Node} */ p, /** @type {number} */ i) => p.key && p.key.name === `_${i}`);
        if (isTuple) {
          const xs = props.map(() => fresh('e'));
          const inner = props.reduceRight(
            (/** @type {() => Proc} */ rest, /** @type {Node} */ p, /** @type {number} */ i) =>
              () => bindPattern(p.value, xs[i], env, rest),
            body,
          );
          return match(paren(v), [{ pat: xs.length === 1 ? `(${xs[0]},)` : `(${xs.join(', ')})`, body: inner() }]);
        }
        // one match binds every property: { a, b } is match (v.get("a"), v.get("b")) { (a, b) => … }
        const gets = props.map((/** @type {Node} */ p) => {
          if (p.type !== 'Property' || p.computed) throw unsupported(p, 'rest or computed pattern');
          const key = p.key.type === 'Identifier' ? p.key.name : String(p.key.value);
          return `${v}.get(${str(key)})`;
        });
        if (gets.length === 0) return body();
        const xs = props.map((/** @type {Node} */ p) =>
          (p.value.type === 'Identifier' ? fresh(sanitize(p.value.name)) : fresh('e')));
        const inner = props.reduceRight(
          (/** @type {() => Proc} */ rest, /** @type {Node} */ p, /** @type {number} */ i) =>
            () => bindPattern(p.value, xs[i], env, rest),
          body,
        );
        return gets.length === 1
          ? match(paren(gets[0]), [{ pat: xs[0], body: inner() }])
          : match(`(${gets.join(', ')})`, [{ pat: `(${xs.join(', ')})`, body: inner() }]);
      }
      default:
        throw unsupported(pat, `pattern ${pat.type}`);
    }
  }

  /**
   * Names a block declares up front: function declarations and consts bound to functions or
   * objects. They are all unforgeable names, so they can refer to each other in any order.
   * @param {Node[]} stmts @param {Env} env
   */
  function hoist(stmts, env) {
    /** @type {string[]} */
    const names = [];
    /** @param {string} jsName @param {Node[]} [params] */
    const declare = (jsName, params) => {
      const x = sanitize(jsName);
      if (params === undefined) {
        env.set(jsName, { kind: 'name', rho: x });
      } else {
        const firstDefault = params.findIndex((p) => p.type === 'AssignmentPattern');
        const minArity = firstDefault < 0 ? params.length : firstDefault;
        env.set(jsName, { kind: 'name', rho: x, arity: params.length, minArity });
      }
      names.push(x);
    };
    for (const s of stmts) {
      if (s.type === 'FunctionDeclaration' && s.id) declare(s.id.name, s.params);
      if (s.type === 'VariableDeclaration' && s.kind === 'const') {
        for (const d of s.declarations) {
          if (d.id.type !== 'Identifier') continue;
          if (isFunctionNode(d.init)) declare(d.id.name, d.init.params);
          else if (methodSuite(d.init, env)) declare(d.id.name);
        }
      }
    }
    return names;
  }

  /**
   * @param {Node[]} stmts
   * @param {Env} outer
   * @param {Ctx} ctx
   * @param {Next} next
   * @returns {Proc}
   */
  function block(stmts, outer, ctx, next) {
    const env = new Map(outer);
    const names = hoist(stmts, env);
    const assigned = assignedNames(stmts);
    return new_(names, seq(stmts, 0, env, ctx, next, assigned));
  }

  /**
   * @param {Node[]} stmts @param {number} i @param {Env} env @param {Ctx} ctx @param {Next} next
   * @param {Set<string>} assigned
   * @returns {Proc}
   */
  function seq(stmts, i, env, ctx, next, assigned) {
    if (i === stmts.length) return next();
    return stmt(stmts[i], env, ctx, () => seq(stmts, i + 1, env, ctx, next, assigned), assigned);
  }

  /**
   * @param {Node} s @param {Env} env @param {Ctx} ctx @param {Next} next @param {Set<string>} assigned
   * @returns {Proc}
   */
  function stmt(s, env, ctx, next, assigned) {
    switch (s.type) {
      case 'EmptyStatement':
        return next();
      case 'FunctionDeclaration': {
        const b = /** @type {{ rho: string }} */ (env.get(s.id.name));
        return par(fn(s, b.rho, new Map(env)), next());
      }
      case 'VariableDeclaration':
        return declarations(s, env, next, assigned);
      case 'ExpressionStatement':
        return exprStmt(s.expression, env, next);
      case 'ReturnStatement': {
        const ret = ctx.ret;
        if (!ret) throw unsupported(s, 'return outside a function');
        if (!s.argument) return send(ret, ['Nil']);
        return expr(s.argument, env, (v) => send(ret, [v]));
      }
      case 'BlockStatement':
        return block(s.body, env, ctx, next);
      case 'IfStatement': {
        // A branch that always leaves (return, throw, …) never reaches what follows, so when at
        // most one branch falls through, that one runs what follows itself: no join channel,
        // and two fewer levels of nesting, which rholo's parser limits.
        const consLeaves = leaves(s.consequent, ctx);
        const altLeaves = !!s.alternate && leaves(s.alternate, ctx);
        if (consLeaves || altLeaves) {
          return choose(
            s.test,
            env,
            () => stmt(s.consequent, new Map(env), ctx, consLeaves ? () => Nil : next, assigned),
            () => (s.alternate ? stmt(s.alternate, new Map(env), ctx, altLeaves ? () => Nil : next, assigned) : next()),
          );
        }
        return branch(next, (n) =>
          choose(
            s.test,
            env,
            () => stmt(s.consequent, new Map(env), ctx, n, assigned),
            () => (s.alternate ? stmt(s.alternate, new Map(env), ctx, n, assigned) : n()),
          ));
      }
      case 'SwitchStatement':
        return expr(s.discriminant, env, (d) =>
          branch(next, (n) => {
            const cases = s.cases.map((/** @type {Node} */ c) => ({
              pat: c.test ? casePattern(c.test) : '_',
              body: block(c.consequent.filter((/** @type {Node} */ x) => x.type !== 'BreakStatement'), env, ctx, n),
            }));
            if (!s.cases.some((/** @type {Node} */ c) => !c.test)) cases.push({ pat: '_', body: n() });
            return match(`(${d})`, cases);
          }));
      case 'ThrowStatement':
        return expr(s.argument, env, (v) => raise('throw', v));
      case 'ForOfStatement':
        return forOf(s, env, ctx, next, assigned);
      case 'ContinueStatement':
        if (!ctx.loop || s.label) throw unsupported(s, 'continue outside a for…of');
        return raw(ctx.loop.next);
      case 'BreakStatement':
        if (!ctx.loop || s.label) throw unsupported(s, 'break outside a for…of or switch');
        return send(ctx.loop.done, ['Nil']);
      case 'TryStatement': {
        if (s.finalizer) throw unsupported(s.finalizer, 'finally');
        const handlerParam = s.handler.param;
        if (handlerParam && handlerParam.type !== 'Identifier') throw unsupported(handlerParam, 'catch pattern');
        return branch(next, (n) => {
          const caught = fresh('caught');
          const ev = fresh('err');
          const body = withHandler((e) => send(caught, [e]), () => block(s.block.body, env, ctx, n));
          const cenv = new Map(env);
          if (handlerParam) cenv.set(handlerParam.name, { kind: 'proc', rho: ev });
          const onCatch = block(s.handler.body.body, cenv, ctx, n);
          return new_([caught], par(body, for_([{ pats: [`@${ev}`], chan: caught }], onCatch)));
        });
      }
      default:
        throw unsupported(s, s.type);
    }
  }

  /** @param {Node} t */
  function casePattern(t) {
    if (t.type === 'Literal') return literal(t);
    throw unsupported(t, 'non-literal case');
  }

  /**
   * Run `body` with a continuation. If real work follows, both branches go through a join
   * channel so that work is written once.
   * @param {Next} next @param {(n: Next) => Proc} body
   */
  function branch(next, body) {
    const after = next();
    if (after.t === 'nil') return body(() => Nil);
    if (after.t === 'send' && after.args.every((a) => /^[\w"*]+$/.test(a))) return body(() => after);
    const j = fresh('j');
    return new_([j], par(body(() => send(j, ['Nil'])), for_([{ pats: ['_'], chan: j }], after)));
  }

  /**
   * Choose between `yes` and `no` by JS truthiness of `test`. Rholang's `if` takes only a Bool
   * and stops on anything else, so a test that isn't surely boolean is a `match` on JS's falsy
   * values instead; `!e` of such an `e` swaps the branches.
   *
   * @param {Node} test @param {Env} env @param {() => Proc} yes @param {() => Proc} no
   * @returns {Proc}
   */
  function choose(test, env, yes, no) {
    if (isBoolean(test, env)) return expr(test, env, (c) => if_(c, yes(), no()));
    if (test.type === 'UnaryExpression' && test.operator === '!') return choose(test.argument, env, no, yes);
    return expr(test, env, (c) =>
      match(paren(c), [{ pat: 'false \\/ Nil \\/ 0 \\/ ""', body: no() }, { pat: '_', body: yes() }]));
  }

  /**
   * Can `n` be evaluated without effects or waiting: literals, variables, and operators on them?
   *
   * @param {Node} n
   * @returns {boolean}
   */
  function isPure(n) {
    switch (n.type) {
      case 'Literal':
      case 'Identifier':
        return true;
      case 'UnaryExpression':
        return isPure(n.argument);
      case 'BinaryExpression':
      case 'LogicalExpression':
        return isPure(n.left) && isPure(n.right);
      default:
        return false;
    }
  }

  /**
   * Is `n` surely a boolean: a comparison, a negation or conjunction of booleans, or a call
   * on a pass-style or set check by name?
   *
   * @param {Node} n @param {Env} env
   * @returns {boolean}
   */
  function isBoolean(n, env) {
    switch (n.type) {
      case 'Literal':
        return typeof n.value === 'boolean';
      case 'BinaryExpression':
        return ['===', '!==', '==', '!=', '<', '<=', '>', '>='].includes(n.operator);
      case 'UnaryExpression':
        return n.operator === '!' && isBoolean(n.argument, env);
      case 'LogicalExpression':
        return isBoolean(n.left, env) && isBoolean(n.right, env);
      default:
        return false;
    }
  }

  /**
   * Does `s` always leave, by return, throw, or (in a loop) continue or break, so that nothing
   * after it runs?
   *
   * @param {Node} s @param {Ctx} ctx
   * @returns {boolean}
   */
  function leaves(s, ctx) {
    switch (s.type) {
      case 'ReturnStatement':
      case 'ThrowStatement':
        return true;
      case 'ContinueStatement':
      case 'BreakStatement':
        return !!ctx.loop;
      case 'BlockStatement':
        return s.body.length > 0 && leaves(s.body[s.body.length - 1], ctx);
      case 'IfStatement':
        return !!s.alternate && leaves(s.consequent, ctx) && leaves(s.alternate, ctx);
      default:
        return false;
    }
  }

  /**
   * `for (const x of xs) body` as a recursive contract over the list: `[]` ends the loop, and
   * `[x ...rest]` runs the body, whose end, or a `continue`, sends `rest` around again. A
   * `break` ends the loop; a `return` answers the function and leaves the loop waiting forever.
   *
   * @param {Node} s @param {Env} env @param {Ctx} ctx @param {Next} next @param {Set<string>} assigned
   * @returns {Proc}
   */
  function forOf(s, env, ctx, next, assigned) {
    if (s.await) throw unsupported(s, 'for await');
    const decl = s.left;
    if (decl.type !== 'VariableDeclaration' || decl.declarations.length !== 1) {
      throw unsupported(s.left, 'for…of over anything but a fresh const or let');
    }
    const pat = decl.declarations[0].id;
    const loop = fresh('loop');
    const done = fresh('done');
    const elt = fresh('elt');
    const rest = fresh('rest');
    const list = fresh('list');
    const again = `${loop}!(${rest})`;
    /** @type {Ctx} */
    const inner = { ret: ctx.ret, loop: { next: again, done } };
    const bodyEnv = new Map(env);
    const body = bindPattern(pat, elt, bodyEnv, () =>
      stmt(s.body, bodyEnv, inner, () => raw(again), assigned));
    return expr(s.right, env, (xs) =>
      new_([loop, done], par(
        contract(loop, [`@${list}`], match(list, [
          { pat: '[]', body: send(done, ['Nil']) },
          { pat: `[${elt} ...${rest}]`, body },
          { pat: '_', body: raise('for…of', `{"name": "TypeError", "message": "for…of over something not a list"}`) },
        ])),
        send(loop, [xs]),
        for_([{ pats: ['_'], chan: done }], next()),
      )));
  }

  /**
   * @param {Node} s @param {Env} env @param {Next} next @param {Set<string>} assigned
   * @returns {Proc}
   */
  function declarations(s, env, next, assigned) {
    /** @param {number} i @returns {Proc} */
    const go = (i) => {
      if (i === s.declarations.length) return next();
      const d = s.declarations[i];
      const rest = () => go(i + 1);
      const { id, init } = d;

      // const { freeze: harden } = Object;
      if (id.type === 'ObjectPattern' && init && init.type === 'Identifier' && isBuiltin(env, init.name, 'Object')) {
        for (const p of id.properties) {
          if (p.key.name !== 'freeze') throw unsupported(p, `Object.${p.key.name}`);
          env.set(p.value.name, { kind: 'builtin', name: 'harden' });
        }
        return rest();
      }

      if (id.type === 'Identifier') {
        const hoisted = env.get(id.name);
        if (s.kind === 'const' && hoisted && hoisted.kind === 'name') {
          if (isFunctionNode(init)) return par(fn(init, hoisted.rho, new Map(env)), rest());
          const suite = methodSuite(init, env);
          if (suite === 'unf') return rest(); // `new x` is the whole definition
          if (suite) return par(object(suite, hoisted.rho, env), rest());
        }
        if (init && init.type === 'NewExpression' &&
          (init.callee.name === 'Map' || init.callee.name === 'WeakMap') && init.arguments.length === 0) {
          const cell = fresh(`${sanitize(id.name)}Store`);
          env.set(id.name, { kind: 'store', rho: cell });
          return new_([cell], par(send(cell, ['{}']), rest()));
        }
        if (s.kind !== 'const' && assigned.has(id.name)) {
          const cell = fresh(`${sanitize(id.name)}Cell`);
          const store = (/** @type {string} */ v) => {
            env.set(id.name, { kind: 'cell', rho: cell });
            return new_([cell], par(send(cell, [v]), rest()));
          };
          return init ? expr(init, env, store) : store('Nil');
        }
      }
      if (!init) {
        if (id.type !== 'Identifier') throw unsupported(d, 'pattern without initializer');
        env.set(id.name, { kind: 'proc', rho: 'Nil' });
        return rest();
      }
      if (init.type === 'NewExpression') throw unsupported(init, `new ${init.callee.name || ''}`);
      return expr(init, env, (v) => bindPattern(id, v, env, rest));
    };
    return go(0);
  }

  /**
   * An expression evaluated for its effect.
   * @param {Node} e @param {Env} env @param {Next} next
   */
  function exprStmt(e, env, next) {
    if (e.type === 'AssignmentExpression' || e.type === 'UpdateExpression') {
      const target = e.type === 'AssignmentExpression' ? e.left : e.argument;
      if (target.type !== 'Identifier') throw unsupported(target, 'assignment to a property');
      const b = lookup(env, target);
      if (b.kind !== 'cell') throw unsupported(target, `assignment to ${target.name}`);
      const cell = b.rho;
      const old = fresh(sanitize(target.name));
      if (e.type === 'UpdateExpression') {
        const op = e.operator === '++' ? '+' : '-';
        return for_([{ pats: [`@${old}`], chan: cell }], par(send(cell, [`(${old} ${op} 1)`]), next()));
      }
      if (isSync(e.right, env)) {
        // one cell, consumed and restored: no other writer can interleave
        const inner = new Map(env);
        inner.set(target.name, { kind: 'proc', rho: old });
        held.push([cell, old]);
        const body = expr(e.right, inner, (v) => {
          held.pop();
          const nv = e.operator === '=' ? v
            : `(${old} ${binop({ operator: e.operator.slice(0, -1), left: e.left, right: e.right })} ${v})`;
          const after = par(send(cell, [nv]), next());
          held.push([cell, old]);
          return after;
        });
        held.pop();
        return for_([{ pats: [`@${old}`], chan: cell }], body);
      }
      return expr(e.right, env, (v) => {
        if (e.operator === '=') {
          return for_([{ pats: ['_'], chan: cell }], par(send(cell, [v]), next()));
        }
        const op = binop({ operator: e.operator.slice(0, -1), left: e.left, right: e.right });
        return for_([{ pats: [`@${old}`], chan: cell }], par(send(cell, [`(${old} ${op} ${v})`]), next()));
      });
    }
    // E(x)(args) or E(x).m(args) without await: send, and go on without waiting.
    if (e.type === 'CallExpression') {
      const target = e.callee.type === 'MemberExpression' ? e.callee.object : e.callee;
      if (isE(target, env)) {
        const method = e.callee.type === 'MemberExpression' ? [str(e.callee.property.name)] : [];
        return expr(target.arguments[0], env, (x) =>
          exprs(e.arguments, env, (vs) => par(send(asChan(x), [...method, ...vs]), next())));
      }
    }
    return expr(e, env, () => next());
  }

  /**
   * Does evaluating `n` finish without waiting on another process (no calls except builtins)?
   * @param {Node} n @param {Env} env
   */
  function isSync(n, env) {
    let sync = true;
    /** @param {any} x */
    const walk = (x) => {
      if (!sync || !x || typeof x !== 'object') return;
      if (Array.isArray(x)) {
        x.forEach(walk);
        return;
      }
      if (x.type === 'AwaitExpression' || isFunctionNode(x)) sync = false;
      if (x.type === 'CallExpression') {
        const c = x.callee;
        const builtin = c.type === 'Identifier' && env.get(c.name)?.kind === 'builtin';
        const dataMethod = c.type === 'MemberExpression' && !c.computed && isDataMethod(c.property.name, x.arguments.length) &&
          !(c.object.type === 'Identifier' && env.get(c.object.name)?.kind === 'name');
        if (!builtin && !dataMethod) sync = false;
      }
      for (const key of Object.keys(x)) if (key !== 'loc') walk(x[key]);
    };
    walk(n);
    return sync;
  }

  // ---------------------------------------------------------------- module

  /**
   * Compile one module. Without `link`, relative imports and named exports are refused.
   *
   * @param {Node} prog
   * @param {Link} [link]
   * @returns {{ imports: Decl[], proc: Proc }} the system names it imports, and its process
   */
  function module(prog, link) {
    /** @type {Env} */
    const env = new Map([
      ['console', { kind: 'builtin', name: 'console' }],
      ['Object', { kind: 'builtin', name: 'Object' }],
      ['harden', { kind: 'builtin', name: 'harden' }],
      ...ERRORS.map((e) => /** @type {[string, Binding]} */ ([e, { kind: 'builtin', name: e }])),
      [EXPORT, { kind: 'builtin', name: EXPORT }],
    ]);
    /** @type {[string, string][]} local name, and export channel, of each import from another module */
    const linked = [];
    /** @type {Decl[]} */
    const imports = [];
    /** @type {Node[]} */
    const body = [];
    for (const s of prog.body) {
      if (s.type !== 'ImportDeclaration') {
        body.push(s);
        continue;
      }
      const spec = s.source.value;
      if (isRelative(spec)) {
        if (!link) throw unsupported(s, `import from ${spec}: link the program with compileProgram`);
        for (const sp of s.specifiers) {
          if (sp.type !== 'ImportSpecifier') throw unsupported(sp, `import from ${spec}: use named imports`);
          const x = sanitize(sp.local.name);
          linked.push([x, link.importChan(spec, sp.imported.name, sp)]);
          env.set(sp.local.name, { kind: 'proc', rho: x });
        }
        continue;
      }
      if (spec.startsWith('rho:')) {
        if (s.specifiers.length !== 1 || s.specifiers[0].type !== 'ImportDefaultSpecifier') {
          throw unsupported(s, `import from ${spec}: use a default import`);
        }
        const x = sanitize(s.specifiers[0].local.name);
        imports.push([x, spec]);
        env.set(s.specifiers[0].local.name, { kind: 'name', rho: x });
        continue;
      }
      const known = builtinModules[/** @type {keyof typeof builtinModules} */ (spec)];
      if (!known) throw unsupported(s, `import from ${spec}`);
      for (const sp of s.specifiers) {
        const name = sp.type === 'ImportSpecifier' ? sp.imported.name : sp.local.name;
        if (!known.includes(name)) throw unsupported(sp, `${name} from ${spec}`);
        env.set(sp.local.name, { kind: 'builtin', name });
      }
    }

    // export default function main() { ... }: its body is the program; what it returns goes
    // to deployId, so a deploy (or explore-deploy) reports it.
    // export const x = …: the declaration, then a send of x on its export channel
    const stmts = body.flatMap((s) => {
      if (s.type !== 'ExportNamedDeclaration') return [s];
      if (!link) throw unsupported(s, 'named export: link the program with compileProgram');
      if (s.source) throw unsupported(s, 'export … from');
      /** @type {[string, string][]} local and exported names */
      const pairs = s.declaration
        ? declaredNames(s.declaration).map((n) => /** @type {[string, string]} */ ([n, n]))
        : s.specifiers.map((/** @type {Node} */ sp) => [sp.local.name, sp.exported.name]);
      return [...(s.declaration ? [s.declaration] : []), ...pairs.map(([local, exported]) => ({
        type: 'ExpressionStatement',
        loc: s.loc,
        expression: {
          type: 'CallExpression',
          loc: s.loc,
          callee: { type: 'Identifier', name: EXPORT, loc: s.loc },
          arguments: [
            { type: 'Literal', value: link.exportChan(exported), loc: s.loc },
            { type: 'Identifier', name: local, loc: s.loc },
          ],
        },
      }))];
    });
    body.splice(0, body.length, ...stmts);

    /** @type {Ctx} */
    const ctx = { ret: null };
    const i = body.findIndex((s) => s.type === 'ExportDefaultDeclaration');
    if (i >= 0 && link && !link.isEntry) throw unsupported(body[i], 'export default outside the entry module');
    if (i >= 0) {
      const main = body[i].declaration;
      if (main.type !== 'FunctionDeclaration' || main.params.length > 0) {
        throw unsupported(main, 'export default other than a function with no parameters');
      }
      body.splice(i, 1, ...main.body.body);
      ctx.ret = 'deployId';
    }
    // one process at the top catches whatever no try caught: it reports on stderr and, for a
    // main function, answers the deploy with {"js2rho:throw": e}, data for whoever reads the result
    const top = (/** @type {string} */ e) =>
      par(send(useSys('stderr', 'rho:io:stderr'), [`["uncaught", ${e}]`]),
        ctx.ret ? send(ctx.ret, [`{"js2rho:throw": ${e}}`]) : Nil);
    const proc = withHandler(top, () => block(body, env, ctx, () => Nil));
    if (ctx.ret && JSON.stringify(proc).includes('"chan":"deployId"')) {
      useSys('deployId', 'rho:rchain:deployId');
    }
    // ask every export channel for its value at once, then run the module body
    const asks = linked.map(([x, chan]) => ({ x, chan, r: fresh('import') }));
    const withImports = asks.length === 0 ? proc : new_(
      asks.map((a) => a.r),
      par(...asks.map((a) => send(a.chan, [`*${a.r}`])),
        for_(asks.map((a) => ({ pats: [`@${a.x}`], chan: a.r })), proc, true)),
    );
    return { imports, proc: withImports };
  }

  /** @returns {Decl[]} the system names used so far, with their URIs */
  const systemNames = () =>
    [...sys.entries()].map(([name, uri]) => /** @type {Decl} */ ([name, uri]));

  /** @param {string} name */
  const isFresh = (name) => made.has(name);

  return { module, systemNames, isFresh };
}
