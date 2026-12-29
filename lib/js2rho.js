// @ts-check
// js2rho: translate a subset of JavaScript (Jessie-style object-capability code) to Rholang.
//
// The translation is continuation-passing, in the style of section 3 of "Policies as Types"
// (Meredith, Stay, Drossopoulou, https://arxiv.org/abs/1307.7766):
//
// - Every JS variable is a Rholang process variable (bound with `@x`), except objects and
//   functions defined in the program, which are unforgeable names created with `new`.
// - A program is a vat, with one event loop: whoever holds the message on `js2rho_turn` runs, and
//   everyone else waits. See lib/vat.js.
// - A function is a contract that takes its arguments and a return channel and runs in its
//   caller's turn. It listens on a channel only this vat can make, `@{[*js2rho_vat, *f]}`:
//   `new r in { @{[*js2rho_vat, *f]}!(1, 2, *r) | for (@v <- r) { ...rest... } }`.
// - An object with methods is a name with one contract per method, dispatched on the method
//   name, for calls in the vat, and one more per method on the name itself, for messages: those
//   take a turn first.
// - `let` variables that are reassigned live in a cell: a channel holding one value, read with
//   a peek and written by consuming and restoring it.
// - An exo's state is one cell holding a map of its fields. A method takes the map out when it
//   first touches `this.state` and puts it back before it calls anything.
//
// See docs/subset.md for what is supported and how each construct translates.

import { parse as acornParse } from 'acorn';
import { ARRAYS, ARRAY_METHODS, ARRAYS_RHO } from './arrays.js';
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
import { VAT, TURN, NEXT, SETTLE, PROMISE, ANSWER, REMOTE, OURS, OWN, THROW, local, promise, thrown, thrownPattern, remoteThrow, vatRuntime, ownRuntime } from './vat.js';
import { ours, shape } from './ours.js';
import { zoneRuntime, ZONE, STORE_METHODS } from './zone.js';
import { upgradeRuntime, INSTANCE, ROOT_ZONE, COMMIT, ROLLBACK, INCARNATION, CLASSES, ROOT, CURRENT, PUBLISH, EXO } from './upgrade.js';
import { makeGuards } from './guards.js';
import { outline } from './outline.js';

/**
 * @typedef {import('./rho.js').Proc} Proc
 * @typedef {import('./rho.js').Decl} Decl
 * @typedef {any} Node an ESTree node
 *
 * @typedef {{ kind: 'name', rho: string, foreign?: boolean, arity?: number, min?: number, maker?: 'class' | 'kit' }
 *   | { kind: 'proc', rho: string, object?: boolean, outside?: boolean, data?: boolean }
 *   | { kind: 'bundled', rho: string }
 *   | { kind: 'this', inst: Inst, self?: string, facets?: Record<string, string> }
 *   | { kind: 'state', inst: Inst }
 *   | { kind: 'facets', facets: Record<string, string> }
 *   | { kind: 'guard', node: Node, env: Env }
 *   | { kind: 'cell', rho: string, object?: boolean, outside?: boolean }
 *   | { kind: 'store', rho: string }
 *   | { kind: 'builtin', name: string }
 * } Binding
 * @typedef {Map<string, Binding>} Env
 * @typedef {(v: string) => Proc} K
 * @typedef {{ file: string, prog: Node, rho?: string, uri?: string }} Module `rho` is its Rholang, if it is a primitive;
 *   `uri` is that of the library it is deployed in, if it is
 *
 * A module compiled apart from the programs that use it. `text` is a contract named `maker` that
 * sets the module up in the vat that calls it. It takes the names in `runtime`, then a value for
 * each of `imports` (an export of another module), and a channel for the answer: a throw or Nil,
 * and the exports. `digest` identifies that code.
 * @typedef {{ binding: Binding, shapes?: Set<string> }} Export
 * @typedef {{ file: string, exports: Map<string, Export>, runtime: string[], imports: Array<[string, string]>, text: string, digest: string }} Unit
 *
 * An exo's state: the cell it lives in, its field names if they are known, and the fields known
 * to hold objects rather than data, or values from outside the vat.
 * @typedef {{ cell: string, fields: Set<string> | null, objects: Set<string>, outside: Set<string> }} Inst
 *
 * The state a process has in hand: `v` is the map; `owned` when it was taken out of the cell
 * (and so must go back) rather than peeked at.
 * @typedef {{ inst: Inst, v: string, owned: boolean }} Held
 *
 * How the code being compiled gives up the turn: it sends `answer` on `to` (a value). An async
 * function called in the vat has its caller's turn, so at its first await it hands that back with
 * its promise; after that, it gives the turn to whoever is next. `changes` if it awaits at all.
 * @typedef {{ to: string, answer: string, changes: boolean }} Giver
 *
 * @typedef {{ kind: 'class' | 'kit' | 'one', tag: Node, guard: Node, init?: Node, methods: Node, zone?: Node }} Exo
 */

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
  '@endo/exo': ['makeExo', 'defineExoClass', 'defineExoClassKit'],
  '@endo/patterns': ['M'],
  '@agoric/store': ['M'],
  '@agoric/zone': ['makeHeapZone'],
  '@agoric/zone/heap.js': ['makeHeapZone'],
};

/** Parameters like `({ Far, M, zone })`: these names stand for js2rho's own builtins. */
const POWERS = new Set(['Far', 'E', 'M', 'harden']);

const ERRORS = ['Error', 'TypeError', 'RangeError'];

/** Where a vat that can be upgraded leaves its names for the next version, and that finds them. */
const VAT_CHANNEL = 'js2rho_at';

/** The name a program declares at its top to mark tagged values; see jessie-lib/tagged.rho. */
const TAGGED = 'js2rhoTagged';

/** Methods that answer an object: a zone's, on whatever holds one. */
const OBJECT_METHODS = new Set(['mapStore', 'weakMapStore', 'readOnly', 'detached', 'subZone', 'makeOnce']);

/** @type {Record<string, [Exo['kind'], string]>} */
const EXO_FORMS = {
  exoClass: ['class', 'zone'],
  exoClassKit: ['kit', 'zone'],
  exo: ['one', 'zone'],
  defineExoClass: ['class', 'builtin'],
  defineExoClassKit: ['kit', 'builtin'],
  makeExo: ['one', 'builtin'],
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

/** Does a statement export `buildRootObject`? @param {Node} s */
const isRoot = (s) => s.type === 'ExportNamedDeclaration' && !!s.declaration && declaredNames(s.declaration).includes('buildRootObject');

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
 * @param {{ warn?: (message: string) => void }} [opts] `warn` hears of code that compiles, but may
 *   well throw when it runs
 * @returns {string} Rholang source
 */
export function compileModule(src, { warn } = {}) {
  return print(makeCompiler(warn).program([{ file: '', prog: parseModule(src) }]));
}

/** @param {string} src */
const parseModule = (src) =>
  named(acornParse(src, { ecmaVersion: 'latest', sourceType: 'module', locations: true }));

/**
 * `x['m'](…)` is `x.m(…)`. Brackets allow names that aren't JS identifiers, such as the Smalltalk
 * selector `at:put:`. @param {any} n @returns {any} n, changed in place
 */
function named(n) {
  if (!n || typeof n !== 'object') return n;
  if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && n.callee.computed &&
    n.callee.property.type === 'Literal' && typeof n.callee.property.value === 'string') {
    const { value, loc } = n.callee.property;
    n.callee.computed = false;
    n.callee.property = { type: 'Identifier', name: value, loc };
  }
  for (const key of Object.keys(n)) if (key !== 'loc') named(n[key]);
  return n;
}

/** @param {string} spec */
const isRelative = (spec) => spec.startsWith('./') || spec.startsWith('../');

/** What the names of library modules, such as `@rhovision-org/js2rho/ertp/issuerKit.js`, begin with. */
export const LIBRARY = '@rhovision-org/js2rho/';

/** Is `spec` a module to link, rather than one that js2rho implements itself? @param {string} spec */
const isLinked = (spec) => isRelative(spec) || spec.startsWith(LIBRARY);
/** @param {string} from the importing module @param {string} spec */
const resolve = (from, spec) => {
  const parts = isRelative(spec) ? from.split('/').slice(0, -1) : [];
  for (const p of spec.split('/')) {
    if (p === '..' && parts.length && parts[parts.length - 1] !== '..') parts.pop();
    else if (p !== '.' && p !== '') parts.push(p);
  }
  return parts.join('/');
};
/** Smalltalk is imported from a `.st` file, or a directory of them. @param {string} file */
const isSmalltalk = (file) => !/\.m?js$/.test(file);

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
 * Compile a program of several modules, linked into one Rholang process: one vat.
 *
 * Each module reachable from `entry` by relative imports (`./x.js`, `../y.js`) is compiled
 * once, however many modules import it, as ES modules are singletons. As in JS, a module runs
 * after those it imports, in the same turn. So the code of a module encloses that of the later
 * ones, and an import is the very binding of the module that exports it.
 *
 * A module with a Rholang version, found by `findPrimitive`, is linked as that Rholang instead
 * of compiled: such a primitive is written in JS for JS and in Rholang for Rholang. Its Rholang
 * defines a contract on each name the JS exports; its JS gives the export names and how many
 * arguments they take, and its own imports are not followed.
 *
 * @param {string} entry path of the entry module, which may `export default` a main function
 * @param {(path: string) => string} readModule source of the module at a path
 * `import { Stack } from './stack.st'`, or from a directory, imports Smalltalk classes. All the
 * Smalltalk of a program is one part of it that runs beside the vat, so `E` calls its objects.
 *
 * @param {object} [opts]
 * @param {(path: string) => string | undefined} [opts.findPrimitive] Rholang for the module at a
 *   path, if it is a primitive
 * @param {(paths: string[], names: string[]) => string} [opts.compileSmalltalk] a program that
 *   answers a list of the classes with these names
 * @param {(message: string) => void} [opts.warn] as for `compileModule`
 * @param {(path: string) => string | undefined} [opts.shared] the URI of the library that the module
 *   at a path is deployed in, if it is not to be part of the program; see `compileLibrary`
 * @param {(text: string) => string} [opts.digest] a hash; needed for `shared`
 * @param {VatOptions} [opts.vat] compile a vat whose code can be replaced, or new code for it
 * @returns {string} Rholang source
 */
export function compileProgram(entry, readModule, { findPrimitive = () => undefined, compileSmalltalk, warn, shared = () => undefined, digest, vat } = {}) {
  const { modules, smalltalk } = load([entry], readModule, (file) => (file === entry ? undefined : findPrimitive(file)));
  /** @type {Map<string, Unit>} */
  const units = new Map();
  for (const mod of modules.slice(0, -1)) {
    const uri = shared(mod.file);
    if (uri === undefined) continue;
    if (!digest) throw Error('shared modules need a digest function');
    units.set(mod.file, compileUnit(mod, units, digest, undefined, vat));
    mod.uri = uri;
  }
  if (!smalltalk.files.size) return print(makeCompiler(warn, vat).program(modules, true, undefined, units));
  if (vat) throw Error('a vat that can be upgraded cannot import Smalltalk');
  if (!compileSmalltalk) throw Error('cannot import Smalltalk here; use linkFile of lib/link.js');
  const names = [...smalltalk.names];
  return print(makeCompiler(warn, vat).program(modules, true, { names, rho: compileSmalltalk([...smalltalk.files], names) }, units));
}

/**
 * Compile modules, and those they import, for programs to share: a program to deploy once, which
 * registers their code and answers its URI. It runs none of it. A program compiled with `shared`
 * set to that URI for these modules sets each of them up in its own vat, instead of having the
 * code in it. So every program has its own instances of the modules, as if they were linked.
 *
 * @param {string[]} files
 * @param {(path: string) => string} readModule
 * @param {object} opts
 * @param {(path: string) => string | undefined} [opts.findPrimitive]
 * @param {(text: string) => string} opts.digest a hash; the code of each module is registered under its own
 * @param {(message: string) => void} [opts.warn]
 * @param {boolean} [opts.upgradable] is it for vats whose code can be replaced? They can use no other.
 * @returns {string} Rholang source
 */
export function compileLibrary(files, readModule, { findPrimitive = () => undefined, digest, warn, upgradable = false }) {
  const { modules, smalltalk } = load(files, readModule, findPrimitive);
  if (smalltalk.files.size) throw Error('a library to share cannot import Smalltalk');
  /** @type {Map<string, Unit>} */
  const units = new Map();
  for (const mod of modules) units.set(mod.file, compileUnit(mod, units, digest, warn, upgradable ? { digest } : undefined));
  const all = [...units.values()];
  const makers = all.map((_, i) => `module_${i + 1}`);
  const entries = all.map((u, i) => `${str(u.digest)}: bundle+{*${makers[i]}}`);
  return print(new_([['insertArbitrary', 'rho:registry:insertArbitrary'], ['deployId', 'rho:rchain:deployId'], ...makers],
    par(...all.map((u, i) => comment(u.file, raw(u.text.replace('contract maker(', `contract ${makers[i]}(`)))),
      send('insertArbitrary', [`{${entries.join(', ')}}`, '*deployId']))));
}

/**
 * The paths of these modules and of all they import. @param {string[]} files
 * @param {(path: string) => string} readModule @param {(path: string) => string | undefined} findPrimitive
 */
export const modulesOf = (files, readModule, findPrimitive) => load(files, readModule, findPrimitive).modules.map(({ file }) => file);

/** @param {Module} mod @param {Map<string, Unit>} units those it imports @param {(text: string) => string} digest @param {(message: string) => void} [warn] @param {VatOptions} [vat] */
const compileUnit = (mod, units, digest, warn, vat) => makeCompiler(warn, vat).unit(mod, units, digest);

/**
 * Read modules, and those they import.
 * @param {string[]} entries @param {(path: string) => string} readModule
 * @param {(path: string) => string | undefined} findPrimitive
 * @returns {{ modules: Module[], smalltalk: { files: Set<string>, names: Set<string> } }} the modules in the order they run
 */
function load(entries, readModule, findPrimitive) {
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {Module[]} */
  const modules = [];
  const smalltalk = { files: /** @type {Set<string>} */ (new Set()), names: /** @type {Set<string>} */ (new Set()) };
  /** @param {string} file @param {string[]} path the importers of `file`, entry first */
  const visit = (file, path) => {
    if (path.includes(file)) throw Error(`import cycle: ${[...path, file].join(' → ')}`);
    if (seen.has(file)) return;
    seen.add(file);
    const prog = parseModule(readModule(file));
    const rho = findPrimitive(file);
    if (rho === undefined) {
      for (const s of prog.body) {
        if (s.type !== 'ImportDeclaration' || !isLinked(s.source.value)) continue;
        const from = resolve(file, s.source.value);
        if (!isSmalltalk(from)) visit(from, [...path, file]);
        else {
          smalltalk.files.add(from);
          for (const sp of s.specifiers) if (sp.type === 'ImportSpecifier') smalltalk.names.add(sp.imported.name);
        }
      }
    }
    modules.push({ file, prog, rho });
  };
  for (const file of entries) visit(file, []);
  return { modules, smalltalk };
}

/**
 * Which language is `src` written in? Rholang needs no marker: `new x in {`, `x!(...)`,
 * `for (... <- ...)` and `contract` are not JavaScript, so a source that parses as a JS module
 * is JavaScript, unless it is trivially also Rholang (a bare literal or name), in which case
 * Rholang wins. Smalltalk is recognized by how its files begin: a Tonel class definition or a
 * fileout's `methodsFor:`. A `.js` / `.rho` / `.st` file name, when given, decides first.
 *
 * @param {string} src
 * @param {string} [fileName]
 * @returns {'js' | 'rholang' | 'smalltalk'}
 */
export function detectLanguage(src, fileName) {
  if (fileName) {
    if (/\.(rho|rholang)$/.test(fileName)) return 'rholang';
    if (/\.(js|mjs|jessie)$/.test(fileName)) return 'js';
    if (/\.st$/.test(fileName)) return 'smalltalk';
  }
  if (/^\s*("[^"]*"\s*)?(Class|Trait|Extension)\s*\{\s*#name\b/.test(src)) return 'smalltalk';
  if (/^!?[A-Z]\w*( class)? methodsFor: /m.test(src)) return 'smalltalk';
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
 * Compilers for the other source languages. Importing `js2rho/lib/smalltalk/index.js` adds
 * `smalltalk`; it is separate because its base library is read from files, which a browser can't.
 *
 * @type {Record<string, (src: string, opts: { fileName?: string }) => string>}
 */
export const compilers = { js: (src) => compileModule(src) };

/**
 * Rholang for a source in any of the languages: Rholang passes through unchanged; the others are
 * compiled, with a comment naming where they came from.
 *
 * @param {string} src
 * @param {{ fileName?: string }} [opts]
 * @returns {string}
 */
export function toRholang(src, { fileName } = {}) {
  const language = detectLanguage(src, fileName);
  if (language === 'rholang') return src;
  const compile = compilers[language];
  if (!compile) throw Error(`import js2rho/lib/${language}/index.js to compile ${fileName || `${language} source`}`);
  return `// generated by js2rho${fileName ? ` from ${fileName}` : ''}\n${compile(src, { fileName })}`;
}

/**
 * @typedef {{ name?: string, upgrade?: boolean, digest: (text: string) => string }} VatOptions a vat
 *   whose code can be replaced: its name, unless a library is compiled for such vats, and is this to
 *   replace the code of one that is deployed?
 */

/** @param {(message: string) => void} [warn] @param {VatOptions} [vat] */
export function makeCompiler(warn = () => {}, vat = undefined) {
  /** Can the vat's code be replaced? Then exos of a zone look up their class's code; see lib/upgrade.js. */
  const upgradable = !!vat;
  let counter = 0;
  /** the imported module being compiled; '' in the entry module */
  let currentFile = '';
  /** warnings given, since some code is compiled twice @type {Set<string>} */
  const warned = new Set();
  /** @param {string} hint */
  const fresh = (hint) => {
    const name = `${hint}_${++counter}`;
    made.add(name);
    return name;
  };
  /** names made by `fresh`: each is bound once, so `hoistNews` may move its `new` */
  const made = new Set();
  /** compiling a module that others import? Its names must not hide theirs. */
  let imported = false;
  /** @template T @param {boolean} is @param {() => T} thunk @returns {T} */
  const withImported = (is, thunk) => {
    const saved = imported;
    imported = is;
    try {
      return thunk();
    } finally {
      imported = saved;
    }
  };
  /** The Rholang name of a JS variable. @param {string} jsName */
  const nameFor = (jsName) => (imported ? fresh(sanitize(jsName)) : sanitize(jsName));
  /** names of the methods that objects of this program have @type {Set<string>} */
  const methodNames = new Set();
  /** may there be objects with methods that `methodNames` does not have? In a module compiled apart. */
  let methodsUnknown = false;
  /** May an object of this program have the method m? @param {string} m */
  const maybeMethod = (m) => methodsUnknown || methodNames.has(m);
  let zoneUsed = false;
  /** Is any call checked against OURS? Then the vat keeps that set. */
  let oursUsed = false;
  /** Is anything called in this turn? That needs a vat. */
  let called = false;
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
  // passes a thrown value on to its own handler. js2rhoThrow is an unforgeable name of this vat,
  // so no value that a guest sends can pass for a throw. Another vat can't know that name, so
  // answers between vats carry data, {"js2rho:throw": e}, translated on the way (lib/vat.js).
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
    comment(why, par(...held.map(([cell, old]) => send(cell, [old])), release(() => handler(e))));

  // Exo state. A method keeps the state it took out of the cell in hand, but another method of the
  // same instance may be called in this turn, so every call puts the state back first (`release`).
  /** @type {Held | null} */
  let inHand = null;
  /** does the function being compiled assign to a state? If not, it only peeks. */
  let writing = false;
  /**
   * Compile with `t` as the state in hand.
   * @template T @param {Held | null} t @param {() => T} thunk @returns {T}
   */
  const withHeld = (t, thunk) => {
    const saved = inHand;
    inHand = t;
    try {
      return thunk();
    } finally {
      inHand = saved;
    }
  };
  /** Put back the state in hand, if any, and go on. @param {() => Proc} body @returns {Proc} */
  const release = (body) => {
    if (!inHand) return body();
    const { inst, v, owned } = inHand;
    return withHeld(null, () => par(owned ? send(inst.cell, [v]) : Nil, body()));
  };
  /** Go on with the state of `inst` in hand. @param {Inst} inst @param {K} k @returns {Proc} */
  const acquire = (inst, k) => {
    if (inHand && inHand.inst === inst) return k(inHand.v);
    return release(() => {
      const v = fresh('st');
      return for_([{ pats: [`@${v}`], chan: inst.cell, peek: !writing }],
        withHeld({ inst, v, owned: writing }, () => k(v)));
    });
  };
  // The turn. A sync function has its caller's turn, and gives it back with its answer.
  /** @type {Giver | null} */
  let giver = null;
  /** @template T @param {Giver | null} g @param {() => T} thunk @returns {T} */
  const withGiver = (g, thunk) => {
    const saved = giver;
    giver = g;
    try {
      return thunk();
    } finally {
      giver = saved;
    }
  };
  /** does this program need a turn at all? */
  let isVat = false;
  /** Give up the turn. @returns {Proc} */
  const give = () => (giver && isVat ? send(asChan(giver.to), [giver.answer]) : Nil);
  /** Wait for a turn. @param {() => Proc} body @returns {Proc} */
  const nextTurn = (body) => {
    const go = fresh('go');
    return new_([go], par(send(NEXT, [`*${go}`]), for_([{ pats: ['_'], chan: go }], body())));
  };
  /**
   * Give up the turn, wait for answers on `rs`, and go on with them in a new turn.
   * @param {string[]} rs @param {(vs: string[]) => Proc} k
   * @param {(e: string) => string} [pattern] how a throw looks on `rs` @returns {Proc}
   */
  const wait = (rs, k, pattern) => release(() => {
    const giving = give();
    const vs = rs.map(() => fresh('v'));
    return par(giving, for_(rs.map((r, i) => ({ pats: [`@${vs[i]}`], chan: r })), nextTurn(() =>
      withGiver({ to: `*${TURN}`, answer: 'Nil', changes: false }, () =>
        vs.reduceRight((/** @type {() => Proc} */ next, v) => () => checked(v, next, pattern), () => k(vs))()))));
  });
  /** Go on, unless `v` is a throw. @param {string} v @param {() => Proc} next @param {(e: string) => string} [pattern] @returns {Proc} */
  const checked = (v, next, pattern = thrownPattern) => {
    const e = fresh('err');
    const onThrow = handler(e);
    return match(v, [{ pat: pattern(e), body: onThrow }, { pat: '_', body: next() }]);
  };

  /**
   * What goes over a join channel besides the value: the state, if it is in hand before the
   * branches, and whom to give the turn to, if a branch may change that.
   */
  const joinPoint = () => {
    const after = inHand && inHand.owned ? { ...inHand, v: fresh('st') } : null;
    const nextGiver = giver && giver.changes ? { ...giver, to: fresh('giveTo') } : null;
    const last = () => (nextGiver && giver ? [giver.to] : []);
    /** @param {string} j @param {string[]} vs @returns {Proc} */
    const done = (j, vs) =>
      after ? acquire(after.inst, (st) => send(j, [...vs, st, ...last()])) : release(() => send(j, [...vs, ...last()]));
    const pats = [...(after ? [`@${after.v}`] : []), ...(nextGiver ? [`@${nextGiver.to}`] : [])];
    /** @template T @param {() => T} thunk @returns {T} */
    const rest = (thunk) => withHeld(after, () => withGiver(nextGiver || giver, thunk));
    return { after, done, pats, rest };
  };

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
          case 'bundled':
            return k(bundled(b.rho));
          case 'facets':
            return k(facetsRecord(b.facets));
          case 'cell':
          case 'store': {
            const v = fresh('v');
            return for_([{ pats: [`@${v}`], chan: b.rho, peek: true }], k(v));
          }
          default:
            throw unsupported(node, `${node.name} as a value`);
        }
      }
      case 'ArrayExpression':
        return arrayExpr(node, env, k);
      case 'ObjectExpression':
        return objectExpr(node, env, k);
      case 'UnaryExpression': {
        if (node.operator === '!' && !isBoolean(node.argument, env)) {
          return join(k, (done) => choose(node.argument, env, () => done('false'), () => done('true')));
        }
        const op = { '!': 'not ', '-': '-' }[/** @type {'!' | '-'} */ (node.operator)];
        if (!op) throw unsupported(node, `unary ${node.operator}`);
        return expr(node.argument, env, (v) => k(`(${op}${v})`));
      }
      case 'LogicalExpression': {
        const op = binop(node);
        if (isBoolean(node, env) && isSync(node.right, env)) {
          return expr(node.left, env, (l) => expr(node.right, env, (r) => k(`(${l} ${op} ${r})`)));
        }
        // the answer is one of the sides, and the right side runs only if the left calls for it
        return expr(node.left, env, (v) => withName(v, 'v', (l) => join(k, (done) => {
          const left = () => done(l);
          const right = () => expr(node.right, env, done);
          const [yes, no] = op === '&&' ? [right, left] : [left, right];
          return test(l, isBoolean(node.left, env), yes, no);
        })));
      }
      case 'BinaryExpression': {
        const op = binop(node);
        return expr(node.left, env, (l) => expr(node.right, env, (r) => k(`(${l} ${op} ${r})`)));
      }
      case 'ConditionalExpression':
        return join(k, (done) =>
          choose(node.test, env, () => expr(node.consequent, env, done), () => expr(node.alternate, env, done)));
      case 'ThisExpression':
        throw unsupported(node, '`this` as a value; use this.state, this.self or this.facets');
      case 'NewExpression':
        if (node.callee.type === 'Identifier' && isError(node.callee, env)) return error(node, env, k);
        throw unsupported(node, `new ${node.callee.name || ''}`);
      case 'MemberExpression': {
        const inst = stateOf(node.object, env);
        if (inst) return acquire(inst, (st) => k(`${st}.get(${str(fieldName(node))})`));
        if (stateOf(node, env)) throw unsupported(node, 'this.state as a value; read its fields');
        const o = exoName(node, env);
        if (o) return k(bundled(o));
        const facets = facetsOf(node, env);
        if (facets) return k(facetsRecord(facets));
        return expr(node.object, env, (v) => k(member(node, v)));
      }
      case 'AwaitExpression':
        if (isPromiseAll(node.argument)) return promiseAll(node.argument, env, k);
        if (isSend(node.argument, env)) {
          return sending(node.argument, env, (chan, vs) => {
            const r = fresh('r');
            return new_([r], par(send(chan, [...vs, `*${r}`]), wait([r], ([v]) => k(v), remoteThrow)));
          });
        }
        return expr(node.argument, env, (v) => {
          const r = fresh('r');
          return new_([r], par(send(SETTLE, [v, `*${r}`]), wait([r], ([x]) => k(x))));
        }, { awaited: true });
      case 'CallExpression':
        if (isPromiseAll(node)) throw unsupported(node, 'Promise.all without await');
        if (isSend(node, env)) {
          return sending(node, env, (chan, vs) => {
            const p = fresh('p');
            const r = fresh('r');
            return new_([r, p], par(send(chan, [...vs, `*${r}`]), send(REMOTE, [`*${r}`, `*${p}`]), k(promise(p))));
          });
        }
        return call(node, env, k, !!opts.awaited);
      case 'AssignmentExpression':
      case 'UpdateExpression':
        throw unsupported(node, 'an assignment used as a value');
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
   * Run `body` with a function that joins its branches: the value given to it continues with `k`.
   * @param {K} k @param {(done: K) => Proc} body
   */
  function join(k, body) {
    const j = fresh('j');
    const v = fresh('v');
    const { done, pats, rest } = joinPoint();
    return new_([j], par(body((x) => done(j, [x])),
      for_([{ pats: [`@${v}`, ...pats], chan: j }], rest(() => k(v)))));
  }

  /** Go on with a variable for `v`, so that it can be written twice. @param {string} v @param {string} hint @param {K} k @returns {Proc} */
  const withName = (v, hint, k) => {
    if (VAR.test(v)) return k(v);
    const x = fresh(hint);
    return match(paren(v), [{ pat: x, body: k(x) }]);
  };

  /** `[a, ...b, c]` @param {Node} node @param {Env} env @param {K} k */
  function arrayExpr(node, env, k) {
    const els = node.elements;
    if (els.some((/** @type {Node} */ e) => !e)) throw unsupported(node, 'array hole');
    return exprs(els.map((/** @type {Node} */ e) => (e.type === 'SpreadElement' ? e.argument : e)), env, (vs) => {
      /** @type {string[]} */
      const parts = [];
      /** @type {string[]} */
      let run = [];
      vs.forEach((v, i) => {
        if (els[i].type !== 'SpreadElement') {
          run.push(v);
          return;
        }
        if (run.length) parts.push(`[${run.join(', ')}]`);
        run = [];
        parts.push(v);
      });
      if (run.length || parts.length === 0) parts.push(`[${run.join(', ')}]`);
      return k(parts.length === 1 ? parts[0] : `(${parts.join(' ++ ')})`);
    });
  }

  // ---------------------------------------------------------------- exo context

  /** Variables that hold an exo as others get it, in code that is handed the object it is to act on. @type {Set<string>} */
  const given = new Set();

  /** What others get of an exo: they can send to it, not listen in its place. @param {string} o */
  const bundled = (o) => (given.has(o) ? o : `{bundle+{*${o}}}`); // rholo reads a bare `bundle+` in an expression as a sum

  /** @param {Record<string, string>} facets */
  const facetsRecord = (facets) =>
    `{${Object.entries(facets).map(([f, o]) => `${str(f)}: ${bundled(o)}`).join(', ')}}`;

  /** @param {Node} n a member expression @returns {string} */
  const fieldName = (n) => {
    if (!n.computed) return n.property.name;
    if (n.property.type === 'Literal' && typeof n.property.value === 'string') return n.property.value;
    throw unsupported(n, 'computed property of a state');
  };

  /** `this.NAME` @param {Node} n @param {string} name @param {Env} env */
  const thisMember = (n, name, env) => {
    if (n.type !== 'MemberExpression' || n.computed || n.object.type !== 'ThisExpression') return null;
    const t = env.get('this');
    if (!t || t.kind !== 'this') throw unsupported(n, '`this` outside an exo method');
    return n.property.name === name ? t : null;
  };

  /** The instance whose state `n` is: `this.state`, or a const for it. @param {Node} n @param {Env} env */
  const stateOf = (n, env) => {
    if (n.type === 'Identifier') {
      const b = env.get(n.name);
      return b && b.kind === 'state' ? b.inst : null;
    }
    const t = thisMember(n, 'state', env);
    return t ? t.inst : null;
  };

  /** @param {Node} n @param {Env} env @returns {Record<string, string> | null} */
  const facetsOf = (n, env) => {
    if (n.type === 'Identifier') {
      const b = env.get(n.name);
      return b && b.kind === 'facets' ? b.facets : null;
    }
    const t = thisMember(n, 'facets', env);
    if (!t) return null;
    if (!t.facets) throw unsupported(n, 'this.facets outside a kit');
    return t.facets;
  };

  /** The channel of `this.self` or `this.facets.x`. @param {Node} n @param {Env} env */
  const exoName = (n, env) => {
    if (n.type === 'Identifier') {
      const b = env.get(n.name);
      return b && b.kind === 'bundled' ? b.rho : null;
    }
    if (n.type !== 'MemberExpression' || n.computed) return null;
    const t = thisMember(n, 'self', env);
    if (t) {
      if (!t.self) throw unsupported(n, 'this.self in a kit; use this.facets');
      return t.self;
    }
    const facets = facetsOf(n.object, env);
    if (!facets) return null;
    if (!Object.hasOwn(facets, n.property.name)) throw unsupported(n, `no facet ${n.property.name}`);
    return facets[n.property.name];
  };

  /**
   * Is `n` known to be an object, so that `n.get(x)` is a message and not Rholang's method on data?
   * @param {Node} n @param {Env} env @returns {boolean}
   */
  const isObject = (n, env) => {
    switch (n.type) {
      case 'Identifier': {
        const b = env.get(n.name);
        return !!b && (b.kind === 'name' || b.kind === 'bundled' || ((b.kind === 'proc' || b.kind === 'cell') && !!b.object));
      }
      case 'AwaitExpression':
        return isObject(n.argument, env);
      case 'CallExpression': {
        if (n.callee.type === 'MemberExpression' && !n.callee.computed) {
          return OBJECT_METHODS.has(n.callee.property.name);
        }
        const b = n.callee.type === 'Identifier' && env.get(n.callee.name);
        return !!b && b.kind === 'name' && b.maker === 'class';
      }
      case 'MemberExpression': {
        const inst = stateOf(n.object, env);
        if (inst) return inst.objects.has(fieldName(n));
        if (exoName(n, env)) return true;
        const b = n.object.type === 'CallExpression' && n.object.callee.type === 'Identifier' &&
          env.get(n.object.callee.name);
        return !!b && b.kind === 'name' && b.maker === 'kit';
      }
      default:
        return false;
    }
  };

  /**
   * Can `n` be an object of another vat? It can if it is an argument of a method that others can
   * call, an answer to a message, or a part of one. Another vat's can't be called in this turn.
   * @param {Node} n @param {Env} env @returns {boolean}
   */
  const isOutside = (n, env) => {
    switch (n.type) {
      case 'Identifier': {
        const b = env.get(n.name);
        return !!b && (b.kind === 'proc' || b.kind === 'cell') && !!b.outside;
      }
      case 'AwaitExpression':
        return isOutside(n.argument, env);
      case 'CallExpression':
        return isSend(n, env) || (isBuiltin(env, n.callee.name, 'harden') && isOutside(n.arguments[0], env));
      case 'MemberExpression': {
        const inst = stateOf(n.object, env);
        return inst ? inst.outside.has(fieldName(n)) : isOutside(n.object, env);
      }
      case 'ConditionalExpression':
        return isOutside(n.consequent, env) || isOutside(n.alternate, env);
      case 'LogicalExpression':
        return isOutside(n.left, env) || isOutside(n.right, env);
      default:
        return false;
    }
  };

  /** What `pat` binds comes from outside. @param {Node} pat @param {Env} env @returns {void} */
  const markOutside = (pat, env) => {
    if (!pat) return;
    switch (pat.type) {
      case 'Identifier': {
        const b = env.get(pat.name);
        if (b && (b.kind === 'proc' || b.kind === 'cell')) env.set(pat.name, { ...b, outside: true });
        return;
      }
      case 'AssignmentPattern':
        markOutside(pat.left, env);
        return;
      case 'ArrayPattern':
        pat.elements.forEach((/** @type {Node} */ e) => markOutside(e, env));
        return;
      case 'ObjectPattern':
        pat.properties.forEach((/** @type {Node} */ q) => markOutside(q.value, env));
        return;
      default:
    }
  };

  /**
   * Warn of a call in this turn to an `n` that can be another vat's. It can also be our own, so this
   * is no error: `callLocal` finds out when it runs. @param {Node} n @param {Env} env
   */
  const warnIfOutside = (n, env) => {
    if (!isOutside(n, env)) return;
    const name = n.type === 'Identifier' ? n.name : '';
    const { line, column } = n.loc.start;
    const message = `${currentFile && `${currentFile}:`}${line}:${column}: calling ${name || 'this value'} without E: if it comes from another vat, this throws a TypeError, so use E(${name || '…'})`;
    if (!warned.has(message)) warn(message);
    warned.add(message);
  };

  /** @param {Node} id @param {Env} env */
  const isError = (id, env) => ERRORS.some((name) => isBuiltin(env, id.name, name));

  /** `Error(message)` is data: `{"name": "Error", "message": message}` @param {Node} n @param {Env} env @param {K} k */
  const error = (n, env, k) => {
    if (n.arguments.length > 1) throw unsupported(n, 'error options');
    return exprs(n.arguments, env, ([m = '""']) => k(errorValue(m, n.callee.name)));
  };
  const errorValue = (/** @type {string} */ m, name = 'Error') => `{"name": ${str(name)}, "message": ${m}}`;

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
      '&&': '&&', '||': '||', '===': '==', '==': '==', '!==': '!=', '!=': '!=',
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
    return exprs(arr.elements, env, (vs) => {
      const rs = vs.map(() => fresh('r'));
      return new_(rs, par(...vs.map((v, i) => send(SETTLE, [v, `*${rs[i]}`])),
        wait(rs, (xs) => k(`[${xs.join(', ')}]`))));
    });
  }

  /**
   * Call in this turn: send `args` and a fresh return channel on `chan`, then continue with the
   * answer. The turn goes along with the call and comes back with the answer.
   * @param {string} chan @param {string[]} args @param {K} k
   */
  function invoke(chan, args, k) {
    called = true;
    const r = fresh('r');
    const v = fresh('v');
    return release(() => new_([r], par(send(chan, [...args, `*${r}`]),
      for_([{ pats: [`@${v}`], chan: r }], checked(v, () => k(v))))));
  }

  /**
   * Call the value `f` in this turn. Only an object or function of this vat can answer in it, so
   * unless `known` says that `f` is one, look first, and throw a TypeError if it isn't or doesn't
   * take this call.
   * @param {string} f @param {string | null} m the method, or null to call f itself
   * @param {string[]} vs @param {boolean} known @param {string} what for the message @param {K} k @returns {Proc}
   */
  /** Does the vat's map `s` say that `x` takes this call? @param {string} s @param {string} x @param {string} call */
  const takes = (s, x, call) => {
    const calls = `${s}.getOrElse(${x}, Set())`;
    return upgradable ? `(${calls}.contains(${call}) or ${calls}.contains(${EXO}))` : `${calls}.contains(${call})`;
  };

  function callLocal(f, m, vs, known, what, k) {
    const args = m === null ? vs : [str(m), ...vs];
    if (known) return invoke(local(f), args, k);
    oursUsed = true;
    const s = fresh('ours');
    /** @param {string} x */
    const look = (x) => release(() => for_([{ pats: [`@${s}`], chan: OURS, peek: true }],
      if_(takes(s, x, shape(m, vs.length)), invoke(local(x), args, k),
        raise('no such call', errorValue(str(`${m === null ? what : `${what}.${m}`} is not a function of this vat that takes ${vs.length} argument${vs.length === 1 ? '' : 's'}; for a remote object, use E`), 'TypeError')))));
    return withName(f, 'f', look);
  }

  /**
   * `xs.m(…)` for an array method in the prelude (`lib/arrays.js`), unless xs turns out to be an
   * object with a method of that name. The prelude passes two arguments; an adapter hands the
   * callback as many of them as it takes.
   * @param {Node} n the call @param {string} m @param {string} xs @param {string[]} vs its arguments
   * @param {Env} env @param {K} k @returns {Proc}
   */
  function arrayMethod(n, m, xs, vs, env, k) {
    const obj = n.callee.object;
    const [cb] = n.arguments;
    const want = ARRAY_METHODS[/** @type {keyof typeof ARRAY_METHODS} */ (m)];
    const count = m === 'reduce' ? 2 : 1;
    const mayBeObject = maybeMethod(m) && !isData(obj, env);
    if (vs.length !== count && !mayBeObject) throw unsupported(n, `${m} with ${vs.length} arguments`);
    /** @param {string} x @param {K} done @returns {Proc} */
    const onList = (x, done) => {
      if (want === 0) return invoke(ARRAYS, [str(m), x, ...vs], done);
      const [f, ...more] = vs;
      const w = fresh('cb');
      const ps = Array.from({ length: want }, () => fresh('a'));
      const r = fresh('ret');
      const pass = (/** @type {string} */ g, /** @type {number} */ c) => send(local(g), [...ps.slice(0, c), `*${r}`]);
      const b = cb.type === 'Identifier' ? env.get(cb.name) : undefined;
      const known = isFunctionNode(cb) ? { arity: cb.params.length, min: required(cb.params) }
        : b && b.kind === 'name' && b.arity !== undefined ? { arity: b.arity, min: b.min === undefined ? b.arity : b.min } : null;
      if (known && known.min > want) throw unsupported(cb, `a ${m} callback of more than ${want} parameters`);
      const body = () => {
        if (known) return pass(f, Math.min(known.arity, want));
        oursUsed = true;
        const s = fresh('ours');
        const none = send(r, [thrown(errorValue(str(`the callback of ${m} is not a function of this vat`), 'TypeError'))]);
        return withName(f, 'f', (g) => for_([{ pats: [`@${s}`], chan: OURS, peek: true }],
          [0, 1, 2].reduce((els, c) => if_(takes(s, g, shape(null, c)), pass(g, c), els), none)));
      };
      return new_([w], par(contract(w, [...ps.map((p) => `@${p}`), r], body()), invoke(ARRAYS, [str(m), x, `*${w}`, ...more], done)));
    };
    if (isData(obj, env)) return onList(xs, k);
    return withName(xs, 'xs', (x) => {
      if (!mayBeObject) {
        return match(x, [{ pat: '[..._]', body: onList(x, k) },
          { pat: '_', body: raise('not a list', errorValue(str(`${m} of something that is not a list`), 'TypeError')) }]);
      }
      return join(k, (done) => match(x, [
        ...(vs.length === count ? [{ pat: '[..._]', body: onList(x, done) }] : []),
        { pat: '_', body: callLocal(x, m, vs, false, obj.name || 'this value', done) }]));
    });
  }

  /** Does `n` name a function or object made here? @param {Node} n @param {Env} env */
  const isOurs = (n, env) => {
    const b = n.type === 'Identifier' ? env.get(n.name) : undefined;
    return !!b && (b.kind === 'bundled' || (b.kind === 'name' && !b.foreign));
  };

  /** Is `n` surely an array, a string or another plain value? @param {Node} n @param {Env} env @returns {boolean} */
  const isData = (n, env) => {
    if (['ArrayExpression', 'Literal', 'TemplateLiteral'].includes(n.type)) return true;
    if (n.type === 'CallExpression') return isBuiltin(env, n.callee.name, 'harden') && isData(n.arguments[0], env);
    const b = n.type === 'Identifier' ? env.get(n.name) : undefined;
    return !!b && b.kind === 'proc' && !!b.data;
  };

  /** Is `n` the expression `E(x)`? @param {Node} n @param {Env} env */
  const isE = (n, env) =>
    n.type === 'CallExpression' && n.callee.type === 'Identifier' && isBuiltin(env, n.callee.name, 'E');

  /** Is `n` a name imported from Rholang? Nothing outside the vat can be called in this turn. @param {Node} n @param {Env} env */
  const isForeign = (n, env) => {
    const b = n.type === 'Identifier' ? env.get(n.name) : undefined;
    return !!b && b.kind === 'name' && !!b.foreign;
  };

  /** Is `n` a message to an object, to be answered in a later turn: `E(x)(a)`, `E(x).m(a)`? @param {Node} n @param {Env} env */
  const isSend = (n, env) => {
    if (n.type !== 'CallExpression') return false;
    const { callee } = n;
    const target = callee.type === 'MemberExpression' && !callee.computed ? callee.object : callee;
    return isE(target, env) || isForeign(target, env);
  };

  /**
   * The channel and arguments of a message. @param {Node} n @param {Env} env
   * @param {(chan: string, args: string[]) => Proc} k @returns {Proc}
   */
  const sending = (n, env, k) => {
    const { callee } = n;
    const member = callee.type === 'MemberExpression';
    const target = member ? callee.object : callee;
    return expr(isE(target, env) ? target.arguments[0] : target, env, (x) =>
      exprs(n.arguments, env, (vs) => k(asChan(x), member ? [str(callee.property.name), ...vs] : vs)));
  };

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

    const exo = exoForm(n, env);
    if (exo && upgradable && exo.zone) {
      if (exo.kind === 'one') return defineOne(exo, env, k);
      const mk = fresh('make');
      return new_([mk], defineClass(exo, mk, env, () => k(`*${mk}`)));
    }
    if (exo) {
      if (exo.kind === 'one') {
        const o = fresh('self');
        return new_([o], par(single(exo, o, env), k(bundled(o))));
      }
      const mk = fresh('make');
      return new_([mk], par(maker(exo, mk, env), k(`*${mk}`)));
    }

    if (callee.type === 'Identifier') {
      const b = lookup(env, callee);
      if (b.kind === 'builtin') {
        switch (b.name) {
          case 'Error':
          case 'TypeError':
          case 'RangeError':
            return error(n, env, k);
          case 'makeHeapZone':
            zoneUsed = true;
            return invoke(ZONE, [], k);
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
          case 'Far': {
            const suite = methodSuite(n, env);
            if (!suite) return expr(args[1], env, k);
            const o = fresh('obj');
            if (suite === 'unf') return new_([o], k(`*${o}`)); // an identity and nothing more
            return new_([o], par(object(suite, o, env, { outside: true }), k(`*${o}`)));
          }
          case 'tuple':
            return exprs(args, env, (vs) => k(vs.length === 1 ? `(${vs[0]},)` : `(${vs.join(', ')})`));
          case 'bundlePlus':
            return expr(args[0], env, (v) => k(`bundle+{${v}}`));
          default:
            throw unsupported(n, `calling ${b.name}`);
        }
      }
      if (b.kind === 'store') throw unsupported(n, 'calling a Map');
      warnIfOutside(callee, env);
      return expr(callee, env, (f) => exprs(args, env, (vs) => callLocal(f, null, vs, isOurs(callee, env), callee.name || 'this value', k)));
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
          if (b.name === 'Number' && (m === 'isInteger' || m === 'isSafeInteger')) {
            const max = Number.MAX_SAFE_INTEGER;
            return expr(args[0], env, (v) => k(m === 'isInteger' ? `(${v} matches Int)`
              : `((${v} matches Int) && ((${v} >= -${max}) && (${v} <= ${max})))`));
          }
          throw unsupported(n, `${obj.name}.${m}`);
        }
        if (b && b.kind === 'store') return storeOp(n, b.rho, m, env, k);
      }
      if (['then', 'catch', 'finally'].includes(m)) throw unsupported(n, `.${m}(…) on a promise; use await`);
      const own = exoName(obj, env);
      if (own) return exprs(args, env, (vs) => invoke(local(bundled(own)), [str(m), ...vs], k));
      if (Object.hasOwn(ARRAY_METHODS, m) && !isObject(obj, env)) {
        return expr(obj, env, (o) => exprs(args, env, (vs) => arrayMethod(n, m, o, vs, env, k)));
      }
      return expr(obj, env, (o) =>
        exprs(args, env, (vs) => {
          if (!awaited && !isObject(obj, env) && !o.startsWith('*') && isDataMethod(m, vs.length)) {
            if (isData(obj, env) || !maybeMethod(m)) return k(`${o}.${m}(${vs.join(', ')})`);
            // one of our objects may have this method too, so ask which it is
            oursUsed = true;
            const s = fresh('ours');
            return withName(o, 'o', (x) => join(k, (done) => release(() => for_([{ pats: [`@${s}`], chan: OURS, peek: true }],
              if_(takes(s, x, shape(m, vs.length)),
                invoke(local(x), [str(m), ...vs], done), done(`${x}.${m}(${vs.join(', ')})`))))));
          }
          warnIfOutside(obj, env);
          if (isData(obj, env)) throw unsupported(n, `the method ${m} on an array or another plain value`);
          return callLocal(o, m, vs, isOurs(obj, env), obj.name || 'this value', k);
        }));
    }

    // any other callee: evaluate it to a value, then call that
    warnIfOutside(callee, env);
    return expr(callee, env, (f) => exprs(args, env, (vs) => callLocal(f, null, vs, isOurs(callee, env), callee.name || 'this value', k)));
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
    return record(n, env, k);
  }

  /** @param {Node} p a property @returns {string} */
  const keyOf = (p) => {
    if (p.type !== 'Property' || p.computed) throw unsupported(p, 'computed or spread property');
    return p.key.type === 'Identifier' ? p.key.name : String(p.key.value);
  };

  /** An object literal as a map. @param {Node} n @param {Env} env @param {K} k */
  function record(n, env, k) {
    // { Far, M, zone }: whoever takes these apart knows the builtins by name
    const props = n.properties.filter((/** @type {Node} */ p) => {
      const b = p.type === 'Property' && p.value.type === 'Identifier' && env.get(p.value.name);
      return !(b && b.kind === 'builtin' && POWERS.has(b.name) && keyOf(p) === b.name);
    });
    const keys = props.map(keyOf);
    return exprs(props.map((/** @type {Node} */ p) => p.value), env, (vs) =>
      k(`{${vs.map((v, i) => `${str(keys[i])}: ${v}`).join(', ')}}`));
  }

  /** @param {Binding | undefined} b */
  const hasArity = (b) => !!b && b.kind === 'name' && b.arity !== undefined;

  /** @param {Node} n @param {Env} env */
  const hasMethods = (n, env) =>
    n.type === 'ObjectExpression' &&
    n.properties.some((/** @type {Node} */ p) => p.type === 'Property' && (p.method || isFunctionNode(p.value) ||
      (p.value.type === 'Identifier' && hasArity(env.get(p.value.name)))));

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
        return suite && suite.type === 'ObjectExpression' && suite.properties.length === 0 ? 'unf' : methodSuite(suite, env);
      }
    }
    return null;
  }

  /** Is the object made with `Far`, so that others can call it? @param {Node} init @param {Env} env @returns {boolean} */
  const isFar = (init, env) => {
    const n = unwrap(init, env);
    return n.type === 'CallExpression' && isBuiltin(env, n.callee.name, 'Far');
  };

  /**
   * One contract per method on the name `o`.
   * @param {Node} n ObjectExpression @param {string} o @param {Env} env
   * @param {{ self?: Binding, value?: string, outside?: boolean, guard?: import('./guards.js').Interface | null }} [exo]
   * @returns {Proc}
   */
  function object(n, o, env, { self, value = `*${o}`, outside = !!self, guard } = {}) {
    if (guard) guard.checkMethods(n, n.properties.map(keyOf));
    return par(...n.properties.map((/** @type {Node} */ p) => {
      const name = keyOf(p);
      const methodGuard = guard ? guard.method(name) : null;
      if (isFunctionNode(p.value)) {
        return fn(p.value, o, new Map(env), { value, isPublic: true, outside, prefix: [`@${str(name)}`], self, guard: methodGuard });
      }
      if (methodGuard) throw unsupported(p, `a guard for ${name}, which is not written as a function here`);
      // shorthand reference to a function defined in the program: forward to it
      if (p.value.type === 'Identifier') {
        const b = lookup(env, p.value);
        if (b.kind === 'name' && b.arity !== undefined) {
          // one for each number of arguments that the function takes
          const min = b.min === undefined ? b.arity : b.min;
          return par(...Array.from({ length: b.arity - min + 1 }, (_, i) => {
            const ps = Array.from({ length: min + i }, () => fresh('a'));
            const r = fresh('ret');
            const to = local(`*${b.rho}`);
            return par(
              contract(local(value), [`@${str(name)}`, ...ps.map((x) => `@${x}`), r], send(to, [...ps, `*${r}`])),
              contract(o, [`@${str(name)}`, ...ps.map((x) => `@${x}`), r], enter(to, ps, r)));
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

  /** How many arguments a function needs: those before the ones with defaults. @param {Node[]} params */
  const required = (params) => {
    let n = params.length;
    while (n > 0 && params[n - 1].type === 'AssignmentPattern') n -= 1;
    return n;
  };

  /** Does `f` itself, not the functions in it, assign to a property? @param {Node} f */
  function assignsProperty(f) {
    /** @param {any} x @returns {boolean} */
    const walk = (x) => {
      if (!x || typeof x !== 'object') return false;
      if (Array.isArray(x)) return x.some(walk);
      if (x !== f && (isFunctionNode(x) || x.type === 'FunctionDeclaration')) return false;
      if (x.type === 'AssignmentExpression' && x.left.type === 'MemberExpression') return true;
      if (x.type === 'UpdateExpression' && x.argument.type === 'MemberExpression') return true;
      return Object.keys(x).some((key) => key !== 'loc' && walk(x[key]));
    };
    return walk(f);
  }

  /**
   * Contract for a function, or for a method with `prefix` patterns before the parameters, for
   * calls in the vat. If `isPublic`, also one on `name` itself for messages from anywhere. A
   * function that can be called with fewer arguments gets one more, small contract for each
   * shorter argument list, that fills in Nil.
   *
   * `finish` says what to do with the result, given the return channel; the default sends it.
   *
   * @param {Node} f
   * @param {string} name the contract's channel
   * @param {Env} env
   * @param {{ value?: string, isPublic?: boolean, outside?: boolean, prefix?: string[], self?: Binding, guard?: import('./guards.js').MethodGuard | null,
   *   finish?: (v: string, ret: string) => Proc, onResult?: (n: Node, env: Env, k: K) => Proc | null }} [opts]
   * @returns {Proc}
   */
  function fn(f, name, env, { value = `*${name}`, isPublic = false, outside = false, prefix = [], self, guard, finish, onResult } = {}) {
    // an arrow function has the `this` of the code around it
    if (f.type !== 'ArrowFunctionExpression') {
      env.delete('this');
      if (self) env.set('this', self);
    }
    const saved = { writing, held: held.splice(0) };
    writing = assignsProperty(f);
    try {
      return withHeld(null, () => fnBody(f, name, env, { value, isPublic, outside, prefix }, guard || null, finish, onResult));
    } finally {
      writing = saved.writing;
      held.push(...saved.held);
    }
  }

  /**
   * @param {Node} f @param {string} name @param {Env} env
   * @param {{ value: string, isPublic: boolean, outside: boolean, prefix: string[] }} how
   * @param {import('./guards.js').MethodGuard | null} guard
   * @param {((v: string, ret: string) => Proc)} [finish]
   * @param {(n: Node, env: Env, k: K) => Proc | null} [onResult]
   * @returns {Proc}
   */
  function fnBody(f, name, env, { value, isPublic, outside, prefix }, guard, finish, onResult) {
    const assigned = assignedNames(f.body);
    const explicitRet = f.params.some((/** @type {Node} */ p) => p.type === 'Identifier' && p.name === '__return');
    const ret = fresh('ret');
    const isAsync = !!f.async || (!!guard && guard.when);
    if (isAsync && finish) throw unsupported(f, 'an async init');
    const p = isAsync ? fresh('p') : '';
    const outcome = isAsync ? fresh('outcome') : '';
    const max = guard ? guard.args.length : f.params.length;
    /** @type {string[]} */
    const params = [];
    /** @type {string[]} the values of the arguments, by position */
    const values = [];
    /** @type {Array<(body: () => Proc) => Proc>} */
    const wraps = [];
    f.params.forEach((/** @type {Node} */ p, /** @type {number} */ i) => {
      if (p.type === 'Identifier' && p.name === '__return') {
        // js2rho convention: an explicit return channel parameter
        params.push('__return');
        env.set('__return', { kind: 'name', rho: '__return', foreign: true });
        return;
      }
      /** @param {string} x */
      const take = (x) => {
        if (i >= max) return 'Nil'; // the guard never lets this argument in
        params.push(`@${x}`);
        values[i] = x;
        return x;
      };
      if (p.type !== 'Identifier') {
        const x0 = take(fresh('arg'));
        if (p.type === 'ObjectPattern') {
          for (const q of p.properties) {
            if (q.type === 'Property' && !q.computed && POWERS.has(q.key.name) && q.value.type === 'Identifier') {
              env.set(q.value.name, { kind: 'builtin', name: q.key.name });
            }
          }
          const properties = p.properties.filter((/** @type {Node} */ q) =>
            !(q.type === 'Property' && !q.computed && POWERS.has(q.key.name) && q.value.type === 'Identifier'));
          wraps.push((body) => bindPattern({ ...p, properties }, x0, env, body));
          return;
        }
        const target = p.type === 'AssignmentPattern' ? p.left : p;
        if (target.type === 'Identifier' && assigned.has(target.name)) {
          const cell = fresh(`${sanitize(target.name)}Cell`);
          wraps.push((body) => withDefault(x0, p.right, env, (v) => {
            env.set(target.name, { kind: 'cell', rho: cell });
            return new_([cell], par(send(cell, [v]), body()));
          }));
          return;
        }
        wraps.push((body) => bindPattern(p, x0, env, body));
        return;
      }
      const x = sanitize(p.name);
      if (assigned.has(p.name)) {
        const cell = fresh(`${x}Cell`);
        const x0 = take(fresh(x));
        env.set(p.name, { kind: 'cell', rho: cell });
        wraps.push((body) => new_([cell], par(send(cell, [x0]), body())));
      } else {
        env.set(p.name, { kind: 'proc', rho: take(x) });
      }
    });
    if (outside) {
      wraps.push((body) => {
        for (const q of f.params) markOutside(q, env);
        return body();
      });
    }
    for (let i = f.params.length; i < max; i += 1) {
      values[i] = fresh('arg');
      params.push(`@${values[i]}`);
    }
    params.push(ret);

    const refuse = (/** @type {string} */ why) => send(ret, [thrown(errorValue(str(why)))]);
    /** what a throw does: an async function rejects its promise */
    const onThrow = (/** @type {string} */ e) =>
      isAsync ? par(send(outcome, [thrown(e)]), give()) : send(ret, [thrown(e)]);
    /** Send `v` on `to` if the guard allows it as a result. @param {string} to @param {string} v @returns {Proc} */
    const guarded = (to, v) => {
      if (!guard || guard.anyResult(v)) return send(to, [v]);
      const no = (/** @type {string} */ why) => send(to, [thrown(errorValue(str(why)))]);
      const check = (/** @type {string} */ x) => guard.result(x, () => send(to, [x]), no, fresh);
      if (VAR.test(v)) return check(v);
      // the guard's text repeats the result, so give it a name
      const x = fresh('v');
      return match(paren(v), [{ pat: x, body: check(x) }]);
    };
    /** @param {string} v @returns {Proc} */
    const answer = (v) => {
      if (finish) return finish(v, ret);
      if (!isAsync) return guarded(ret, v);
      if (v === 'Nil') return par(guarded(outcome, v), give());
      if (!guard || guard.anyResult(v)) return par(send(outcome, [v]), give());
      const r = fresh('r');
      const x = fresh('v');
      return par(new_([r], par(send(SETTLE, [v, `*${r}`]), for_([{ pats: [`@${x}`], chan: r }],
        match(x, [{ pat: thrownPattern('_'), body: send(outcome, [x]) }, { pat: '_', body: guarded(outcome, x) }])))), give());
    };
    /** @type {Ctx} */
    const ctx = { done: answer, onResult };
    /** @type {Giver | null} */
    const giving = isAsync ? { to: `*${ret}`, answer: promise(p), changes: hasAwait(f.body) } : null;
    const main = () => withGiver(giving, () => withHandler(onThrow, () => {
      const run = () =>
        f.body.type === 'BlockStatement'
          ? block(f.body.body, env, ctx, () => release(() => answer('Nil')))
          : returnValue(f.body, env, ctx);
      const all = wraps.reduceRight((/** @type {() => Proc} */ b, w) => () => w(b), run)();
      return isAsync ? new_([outcome, p], par(send(PROMISE, [`*${outcome}`, `*${p}`]), all)) : all;
    }));
    const body = guard ? guard.args_(values, main, refuse, fresh) : main();
    const chan = local(value);
    const given = prefix.map((q) => q.slice(1));
    /** @type {Proc[]} */
    const more = [];
    if (explicitRet) {
      // called in the vat, without a channel: `__return` is where the answer goes
      const xs = params.slice(0, -2).map(() => fresh('a'));
      const r2 = fresh('ret');
      more.push(contract(chan, [...prefix, ...xs.map((x) => `@${x}`), r2], send(chan, [...given, ...xs, `*${r2}`, `*${r2}`])));
      if (isPublic) {
        more.push(contract(name, [...prefix, ...xs.map((x) => `@${x}`), r2], enter(chan, [...given, ...xs, `*${r2}`], r2)));
      }
      return par(contract(chan, [...prefix, ...params], body), ...more);
    }
    const min = guard ? guard.min : required(f.params);
    for (let n = min; n <= max; n += 1) {
      const xs = Array.from({ length: n }, () => fresh('a'));
      const r2 = fresh('ret');
      const pats = [...prefix, ...xs.map((x) => `@${x}`), r2];
      const args = [...given, ...xs, ...Array(max - n).fill('Nil')];
      if (n < max) more.push(contract(chan, pats, send(chan, [...args, `*${r2}`])));
      if (isPublic) more.push(contract(name, pats, enter(chan, args, r2)));
    }
    return par(contract(chan, [...prefix, ...params], body), ...more);
  }

  /**
   * Take a turn, make the call, end the turn, and send the answer once it is settled.
   * @param {string} chan @param {string[]} args @param {string} ret @returns {Proc}
   */
  function enter(chan, args, ret) {
    const r = fresh('r');
    const v = fresh('v');
    return nextTurn(() => new_([r], par(send(chan, [...args, `*${r}`]),
      for_([{ pats: [`@${v}`], chan: r }], par(send(TURN, ['Nil']), send(ANSWER, [v, `*${ret}`]))))));
  }

  /** Does `n` itself, not the functions in it, await? @param {any} n @returns {boolean} */
  function hasAwait(n) {
    if (!n || typeof n !== 'object') return false;
    if (Array.isArray(n)) return n.some(hasAwait);
    if (isFunctionNode(n) || n.type === 'FunctionDeclaration' || n.type === 'MethodDefinition') return false;
    return n.type === 'AwaitExpression' || Object.keys(n).some((key) => key !== 'loc' && hasAwait(n[key]));
  }

  /** Go on with `v`, or with the default if it is undefined. @param {string} v @param {Node} def @param {Env} env @param {K} k */
  function withDefault(v, def, env, k) {
    return join(k, (done) => match(paren(v), [{ pat: 'Nil', body: expr(def, env, done) }, { pat: '_', body: done(v) }]));
  }

  /** @param {Node} n @param {Env} env @param {Ctx} ctx */
  function returnValue(n, env, ctx) {
    const k = (/** @type {string} */ v) => release(() => /** @type {K} */ (ctx.done)(v));
    return (ctx.onResult && ctx.onResult(n, env, k)) || expr(n, env, k);
  }

  // ---------------------------------------------------------------- exos

  const { interfaceOf, isGuard } = makeGuards({ unsupported, literal, isBuiltin, keyOf });

  /**
   * `zone.exoClass(tag, guard, init, methods)` and its relatives, or null. Which zone it is makes
   * no difference: a deployed object lasts as long as the tuple space does.
   * @param {Node} n @param {Env} env @returns {Exo | null}
   */
  function exoForm(n, env) {
    if (!n || n.type !== 'CallExpression') return null;
    const { callee } = n;
    const member = callee.type === 'MemberExpression' && !callee.computed;
    const b = callee.type === 'Identifier' && env.get(callee.name);
    const name = member ? callee.property.name : b && b.kind === 'builtin' ? b.name : '';
    if (!Object.hasOwn(EXO_FORMS, name)) return null;
    const [kind, where] = EXO_FORMS[name];
    if ((where === 'zone') !== member) return null;
    if (member && callee.object.type === 'Identifier') lookup(env, callee.object);
    const count = kind === 'one' ? 3 : 4;
    if (n.arguments.length !== count) {
      throw unsupported(n, `${name} with ${n.arguments.length} arguments; it takes ${count}`);
    }
    const [tag, guard] = n.arguments;
    const methods = unwrap(n.arguments[count - 1], env);
    if (methods.type !== 'ObjectExpression') throw unsupported(methods, `${name} with methods not written in place`);
    return { kind, tag, guard, methods, zone: member ? callee.object : undefined, ...(kind === 'one' ? {} : { init: n.arguments[2] }) };
  }

  /** `harden(x)` is x. @param {Node} n @param {Env} env @returns {Node} */
  const unwrap = (n, env) =>
    n.type === 'CallExpression' && n.callee.type === 'Identifier' && isBuiltin(env, n.callee.name, 'harden')
      ? unwrap(n.arguments[0], env) : n;

  /** @returns {Inst} */
  const stateless = () => ({ cell: '', fields: new Set(), objects: new Set(), outside: new Set() });

  /** An object with no state of its own. @param {Exo} exo @param {string} o @param {Env} env */
  const single = (exo, o, env) =>
    object(exo.methods, o, env, {
      value: bundled(o),
      self: { kind: 'this', inst: stateless(), self: o },
      guard: interfaceOf(exo.guard, env),
    });

  /** What a maker takes, from `init`. @param {Exo} exo @param {Env} env */
  function initArity({ init }, env) {
    if (isFunctionNode(init)) return { arity: init.params.length, min: required(init.params) };
    const b = init && init.type === 'Identifier' ? lookup(env, init) : null;
    if (b && b.kind === 'proc' && b.rho === 'Nil') return { arity: 0, min: 0 };
    if (b && b.kind === 'name' && b.arity !== undefined) {
      return { arity: b.arity, min: b.min === undefined ? b.arity : b.min };
    }
    throw unsupported(init, 'an init that is not a function defined here');
  }

  /**
   * The contract that makes instances: run `init`, put the state it answers in a new cell, and
   * answer the new object, or for a kit the record of its facets.
   * @param {Exo} exo @param {string} name @param {Env} env
   * @param {{ cls: string, code: string, compiled?: { procs: Proc[], calls: string } }} [dynamic] where the class's cell
   *   will be, if its code can be replaced, and the name of that code; `compiled` is filled in
   * @returns {Proc}
   */
  function maker(exo, name, env, dynamic = undefined) {
    /** @type {Inst} */
    const inst = { cell: fresh('state'), fields: null, objects: new Set(), outside: new Set() };
    const isKit = exo.kind === 'kit';
    /** @param {string} st @param {string} ret @returns {Proc} */
    const instance = (st, ret) => {
      const known = inst.outside.size;
      const made = instanceOnce(st, ret);
      // a method kept something from outside in the state: check the methods again, knowing that
      return inst.outside.size > known ? instance(st, ret) : made;
    };
    /** @param {string} st @param {string} ret @returns {Proc} */
    const instanceOnce = (st, ret) => {
      if (dynamic) return instanceOf(exo, inst, env, dynamic, st, ret);
      if (!isKit) {
        const self = fresh('self');
        return new_([inst.cell, self], par(send(inst.cell, [st]),
          object(exo.methods, self, env, {
            value: bundled(self),
            self: { kind: 'this', inst, self },
            guard: interfaceOf(exo.guard, env),
          }),
          send(ret, [bundled(self)])));
      }
      /** @type {Record<string, string>} */
      const facets = {};
      for (const p of exo.methods.properties) facets[keyOf(p)] = fresh(sanitize(keyOf(p)).replace(/\W/g, '_'));
      const guards = kitGuards(exo, env);
      return new_([inst.cell, ...Object.values(facets)], par(send(inst.cell, [st]),
        ...exo.methods.properties.map((/** @type {Node} */ p) => {
          const methods = unwrap(p.value, env);
          if (methods.type !== 'ObjectExpression') throw unsupported(p, 'a facet not written in place');
          return object(methods, facets[keyOf(p)], env, {
            value: bundled(facets[keyOf(p)]),
            self: { kind: 'this', inst, facets },
            guard: guards ? interfaceOf(guards[keyOf(p)], env) : null,
          });
        }),
        send(ret, [facetsRecord(facets)])));
    };

    const { init } = exo;
    const { arity } = initArity(exo, env);
    if (!isFunctionNode(init)) {
      // a function defined elsewhere, or none
      const ret = fresh('ret');
      const xs = Array.from({ length: arity }, () => fresh('a'));
      const chan = init.type === 'Identifier' ? lookup(env, init) : null;
      const body = chan && chan.kind === 'name'
        ? withHeld(null, () => withHandler((e) => send(ret, [thrown(e)]), () => invoke(local(`*${chan.rho}`), xs, (st) => instance(st, ret))))
        : instance('{}', ret);
      return contract(local(`*${name}`), [...xs.map((x) => `@${x}`), ret], body);
    }

    /** `{...}` here is a map, even `{}`. @param {Node} n @param {Env} env2 @param {K} k */
    const onResult = (n, env2, k) => {
      const lit = unwrap(n, env2);
      if (lit.type !== 'ObjectExpression') {
        inst.fields = null;
        known = false;
        return null;
      }
      const keys = lit.properties.map(keyOf);
      if (known) inst.fields = new Set([...(inst.fields || []), ...keys]);
      for (const p of lit.properties) {
        if (isObject(p.value, env2)) inst.objects.add(keyOf(p));
        if (isOutside(p.value, env2)) inst.outside.add(keyOf(p));
      }
      return record(lit, env2, k);
    };
    let known = true;
    if (init.body.type !== 'BlockStatement') {
      return fn(init, name, new Map(env), { finish: instance, onResult });
    }
    // init may answer in several places, so make the instance after it
    const made = fresh('init');
    const st = fresh('st');
    /** @type {string} */
    let ret = '';
    const run = fn(init, name, new Map(env), {
      onResult,
      finish: (v, r) => {
        ret = r;
        return send(made, [v]);
      },
    });
    const { ps } = /** @type {{ ps?: Proc[] }} */ (run);
    const [main, ...shorter] = ps || [run];
    if (main.t !== 'contract') throw Error('expected a contract');
    if (!ret) throw unsupported(init, 'an init that never returns');
    return par({ ...main, body: new_([made], par(main.body,
      for_([{ pats: [`@${st}`], chan: made }], instance(st, ret)))) }, ...shorter);
  }

  // In a vat whose code can be replaced, the methods of a class are contracts on a name for that
  // code, which take the facet, the call as a list, the return channel, and the object's state cell
  // and facets. lib/upgrade.js has what calls them.

  /**
   * @param {Exo} exo @param {Inst} inst @param {Env} env @param {string} code its name
   * @returns {{ procs: Proc[], calls: string, facets: string[] }} the contracts, and the calls that each facet takes
   */
  function classCode(exo, inst, env, code) {
    const isKit = exo.kind === 'kit';
    const guards = isKit ? kitGuards(exo, env) : null;
    /** @type {Array<[string, Node, Node | null]>} */
    const parts = isKit
      ? exo.methods.properties.map((/** @type {Node} */ p) => [keyOf(p), unwrap(p.value, env), guards && guards[keyOf(p)]])
      : [['self', exo.methods, exo.guard]];
    /** @type {Record<string, string>} */
    const facets = {};
    for (const [f] of parts) {
      facets[f] = fresh(sanitize(f).replace(/\W/g, '_'));
      given.add(facets[f]);
    }
    const all = `@{${Object.entries(facets).map(([f, x]) => `${str(f)}: ${x}`).join(', ')}}`;
    const calls = parts.map(([f, methods]) => {
      /** @type {Set<string>} */
      const shapes = new Set();
      if (methods.type !== 'ObjectExpression') throw unsupported(methods, 'a facet not written in place');
      const o = facets[f];
      const made_ = object(methods, o, env, {
        value: o,
        self: isKit ? { kind: 'this', inst, facets } : { kind: 'this', inst, self: o },
        guard: isKit && !guards ? null : interfaceOf(/** @type {Node} */ (parts.find((q) => q[0] === f))[2], env),
      });
      const procs = (made_.t === 'par' ? made_.ps : [made_]).flatMap((p) => {
        if (p.t !== 'contract' || p.name !== local(o)) return []; // messages come by way of INSTANCE
        const args = p.params.slice(0, -1).map((x) => x.slice(1));
        shapes.add(`[${args[0]}, ${args.length - 1}]`);
        return [contract(code, [`@${str(f)}`, `@[${args.join(', ')}]`, p.params[p.params.length - 1], inst.cell || '_', all], p.body)];
      });
      return { f, procs, shapes };
    });
    return {
      procs: calls.flatMap(({ procs }) => procs),
      calls: `{${calls.map(({ f, shapes }) => `${str(f)}: Set(${[...shapes].join(', ')})`).join(', ')}}`,
      facets: Object.keys(facets),
    };
  }

  /**
   * A new object of a class whose code can be replaced; compiles that code too.
   * @param {Exo} exo @param {Inst} inst @param {Env} env @param {{ cls: string, code: string, compiled?: { procs: Proc[], calls: string } }} dynamic
   * @param {string} st @param {string} ret @returns {Proc}
   */
  function instanceOf(exo, inst, env, dynamic, st, ret) {
    const compiled = classCode(exo, inst, env, dynamic.code);
    dynamic.compiled = compiled;
    /** @type {Record<string, string>} */
    const names = {};
    for (const f of compiled.facets) names[f] = fresh(sanitize(f).replace(/\W/g, '_'));
    const cell = fresh('state');
    const cls = fresh('cls');
    const all = facetsRecord(names);
    return for_([{ pats: [cls], chan: dynamic.cls, peek: true }], new_([cell, ...Object.values(names)], par(send(cell, [st]),
      send(INSTANCE, [`*${cls}`, `[${Object.entries(names).map(([f, x]) => `[${str(f)}, *${x}]`).join(', ')}]`, all, `*${cell}`,
        exo.kind === 'kit' ? all : bundled(names.self), `*${ret}`]))));
  }

  /**
   * Give the class of this label in its zone the code named `code`, and go on with the class's cell.
   * @param {Exo} exo @param {string} code @param {string} calls @param {Env} env @param {(cls: string, zone: string, label: string) => Proc} k
   */
  const register = (exo, code, calls, env, k) =>
    expr(/** @type {Node} */ (exo.zone), env, (z) => withName(z, 'zone', (zone) => expr(exo.tag, env, (l) => withName(l, 'label', (label) =>
      callLocal(zone, 'js2rho:class', [label, `*${code}`, calls], false, 'the zone', (cls) => k(cls, zone, label))))));

  /** Define a class, and go on once `name` makes its instances. @param {Exo} exo @param {string} name @param {Env} env @param {Next} next */
  function defineClass(exo, name, env, next) {
    /** @type {{ cls: string, code: string, compiled?: { procs: Proc[], calls: string } }} */
    const dynamic = { cls: fresh('class'), code: fresh('code') };
    const make = maker(exo, name, env, dynamic);
    if (!dynamic.compiled) throw unsupported(exo.init, 'an init that never returns');
    const { procs, calls } = dynamic.compiled;
    return new_([dynamic.cls, dynamic.code], par(...procs, make,
      register(exo, dynamic.code, calls, env, (cls) => par(send(dynamic.cls, [cls]), next()))));
  }

  /** The zone's one object of this label. @param {Exo} exo @param {Env} env @param {K} k */
  function defineOne(exo, env, k) {
    const code = fresh('code');
    const { procs, calls } = classCode(exo, stateless(), env, code);
    return new_([code], par(...procs, register(exo, code, calls, env, (cls, zone, label) =>
      callLocal(zone, 'js2rho:one', [label, cls], true, 'the zone', k))));
  }

  /** @param {Exo} exo @param {Env} env @returns {Record<string, Node> | null} a guard for each facet */
  function kitGuards(exo, env) {
    const b = exo.guard.type === 'Identifier' ? lookup(env, exo.guard) : null;
    if (b && b.kind === 'proc' && b.rho === 'Nil') return null;
    const n = b && b.kind === 'guard' ? unwrap(b.node, b.env) : unwrap(exo.guard, env);
    if (n.type !== 'ObjectExpression') throw unsupported(exo.guard, 'a kit guard that is not a record of interfaces');
    /** @type {Record<string, Node>} */
    const out = {};
    for (const p of n.properties) out[keyOf(p)] = p.value;
    for (const p of exo.methods.properties) {
      if (!Object.hasOwn(out, keyOf(p))) throw unsupported(p, `facet ${keyOf(p)} without a guard`);
    }
    return out;
  }

  // ---------------------------------------------------------------- statements

  /**
   * @typedef {{ done: K | null, onResult?: (n: Node, env: Env, k: K) => Proc | null, loop?: { again: Next, stop?: Next } }} Ctx what `return`, `continue` and `break` do
   * @typedef {() => Proc} Next what runs after a statement that falls through
   */

  /**
   * Bind the value `v` to the JS pattern `pat`.
   * @param {Node} pat @param {string} v @param {Env} env @param {() => Proc} body
   * @returns {Proc}
   */
  function bindPattern(pat, v, env, body) {
    switch (pat.type) {
      case 'AssignmentPattern':
        return withDefault(v, pat.right, env, (x) => bindPattern(pat.left, x, env, body));
      case 'Identifier': {
        if (v.startsWith('*') && VAR.test(v.slice(1))) {
          env.set(pat.name, { kind: 'name', rho: v.slice(1) });
          return body();
        }
        if (VAR.test(v) && !['Nil', 'true', 'false'].includes(v)) {
          env.set(pat.name, { kind: 'proc', rho: v });
          return body();
        }
        const x = nameFor(pat.name);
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
          { pat: '_', body: raise('destructuring', errorValue(`"not a list of at least ${fixed.length} elements"`, 'TypeError')) },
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
    /** @param {string} jsName @param {{ arity?: number, min?: number, maker?: 'class' | 'kit' }} [more] */
    const declare = (jsName, more = {}) => {
      const x = nameFor(jsName);
      env.set(jsName, { kind: 'name', rho: x, ...more });
      names.push(x);
    };
    const signature = (/** @type {Node} */ f) => ({ arity: f.params.length, min: required(f.params) });
    // functions first: an object may name them as its methods
    for (const s of stmts) {
      if (s.type === 'FunctionDeclaration' && s.id) declare(s.id.name, signature(s));
      if (s.type === 'VariableDeclaration' && s.kind === 'const') {
        for (const d of s.declarations) {
          if (d.id.type === 'Identifier' && isFunctionNode(d.init)) declare(d.id.name, signature(d.init));
        }
      }
    }
    for (const s of stmts) {
      if (s.type === 'VariableDeclaration' && s.kind === 'const') {
        for (const d of s.declarations) {
          if (d.id.type !== 'Identifier' || isFunctionNode(d.init)) continue;
          const exo = exoForm(d.init, hoistEnv(env, stmts));
          if (exo && exo.kind === 'one' && upgradable && exo.zone) {
            // the zone may have the object already, so which it is is known only when this runs
            const x = nameFor(d.id.name);
            env.set(d.id.name, { kind: 'cell', rho: x, object: true });
            names.push(x);
          } else if (exo && exo.kind === 'one') {
            const x = nameFor(d.id.name);
            env.set(d.id.name, { kind: 'bundled', rho: x });
            names.push(x);
          } else if (exo) declare(d.id.name, { maker: exo.kind === 'kit' ? 'kit' : 'class' });
          else if (methodSuite(d.init, env)) declare(d.id.name);
        }
      }
    }
    return names;
  }

  /**
   * `env`, in which the names that `stmts` declare are known, if not yet what they are.
   * @param {Env} env @param {Node[]} stmts @returns {Env}
   */
  function hoistEnv(env, stmts) {
    const e = new Map(env);
    for (const s of stmts) {
      if (s.type !== 'VariableDeclaration') continue;
      for (const d of s.declarations) {
        if (d.id.type === 'Identifier' && !e.has(d.id.name)) e.set(d.id.name, { kind: 'proc', rho: 'Nil' });
      }
    }
    return e;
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
        const { done } = ctx;
        if (!done) throw unsupported(s, 'return outside a function');
        if (!s.argument) return release(() => done('Nil'));
        return returnValue(s.argument, env, ctx);
      }
      case 'BlockStatement':
        return block(s.body, env, ctx, next);
      case 'IfStatement': {
        const no = (/** @type {Next} */ n) => (s.alternate ? stmt(s.alternate, new Map(env), ctx, n, assigned) : n());
        const yes = (/** @type {Next} */ n) => stmt(s.consequent, new Map(env), ctx, n, assigned);
        // what follows a branch that always leaves runs only after the other one, so it goes there
        const gone = () => Nil;
        if (leaves(s.consequent)) return choose(s.test, env, () => yes(gone), () => no(next));
        if (s.alternate && leaves(s.alternate)) return choose(s.test, env, () => yes(next), () => no(gone));
        return branch(next, (n) => choose(s.test, env, () => yes(n), () => no(n)));
      }
      case 'ForOfStatement':
        return forOf(s, env, ctx, next, assigned);
      case 'ContinueStatement':
        if (!ctx.loop || s.label) throw unsupported(s, 'continue outside a for…of, or with a label');
        return ctx.loop.again();
      case 'BreakStatement':
        if (!ctx.loop || !ctx.loop.stop || s.label) throw unsupported(s, 'break in this place');
        return ctx.loop.stop();
      case 'SwitchStatement': {
        // a `break` here ends the switch, which js2rho knows only at the end of a case
        const inSwitch = ctx.loop ? { ...ctx, loop: { again: ctx.loop.again } } : ctx;
        return expr(s.discriminant, env, (d) =>
          branch(next, (n) => {
            const cases = s.cases.map((/** @type {Node} */ c) => ({
              pat: c.test ? casePattern(c.test) : '_',
              body: block(c.consequent.filter((/** @type {Node} */ x) => x.type !== 'BreakStatement'), env, inSwitch, n),
            }));
            if (!s.cases.some((/** @type {Node} */ c) => !c.test)) cases.push({ pat: '_', body: n() });
            return match(`(${d})`, cases);
          }));
      }
      case 'ThrowStatement':
        return expr(s.argument, env, (v) => raise('throw', v));
      case 'TryStatement': {
        if (s.finalizer) throw unsupported(s.finalizer, 'finally');
        const handlerParam = s.handler.param;
        if (handlerParam && handlerParam.type !== 'Identifier') throw unsupported(handlerParam, 'catch pattern');
        return branch(next, (n) => {
          const caught = fresh('caught');
          const ev = fresh('err');
          // the throw may come before or after an await, so it says whom to give the turn to
          const to = giver && giver.changes ? { ...giver, to: fresh('giveTo') } : null;
          const body = withHandler((e) => send(caught, to && giver ? [e, giver.to] : [e]), () =>
            block(s.block.body, env, ctx, n));
          const cenv = new Map(env);
          if (handlerParam) cenv.set(handlerParam.name, { kind: 'proc', rho: ev });
          const onCatch = withHeld(null, () => withGiver(to || giver, () => block(s.handler.body.body, cenv, ctx, n)));
          return new_([caught], par(body, for_([{ pats: [`@${ev}`, ...(to ? [`@${to.to}`] : [])], chan: caught }], onCatch)));
        });
      }
      default:
        throw unsupported(s, s.type);
    }
  }

  /**
   * Go on with `yes` or `no` by whether JS counts `v` as true. Rholang's `if` takes only a Bool and
   * stops the program on anything else, so unless `v` is surely one, match JS's falsy values.
   * @param {string} v @param {boolean} bool @param {() => Proc} yes @param {() => Proc} no @returns {Proc}
   */
  const test = (v, bool, yes, no) => (bool ? if_(v, yes(), no())
    : match(paren(v), [{ pat: 'false \\/ Nil \\/ 0 \\/ ""', body: no() }, { pat: '_', body: yes() }]));

  /** `if (n) yes else no` @param {Node} n @param {Env} env @param {() => Proc} yes @param {() => Proc} no @returns {Proc} */
  function choose(n, env, yes, no) {
    if (n.type === 'UnaryExpression' && n.operator === '!' && !isBoolean(n, env)) return choose(n.argument, env, no, yes);
    return expr(n, env, (c) => test(c, isBoolean(n, env), yes, no));
  }

  /** Is `n` surely a boolean? @param {Node} n @param {Env} env @returns {boolean} */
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
      case 'CallExpression':
        return n.callee.type === 'MemberExpression' && !n.callee.computed && n.callee.object.type === 'Identifier' &&
          isBuiltin(env, n.callee.object.name, 'Number');
      default:
        return false;
    }
  }

  /**
   * Does `s` always leave, by return, throw, or (in a loop) continue or break, so that nothing
   * after it runs?
   * @param {Node} s @returns {boolean}
   */
  function leaves(s) {
    switch (s.type) {
      case 'ReturnStatement':
      case 'ThrowStatement':
      case 'ContinueStatement':
      case 'BreakStatement':
        return true;
      case 'BlockStatement':
        return s.body.length > 0 && leaves(s.body[s.body.length - 1]);
      case 'IfStatement':
        return !!s.alternate && leaves(s.consequent) && leaves(s.alternate);
      default:
        return false;
    }
  }

  /**
   * `for (const x of xs) body` as a recursive contract over the list: `[]` ends the loop, and
   * `[x ...rest]` runs the body, whose end, or a `continue`, goes around again with `rest`. All in
   * the caller's turn, except where the body awaits. A `return` leaves the loop waiting forever.
   * @param {Node} s @param {Env} env @param {Ctx} ctx @param {Next} next @param {Set<string>} assigned
   * @returns {Proc}
   */
  function forOf(s, env, ctx, next, assigned) {
    if (s.await) throw unsupported(s, 'for await');
    const decl = s.left;
    if (decl.type !== 'VariableDeclaration' || decl.declarations.length !== 1) {
      throw unsupported(s.left, 'for…of over anything but a fresh const or let');
    }
    const { id } = decl.declarations[0];
    if (declaredIn(id).some((x) => assigned.has(x))) throw unsupported(decl, 'assignment to the variable of a for…of');
    return expr(s.right, env, (xs) => release(() => {
      const loop = fresh('loop');
      const end = fresh('done');
      const elt = fresh('elt');
      const more = fresh('rest');
      const list = fresh('list');
      // both ways on say whom to give the turn to, since the body may await
      const head = joinPoint();
      const exit = joinPoint();
      const again = () => head.done(loop, [more]);
      const stop = () => exit.done(end, exit.pats.length ? [] : ['Nil']);
      const bodyEnv = new Map(env);
      return new_([loop, end], par(
        contract(loop, [`@${list}`, ...head.pats], head.rest(() => match(list, [
          { pat: '[]', body: stop() },
          { pat: `[${elt} ...${more}]`,
            body: bindPattern(id, elt, bodyEnv, () => {
              if (isOutside(s.right, env)) markOutside(id, bodyEnv);
              return stmt(s.body, bodyEnv, { ...ctx, loop: { again, stop } }, again, assigned);
            }) },
          { pat: '_', body: raise('for…of', errorValue('"for…of over something that is not a list"', 'TypeError')) },
        ]))),
        head.done(loop, [xs]),
        for_([{ pats: exit.pats.length ? exit.pats : ['_'], chan: end }], exit.rest(next)),
      ));
    }));
  }

  /** The variables a pattern binds. @param {Node} pat @returns {string[]} */
  function declaredIn(pat) {
    switch (pat && pat.type) {
      case 'Identifier': return [pat.name];
      case 'AssignmentPattern': return declaredIn(pat.left);
      case 'RestElement': return declaredIn(pat.argument);
      case 'ArrayPattern': return pat.elements.flatMap(declaredIn);
      case 'ObjectPattern': return pat.properties.flatMap((/** @type {Node} */ p) => declaredIn(p.value));
      default: return [];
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
    const { after, done, pats, rest: go } = joinPoint();
    const rest = go(next);
    // If only an answer is left to send, each branch sends it, after putting back the state.
    const left = (rest.t === 'par' ? rest.ps : [rest]).filter((p) =>
      !(after && p.t === 'send' && p.chan === after.inst.cell && p.args[0] === after.v));
    const [last] = left;
    if (left.length === 0 || last.t === 'nil') return body(() => release(() => Nil));
    if (left.length === 1 && last.t === 'send' && last.args.every((a) => /^[\w"*]+$/.test(a))) {
      return body(() => release(() => last));
    }
    const j = fresh('j');
    return new_([j], par(body(() => done(j, pats.length ? [] : ['Nil'])),
      for_([{ pats: pats.length ? pats : ['_'], chan: j }], rest)));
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

      // const { state, self } = this;
      if (init && init.type === 'ThisExpression') return bindThis(id, init, env, rest);
      if (init && id.type === 'Identifier') {
        const inst = stateOf(init, env);
        const facets = facetsOf(init, env);
        if (inst) env.set(id.name, { kind: 'state', inst });
        else if (facets) env.set(id.name, { kind: 'facets', facets });
        if (inst || facets) return rest();
      }
      const from = init && id.type === 'ObjectPattern' && stateOf(init, env);
      if (from) return bindState(id, from, env, rest);
      if (init && id.type === 'Identifier' && s.kind === 'const' && isGuard(init, env)) {
        env.set(id.name, { kind: 'guard', node: init, env: new Map(env) });
        return rest();
      }

      if (id.type === 'Identifier') {
        const hoisted = env.get(id.name);
        if (s.kind === 'const' && hoisted && hoisted.kind === 'name') {
          const exo = exoForm(init, env);
          if (exo && upgradable && exo.zone) return defineClass(exo, hoisted.rho, env, rest);
          if (exo) return par(maker(exo, hoisted.rho, env), rest());
          if (isFunctionNode(init)) return par(fn(init, hoisted.rho, new Map(env)), rest());
          const suite = methodSuite(init, env);
          if (suite === 'unf') return rest(); // `new x` is the whole definition
          if (suite) return par(object(suite, hoisted.rho, env, { outside: isFar(init, env) }), rest());
        }
        if (s.kind === 'const' && hoisted && hoisted.kind === 'cell' && upgradable) {
          const exo = exoForm(init, env);
          if (exo && exo.kind === 'one' && exo.zone) return defineOne(exo, env, (o) => par(send(hoisted.rho, [o]), rest()));
        }
        if (s.kind === 'const' && hoisted && hoisted.kind === 'bundled') {
          const exo = exoForm(init, env);
          if (exo) return par(single(exo, hoisted.rho, env), rest());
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
            env.set(id.name, { kind: 'cell', rho: cell, outside: !!init && isOutside(init, env) });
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
      const outside = isOutside(init, env);
      const isObj = id.type === 'Identifier' && isObject(init, env);
      const data = id.type === 'Identifier' && s.kind === 'const' && isData(init, env);
      return expr(init, env, (v) => bindPattern(id, v, env, () => {
        const b = (isObj || data) && env.get(id.name);
        if (b && b.kind === 'proc') env.set(id.name, { ...b, object: isObj, data });
        if (outside) markOutside(id, env);
        return rest();
      }));
    };
    return go(0);
  }

  /** `const { state, self, facets: { a } } = this` @param {Node} pat @param {Node} self @param {Env} env @param {Next} next */
  function bindThis(pat, self, env, next) {
    if (pat.type !== 'ObjectPattern') throw unsupported(self, '`this` as a value');
    /** @type {Next} */
    let go = next;
    for (const p of [...pat.properties].reverse()) {
      const rest = go;
      const name = keyOf(p);
      const part = { type: 'MemberExpression', object: self, property: { type: 'Identifier', name }, loc: p.loc };
      const inst = stateOf(part, env);
      const facets = facetsOf(part, env);
      if (!inst && !facets && name !== 'self') throw unsupported(p, `this.${name}`);
      go = () => {
        if (p.value.type === 'Identifier') {
          if (inst) env.set(p.value.name, { kind: 'state', inst });
          else if (facets) env.set(p.value.name, { kind: 'facets', facets });
          else env.set(p.value.name, { kind: 'bundled', rho: /** @type {string} */ (exoName(part, env)) });
          return rest();
        }
        if (inst && p.value.type === 'ObjectPattern') return bindState(p.value, inst, env, rest);
        if (!facets || p.value.type !== 'ObjectPattern') throw unsupported(p, 'this pattern for `this`');
        for (const q of p.value.properties) {
          if (q.value.type !== 'Identifier' || !Object.hasOwn(facets, keyOf(q))) throw unsupported(q, `no facet ${keyOf(q)}`);
          env.set(q.value.name, { kind: 'bundled', rho: facets[keyOf(q)] });
        }
        return rest();
      };
    }
    return go();
  }

  /** `const { a, b } = this.state` @param {Node} pat @param {Inst} inst @param {Env} env @param {Next} next */
  function bindState(pat, inst, env, next) {
    return acquire(inst, (st) => bindPattern(pat, st, env, () => {
      for (const p of pat.properties) {
        const b = p.value.type === 'Identifier' && inst.objects.has(keyOf(p)) && env.get(p.value.name);
        if (b && b.kind === 'proc') env.set(p.value.name, { ...b, object: true });
        if (inst.outside.has(keyOf(p))) markOutside(p.value, env);
      }
      return next();
    }));
  }

  /**
   * `this.state.f = e`, `+=`, `++`. The new state is a new map; it goes back in the cell when the
   * method next waits, or ends.
   * @param {Node} e @param {Node} target @param {Env} env @param {Next} next
   */
  function assignState(e, target, env, next) {
    if (e.type === 'AssignmentExpression' && e.operator !== '=' && !isSync(e.right, env)) {
      return assignState(spelledOut(e), target, env, next);
    }
    const inst = stateOf(target.object, env);
    if (!inst) throw unsupported(target, 'assignment to a property');
    const f = fieldName(target);
    if (inst.fields && !inst.fields.has(f)) throw unsupported(target, `state has no field ${f}; init must make it`);
    if (e.type === 'AssignmentExpression' && isOutside(e.right, env)) inst.outside.add(f);
    const update = (/** @type {string} */ right) => acquire(inst, (st) => {
      const op = e.type === 'UpdateExpression' ? e.operator[0]
        : e.operator !== '=' && binop({ operator: e.operator.slice(0, -1), left: e.left, right: e.right });
      const v = fresh('st');
      const nv = op ? `(${st}.get(${str(f)}) ${op} ${right})` : right;
      return match(`(${st}.set(${str(f)}, ${nv}))`,
        [{ pat: v, body: withHeld({ .../** @type {Held} */ (inHand), v }, next) }]);
    });
    return e.type === 'UpdateExpression' ? update('1') : expr(e.right, env, update);
  }

  /**
   * An expression evaluated for its effect.
   * @param {Node} e @param {Env} env @param {Next} next
   */
  function exprStmt(e, env, next) {
    if (e.type === 'AssignmentExpression' || e.type === 'UpdateExpression') {
      const target = e.type === 'AssignmentExpression' ? e.left : e.argument;
      if (target.type === 'MemberExpression') return assignState(e, target, env, next);
      if (target.type !== 'Identifier') throw unsupported(target, `assignment to ${target.type}`);
      const b = lookup(env, target);
      if (b.kind !== 'cell') throw unsupported(target, `assignment to ${target.name}`);
      const cell = b.rho;
      if (e.type === 'AssignmentExpression' && e.operator !== '=' && !isSync(e.right, env)) return exprStmt(spelledOut(e), env, next);
      const old = fresh(sanitize(target.name));
      if (e.type === 'UpdateExpression') {
        const op = e.operator === '++' ? '+' : '-';
        return for_([{ pats: [`@${old}`], chan: cell }], par(send(cell, [`(${old} ${op} 1)`]), next()));
      }
      const states = statesIn(e.right, env);
      if (isSync(e.right, env) && states.length === 1 && !(inHand && inHand.inst === states[0])) {
        // take the state first: nothing may wait while it holds a variable's cell
        return acquire(states[0], () => exprStmt(e, env, next));
      }
      if (isSync(e.right, env) && states.length <= 1) {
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
        const op = e.operator !== '=' && binop({ operator: e.operator.slice(0, -1), left: e.left, right: e.right });
        return for_([{ pats: [op ? `@${old}` : '_'], chan: cell }], par(send(cell, [op ? `(${old} ${op} ${v})` : v]), next()));
      });
    }
    // E(x)(args): send on a channel, which gives no answer.
    // E(x).m(args): the method will answer, but nobody waits for it.
    if (isSend(e, env)) {
      return sending(e, env, (chan, vs) => {
        if (e.callee.type !== 'MemberExpression') return par(send(chan, vs), next());
        const r = fresh('ignored');
        return par(new_([r], send(chan, [...vs, `*${r}`])), next());
      });
    }
    return expr(e, env, () => next());
  }

  /** `x += e` as `x = x + e`, which reads x before it evaluates e. @param {Node} e @returns {Node} */
  const spelledOut = (e) => ({
    ...e, operator: '=', right: { type: 'BinaryExpression', operator: e.operator.slice(0, -1), left: e.left, right: e.right, loc: e.loc },
  });

  /** The instances whose state `n` reads. @param {Node} n @param {Env} env @returns {Inst[]} */
  function statesIn(n, env) {
    /** @type {Set<Inst>} */
    const out = new Set();
    /** @param {any} x */
    const walk = (x) => {
      if (!x || typeof x !== 'object') return;
      if (Array.isArray(x)) {
        x.forEach(walk);
        return;
      }
      if (x.type === 'MemberExpression') {
        const inst = stateOf(x.object, env);
        if (inst) out.add(inst);
      }
      for (const key of Object.keys(x)) if (key !== 'loc') walk(x[key]);
    };
    walk(n);
    return [...out];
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
        const b = c.type === 'Identifier' ? env.get(c.name)
          : c.type === 'MemberExpression' && c.object.type === 'Identifier' ? env.get(c.object.name) : undefined;
        const builtin = !!b && b.kind === 'builtin' && b.name !== 'makeHeapZone' && !exoForm(x, env);
        const dataMethod = c.type === 'MemberExpression' && !c.computed && isDataMethod(c.property.name, x.arguments.length) &&
          !isObject(c.object, env) && (isData(c.object, env) || !maybeMethod(c.property.name));
        if (!builtin && !dataMethod) sync = false;
      }
      for (const key of Object.keys(x)) if (key !== 'loc') walk(x[key]);
    };
    walk(n);
    return sync;
  }

  // ---------------------------------------------------------------- module

  /** Does `n` define functions or await? @param {any} n @returns {boolean} */
  function needsTurn(n) {
    if (!n || typeof n !== 'object') return false;
    if (Array.isArray(n)) return n.some(needsTurn);
    return isFunctionNode(n) || n.type === 'FunctionDeclaration' || n.type === 'AwaitExpression' ||
      n.type === 'CallExpression' && n.callee.name === 'makeHeapZone' ||
      Object.keys(n).some((key) => key !== 'loc' && needsTurn(n[key]));
  }

  /** Collect the names of the methods that objects defined in `n` have. @param {any} n */
  function collectMethods(n) {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) {
      n.forEach(collectMethods);
      return;
    }
    if (n.type === 'ObjectExpression') {
      for (const p of n.properties) {
        if (p.type === 'Property' && !p.computed && (isFunctionNode(p.value) || p.value.type === 'Identifier')) methodNames.add(keyOf(p));
      }
    }
    if (n.type === 'MemberExpression' && !n.computed && /^(weakM|m)apStore$/.test(n.property.name)) {
      STORE_METHODS.forEach((m) => methodNames.add(m));
    }
    for (const key of Object.keys(n)) if (key !== 'loc') collectMethods(n[key]);
  }

  /**
   * The imports of a module, and the rest of it.
   * @param {Module} mod @param {(spec: string, name: string) => Binding | null} exported
   * @param {boolean} linking
   * @returns {{ env: Env, imports: Decl[], body: Node[], exports: Array<[string, string]> }} `exports` are local and exported names
   */
  function open({ file, prog }, exported, linking) {
    /** @type {Env} */
    const env = new Map([
      ['console', { kind: 'builtin', name: 'console' }],
      ['Object', { kind: 'builtin', name: 'Object' }],
      ['harden', { kind: 'builtin', name: 'harden' }],
      ['Number', { kind: 'builtin', name: 'Number' }],
      ...ERRORS.map((name) => /** @type {[string, Binding]} */ ([name, { kind: 'builtin', name }])),
    ]);
    /** @type {Decl[]} */
    const imports = [];
    /** @type {Node[]} */
    const body = [];
    /** @type {Array<[string, string]>} */
    const exports = [];
    for (const s of prog.body) {
      if (s.type === 'ExportNamedDeclaration' && linking) {
        if (s.source) throw unsupported(s, 'export … from');
        if (s.declaration) exports.push(...declaredNames(s.declaration).map((x) => /** @type {[string, string]} */ ([x, x])));
        else exports.push(...s.specifiers.map((/** @type {Node} */ sp) => [sp.local.name, sp.exported.name]));
      }
      if (s.type !== 'ImportDeclaration') {
        if (!(s.type === 'ExportNamedDeclaration' && !s.declaration && linking)) body.push(s);
        continue;
      }
      const spec = s.source.value;
      if (isLinked(spec)) {
        if (!linking) throw unsupported(s, `import from ${spec}: link the program with compileProgram`);
        for (const sp of s.specifiers) {
          if (sp.type !== 'ImportSpecifier') throw unsupported(sp, `import from ${spec}: use named imports`);
          const b = exported(spec, sp.imported.name);
          if (!b) throw Error(`${file}:${sp.loc.start.line}:${sp.loc.start.column}: ${spec} has no export named ${sp.imported.name}`);
          env.set(sp.local.name, b);
        }
        continue;
      }
      if (spec.startsWith('rho:')) {
        if (s.specifiers.length !== 1 || s.specifiers[0].type !== 'ImportDefaultSpecifier') {
          throw unsupported(s, `import from ${spec}: use a default import`);
        }
        const x = nameFor(s.specifiers[0].local.name);
        imports.push([x, spec]);
        env.set(s.specifiers[0].local.name, { kind: 'name', rho: x, foreign: true });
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
    return { env, imports, body, exports };
  }

  /**
   * A primitive module: its Rholang, and for each function it exports, contracts that take calls
   * in the vat. Its own code needs no turn.
   * @param {Module} mod @param {Map<string, Binding>} exports filled in @param {Next} next @returns {Proc}
   */
  function primitive({ prog, rho = '' }, exports, next) {
    /** @type {Map<string, string>} */
    const names = new Map();
    /** @type {Proc[]} */
    const entries = [];
    /** @type {Map<string, Node>} */
    const inits = new Map();
    for (const s of prog.body) {
      const d = s.type === 'ExportNamedDeclaration' ? s.declaration : s;
      if (d && d.type === 'FunctionDeclaration') inits.set(d.id.name, d);
      if (d && d.type === 'VariableDeclaration') for (const x of d.declarations) if (x.id.type === 'Identifier') inits.set(x.id.name, x.init);
    }
    for (const name of exportedNames(prog)) {
      const f = inits.get(name);
      if (!f || !(isFunctionNode(f) || f.type === 'FunctionDeclaration')) continue; // not in the Rholang version
      const x = fresh(sanitize(name));
      names.set(name, x);
      const min = required(f.params);
      exports.set(name, { kind: 'name', rho: x, arity: f.params.length, min });
      for (let n = min; n <= f.params.length; n += 1) {
        const as = Array.from({ length: n }, () => fresh('a'));
        const r = fresh('ret');
        entries.push(contract(local(`*${x}`), [...as.map((a) => `@${a}`), r], send(x, [...as, `*${r}`])));
      }
    }
    const renamed = rename(rho, names);
    if (renamed.includes(OWN)) oursUsed = true;
    // likewise the zones of lib/zone.js, which endo/heapZone.rho passes on: include them if they are named
    if (renamed.includes(ZONE)) zoneUsed = true;
    called = true;
    return new_([...names.values()], par(raw(renamed), ...entries, next()));
  }

  /**
   * Say in which file an error is, unless it says so already or is in the entry, `''`.
   * @template T @param {string} file @param {() => T} thunk @returns {T}
   */
  const inFile = (file, thunk) => {
    const saved = currentFile;
    currentFile = file;
    try {
      return thunk();
    } catch (err) {
      if (!err.located) {
        if (file) err.message = `${file}:${err.message}`;
        err.located = true;
      }
      throw err;
    } finally {
      currentFile = saved;
    }
  };

  /**
   * Rholang text with other names. @param {string} text @param {Map<string, string>} names
   */
  const rename = (text, names) => text.split(/("[^"]*"|`[^`]*`|\/\/.*)/).map((part, i) =>
    (i % 2 ? part : part.replace(/[A-Za-z_][\w']*/g, (id) => names.get(id) || id))).join('');

  /**
   * Long functions nest too deep for rholo's parser. Each `new` costs a lot of that depth, so those
   * that can move go to the top of their contract; what is still too deep after that goes in a
   * contract of its own.
   * @param {Proc} proc @returns {{ flat: Proc, rests: Proc[], chans: string[] }} those contracts, and their names
   */
  const flatten = (proc) => {
    const { hoisted, proc: flatter } = hoistNews(proc, (x) => made.has(x));
    /** @type {string[]} */
    const chans = [];
    /** @type {Proc[]} */
    const rests = [];
    const chan = () => {
      chans.push(fresh('rest'));
      return chans[chans.length - 1];
    };
    return { flat: outline(new_(hoisted, flatter), new Map(), chan, (p) => rests.push(p), 80), rests, chans };
  };
  const refuse = (/** @type {string} */ what) => Error(`js2rho: ${what}`);

  /**
   * The statements of an imported module; `exports` is filled in when they have run.
   * @param {Module} mod @param {(mod: Module) => ReturnType<typeof open>} opened
   * @param {Map<string, Binding>} exports @param {Next} next @returns {Proc}
   */
  const moduleBody = (mod, opened, exports, next) => withImported(true, () => inFile(mod.file, () => {
    const { env, body, exports: names } = opened(mod);
    const stmts = body.map((s) => {
      if (s.type === 'ExportDefaultDeclaration') throw unsupported(s, 'export default outside the entry module');
      return s.type === 'ExportNamedDeclaration' ? s.declaration : s;
    });
    const top = hoist(stmts, env);
    return new_(top, seq(stmts, 0, env, { done: null }, () => {
      for (const [local_, name] of names) exports.set(name, lookup(env, { name: local_ }));
      return next();
    }, assignedNames(stmts)));
  }));

  // Modules compiled apart. What a module exports is a name or a value, and what the compiler knows
  // about it (a Binding) but for the variable that holds it. The code that makes it sends the first
  // to the code that uses it, which binds it to a variable of its own.

  /** the calls that names from modules compiled apart take @type {Map<string, Set<string>>} */
  const elsewhere = new Map();
  /** @param {Binding} b is it a variable, so not only known to the compiler? @returns {b is Binding & { rho: string }} */
  const isVariable = (b) => 'rho' in b;
  /** @param {Binding & { rho: string }} b @returns {string} what to send for it */
  const sent = (b) => (b.kind === 'proc' ? b.rho : `*${b.rho}`);
  /** A variable here for an export of a unit. @param {string} name @param {Export} e @returns {{ binding: Binding, pats: string[] }} */
  const received = (name, { binding, shapes }) => {
    if (!isVariable(binding)) return { binding, pats: [] };
    const x = fresh(sanitize(name));
    if (shapes) elsewhere.set(x, shapes);
    return { binding: /** @type {Binding} */ ({ ...binding, rho: x }), pats: [binding.kind === 'proc' ? `@${x}` : x] };
  };

  /**
   * Set up a deployed module in this vat, in this turn.
   * @param {Unit} unit @param {Map<string, string>} makers @param {Map<string, Map<string, Binding>>} exportsOf @param {Next} next @returns {Proc}
   */
  function setUp(unit, makers, exportsOf, next) {
    called = true;
    const here = (/** @type {string} */ file) => /** @type {Map<string, Binding>} */ (exportsOf.get(file));
    const args = unit.imports.map(([file, name]) => sent(/** @type {any} */ (here(file).get(name))));
    const failed = fresh('failed');
    const pats = [`@${failed}`];
    for (const [name, e] of unit.exports) {
      const it = received(name, e);
      here(unit.file).set(name, it.binding);
      pats.push(...it.pats);
    }
    const r = fresh('r');
    return new_([r], par(send(`@${makers.get(unit.digest)}`, [...unit.runtime.map((x) => `*${x}`), ...args, `*${r}`]),
      for_([{ pats, chan: r }], checked(failed, next))));
  }

  /**
   * Compile a module apart from the programs that will use it.
   * @param {Module} mod @param {Map<string, Unit>} units the modules it imports, among others
   * @param {(text: string) => string} digest @returns {Unit}
   */
  function unit(mod, units, digest) {
    isVat = true;
    oursUsed = true;
    methodsUnknown = true;
    /** @type {Decl[]} */
    let sysImports = [];
    /** @type {Unit['imports']} */
    const imports = [];
    /** @type {string[]} */
    const params = [];
    /** @type {Map<string, Binding>} */
    const exports = new Map();
    /** @type {Map<string, Binding>} */
    const imported_ = new Map();
    const opened = () => {
      const it = open(mod, (spec, name) => {
        const file = resolve(mod.file, spec);
        const key = `${file} ${name}`;
        const from = units.get(file);
        const e = from && from.exports.get(name);
        if (!e) return null;
        const had = imported_.get(key);
        if (had) return had;
        const { binding, pats } = received(name, e);
        imported_.set(key, binding);
        if (pats.length) imports.push([file, name]);
        params.push(...pats);
        return binding;
      }, true);
      sysImports = it.imports;
      return it;
    };
    const ret = fresh('ret');
    const variables = () => [...exports.values()].filter(isVariable);
    const done = () => release(() => send(ret, ['Nil', ...variables().map(sent)]));
    // a throw while the module is set up answers no exports, but has a place for each
    /** @type {Array<Proc & { t: 'send' }>} */
    const failures = [];
    const fail = (/** @type {string} */ e) => {
      const p = /** @type {Proc & { t: 'send' }} */ (send(ret, [thrown(e)]));
      failures.push(p);
      return p;
    };
    const body = withGiver({ to: `*${TURN}`, answer: 'Nil', changes: false }, () => withHandler(fail, () =>
      (mod.rho !== undefined ? primitive(mod, exports, done) : moduleBody(mod, opened, exports, done))));
    for (const p of failures) p.args.push(...variables().map(() => 'Nil'));
    for (const [name, b] of exports) {
      if (!isVariable(b) && b.kind !== 'builtin') throw Error(`${mod.file}: cannot share the export ${name} (${b.kind})`);
    }
    const { proc, shapes } = ours(body, true, fresh, refuse, elsewhere);
    const { flat, rests, chans } = flatten(proc);
    const inner = new_([...sysImports, ...sys, ...chans], par(...rests, flat));
    const text = JSON.stringify(inner);
    /** @type {Array<[string, () => Proc]>} */
    const runtime = [
      ...[VAT, TURN, NEXT, SETTLE, PROMISE, ANSWER, REMOTE, OURS, THROW, TAGGED].map((x) => /** @type {[string, () => Proc]} */ ([x, vatRuntime])),
      [OWN, ownRuntime], [ZONE, () => zoneRuntime(upgradable)], [ARRAYS, () => raw(ARRAYS_RHO)],
      ...(upgradable ? [/** @type {[string, () => Proc]} */ ([INSTANCE, () => upgradeRuntime('', '', [])])] : []),
    ];
    const used = runtime.filter(([x]) => new RegExp(`\\b${x}\\b`).test(text));
    const printed = print(contract('maker', [...used.map(([x]) => x), ...params, ret], inner));
    return {
      file: mod.file,
      exports: new Map([...exports].map(([name, binding]) =>
        [name, { binding, shapes: isVariable(binding) && binding.kind !== 'proc' ? shapes(binding.rho) : undefined }])),
      runtime: used.map(([x]) => x),
      imports,
      text: printed,
      // the code counts on that of the runtime it is given, so another version of that is other code
      digest: digest([printed, ...new Set([vatRuntime, ...used.map(([, code]) => code)].map((code) => print(code())))].join('\n')),
    };
  }

  /**
   * @param {Module[]} mods in the order they run; the last is the entry
   * @param {boolean} [linking] are relative imports and named exports allowed?
   * @param {{ names: string[], rho: string }} [smalltalk] the classes imported, and a program that answers them
   * @param {Map<string, Unit>} [units] the modules deployed in a library
   * @returns {Proc}
   */
  function program(mods, linking = false, smalltalk, units = new Map()) {
    const used = [...units.values()].flatMap((u) => u.runtime);
    if (vat && (mods[mods.length - 1].prog.body.some((/** @type {Node} */ s) => s.type === 'ExportDefaultDeclaration') ||
      !mods[mods.length - 1].prog.body.some(isRoot))) {
      throw Error('a vat that can be upgraded exports buildRootObject, and has no default export');
    }
    const answer = 'js2rho_smalltalk';
    for (const { prog } of mods) collectMethods(prog.body);
    const compile = () => {
      /** @type {Decl[]} */
      const imports = [];
      /** @type {Map<string, Map<string, Binding>>} */
      const exportsOf = new Map();
      /** @param {Module} mod */
      const opened = (mod) => {
        const it = open(mod, (spec, name) => {
          const file = resolve(mod.file, spec);
          const from = isSmalltalk(file) ? classes : exportsOf.get(file);
          return (from && from.get(name)) || null;
        }, linking);
        imports.push(...it.imports);
        return it;
      };
      /** @type {Map<string, Binding>} */
      const classes = new Map();
      /** Get the Smalltalk classes first. @param {Next} next @returns {Proc} */
      const withClasses = (next) => {
        if (!smalltalk) return next();
        const v = fresh('v');
        const xs = smalltalk.names.map((x) => fresh(sanitize(x)));
        smalltalk.names.forEach((x, i) => classes.set(x, { kind: 'proc', rho: xs[i], object: true, outside: true }));
        return for_([{ pats: [`@${v}`], chan: answer }], checked(v, () => match(v, [{ pat: `[${xs.join(', ')}]`, body: next() }]), remoteThrow));
      };
      /** @type {Map<string, string>} the makers of the units, by digest */
      const makers = new Map();
      /** Get the units from the registry next. @param {Next} next @returns {Proc} */
      const withUnits = (next) => [...new Set(mods.flatMap(({ uri }) => (uri === undefined ? [] : [uri])))]
        .reduceRight((/** @type {Next} */ then, uri) => () => {
          const own = mods.filter((m) => m.uri === uri).map(({ file }) => /** @type {Unit} */ (units.get(file)));
          const digests = [...new Set(own.map((u) => u.digest))];
          for (const d of digests) makers.set(d, fresh('maker'));
          const r = fresh('r');
          const lib = fresh('lib');
          return new_([r], par(send(useSys('js2rho_lookup', 'rho:registry:lookup'), [`\`${uri}\``, `*${r}`]),
            for_([{ pats: [`@${lib}`], chan: r }], match(lib, [
              { pat: `{${digests.map((d) => `${str(d)}: ${makers.get(d)}`).join(', ')} ..._}`, body: then() },
              { pat: 'Nil', body: raise('no library', errorValue(str(`no library is deployed at ${uri}`))) },
              { pat: '_', body: raise('other code', errorValue(str(`the library at ${uri} was compiled from other source, or by another version of js2rho, than this program's ${own[own.length - 1].file}`))) },
            ]))));
        }, next)();
      /** @type {{ answers: boolean }} */
      const main = { answers: mods[mods.length - 1].prog.body.some((/** @type {Node} */ s) => s.type === 'ExportDefaultDeclaration' || isRoot(s)) };
      /** @param {number} i @returns {Proc} */
      const from = (i) => {
        if (i === mods.length - 1) return withImported(false, () => inFile('', () => entry(opened(mods[i]), main, linking)));
        /** @type {Map<string, Binding>} */
        const exports = new Map();
        exportsOf.set(mods[i].file, exports);
        const unit = units.get(mods[i].file);
        if (unit) return setUp(unit, makers, exportsOf, () => from(i + 1));
        if (mods[i].rho !== undefined) return primitive(mods[i], exports, () => from(i + 1));
        return moduleBody(mods[i], opened, exports, () => from(i + 1));
      };
      // one process at the top catches whatever no try caught: it reports on stderr and, for a
      // main function, answers the deploy with {"js2rho:throw": e}, data for whoever reads it
      const top = (/** @type {string} */ e) =>
        par(send(useSys('stderr', 'rho:io:stderr'), [`["uncaught", ${e}]`]),
          upgradable ? send(ROLLBACK, [e, '*deployId', `*${VAT_CHANNEL}`])
            : par(main.answers ? send('deployId', [remoteThrow(e)]) : Nil, give()));
      // the program itself has the first turn; when it is done others may enter
      const proc = withGiver({ to: `*${TURN}`, answer: 'Nil', changes: false }, () => withHandler(top, () => withUnits(() => withClasses(() => from(0)))));
      return { proc, imports, answers: main.answers };
    };
    isVat = upgradable || !!smalltalk || units.size > 0 || mods.some(({ prog, rho }) => rho !== undefined ||
      prog.body.some((/** @type {Node} */ s) => needsTurn(s.type === 'ExportDefaultDeclaration' ? s.declaration.body : s)));
    let result = compile();
    if (called && !isVat) {
      isVat = true;
      result = compile();
    }
    const { imports, answers } = result;
    zoneUsed ||= upgradable || used.includes(ZONE);
    oursUsed ||= zoneUsed || units.size > 0;
    const { proc: enrolled } = ours(result.proc, oursUsed, fresh, refuse, elsewhere);
    if (answers && /"(chan":"|\*)deployId"/.test(JSON.stringify(enrolled))) {
      useSys('deployId', 'rho:rchain:deployId');
    }
    /** @type {Decl[]} */
    const sysDecls = [...sys.entries()]
      .filter(([name]) => !imports.some((d) => d[0] === name))
      .map(([name, uri]) => /** @type {Decl} */ ([name, uri]));
    const { flat, rests, chans } = flatten(enrolled);
    if (vat) return vatProgram(vat, [...imports, ...sysDecls], chans, rests, flat);
    const text = JSON.stringify([flat, rests]);
    /** @type {Array<[boolean, string[], () => Proc]>} the parts of the runtime: used?, names, code */
    const runtime = [
      [isVat, [VAT, TURN, NEXT, SETTLE, PROMISE, ANSWER, REMOTE], vatRuntime],
      [oursUsed, [OURS], () => send(OURS, ['{}'])],
      [text.includes(OWN) || used.includes(OWN), [OWN], ownRuntime],
      [zoneUsed, [ZONE], zoneRuntime],
      [text.includes(`"${ARRAYS}"`) || used.includes(ARRAYS), [ARRAYS], () => raw(ARRAYS_RHO)],
      [isVat || text.includes(THROW), [THROW], () => Nil],
      [text.includes(TAGGED) || used.includes(TAGGED), [TAGGED], () => Nil],
      [!!smalltalk, [answer], () => raw(rename(smalltalk ? smalltalk.rho : '', new Map([['deployId', answer]])).replace(`${answer}(\`rho:rchain:deployId\`), `, ''))],
    ];
    const parts = runtime.filter(([is]) => is);
    return new_([...imports, ...sysDecls, ...parts.flatMap(([, names]) => names), ...chans],
      par(...parts.map(([, , code]) => code()), ...rests, flat));
  }

  /**
   * A vat whose code can be replaced, or the next version of one. All versions share one runtime.
   * @param {VatOptions} vat_ @param {Decl[]} decls @param {string[]} chans @param {Proc[]} rests
   * @param {Proc} flat the first turn @returns {Proc}
   */
  function vatProgram({ name = '', upgrade, digest }, decls, chans, rests, flat) {
    const shared = [VAT, TURN, NEXT, SETTLE, PROMISE, ANSWER, REMOTE, OURS, OWN, ZONE, ARRAYS, THROW, TAGGED,
      INSTANCE, INCARNATION, CLASSES, ROOT_ZONE, COMMIT, ROLLBACK];
    const own = [ROOT, CURRENT, PUBLISH];
    const code = () => par(vatRuntime(), send(OURS, ['{}']), ownRuntime(), zoneRuntime(true), raw(ARRAYS_RHO));
    // the version of the runtime: its code, but for the vat's name and this digest
    const id = digest(print(par(code(), upgradeRuntime('', '', shared))));
    const all = [...decls.filter((d) => d[0] !== 'deployId'), /** @type {Decl} */ (['deployId', 'rho:rchain:deployId']),
      /** @type {Decl} */ (['js2rho_deployer', 'rho:rchain:deployerId']), VAT_CHANNEL];
    const chan = `@[*js2rho_deployer, "js2rho:vat", ${str(name)}]`;
    // VAT_CHANNEL is a plain name in the code; pass on what it is sent
    const relay = contract(VAT_CHANNEL, ['@digest', 'box'], send(chan, ['digest', '*box']));
    if (!upgrade) {
      return new_([...all, ...shared, ...own, ...chans], par(relay, code(), upgradeRuntime(name, id, shared), ...rests, flat));
    }
    const wrong = `the vat ${name} was compiled with another version of js2rho, whose runtime this one does not fit`;
    return new_([...all, ...chans], par(relay,
      for_([{ pats: ['@digest', 'box'], chan }], if_(`digest == ${str(id)}`,
        for_([{ pats: shared, chan: 'box' }], par(...rests, nextTurn(() =>
          for_([{ pats: ['@n'], chan: INCARNATION }], par(send(INCARNATION, ['n + 1']), flat))))),
        par(send(chan, ['digest', '*box']), send('deployId', [remoteThrow(errorValue(str(wrong)))]))))));
  }

  /**
   * The entry module. `export default function main() { … }`: its body is the program; what it
   * returns goes to deployId, so a deploy (or explore-deploy) reports it.
   * @param {{ env: Env, body: Node[] }} opened @param {{ answers: boolean }} main @param {boolean} linking
   * @returns {Proc}
   */
  function entry({ env, body: stmts }, main, linking) {
    const body = [...stmts];
    /** @type {Ctx} */
    const ctx = { done: null };
    if (body.some(isRoot) && !body.some((s) => s.type === 'ExportDefaultDeclaration')) {
      // a vat: deploying it makes its root object, and answers it
      for (const name of [...POWERS, 'makeHeapZone', 'bundlePlus']) env.set(`$${name}`, { kind: 'builtin', name });
      const powers = [...POWERS].map((name) => `${name}: $${name}`).join(', ');
      const decl = /** @type {Node} */ (body.find(isRoot)).declaration;
      const root = decl.type === 'FunctionDeclaration' ? decl
        : decl.declarations.find((/** @type {Node} */ d) => d.id.name === 'buildRootObject').init;
      if (upgradable) env.set('$zone', { kind: 'cell', rho: ROOT_ZONE, object: true });
      const args = root.params && root.params.length === 0 ? '' : `{ ${powers}, zone: ${upgradable ? '$zone' : '$makeHeapZone()'} }`;
      body.push(.../** @type {Node} */ (acornParse(
        `export default function main() { return ${upgradable ? `buildRootObject(${args})` : `$bundlePlus(buildRootObject(${args}))`}; }`,
        { ecmaVersion: 'latest', sourceType: 'module', locations: true })).body);
    }
    const i = body.findIndex((s) => s.type === 'ExportDefaultDeclaration');
    if (i >= 0) {
      const f = body[i].declaration;
      if (f.type !== 'FunctionDeclaration' || f.params.length > 0) {
        throw unsupported(f, 'export default other than a function with no parameters');
      }
      body.splice(i, 1, ...f.body.body);
      ctx.done = (v) => (upgradable ? send(COMMIT, [v, '*deployId', `*${VAT_CHANNEL}`]) : isVat ? par(send(ANSWER, [v, '*deployId']), give()) : send('deployId', [v]));
      main.answers = true;
    }
    body.forEach((s, at) => {
      if (s.type !== 'ExportNamedDeclaration') return;
      // there is something to run, or a program to link, so an export is only a declaration
      if (!s.declaration || !(main.answers || linking)) throw unsupported(s, 'named export');
      body[at] = s.declaration;
    });
    return block(body, env, ctx, () => release(give));
  }

  return { program, unit };
}
