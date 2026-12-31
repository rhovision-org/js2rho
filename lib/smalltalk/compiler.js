// @ts-check
// smalltalk2rho: compile a Smalltalk image (classes, methods, a script) to one Rholang program.
//
// How Smalltalk maps to Rholang (docs/smalltalk.md has the full account):
//
// - Everything the program creates lives under one private name, `st`. Its channels are tuples that
//   start with `*st`, so nothing outside the program can address them.
// - A value is a Rholang integer, string or boolean, `Nil`, or a pair (class name, payload). The
//   payload of an ordinary object is an unforgeable name; its state is one datum on
//   `@(*st, "s", name)`: a list of instance variables and the indexed part.
// - A send goes to the selector's dispatcher, `@(*st, "at:put:")!(receiver, a, b, ctx, *ret)`, which
//   picks the method by class and forwards to `@(*st, "at:put:", "Array")`.
// - A block is data: ("BlockClosure", (id, number of arguments, captured values)). Its code is a
//   contract of its own. Loops are contracts too. So running a program installs no contracts.
// - `ctx` is the chain of active exception handlers. `^` inside a block and `return:` in a handler
//   send on a return channel that was captured earlier, after running the `ensure:` blocks between.
import { if_, Nil, par, new_, send, for_, contract, match, raw, str, print, MAX_DEPLOY } from '../rho.js';
import { outline } from '../outline.js';
import { compact } from './compact.js';
import { runtime as plainRuntime } from './runtime.js';
import { processes, withProcesses, MAX_OUTSIDE } from './processes.js';
import { followProgram } from './flow.js';
import { parseProc, Unsupported } from '../rho-parse.js';
import { minify } from '../minify.js';

/** @type {Record<string, { params: string[], body: string, names?: string[] }>} */
const runtime = { ...plainRuntime, ...processes };

/**
 * @typedef {import('../rho.js').Proc} Proc
 * @typedef {import('./reader.js').Image} Image
 * @typedef {import('./reader.js').ClassDef} ClassDef
 * @typedef {any} Node
 * @typedef {{ name: string, rho: string, assigns: number, simple: boolean, level: any, chan?: string, val?: string, cell?: boolean }} Var
 * @typedef {{ chan: string, val: string }} Chan a channel, as a name and as a value
 * @typedef {{ key: string, selector: string, method: any }} Impl
 * @typedef {(v: string) => Proc} K
 */

/** @param {string} s in UTF-8 */
const byteLength = (s) => new TextEncoder().encode(s).length;

/** 16 hex digits that tell programs apart (FNV-1a, twice). @param {string} s */
const hash = (s) => [0x811c9dc5, 0x01000193].map((h) => {
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}).join('');

/** Processes per `new` in the tree of contracts; bigger and smaller both load slower. */
const GROUP = 8;

const META = ' class';
const isMeta = (/** @type {string} */ key) => key.endsWith(META);
const baseName = (/** @type {string} */ key) => (isMeta(key) ? key.slice(0, -META.length) : key);

/** Classes whose instances are plain Rholang values, and the pattern that recognizes them. */
const NATIVE = [
  ['Int', 'SmallInteger'],
  ['String', 'String'],
  ['true', 'True'],
  ['false', 'False'],
  ['Nil', 'UndefinedObject'],
  ['BigInt', 'LargePositiveInteger'],
];

/** Classes whose instances are plain values only; a String can be a pair too, one that can change. */
const PLAIN = new Set(['SmallInteger', 'LargePositiveInteger', 'LargeNegativeInteger', 'True', 'False', 'UndefinedObject']);

/** Classes the runtime makes instances of without the program naming them. */
const ALWAYS_LIVE = ['SmallInteger', 'LargePositiveInteger', 'LargeNegativeInteger', 'String', 'Symbol', 'Character', 'True', 'False',
  'UndefinedObject', 'BlockClosure', 'Array', 'Float', 'Fraction', 'ScaledDecimal', 'Message', 'MessageNotUnderstood', 'NonBooleanReceiver', 'BlockCannotReturn'];

/** Dispatchers test for these first. */
const HOT = new Set(['BlockClosure', 'Array', 'Character', 'ReadStream']);

/** Other names for classes in the base library. */
const ALIASES = { ByteString: 'String', WideString: 'String', ByteSymbol: 'Symbol', WideSymbol: 'Symbol', BlockContext: 'BlockClosure', FullBlockClosure: 'BlockClosure', SmallFloat64: 'Float', BoxedFloat64: 'Float', LargeInteger: 'LargePositiveInteger' };

/** Globals that name one object. */
const SINGLETONS = { Smalltalk: 'SystemDictionary', Transcript: 'TranscriptStream', Processor: 'ProcessorScheduler' };

const FAST = { '+': '+', '-': '-', '*': '*', '<': '<', '>': '>', '<=': '<=', '>=': '>=', '=': '==', '~=': '!=' };

const TRUE_FALSE = {
  'ifTrue:': [0, null], 'ifFalse:': [null, 0], 'ifTrue:ifFalse:': [0, 1], 'ifFalse:ifTrue:': [1, 0],
};
const NIL_TESTS = { 'ifNil:': [0, null], 'ifNotNil:': [null, 0], 'ifNil:ifNotNil:': [0, 1], 'ifNotNil:ifNil:': [1, 0] };

const isBlock = (/** @type {Node} */ n, /** @type {number} */ args = 0) => n && n.type === 'block' && n.params.length === args;

/** Which control structure, if any, is this send compiled in line as? @param {Node} n */
function inlined(n) {
  if (n.type !== 'send') return null;
  const { selector: s, args, receiver } = n;
  if (s in TRUE_FALSE) return args.every((/** @type {Node} */ a) => isBlock(a)) ? 'if' : null;
  if (s in NIL_TESTS) {
    const [isNil, notNil] = NIL_TESTS[/** @type {'ifNil:'} */ (s)];
    const ok = (isNil === null || isBlock(args[isNil])) && (notNil === null || isBlock(args[notNil]) || isBlock(args[notNil], 1));
    return ok ? 'ifNil' : null;
  }
  if (s === 'and:' || s === 'or:') return isBlock(args[0]) ? 'logic' : null;
  if (s === 'whileTrue:' || s === 'whileFalse:') return isBlock(receiver) && isBlock(args[0]) ? 'while' : null;
  if (s === 'whileTrue' || s === 'whileFalse' || s === 'repeat') return isBlock(receiver) ? 'while' : null;
  if (s === 'to:do:') return isBlock(args[1], 1) ? 'to' : null;
  if (s === 'to:by:do:') return isBlock(args[2], 1) && args[1].type === 'literal' && args[1].kind === 'num' && args[1].value !== 0n ? 'to' : null;
  if (s === 'timesRepeat:') return isBlock(args[0]) ? 'to' : null;
  return null;
}

/** The blocks of an inlined send that run as part of the method. @param {Node} n */
const inlineBlocks = (n) => [n.receiver, ...n.args].filter((x) => x.type === 'block');

/**
 * @param {Image} image
 * @param {{ keepAll?: boolean, answer?: boolean, shake?: boolean, check?: boolean, readable?: boolean }} [opts]
 *   `shake: false` keeps code that cannot run; `readable` keeps names and indentation; `check` leaves a report in the place of each piece that is left out
 * @returns {{ rholang: string, deploys: (max?: number, lastMax?: number) => string[], warnings: string[], stats: Record<string, number> }}
 */
export function compileImage(image, opts = {}) {
  const { classes } = image;
  const warnings = [...image.warnings];
  const warned = new Set();
  /** @param {string} w */
  const warn = (w) => {
    if (!warned.has(w)) warnings.push(w);
    warned.add(w);
  };

  // ------------------------------------------------------------------ classes

  flattenTraits();

  /** @param {string} name @returns {string | null} */
  function classFor(name) {
    if (classes.has(name)) return name;
    const alias = ALIASES[/** @type {'ByteString'} */ (name)];
    return alias && classes.has(alias) ? alias : null;
  }

  /** @param {string} name @returns {ClassDef} */
  const def = (name) => /** @type {ClassDef} */ (classes.get(name));

  /** The class or metaclass a key inherits from. @param {string} key @returns {string | null} */
  function superKey(key) {
    const c = def(baseName(key));
    if (!c || c.superclass === null) return isMeta(key) ? 'Class' : null;
    let sup = classFor(c.superclass);
    if (!sup) {
      warn(`class ${c.name}: unknown superclass ${c.superclass}, using Object`);
      sup = 'Object';
    }
    return isMeta(key) ? sup + META : sup;
  }

  /** @type {Map<string, Impl | null>} */
  const lookupCache = new Map();
  /** Find the method an instance of `key` runs for `selector`. @param {string | null} key @param {string} selector @returns {Impl | null} */
  function lookup(key, selector) {
    if (key === null) return null;
    const id = `${key}>>${selector}`;
    const hit = lookupCache.get(id);
    if (hit !== undefined) return hit;
    const c = def(baseName(key));
    const method = c && (isMeta(key) ? c.classMethods : c.methods).get(selector);
    const found = method ? { key, selector, method } : lookup(superKey(key), selector);
    lookupCache.set(id, found);
    return found;
  }

  /** Instance variables of a class or metaclass, inherited first. @param {string} key @returns {string[]} */
  function instVars(key) {
    const out = [];
    for (let k = /** @type {string | null} */ (key); k; k = superKey(k)) {
      const c = def(baseName(k));
      if (isMeta(key) && !isMeta(k)) break;
      out.unshift(...(isMeta(k) ? c.classInstVars : c.instVars));
    }
    return out;
  }

  /** Copy trait methods into the classes that use them. */
  function flattenTraits() {
    /** @param {Node} e @returns {{ inst: Map<string, any>, cls: Map<string, any>, vars: string[] }} */
    const evalTrait = (e) => {
      if (e.type === 'var') {
        const t = classes.get(e.name);
        if (!t) {
          warn(`unknown trait ${e.name}`);
          return { inst: new Map(), cls: new Map(), vars: [] };
        }
        const base = t.traits ? evalTrait(t.traits) : { inst: new Map(), cls: new Map(), vars: [] };
        return {
          inst: new Map([...base.inst, ...t.methods]),
          cls: new Map([...base.cls, ...t.classMethods]),
          vars: [...base.vars, ...t.instVars],
        };
      }
      if (e.type === 'send' && e.selector === '+') {
        const [a, b] = [evalTrait(e.receiver), evalTrait(e.args[0])];
        return { inst: new Map([...a.inst, ...b.inst]), cls: new Map([...a.cls, ...b.cls]), vars: [...a.vars, ...b.vars] };
      }
      if (e.type === 'send' && (e.selector === '-' || e.selector === '@')) {
        const t = evalTrait(e.receiver);
        const arg = e.args[0];
        for (const x of arg.elements || arg.value || []) {
          if (e.selector === '-') t.inst.delete(x.value);
          else {
            const from = x.type === 'send' ? x.args[0].value : x.value[2].value;
            const to = x.type === 'send' ? x.receiver.value : x.value[0].value;
            const m = t.inst.get(from);
            if (m) t.inst.set(to, { ...m, selector: to });
          }
        }
        return t;
      }
      if (e.type === 'array' && !e.elements.length) return { inst: new Map(), cls: new Map(), vars: [] };
      warn('trait composition not understood');
      return { inst: new Map(), cls: new Map(), vars: [] };
    };
    for (const c of classes.values()) {
      if (c.isTrait || !c.traits) continue;
      const t = evalTrait(c.traits);
      for (const [s, m] of t.inst) if (!c.methods.has(s)) c.methods.set(s, m);
      for (const [s, m] of t.cls) if (!c.classMethods.has(s)) c.classMethods.set(s, m);
      c.instVars = [...c.instVars, ...t.vars.filter((v) => !c.instVars.includes(v))];
    }
  }

  /** The class whose class variable `name` is visible in `key`. @param {string} key @param {string} name */
  function classVarOwner(key, name) {
    for (let k = /** @type {string | null} */ (baseName(key)); k; k = superKey(k)) {
      const c = def(k);
      if (c.classVars.includes(name)) return k;
      for (const p of c.pools) {
        for (let q = classFor(p); q; q = superKey(q)) if (def(q).classVars.includes(name)) return q;
      }
    }
    return null;
  }

  // ------------------------------------------------------------ name analysis

  /**
   * Resolve every variable of a method, and note for each block and loop what it captures.
   * @param {any} m a method or script @param {string} key @param {string} where
   */
  function analyze(m, key, where) {
    if (m.analyzed) return;
    m.analyzed = true;
    const ivars = m.isScript ? [] : instVars(key);
    m.globals = new Set();
    m.sends = new Set();
    m.supers = new Set();
    m.symbols = new Set();
    m.strings = new Set();
    m.classVars = new Set();
    let counter = 0;
    /** a level is a unit of generated code: the method, a real block, or a loop */
    const root = { parent: null, kind: 'method', free: new Set() };

    /** @param {string} name @param {any} level @returns {Var} */
    const declare = (name, level) => {
      counter += 1;
      return { name, rho: `${name.replace(/[^A-Za-z0-9_]/g, '_')}_${counter}`, assigns: 0, simple: false, level };
    };
    /** Mark `what` as used at `level`, so every level between it and its owner captures it. @param {any} what @param {any} level @param {any} owner */
    const use = (what, level, owner) => {
      for (let l = level; l && l !== owner; l = l.parent) l.free.add(what);
    };

    /** @param {string[]} names @param {any} level @param {Map<string, Var>} scope */
    const extend = (names, level, scope) => {
      const s = new Map(scope);
      const vars = names.map((n) => {
        const v = declare(n, level);
        s.set(n, v);
        return v;
      });
      return { scope: s, vars };
    };

    /** @param {Node} n @param {any} level @param {Map<string, Var>} scope */
    const resolve = (n, level, scope) => {
      const { name } = n;
      if (name === 'self' || name === 'super') {
        n.ref = { kind: 'self' };
        use('self', level, root);
        return;
      }
      if (name === 'nil' || name === 'true' || name === 'false') {
        n.ref = { kind: 'const', rho: name === 'nil' ? 'Nil' : name };
        return;
      }
      const v = scope.get(name);
      if (v) {
        n.ref = { kind: 'var', v };
        (v.refs || (v.refs = [])).push(n);
        use(v, level, v.level);
        return;
      }
      const i = ivars.lastIndexOf(name);
      if (i >= 0) {
        n.ref = { kind: 'ivar', i };
        level.usesState = true;
        use('self', level, root);
        return;
      }
      const single = SINGLETONS[/** @type {'Smalltalk'} */ (name)];
      if (single && classes.has(single)) {
        n.ref = { kind: 'const', rho: `(${str(single)}, ${str(name)})` };
        m.globals.add(single);
        return;
      }
      if (name === 'thisContext') {
        n.ref = { kind: 'const', rho: 'Nil' };
        warn(`${where}: thisContext is not supported and reads as nil`);
        return;
      }
      const owner = m.isScript ? null : classVarOwner(key, name);
      if (owner) {
        n.ref = { kind: 'classVar', chan: `@(*st, "v", ${str(owner)}, ${str(name)})` };
        m.classVars.add(`${owner} ${name}`);
        return;
      }
      const g = classFor(name);
      if (g) {
        n.ref = { kind: 'class', name: g };
        m.globals.add(g);
        return;
      }
      if (/^[A-Z]/.test(name) || m.isScript) {
        n.ref = { kind: 'global', name };
        m.usesGlobals = true;
        if (!m.isScript) warn(`${where}: undeclared ${name} reads as nil unless the program defines it`);
        return;
      }
      n.ref = { kind: 'const', rho: 'Nil' };
      warn(`${where}: undeclared variable ${name} reads as nil`);
    };

    /** Can a temporary be a plain Rholang variable? @param {Var[]} vars @param {Node[]} body */
    const settle = (vars, body) => {
      for (const v of vars) {
        const refs = /** @type {any} */ (v).refs || [];
        if (v.assigns !== 1) {
          v.simple = v.assigns === 0;
          continue;
        }
        const i = body.findIndex((s) => s.type === 'assign' && s.target.v === v);
        if (i < 0) continue;
        const stmt = body[i];
        v.simple = refs.every((/** @type {Node} */ r) => r.order > stmt.order);
      }
    };

    let order = 0;
    /** @param {Node} n @param {any} level @param {Map<string, Var>} scope */
    const walk = (n, level, scope) => {
      order += 1;
      n.order = order;
      switch (n.type) {
        case 'var':
          resolve(n, level, scope);
          break;
        case 'literal':
          if (n.kind === 'sym') m.symbols.add(n.value);
          if (n.kind === 'str') m.strings.add(n.value);
          if (n.kind === 'bytes') m.globals.add('ByteArray');
          if (n.kind === 'array') n.value.forEach((/** @type {Node} */ x) => walk(x, level, scope));
          break;
        case 'assign': {
          walk(n.value, level, scope);
          const t = { name: n.name };
          resolve(t, level, scope);
          n.target = /** @type {any} */ (t).ref;
          if (n.target.kind === 'var') {
            n.target.v.assigns += 1;
            n.target.v.refs.pop();
          }
          order += 1;
          n.order = order; // the assignment happens after its value is computed
          break;
        }
        case 'return':
          if (level.kind !== 'method') use('ret', level, root);
          for (let l = level; l; l = l.parent) if (l.kind === 'block') m.nonLocal = true;
          walk(n.value, level, scope);
          break;
        case 'array':
          n.elements.forEach((/** @type {Node} */ x) => walk(x, level, scope));
          break;
        case 'cascade':
          if (n.messages[0].selector === 'seed:') n.receiver.seeded = true;
          walk(n.receiver, level, scope);
          for (const msg of n.messages) {
            m.sends.add(msg.selector);
            if (n.receiver.name === 'super') m.supers.add(msg.selector);
            msg.args.forEach((/** @type {Node} */ x) => walk(x, level, scope));
          }
          break;
        case 'send': {
          const kind = inlined(n);
          n.inline = kind;
          if (!kind) {
            m.sends.add(n.selector);
            if (n.receiver.name === 'super') m.supers.add(n.selector);
            if (n.selector === 'seed:' && n.receiver.type === 'send') n.receiver.seeded = true; // Random new seed: 7
            if (n.selector === 'new' && n.receiver.name === 'Random' && !n.seeded) m.unseeded = true;
          } else if (kind === 'if' || kind === 'logic' || kind === 'while') m.sends.add('mustBeBoolean');
          else if (kind === 'to') m.sends.add('mustBeInteger');
          if (kind === 'while' || kind === 'to') {
            // the loop is a contract of its own
            const loop = { parent: level, kind: 'loop', free: new Set() };
            n.level = loop;
            const run = inlineBlocks(n);
            for (const x of [n.receiver, ...n.args]) if (!run.includes(x)) walk(x, level, scope);
            run.forEach((b) => block(b, loop, scope));
          } else {
            const run = kind ? inlineBlocks(n) : [];
            for (const x of [n.receiver, ...n.args]) {
              if (run.includes(x)) block(x, level, scope);
              else walk(x, level, scope);
            }
          }
          break;
        }
        case 'block': {
          const inner = { parent: level, kind: 'block', free: new Set() };
          n.level = inner;
          block(n, inner, scope);
          break;
        }
        default:
          throw Error(`unknown node ${n.type}`);
      }
    };
    /** @param {Node} b @param {any} level @param {Map<string, Var>} scope */
    const block = (b, level, scope) => {
      const p = extend(b.params, level, scope);
      const t = extend(b.temps, level, p.scope);
      b.paramVars = p.vars;
      b.tempVars = t.vars;
      b.body.forEach((/** @type {Node} */ s) => walk(s, level, t.scope));
      settle(t.vars, b.body);
    };
    block(m, root, new Map());
    m.level = root;

    for (const p of m.pragmas) {
      if (p.selector !== 'rholang:') continue;
      const text = p.args[0].value.replace(/\r/g, '\n');
      m.primitive = text;
      m.primitiveFails = /\$fail\b/.test(text);
      scanMacros(text, m);
    }
    if (m.primitive && !m.primitiveFails) {
      m.sends.clear();
      m.globals.clear();
      scanMacros(m.primitive, m);
    }
  }

  /** @param {string} text Rholang with macros @param {any} m where to note what it uses */
  function scanMacros(text, m) {
    m.runtime = m.runtime || new Set();
    if (text.includes('"globals"')) m.usesGlobals = true;
    for (const [, s] of text.matchAll(/\$send\("([^"]+)"\)/g)) m.sends.add(s);
    for (const [, c] of text.matchAll(/\$new\("([^"]+)"\)/g)) m.globals.add(c);
    for (const [, r] of text.matchAll(/\$rt\("([^"]+)"(?:, n)?\)/g)) m.runtime.add(r);
    if (text.includes('("Metaclass", ')) m.globals.add('Metaclass');
  }

  /** @param {string} text */
  const expandMacros = (text) =>
    text
      .replace(/\$rt\("meta", n\)/g, '@(*st, "rt", "meta", n)')
      .replace(/@\(\*st, "(std(?:out|err)|deployId)"\)/g, '$1')
      .replace(/\$send\("([^"]+)"\)/g, '@(*st, "$1")')
      .replace(/\$new\("([^"]+)"\)/g, '@(*st, "new", "$1")')
      .replace(/\$rt\("([^"]+)"\)/g, '@(*st, "rt", "$1")')
      .replace(/\$state\(([^()]+)\)/g, '@(*st, "s", $1)');

  // ------------------------------------------------------------- reachability

  // Only what the script can reach is compiled: a method is kept when its selector is sent (or
  // named by a symbol) somewhere reachable and a reachable class inherits it.
  /** @type {any} */
  const script = {
    selector: 'main', params: [], isScript: true, pragmas: [],
    temps: [...new Set(image.script.flatMap((s) => s.temps))],
    body: image.script.flatMap((s) => s.body),
  };
  /** @type {Set<string>} class names */
  const live = new Set();
  /** @type {Set<string>} */
  const sent = new Set(['doesNotUnderstand:', 'signal', 'unhandledErrorAction', 'handles:', 'mustBeBoolean', 'mustBeInteger', 'cannotReturn:', 'initialize', 'messageText', 'cull:', 'value', 'name', 'description', 'defaultAction']);
  /** @type {Map<string, Impl>} */
  const reached = new Map();
  /** @type {Set<string>} */
  const runtimeUsed = new Set(['main']);
  /** @type {Set<string>} */
  const classVars = new Set();
  const allSelectors = new Set();
  for (const c of classes.values()) {
    for (const s of c.methods.keys()) allSelectors.add(s);
    for (const s of c.classMethods.keys()) allSelectors.add(s);
  }
  /** @type {string[]} class names in superclass-first order */
  const loadOrder = [];
  for (const c of classes.keys()) {
    const chain = [];
    for (let k = /** @type {string | null} */ (c); k && !loadOrder.includes(k) && !chain.includes(k); k = superKey(k)) chain.unshift(k);
    loadOrder.push(...chain);
  }
  /** @type {Set<string>} */
  const uris = new Set();
  let usesGlobals = false;
  // Libraries build selectors at run time ('write' , kind , 'Field:'). Where loaded code makes symbols
  // or strings into messages, its live classes keep all their methods.
  let buildsSelectors = false;

  /**
   * The annotations on the methods of a class or metaclass and what it inherits, for the class Pragma.
   * @param {string} name
   */
  function pragmasOf(name) {
    /** @type {{ selector: string, args: any[], method: string, cls: string }[]} */
    const out = [];
    for (let c = /** @type {string | null} */ (baseName(name)); c; c = superKey(c)) {
      const d = def(c);
      if (d.kernel) break;
      for (const [methods, cls] of /** @type {[Map<string, any>, string][]} */ ([[d.methods, c], [d.classMethods, c + META]])) {
        for (const [method, m] of methods) for (const p of m.pragmas) if (p.selector !== 'rholang:') out.push({ selector: p.selector, args: p.args, method, cls });
      }
    }
    return out;
  }

  /** Can this program have more than one process? See processes.js. */
  const hasProcesses = () => runtimeUsed.has('dispatch');

  function reach() {
    let changed = true;
    /** @param {any} m */
    const take = (m) => {
      for (const s of m.sends) sent.add(s);
      for (const s of m.symbols) {
        if (allSelectors.has(s)) sent.add(s);
        const c = classFor(s);
        if (c && s !== 'Symbol') live.add(c);
      }
      for (const s of m.strings) if (/^rho:[A-Za-z0-9:_]+$/.test(s)) uris.add(s);
      for (const g of m.globals) live.add(g);
      for (const r of m.runtime || []) useRuntime(r);
      for (const v of m.classVars) classVars.add(v);
      if (m.usesGlobals) usesGlobals = true;
    };
    /** @param {string} r */
    const useRuntime = (r) => {
      if (runtimeUsed.has(r)) return;
      runtimeUsed.add(r);
      if (runtime[r]) takeRuntime(runtime[r].body); // the others are generated below
    };
    /** @param {string} body */
    const takeRuntime = (body) => {
      const uses = { sends: new Set(), globals: new Set(), runtime: new Set(), symbols: [], strings: [], classVars: [] };
      scanMacros(body, uses);
      take(uses);
    };
    /** @param {Impl | null} impl */
    const mark = (impl) => {
      if (!impl) return;
      const id = `${impl.key}>>${impl.selector}`;
      if (reached.has(id)) return;
      reached.set(id, impl);
      changed = true;
      analyze(impl.method, impl.key, id);
      take(impl.method);
      if (!def(baseName(impl.key)).kernel && ['asSymbol', 'asMutator', 'asSetter', 'asGetter'].some((s) => impl.method.sends.has(s))) buildsSelectors = true;
      for (const s of impl.method.supers) mark(lookup(superKey(impl.key), s));
    };
    ALWAYS_LIVE.filter((c) => classes.has(c)).forEach((c) => live.add(c));
    if (opts.keepAll) for (const c of classes.values()) if (!c.kernel && !c.isTrait) live.add(c.name);
    analyze(script, 'Object', 'script');
    take(script);
    if (opts.answer !== false) for (const r of ['answer', 'exportData']) useRuntime(r);
    useRuntime('unwind');
    useRuntime('nonLocalReturn');
    useRuntime('dnu');
    useRuntime('findHandler');
    useRuntime('uncaught');
    while (changed) {
      changed = false;
      const before = live.size + sent.size;
      // methods that are looked up by their pragmas are performed
      if (runtimeUsed.has('pragmas')) for (const c of live) for (const { method } of pragmasOf(c)) sent.add(method);
      const byParent = sent.has('subclasses') || sent.has('allSubclasses') || sent.has('withAllSubclasses');
      if (byParent) for (const c of classes.values()) if (!c.kernel && !c.isTrait && c.superclass && live.has(c.superclass)) live.add(c.name);
      // a message from outside is a process, and waits for its turn
      if (live.has('Rholang')) for (const r of ['export', 'import', 'outside', ...(classes.has('RhoObject') ? ['sendOut'] : [])]) useRuntime(r);
      if (hasProcesses()) {
        for (const r of ['boot', 'elapsed']) useRuntime(r);
        for (const r of Object.keys(withProcesses)) if (runtimeUsed.has(r)) takeRuntime(withProcesses[r].body);
      }
      // reflection can hand out any superclass
      if (runtimeUsed.has('meta')) for (const c of live) if (superKey(c)) live.add(/** @type {string} */ (superKey(c)));
      // an exported object can be sent any message of its class
      if (runtimeUsed.has('export') || (buildsSelectors && runtimeUsed.has('perform'))) {
        for (const c of live) if (!def(c).kernel) for (const ms of [def(c).methods, def(c).classMethods]) for (const s of ms.keys()) sent.add(s);
      }
      for (const c of [...live]) {
        for (const s of [...sent]) {
          mark(lookup(c, s));
          mark(lookup(c + META, s));
        }
      }
      if (live.size + sent.size !== before) changed = true;
    }
  }
  reach();
  const usesDefaultRandom = reached.has(`Random${META}>>default`);
  for (const { key, method, selector } of [...reached.values(), { key: 'Object', method: script, selector: 'script' }]) {
    if (key !== 'Object' && def(baseName(key)).kernel) continue;
    const shares = usesDefaultRandom && ['atRandom', 'shuffle', 'shuffled'].some((s) => method.sends.has(s));
    if (method.unseeded || shares) warn(`${method === script ? 'script' : `${baseName(key)}${isMeta(key) ? ' class' : ''}>>${selector}`}: random numbers without a seed can be predicted by anyone, so do not decide anything of value with them`);
  }

  // ---------------------------------------------------------- code generation

  /** @type {Proc[]} contracts for blocks and loops */
  const lifted = [];
  /** @type {Map<Proc, 'primitive' | 'method' | 'block'>} for flow.js */
  const kinds = new Map();
  /** @param {'primitive' | 'method' | 'block'} kind @param {Proc} p */
  const ofKind = (kind, p) => {
    kinds.set(p, kind);
    return p;
  };
  let liftedCount = 0;
  let nameCount = 0;
  const fresh = (/** @type {string} */ h) => `${h}${(nameCount += 1)}`;

  /** @param {string} name @returns {Chan} */
  const nameChan = (name) => ({ chan: name, val: `*${name}` });
  /** a channel held in a process variable @param {string} v @returns {Chan} */
  const heldChan = (v) => ({ chan: `@${v}`, val: v });

  /** @param {string} name */
  const classValue = (name) => `(${str(name + META)}, ${str(name)})`;
  /** @param {string} payload */
  const stateChan = (payload) => `@(*st, "s", ${payload})`;

  /** All classes that inherit from `key`, itself included, and can have instances. @param {string} key */
  function liveBelow(key) {
    const out = [];
    for (const c of live) {
      const k = isMeta(key) ? c + META : c;
      for (let s = /** @type {string | null} */ (k); s; s = superKey(s)) {
        if (s === key) {
          out.push(k);
          break;
        }
      }
    }
    if (key === 'Class' || key === 'Behavior' || key === 'ClassDescription') for (const c of live) out.push(c + META);
    return out;
  }

  /** @type {Map<string, Impl | null | undefined>} */
  const uniqueCache = new Map();
  /** The one method every instance of `key` runs for `selector`, if there is one. @param {string} key @param {string} selector */
  function uniqueImpl(key, selector) {
    const id = `${key} ${selector}`;
    if (!uniqueCache.has(id)) {
      const impls = new Set(liveBelow(key).map((k) => lookup(k, selector)));
      uniqueCache.set(id, impls.size === 1 ? [...impls][0] : null);
    }
    return uniqueCache.get(id) || null;
  }

  /** Is this selector defined only by the base library? @param {string} selector */
  const onlyKernel = (selector) => {
    for (const c of live) {
      const i = lookup(c, selector);
      if (i && !def(baseName(i.key)).kernel) return false;
    }
    return true;
  };
  const kernelEquality = ['Character', 'String'].every((k) => ['=', '~='].every((s) => {
    const impl = lookup(k, s);
    return impl && def(baseName(impl.key)).kernel;
  }));
  const inlineNilTests = onlyKernel('isNil') && onlyKernel('notNil');

  /** @param {Impl} impl */
  const methodChan = (impl) => `@(*st, ${str(impl.selector)}, ${str(impl.key)})`;

  /**
   * @typedef {{
   *   key: string, kind: 'method' | 'block' | 'loop', self: string, payload: string | null,
   *   ret: Chan, live: Chan | null, homeCtx: string, binds: Map<Var, Chan & { cell: boolean }>, script?: boolean,
   * }} Unit
   */

  /** @param {Node} n */
  const isAtomic = (n) => n.type === 'literal' && ['num', 'str', 'sym', 'char', 'float'].includes(n.kind);

  /** Evaluate `n`, then go on with its value, which is always a variable or a literal. @param {Node} n @param {Unit} u @param {K} k @returns {Proc} */
  function expr(n, u, k) {
    switch (n.type) {
      case 'literal':
        return literal(n, k);
      case 'var':
        return variable(n.ref, u, k);
      case 'assign': {
        const t = n.target;
        if (t.kind === 'var' && t.v.simple) {
          return expr(n.value, u, (v) => {
            const plain = /^(\w+|"[^"]*")$/.test(v);
            const x = plain ? v : fresh('v');
            u.binds.set(t.v, { chan: '', val: x, cell: false });
            return plain ? k(x) : match(v, [{ pat: x, body: k(x) }]);
          });
        }
        return expr(n.value, u, (v) => assign(t, u, v, () => k(v)));
      }
      case 'array':
        return exprs(n.elements, u, (vs) => newArray(vs, k));
      case 'block':
        return k(closure(n, u));
      case 'cascade':
      case 'send': {
        const quick = n.type === 'send' && comparison(n, u);
        if (quick) {
          const v = fresh('v');
          return quick((c) => match(c, [{ pat: v, body: k(v) }]));
        }
        const r = fresh('r');
        const v = fresh('v');
        return new_([r], par(deliver(n, u, nameChan(r)), for_([{ pats: [`@${v}`], chan: r }], k(v))));
      }
      default:
        throw Error(`unknown expression ${n.type}`);
    }
  }

  /** @param {Node[]} ns @param {Unit} u @param {(vs: string[]) => Proc} k */
  function exprs(ns, u, k) {
    /** @param {number} i @param {string[]} acc @returns {Proc} */
    const go = (i, acc) => (i === ns.length ? k(acc) : expr(ns[i], u, (v) => go(i + 1, [...acc, v])));
    return go(0, []);
  }

  /** `==`, `~~`, and nil tests need no message. @param {Node} n @param {Unit} u @returns {null | ((k: K) => Proc)} */
  function comparison(n, u) {
    const { selector: s, receiver } = n;
    if (receiver.name === 'super') return null;
    if (s === '==' || s === '~~') {
      return (k) => expr(receiver, u, (a) => expr(n.args[0], u, (b) => k(`(${a} ${s === '==' ? '==' : '!='} ${b})`)));
    }
    if ((s === 'isNil' || s === 'notNil') && inlineNilTests) {
      return (k) => expr(receiver, u, (a) => k(`(${a} ${s === 'isNil' ? '==' : '!='} Nil)`));
    }
    return null;
  }

  /** Like expr, but the value may be a comparison. @param {Node} n @param {Unit} u @param {K} k */
  function condition(n, u, k) {
    const quick = n.type === 'send' && comparison(n, u);
    return quick ? quick(k) : expr(n, u, k);
  }

  /** @param {Node} n @param {K} k @returns {Proc} */
  function literal(n, k) {
    switch (n.kind) {
      case 'num':
        return k(integer(n.value));
      case 'str':
        return k(str(n.value));
      case 'sym':
        return k(`("Symbol", ${str(n.value)})`);
      case 'char':
        return k(`("Character", ${str(n.value)})`);
      case 'float': {
        let { mantissa, exp } = n.value;
        while (mantissa !== 0n && mantissa % 10n === 0n) {
          mantissa /= 10n;
          exp += 1;
        }
        return k(`("Float", (${integer(mantissa)}, ${mantissa === 0n ? 0 : exp}))`);
      }
      case 'scaled': {
        let { num, den } = n.value;
        let [a, b] = [num < 0n ? -num : num, den];
        while (b) [a, b] = [b, a % b];
        num /= a || 1n;
        den /= a || 1n;
        return k(`("ScaledDecimal", (${integer(num)}, ${integer(den)}, ${n.value.scale}))`);
      }
      case 'bytes':
        return newArray(n.value.map(String), k, 'ByteArray');
      case 'array': {
        /** @param {number} i @param {string[]} acc @returns {Proc} */
        const go = (i, acc) => {
          if (i === n.value.length) return newArray(acc, k);
          const e = n.value[i];
          if (e.type === 'var') return go(i + 1, [...acc, e.ref.rho]);
          return literal(e, (v) => go(i + 1, [...acc, v]));
        };
        return go(0, []);
      }
      default:
        throw Error(`unknown literal ${n.kind}`);
    }
  }

  /** @param {bigint} v */
  const integer = (v) => {
    if (v >= -(2n ** 63n) + 1n && v < 2n ** 63n) return String(v);
    const s = `"${v}".toBigInt()`;
    return `(${s})`;
  };

  /** @param {string[]} vs @param {K} k @param {string} [cls] */
  function newArray(vs, k, cls = 'Array') {
    const o = fresh('a');
    return new_([o], par(send(stateChan(`*${o}`), ['[]', `[${vs.join(', ')}]`]), k(`(${str(cls)}, *${o})`)));
  }

  /** @param {any} ref @param {Unit} u @param {K} k @returns {Proc} */
  function variable(ref, u, k) {
    switch (ref.kind) {
      case 'self':
        return k(u.self);
      case 'const':
        return k(ref.rho);
      case 'class':
        return k(classValue(ref.name));
      case 'var': {
        const b = u.binds.get(ref.v);
        if (!b) return k('Nil');
        if (!b.cell) return k(b.val);
        const v = fresh('v');
        return for_([{ pats: [`@${v}`], chan: b.chan, peek: true }], k(v));
      }
      case 'ivar': {
        const v = fresh('v');
        const pat = Array.from({ length: ref.i + 1 }, (_, i) => (i === ref.i ? v : '_'));
        // subclasses may add more
        return for_([{ pats: [`@[${pat.join(', ')} ..._]`, '_'], chan: stateChan(payload(u)), peek: true }], k(v));
      }
      case 'classVar': {
        const v = fresh('v');
        return for_([{ pats: [`@${v}`], chan: ref.chan, peek: true }], k(v));
      }
      case 'global': {
        const v = fresh('v');
        return for_([{ pats: [`@${v}`], chan: '@(*st, "globals")', peek: true }], match(`${v}.get(${str(ref.name)})`, [{ pat: `${v}g`, body: k(`${v}g`) }]));
      }
      default:
        throw Error(`unknown variable ${ref.kind}`);
    }
  }

  /** @param {Unit} u */
  function payload(u) {
    if (!u.payload) throw Error('no instance state here');
    return u.payload;
  }

  /** @param {any} ref @param {Unit} u @param {string} v @param {() => Proc} next @returns {Proc} */
  function assign(ref, u, v, next) {
    switch (ref.kind) {
      case 'var': {
        const b = u.binds.get(ref.v);
        if (!b || !b.cell) throw Error(`cannot assign ${ref.v.name}`);
        return for_([{ pats: ['_'], chan: b.chan }], par(send(b.chan, [v]), next()));
      }
      case 'ivar': {
        const s = fresh('s');
        const vars = Array.from({ length: ref.i + 1 }, (_, i) => `${s}_${i}`);
        const chan = stateChan(payload(u));
        const pat = vars.map((x, i) => (i === ref.i ? '_' : x));
        return for_([{ pats: [`@[${pat.join(', ')} ...${s}r]`, `@${s}`], chan }],
          par(send(chan, [`[${vars.map((x, i) => (i === ref.i ? v : x)).join(', ')}] ++ ${s}r`, s]), next()));
      }
      case 'classVar':
        return for_([{ pats: ['_'], chan: ref.chan }], par(send(ref.chan, [v]), next()));
      case 'global': {
        const g = fresh('g');
        return for_([{ pats: [`@${g}`], chan: '@(*st, "globals")' }], par(send('@(*st, "globals")', [`${g}.set(${str(ref.name)}, ${v})`]), next()));
      }
      default:
        return next(); // assigning a constant: the undeclared-variable warning covers it
    }
  }

  // ------------------------------------------------- captured values, closures

  /** What a lifted contract captures, as parallel lists of values and patterns. @param {any} level @param {Unit} u */
  function captures(level, u) {
    /** @type {string[]} */
    const values = [];
    /** @type {string[]} */
    const pats = [];
    /** @type {Unit} */
    const inner = { ...u, kind: level.kind, payload: null, binds: new Map(), self: 'self' };
    for (const f of level.free) {
      if (f === 'self') {
        values.push(u.self);
        pats.push('self');
      } else if (f === 'ret') {
        const parts = [u.ret.val, u.live ? u.live.val : 'Nil', u.homeCtx];
        values.push(...parts);
        pats.push('hret', 'hlive', 'hctx');
        inner.ret = heldChan('hret');
        inner.live = u.live ? heldChan('hlive') : null;
        inner.homeCtx = 'hctx';
      } else {
        const b = u.binds.get(f);
        if (!b) continue; // never assigned: reads as nil
        values.push(b.val);
        pats.push(f.rho);
        inner.binds.set(f, b.cell ? { ...heldChan(f.rho), cell: true } : { chan: '', val: f.rho, cell: false });
      }
    }
    return { values: `[${values.join(', ')}]`, pat: `@[${pats.join(', ')}]`, inner };
  }

  /** Give the unit's body the payload of `self`, if it reads instance variables. @param {any} level @param {Unit} u @param {() => Proc} body */
  function withState(level, u, body) {
    if (!level.usesState) return body();
    const o = fresh('o');
    u.payload = o;
    return match(u.self, [{ pat: `(_, ${o})`, body: body() }]);
  }

  /** @param {Node} n a block @param {Unit} u @returns {string} its value */
  function closure(n, u) {
    const id = `b${(liftedCount += 1)}`;
    const { values, pat, inner } = captures(n.level, u);
    const params = n.paramVars.map((/** @type {Var} */ p) => {
      const x = fresh('p');
      inner.binds.set(p, { chan: '', val: x, cell: false });
      return `@${x}`;
    });
    const ret = nameChan('ret');
    lifted.push(ofKind('block', contract(`@(*st, "b", ${str(id)})`, [pat, ...params, '@ctx', 'ret'],
      withState(n.level, inner, () => blockBody(n, inner, ret)))));
    return `("BlockClosure", (${str(id)}, ${n.params.length}, ${values}))`;
  }

  /** Declare temporaries. @param {Var[]} vars @param {Unit} u @param {() => Proc} body */
  function withTemps(vars, u, body) {
    const cells = vars.filter((v) => !v.simple);
    for (const v of cells) u.binds.set(v, { ...nameChan(v.rho), cell: true });
    return new_(cells.map((v) => v.rho), par(...cells.map((v) => send(v.rho, ['Nil'])), body()));
  }

  /** Run a block's statements and send the value of the last one on `ret`. @param {Node} n @param {Unit} u @param {Chan} ret */
  function blockBody(n, u, ret) {
    return withTemps(n.tempVars, u, () =>
      statements(n.body, 0, u, () => send(ret.chan, ['Nil']), (last) => deliver(last, u, ret)));
  }

  /** Run a block for effect, then `next`. @param {Node} n @param {Unit} u @param {() => Proc} next */
  function blockEffect(n, u, next) {
    return withTemps(n.tempVars, u, () => statements(n.body, 0, u, next));
  }

  /** Does control reach the end of this block? @param {Node} b */
  function falls(b) {
    const last = b.body[b.body.length - 1];
    if (!last) return true;
    if (last.type === 'return') return false;
    if (last.type === 'send' && last.inline === 'if' && last.args.length === 2) return last.args.some(falls);
    return true;
  }

  /**
   * @param {Node[]} body @param {number} i @param {Unit} u
   * @param {() => Proc} end what follows
   * @param {(last: Node) => Proc} [value] what to do with the last statement, when its value matters
   * @returns {Proc}
   */
  function statements(body, i, u, end, value) {
    if (i === body.length) return end();
    const s = body[i];
    if (s.type === 'return') return doReturn(s.value, u);
    if (i === body.length - 1 && value) return value(s);
    return effect(s, u, () => statements(body, i + 1, u, end, value));
  }

  /** Run a statement, ignore its value. @param {Node} s @param {Unit} u @param {() => Proc} next @returns {Proc} */
  function effect(s, u, next) {
    if (s.type === 'send' && (s.inline === 'if' || s.inline === 'ifNil')) {
      /** @type {Array<Node | null>} */
      const arms = armsOf(s);
      const falling = arms.filter((a) => !a || falls(a)).length;
      /** @param {() => Proc} after */
      const branch = (after) => test(s, u, (arm) => (arm ? blockEffect(arm, u, after) : after()));
      if (falling <= 1) return branch(next);
      const j = fresh('j');
      return new_([j], par(branch(() => send(j, ['Nil'])), for_([{ pats: ['_'], chan: j }], next())));
    }
    if (s.type === 'cascade' || (s.type === 'send' && !comparison(s, u))) {
      const r = fresh('r');
      return new_([r], par(deliver(s, u, nameChan(r)), for_([{ pats: ['_'], chan: r }], next())));
    }
    return expr(s, u, () => next());
  }

  /** `^ value` @param {Node} value @param {Unit} u @returns {Proc} */
  function doReturn(value, u) {
    if (u.kind === 'block' || u.inBlock) {
      return expr(value, u, (v) => send('@(*st, "rt", "nonLocalReturn")', [v, u.ret.val, u.live ? u.live.val : 'Nil', u.homeCtx, 'ctx']));
    }
    const { live: alive } = u;
    if (!alive) return deliver(value, u, u.ret);
    return expr(value, u, (v) => finish(u, v));
  }

  /** Leave a method that has blocks which may outlive it. @param {Unit} u @param {string} v */
  function finish(u, v) {
    if (!u.live) return send(u.ret.chan, [v]);
    return for_([{ pats: ['_'], chan: u.live.chan }], par(send(u.live.chan, ['false']), send(u.ret.chan, [v])));
  }

  /** The branches of an if: [when true, when false], or of a nil test: [nil, not nil]. @param {Node} n */
  function armsOf(n) {
    const which = (n.inline === 'if' ? TRUE_FALSE : NIL_TESTS)[/** @type {never} */ (n.selector)];
    return /** @type {Array<number | null>} */ (which).map((i) => (i === null ? null : n.args[i]));
  }

  /** @param {Node} n @param {Unit} u @param {(arm: Node | null, v: string, isNil?: boolean) => Proc} run @returns {Proc} */
  function test(n, u, run) {
    const [a, b] = armsOf(n);
    if (n.inline === 'if') {
      return condition(n.receiver, u, (c) => match(c, [
        { pat: 'true', body: run(a, c) },
        { pat: 'false', body: run(b, c) },
        ...(c.startsWith('(') ? [] : [{ pat: '_', body: notBoolean(c) }]),
      ]));
    }
    return expr(n.receiver, u, (v) => {
      if (b && b.paramVars.length) u.binds.set(b.paramVars[0], { chan: '', val: v, cell: false });
      return match(v, [{ pat: 'Nil', body: run(a, v, true) }, { pat: '_', body: run(b, v, false) }]);
    });
  }

  /** @param {string} c */
  const notBoolean = (c) => send('@(*st, "mustBeBoolean")', [c, 'ctx', 'Nil']);

  /** Evaluate `n` and send its value on `to`. @param {Node} n @param {Unit} u @param {Chan} to @returns {Proc} */
  function deliver(n, u, to) {
    if (n.type === 'cascade') {
      const isSuper = n.receiver.name === 'super';
      return expr(n.receiver, u, (o) => {
        /** @param {number} i @returns {Proc} */
        const go = (i) => {
          const m = n.messages[i];
          const last = i === n.messages.length - 1;
          return exprs(m.args, u, (vs) => {
            if (last) return message(n.receiver, isSuper, m.selector, o, vs, u, to);
            const r = fresh('r');
            return new_([r], par(message(n.receiver, isSuper, m.selector, o, vs, u, nameChan(r)), for_([{ pats: ['_'], chan: r }], go(i + 1))));
          });
        };
        return go(0);
      });
    }
    if (n.type !== 'send' || comparison(n, u)) return expr(n, u, (v) => send(to.chan, [v]));
    switch (n.inline) {
      case 'if':
        return test(n, u, (arm) => (arm ? blockBody(arm, u, to) : send(to.chan, ['Nil'])));
      case 'ifNil':
        return test(n, u, (arm, v, isNil) => (arm ? blockBody(arm, u, to) : send(to.chan, [isNil ? 'Nil' : v])));
      case 'logic': {
        const and = n.selector === 'and:';
        return condition(n.receiver, u, (c) => match(c, [
          { pat: String(and), body: blockBody(n.args[0], u, to) },
          { pat: String(!and), body: send(to.chan, [String(!and)]) },
          ...(c.startsWith('(') ? [] : [{ pat: '_', body: notBoolean(c) }]),
        ]));
      }
      case 'while':
        return whileLoop(n, u, to);
      case 'to':
        return countingLoop(n, u, to);
      default:
        return expr(n.receiver, u, (o) => exprs(n.args, u, (vs) => message(n.receiver, n.receiver.name === 'super', n.selector, o, vs, u, to)));
    }
  }

  /** @param {Node} receiver @param {boolean} isSuper @param {string} selector @param {string} o @param {string[]} vs @param {Unit} u @param {Chan} to @returns {Proc} */
  function message(receiver, isSuper, selector, o, vs, u, to) {
    const args = [o, ...vs, 'ctx', to.val];
    if (isSuper) {
      const impl = lookup(superKey(u.key), selector);
      return impl ? send(methodChan(impl), args) : send('@(*st, "rt", "dnu")', [o, str(selector), `[${vs.join(', ')}]`, 'ctx', to.val]);
    }
    if (selector === 'not') {
      return match(o, [
        { pat: 'true', body: send(to.chan, ['false']) },
        { pat: 'false', body: send(to.chan, ['true']) },
        { pat: '_', body: send('@(*st, "not")', args) },
      ]);
    }
    const op = FAST[/** @type {'+'} */ (selector)];
    if (op && !(isAtomic(receiver) && receiver.kind !== 'num')) {
      const [a] = vs;
      const slow = send(`@(*st, ${str(selector)})`, args);
      const fast = send(to.chan, [`${o} ${op} ${a}`]);
      const isInt = (/** @type {string} */ x) => /^-?[0-9]+$/.test(x);
      if (isInt(a) && isInt(o)) return fast;
      const equality = (op === '==' || op === '!=') && kernelEquality;
      if (equality && /^"/.test(a)) return match(o, [{ pat: 'String', body: fast }, { pat: '_', body: slow }]);
      if (equality && /^\("Character"/.test(a)) return match(o, [{ pat: '("Character", _)', body: fast }, { pat: '_', body: slow }]);
      if (!/^["(]/.test(a) && a !== 'Nil') {
        if (isInt(a)) return match(o, [{ pat: 'Int', body: fast }, { pat: '_', body: slow }]);
        if (isInt(o)) return match(a, [{ pat: 'Int', body: fast }, { pat: '_', body: slow }]);
        return match(`(${o}, ${a})`, [{ pat: '(Int, Int)', body: fast },
          ...(equality ? [{ pat: '(String, String)', body: fast }, { pat: '(("Character", _), _)', body: fast }] : []),
          { pat: '_', body: slow }]);
      }
    }
    /** @type {Impl | null} */
    let impl = null;
    if (receiver.ref && receiver.ref.kind === 'self' && !u.script) impl = uniqueImpl(u.key, selector);
    else if (receiver.ref && receiver.ref.kind === 'class') impl = lookup(receiver.ref.name + META, selector);
    return send(impl ? methodChan(impl) : `@(*st, ${str(selector)})`, args);
  }

  /** @param {any} level @param {Unit} u @param {(id: string, inner: Unit) => { params: string[], body: Proc }} make @returns {{ id: string, values: string }} */
  function lift(level, u, make) {
    const id = `@(*st, "l", "${(liftedCount += 1)}")`;
    const { values, pat, inner } = captures(level, u);
    if (u.kind === 'block' || u.inBlock) inner.inBlock = true;
    const { params, body } = make(id, inner);
    lifted.push(contract(id, [pat, ...params, '@ctx', 'done'], body));
    return { id, values };
  }

  /** The capture list as a lifted contract passes it to itself. @param {any} level @param {Unit} inner @param {Unit} u */
  function recapture(level, inner, u) {
    const vals = [];
    for (const f of level.free) {
      if (f === 'self') vals.push('self');
      else if (f === 'ret') vals.push('hret', 'hlive', 'hctx');
      else if (u.binds.get(f)) vals.push(f.rho);
    }
    return `[${vals.join(', ')}]`;
  }

  /** @param {Node} n @param {Unit} u @param {Chan} to */
  function whileLoop(n, u, to) {
    const { id, values } = lift(n.level, u, (self, inner) => ({
      params: [],
      body: withState(n.level, inner, () => {
        const again = send(self, [recapture(n.level, inner, u), 'ctx', '*done']);
        if (n.selector === 'repeat') return blockEffect(n.receiver, inner, () => again);
        const go = n.selector.startsWith('whileTrue');
        const body = n.args[0];
        const stmts = n.receiver.body;
        return withTemps(n.receiver.tempVars, inner, () =>
          statements(stmts, 0, inner, () => send('done', ['Nil']), (last) =>
            condition(last, inner, (c) => match(c, [
              { pat: String(go), body: body ? blockEffect(body, inner, () => again) : again },
              { pat: String(!go), body: send('done', ['Nil']) },
              ...(c.startsWith('(') ? [] : [{ pat: '_', body: notBoolean(c) }]),
            ]))));
      }),
    }));
    return send(id, [values, 'ctx', to.val]);
  }

  /** @param {Node} n @param {Unit} u @param {Chan} to */
  function countingLoop(n, u, to) {
    const times = n.selector === 'timesRepeat:';
    const body = n.args[n.args.length - 1];
    const step = n.selector === 'to:by:do:' ? n.args[1].value : 1n;
    const start = times ? { type: 'literal', kind: 'num', value: 1n } : n.receiver;
    const limit = times ? n.receiver : n.args[0];
    const { id, values } = lift(n.level, u, (self, inner) => {
      const i = fresh('i');
      if (!times) inner.binds.set(body.paramVars[0], { chan: '', val: i, cell: false });
      return {
        params: [`@${i}`, '@limit'],
        body: match(`${i} ${step > 0n ? '<=' : '>='} limit`, [
          {
            pat: 'true',
            body: withState(n.level, inner, () => blockEffect(body, inner, () =>
              send(self, [recapture(n.level, inner, u), `${i} ${step > 0n ? '+' : '-'} ${step > 0n ? step : -step}`, 'limit', 'ctx', '*done']))),
          },
          { pat: '_', body: send('done', ['Nil']) },
        ]),
      };
    });
    return expr(start, u, (a) => expr(limit, u, (z) => {
      const go = send(id, [values, a, z, 'ctx', to.val]);
      const isInt = (/** @type {string} */ x) => /^-?[0-9]+$/.test(x);
      const bad = (/** @type {string} */ x) => send('@(*st, "mustBeInteger")', [x, 'ctx', 'Nil']);
      const checkZ = isInt(z) ? go : match(z, [{ pat: 'Int', body: go }, { pat: '_', body: bad(z) }]);
      return isInt(a) ? checkZ : match(a, [{ pat: 'Int', body: checkZ }, { pat: '_', body: bad(a) }]);
    }));
  }

  // ------------------------------------------------------------------ methods

  /** @param {Impl} impl @returns {Proc[]} */
  function compileMethod(impl) {
    const m = impl.method;
    const out = [];
    const name = methodChan(impl);
    if (m.primitive) {
      const params = [...m.params.map((/** @type {string} */ p) => `@${p}`)];
      out.push(ofKind('primitive', contract(name, ['@self', ...params, '@ctx', 'ret'], raw(primitiveText(impl)))));
      if (!m.primitiveFails) return out;
    }
    const chan = m.primitive ? bodyChan(impl) : name;
    out.push(ofKind('method', contract(chan, ['@self', ...m.paramVars.map((/** @type {Var} */ p) => `@${p.rho}`), '@ctx', 'ret'], methodBody(m, impl.key))));
    return out;
  }

  /** @param {Impl} impl */
  const bodyChan = (impl) => `@(*st, ${str(impl.selector)}, ${str(impl.key)}, "body")`;

  /** The Rholang of a primitive method, optionally with its parameters renamed. @param {Impl} impl @param {string[]} [names] */
  function primitiveText(impl, names) {
    const m = impl.method;
    let text = expandMacros(m.primitive).replace(/\$fail\b/g, `${bodyChan(impl)}!(self, ${[...m.params, 'ctx', '*ret'].join(', ')})`);
    if (names) text = withArguments(impl, text, names);
    return text;
  }

  /** The text of a primitive with its parameters renamed. @param {Impl} impl @param {string} text @param {string[]} names */
  function withArguments(impl, text, names) {
    const to = new Map(impl.method.params.map((/** @type {string} */ p, /** @type {number} */ i) => [p, names[i]]));
    return text.replace(/"[^"]*"|\b[A-Za-z_]\w*\b/g, (w) => to.get(w) || w);
  }

  /** @param {any} m @param {string} key @returns {Proc} */
  function methodBody(m, key) {
    /** @type {any} */
    const u = {
      key, kind: 'method', self: 'self', payload: null, ret: nameChan('ret'),
      live: m.nonLocal ? nameChan('alive') : null, homeCtx: 'ctx', binds: new Map(), script: !!m.isScript,
    };
    for (const p of m.paramVars) u.binds.set(p, { chan: '', val: p.rho, cell: false });
    const body = withState(m.level, u, () => withTemps(m.tempVars, u, () =>
      statements(m.body, 0, u, () => finish(u, m.isScript ? 'Nil' : 'self'), m.isScript ? (last) => doReturn(last, u) : undefined)));
    return m.nonLocal ? new_(['alive'], par(send('alive', ['true']), body)) : body;
  }

  // -------------------------------------------------------------- dispatchers

  /** @param {string} selector */
  const arity = (selector) => (/^[A-Za-z_\u00c0-\uffff]/.test(selector) ? (selector.match(/:/g) || []).length : 1);

  /** @param {string} selector */
  const parameters = (selector) => Array.from({ length: arity(selector) }, (_, i) => `a${i + 1}`);

  /** Tell an object that it has no such method. @param {string} selector @returns {Proc} */
  function notUnderstood(selector) {
    const args = parameters(selector);
    return selector === 'doesNotUnderstand:'
      ? send(methodChan(/** @type {Impl} */ (lookup('Object', selector))), ['self', ...args, 'ctx', '*ret'])
      : send('@(*st, "rt", "dnu")', ['self', str(selector), `[${args.join(', ')}]`, 'ctx', '*ret']);
  }

  /** What happens to a message for something that is no Smalltalk value. @param {string} selector @returns {Proc} */
  function toOthers(selector) {
    if (!foreign) return notUnderstood(selector);
    const impl = lookup('RhoObject', selector);
    const args = parameters(selector);
    if (impl) return send(methodChan(impl), ['self', ...args, 'ctx', '*ret']);
    if (args.length > MAX_OUTSIDE) return foreignSend(selector, args);
    const first = /^value(:value)*:?$/.test(selector) ? '[]' : `[${str(selector.split(':')[0])}]`;
    return send('@(*st, "rt", "sendOut")', ['self', first, `[${args.join(', ')}]`, 'ctx', '*ret']);
  }

  /**
   * @param {string} selector
   * @param {object} [only] what the analysis found
   * @param {Set<string>} only.used the classes of the receivers that are pairs
   * @param {Set<string>} only.natives the classes of those that are plain Rholang values
   * @param {boolean} only.others other things receive it too
   * @param {(impl: Impl) => string | null} only.inline the text of a short primitive, in the names of its own parameters
   * @param {(impl: Impl) => void} only.need called for each method that is called by its name
   * @returns {Proc}
   */
  function dispatcher(selector, only) {
    const args = parameters(selector);
    const dnu = notUnderstood(selector);
    /** @param {Impl} impl */
    const inline = (impl) => {
      if (only) {
        const text = only.inline(impl);
        return text === null ? null : withArguments(impl, text, args);
      }
      return impl.method.primitive && impl.method.primitive.length < 600 ? primitiveText(impl, args) : null;
    };
    /** @param {Impl | null} impl @returns {Proc} */
    const run = (impl) => {
      if (!impl) return dnu;
      const text = inline(impl);
      if (text !== null) return raw(text);
      if (only) only.need(impl);
      return send(methodChan(impl), ['self', ...args, 'ctx', '*ret']);
    };
    const cases = [];
    // instances of classes, and classes themselves
    /** @type {Map<Impl | null, string[]>} */
    const groups = new Map();
    for (const c of live) {
      for (const k of [c, c + META]) {
        if (PLAIN.has(k) || (only && !only.used.has(k))) continue;
        const impl = lookup(k, selector);
        groups.set(impl, [...(groups.get(impl) || []), k]);
      }
    }
    // the biggest group is the default
    const sorted = [...groups].sort((a, b) => b[1].length - a[1].length);
    const total = sorted.slice(1).reduce((n, [, ks]) => n + ks.length, 0);
    if (only) {
      // the analysis names all the classes, so there are few
      for (const [impl, ks] of sorted) for (const k of ks) cases.push({ pat: `(${str(k)}, _)`, body: run(impl) });
    } else if (total <= 4) {
      for (const [impl, ks] of sorted.slice(1)) for (const k of ks) cases.push({ pat: `(${str(k)}, _)`, body: run(impl) });
      if (sorted.length) cases.push({ pat: '(_, _)', body: run(sorted[0][0]) });
    } else {
      const [[common], ...others] = sorted;
      // the classes that programs use most are found without the table
      for (const [impl, ks] of sorted) {
        if (!impl || inline(impl) === null) continue;
        for (const k of ks) if (HOT.has(k)) cases.push({ pat: `(${str(k)}, _)`, body: run(impl) });
      }
      const table = others.flatMap(([impl, ks]) => ks.map((k) => `${str(k)}: ${impl ? str(impl.key) : 'false'}`));
      const c = 'cls';
      cases.push({
        pat: `(${c}, _)`,
        body: match(`{${table.join(', ')}}.getOrElse(${c}, Nil)`, [
          { pat: 'Nil', body: run(common) },
          ...(others.some(([impl]) => !impl) ? [{ pat: 'false', body: dnu }] : []),
          { pat: 'key', body: send(`@(*st, ${str(selector)}, key)`, ['self', ...args, 'ctx', '*ret']) },
        ]),
      });
    }
    // plain Rholang values
    for (const [pat, cls] of NATIVE) if (!only || only.natives.has(cls)) cases.push({ pat, body: run(lookup(cls, selector)) });
    const other = foreign && lookup('RhoObject', selector);
    if (!only || only.others) cases.push({ pat: '_', body: other ? run(other) : toOthers(selector) });
    else if (opts.check) cases.push({ pat: '_', body: leftOut(selector) });
    const body = only ? shared(cases, !only.others && !opts.check) : match('self', cases);
    return contract(`@(*st, ${str(selector)})`, ['@self', ...args.map((a) => `@${a}`), '@ctx', 'ret'], body);
  }

  /**
   * `match self` with each body once. The patterns exclude each other and bind nothing.
   * @param {{ pat: string, body: Proc }[]} cases @param {boolean} complete nothing else comes, so one body can be the default
   */
  function shared(cases, complete) {
    /** @type {Map<string, { pats: string[], body: Proc }>} */
    const bodies = new Map();
    for (const { pat, body } of cases) {
      const text = print(body);
      const same = bodies.get(text);
      if (same) same.pats.push(pat);
      else bodies.set(text, { pats: [pat], body });
    }
    const sorted = [...bodies.values()].sort((a, b) => b.pats.length - a.pats.length);
    const rest = sorted.find((g) => g.pats.includes('_')) || (complete && sorted[0]);
    /** @param {string[]} pats */
    const either = (pats) => {
      const tags = pats.filter((p) => p.startsWith('(')).map((p) => p.slice(1, -4));
      if (pats.includes('true') && pats.includes('false')) pats = [...pats.filter((p) => p !== 'true' && p !== 'false'), 'Bool'];
      return [...(tags.length ? [`(${tags.join(' \\/ ')}, _)`] : []), ...pats.filter((p) => !p.startsWith('('))].join(' \\/ ');
    };
    const others = sorted.filter((g) => g !== rest);
    const list = others.map((g) => ({ pat: either(g.pats), body: g.body }));
    if (!opts.check && rest !== sorted[0] && !(rest && rest.pats.length > 1)) {
      // the biggest group takes the pairs that the others leave
      const pairs = (/** @type {{ pats: string[] }} */ g) => g.pats.filter((p) => p.startsWith('('));
      const big = others.reduce((a, b) => (pairs(b).length > pairs(a).length ? b : a));
      if (pairs(big).length > 1) {
        const i = others.indexOf(big);
        list.push({ ...list.splice(i, 1)[0], pat: ['(_, _)', ...[either(big.pats.filter((p) => !p.startsWith('(')))].filter(Boolean)].join(' \\/ ') });
      }
    }
    if (!rest) return match('self', list);
    return list.length ? match('self', [...list, { pat: '_', body: rest.body }]) : rest.body;
  }

  /** In the place of code that cannot run. @param {string} what @returns {Proc} */
  const leftOut = (what) => (opts.check ? send('stderr', [str(`left out by mistake: ${what}`)]) : Nil);

  // Programs that use the `Rholang` class can hold names that are not Smalltalk objects.
  const { readable = false } = opts;
  const foreign = live.has('Rholang') && classes.has('RhoObject');

  /** `x foo: a bar: b` to an outside object is `x!("foo", a, b, *r)`. @param {string} selector @param {string[]} args */
  function foreignSend(selector, args) {
    const first = selector.split(':')[0];
    const isValue = /^value(:value)*:?$/.test(selector);
    const es = args.map((_, i) => `e${i + 1}`);
    /** @param {number} i @returns {Proc} */
    const go = (i) => {
      if (i === args.length) {
        // others may run until the answer comes
        return new_(['r', 'ack'], par(send('@(*st, "rt", "outside")', ['1', 'ctx', '*r', '*ret', '*ack']),
          for_([{ pats: ['_'], chan: 'ack' }], send('@self', [...(isValue ? [] : [str(first)]), ...es, '*r']))));
      }
      return new_([`x${i}`], par(send('@(*st, "rt", "export")', [args[i], `*x${i}`]), for_([{ pats: [`@${es[i]}`], chan: `x${i}` }], go(i + 1))));
    };
    return go(0);
  }

  // ------------------------------------------------------------ whole program

  /** @type {Proc[]} */
  const procs = [];
  for (const impl of reached.values()) procs.push(...compileMethod(impl));

  // class initializers run first, superclasses before subclasses, as when a package is loaded
  const inits = loadOrder.filter((c) => live.has(c) && def(c).classMethods.has('initialize') && !def(c).isTrait);
  /** @param {number} i @returns {Proc} */
  const runInits = (i) => {
    if (i === inits.length) return send('@(*st, "main")', ['ctx', '*ret']);
    const r = fresh('r');
    const impl = /** @type {Impl} */ (lookup(inits[i] + META, 'initialize'));
    return new_([r], par(send(methodChan(impl), [classValue(inits[i]), 'ctx', `*${r}`]), for_([{ pats: ['_'], chan: r }], runInits(i + 1))));
  };
  procs.push(contract('@(*st, "main")', ['@ctx', 'ret'], match('Nil', [{ pat: 'self', body: methodBody(script, 'Object') }])));

  if (runtimeUsed.has('perform')) for (const s of allSelectors) if (sent.has(s) || opts.keepAll) sent.add(s);
  // every selector some code may send through a dispatcher
  let dispatched = [...sent].sort();
  let answered = dispatched.length;
  /** @type {Map<Proc, string>} the selector of each dispatcher */
  const dispatchers = new Map(dispatched.map((s) => [dispatcher(s), s]));
  procs.push(...dispatchers.keys());
  procs.push(...lifted);

  for (const c of live) {
    const blank = `[${instVars(c).map(() => 'Nil').join(', ')}]`;
    procs.push(contract(`@(*st, "new", ${str(c)})`, ['@el', 'ret'], new_(['o'], par(send(stateChan('*o'), [blank, 'el']), send('ret', [`(${str(c)}, *o)`])))));
    procs.push(send(stateChan(str(c)), [`[${instVars(c + META).map(() => 'Nil').join(', ')}]`, 'Nil']));
  }
  for (const v of classVars) {
    const [owner, name] = v.split(' ');
    procs.push(send(`@(*st, "v", ${str(owner)}, ${str(name)})`, ['Nil']));
  }

  const names = new Set();
  for (const r of runtimeUsed) {
    if (r === 'main') continue;
    const rt = r === 'stuck' && foreign ? runtime.stuckOutside : (hasProcesses() && withProcesses[r]) || runtime[r];
    if (rt) procs.push(contract(`@(*st, "rt", ${str(r)})`, rt.params, raw(expandMacros(rt.body))));
    if (rt && rt.names) rt.names.forEach((n) => names.add(n));
  }
  if (runtimeUsed.has('globals')) usesGlobals = true;
  if (usesGlobals) {
    procs.push(send('@(*st, "globals")', [`{${[...live].map((c) => `${str(c)}: ${classValue(c)}`).join(', ')}}`]));
  }
  /** @type {Map<Proc, (final?: boolean) => Proc>} contracts with tables of what the program holds */
  const tables = new Map();
  /** @param {(final?: boolean) => Proc} make */
  const table = (make) => {
    const p = make();
    tables.set(p, make);
    procs.push(p);
  };
  if (runtimeUsed.has('perform')) table(performer);
  if (runtimeUsed.has('isA')) procs.push(ancestry());
  if (runtimeUsed.has('meta')) procs.push(...metadata());
  if (runtimeUsed.has('pragmas')) procs.push(pragmaTable());
  if (runtimeUsed.has('uri')) {
    const uriNames = [...uris].map((u, i) => [`uri${i}`, u]);
    uriNames.forEach(([n, u]) => names.add(`${n} ${u}`));
    procs.push(contract('@(*st, "rt", "uri")', ['@uri', '@ctx', 'ret'], match('uri', [
      ...uriNames.map(([n, u]) => ({ pat: str(u), body: send('ret', [`*${n}`]) })),
      { pat: '_', body: send('@(*st, "error:")', ['uri', '"not a system name this program was compiled with"', 'ctx', '*ret']) },
    ])));
  }
  if (runtimeUsed.has('proxy')) table(proxyTable);
  if (runtimeUsed.has('out')) procs.push(contract('@(*st, "rt", "out")', ['@v', 'ret'], send(`@(*st, "rt", ${runtimeUsed.has('export') ? '"export"' : '"exportData"'})`, ['v', '*ret'])));

  /**
   * `raw...` methods of the base library answer Rholang lists, which are no Smalltalk values. So
   * `perform:` does not find them. @param {string} selector
   */
  function isInternal(selector) {
    return /^raw([A-Z]|$)/.test(selector) && [...classes.values()].every((c) => c.kernel || !(c.methods.has(selector) || c.classMethods.has(selector)));
  }

  /** `perform:` with a selector known only at run time. @param {boolean} [final] in the text of the program, not for the analysis */
  function performer(final = false) {
    /** @type {Map<number, string[]>} */
    const byArity = new Map();
    for (const s of dispatched) if (!isInternal(s)) byArity.set(arity(s), [...(byArity.get(arity(s)) || []), s]);
    const cases = [...byArity].map(([n, ss]) => {
      const as = Array.from({ length: n }, (_, i) => `a${i}`);
      return {
        pat: `[${as.join(', ')}]`,
        // a table of the channels lets all of them have short names
        body: final && !readable ? match(`{${ss.map((s) => `${str(s)}: *@(*st, ${str(s)})`).join(', ')}}.get(sel)`, [
          { pat: 'Nil', body: send('@(*st, "rt", "dnu")', ['self', 'sel', 'args', 'ctx', '*ret']) },
          { pat: 'to', body: send('@(*st, "held", to)', ['self', ...as, 'ctx', '*ret']) },
        ]) : match(`Set(${ss.map(str).join(', ')}).contains(sel)`, [
          { pat: 'true', body: send('@(*st, sel)', ['self', ...as, 'ctx', '*ret']) },
          { pat: '_', body: send('@(*st, "rt", "dnu")', ['self', 'sel', 'args', 'ctx', '*ret']) },
        ]),
      };
    });
    return contract('@(*st, "rt", "perform")', ['@self', '@sel', '@args', '@ctx', 'ret'],
      match('args', [...cases, { pat: '_', body: send('@(*st, "rt", "dnu")', ['self', 'sel', 'args', 'ctx', '*ret']) }]));
  }

  /** Is exception class `c` the class `d` or below it? */
  function ancestry() {
    /** @type {Map<string, string>} */
    const table = new Map();
    for (const c of live) {
      /** @type {string[]} */
      const up = [];
      for (let k = /** @type {string | null} */ (c); k; k = superKey(k)) up.push(k);
      if (up.includes('Exception')) up.slice(1).forEach((k, i) => table.set(up[i], k));
    }
    const named = '@(*st, "rt", "isA")';
    return contract(named, ['@c', '@d', 'ret'], if_('c == d', send('ret', ['true']),
      match(`{${[...table].map(([k, v]) => `${str(k)}: ${str(v)}`).join(', ')}}.get(c)`, [
        { pat: 'Nil', body: send('ret', ['false']) },
        { pat: 'up', body: send(named, ['up', 'd', '*ret']) },
      ])));
  }

  /** The pragmas each class and metaclass sees. Arguments that are not simple literals read as nil. */
  function pragmaTable() {
    const arg = (/** @type {any} */ a) => (isAtomic(a) ? /** @type {any} */ (literal(a, (v) => raw(v))).text : 'Nil');
    const cases = [];
    for (const c of live) {
      const all = pragmasOf(c);
      for (const key of [c, c + META]) {
        const own = all.filter((p) => isMeta(p.cls) === isMeta(key));
        if (own.length) cases.push({ pat: str(key), body: send('ret', [`[${own.map((p) => `(${str(p.selector)}, [${p.args.map(arg).join(', ')}], ${str(p.method)}, ${str(p.cls)})`).join(', ')}]`]) });
      }
    }
    return contract('@(*st, "rt", "pragmas")', ['@name', 'ret'], match('name', [...cases, { pat: '_', body: send('ret', ['[]']) }]));
  }

  /** What reflection can ask about each class. */
  function metadata() {
    const out = [];
    const list = (/** @type {Iterable<string>} */ xs) => `[${[...xs].map(str).join(', ')}]`;
    for (const c of live) {
      const d = def(c);
      const subs = [...live].filter((x) => superKey(x) === c);
      const sup = superKey(c);
      out.push(contract(`@(*st, "rt", "meta", ${str(c)})`, ['@i', 'ret'],
        match('i', [sup ? classValue(sup) : 'Nil', list(d.instVars), list(d.methods.keys()), list(d.classMethods.keys()), `[${subs.map(classValue).join(', ')}]`, str(d.category || ''), str(d.comment || ''), list(instVars(c))]
          .map((x, i) => ({ pat: String(i), body: send('ret', [x]) })))));
    }
    return out;
  }

  /**
   * The selector for a message from outside, or Nil: whole selectors, and the first keyword alone (as
   * JavaScript calls it). @param {boolean} [final] in the text of the program, not for the analysis
   */
  function proxyTable(final = false) {
    /** @type {Map<string, string>} */
    const table = new Map();
    const own = dispatched.filter((s) => [...live].some((c) => {
      const i = lookup(c, s);
      return i && !def(baseName(i.key)).kernel;
    }) || /^value(:value)*:?$|^printString$|^new:?$/.test(s));
    for (const s of own) table.set(`${s}/${arity(s)}`, s);
    for (const s of own) {
      const alias = `${s.split(':')[0]}/${arity(s)}`;
      if (table.has(alias) && table.get(alias) !== s) warn(`exported objects: ${alias.split('/')[0]} with ${arity(s)} arguments means ${table.get(alias)}, not ${s}`);
      else table.set(alias, s);
    }
    const named = '@(*st, "rt", "proxyTable")';
    /** @param {[string, string][]} entries */
    const map = (entries) => `{${entries.map(([k, v]) => `${str(k)}: ${str(v)}`).join(', ')}}`;
    if (!final) return contract(named, ['@sel', '@n', 'ret'], send('ret', [`${map([...table])}.get(sel ++ "/" ++ n.toString())`]));
    // the same with each selector once, or twice when it has several keywords
    /** @param {string[]} ss @param {string} key @param {Proc} no */
    const oneOf = (ss, key, no) => (ss.length ? if_(`Set(${ss.map(str).join(', ')}).contains(${key})`, send('ret', [key]), no) : no);
    const cases = [...new Set(own.map(arity))].sort().map((n) => {
      const ss = own.filter((s) => arity(s) === n);
      const short = [...table].filter(([k, s]) => arity(s) === n && k !== `${s}/${n}`).map(([k, s]) => /** @type {[string, string]} */ ([k.replace(/\/\d+$/, ''), s]));
      const [keywords, others] = [ss.filter((s) => s.endsWith(':')), ss.filter((s) => !s.endsWith(':'))];
      const no = send('ret', ['Nil']);
      if (n === 1) return { pat: '1', body: oneOf(others, 'sel', par(match('sel ++ ":"', [{ pat: 'key', body: oneOf(keywords, 'key', oneOf(keywords, 'sel', no)) }]))) };
      return { pat: String(n), body: oneOf(ss, 'sel', n ? send('ret', [`${map(short)}.get(sel)`]) : no) };
    });
    return contract(named, ['@sel', '@n', 'ret'], match('n', [...cases, { pat: '_', body: send('ret', ['Nil']) }]));
  }

  const decls = ['stdout rho:io:stdout', 'stderr rho:io:stderr', 'deployId rho:rchain:deployId', ...[...names].filter((n) => !/^std|^deployId/.test(n))].map((d) => /** @type {[string, string]} */ (d.split(' ')));
  const start = match('(0, Nil)', [{ pat: 'ctx', body: runInits(0) }]);
  procs.push(new_(['ret', 'booted'], par(
    ...(hasProcesses() ? [send('@(*st, "rt", "boot")', ['*booted']), for_([{ pats: ['_'], chan: 'booted' }], start)] : [start]),
    for_([{ pats: ['@v'], chan: 'ret' }], opts.answer === false ? (hasProcesses() ? send('@(*st, "rt", "end")', ['Nil']) : Nil) : send('@(*st, "rt", "answer")', ['v'])),
  )));

  const program = opts.shake === false || opts.keepAll ? procs : withoutUnreachable();

  /** The program without the code that flow.js finds no way to run. */
  function withoutUnreachable() {
    /** @type {ReturnType<typeof followProgram>} */
    let flow;
    try {
      flow = followProgram(procs, {
        dispatchers: new Map([...dispatchers].map(([p, selector]) => [p, {
          selector,
          internal: isInternal(selector),
          args: parameters(selector),
          answers: (tag) => {
            const impl = classes.has(baseName(tag)) ? lookup(tag, selector) : null;
            return impl && [impl.selector, impl.key];
          },
          miss: notUnderstood(selector),
          other: toOthers(selector),
        }])),
        kinds,
        names: [...allSelectors, ...dispatched, ...[...classVars].map((v) => v.split(' ')[1]), ...[...live].flatMap((c) => [c, c + META]), META],
        system: decls.map(([n]) => n),
      });
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      warn(`all of the base library that may be needed is included, because the program could not be followed: ${e.message}`);
      return procs;
    }
    /** @type {Set<string>} names of methods and dispatchers that something sends to */
    const needed = new Set();
    /** @param {Proc} p @returns {Proc} */
    const prune = (p) => {
      switch (p.t) {
        case 'raw':
          return prune(parseProc(p.text));
        case 'par':
          return par(...p.ps.map(prune));
        case 'new':
          return new_(p.decls, prune(p.body));
        case 'comment':
          return { ...p, body: prune(p.body) };
        case 'for':
          return { ...p, body: flow.reached.has(p) ? prune(p.body) : leftOut('a receive') };
        case 'if': {
          const [yes, no] = [0, 1].map((i) => flow.cases.get(p)?.has(i));
          if (opts.check || (yes && no)) return { ...p, then: yes ? prune(p.then) : leftOut(p.cond), else: no ? prune(p.else) : leftOut(p.cond) };
          return yes ? prune(p.then) : no ? prune(p.else) : Nil;
        }
        case 'match': {
          const used = flow.cases.get(p);
          const cases = p.cases.flatMap((c, i) => (used?.has(i) ? [{ pat: c.pat, body: prune(c.body) }] : opts.check ? [{ pat: c.pat, body: leftOut(`${p.expr} as ${c.pat}`) }] : []));
          // the only case left of a `match` that covers everything needs no test, if its pattern binds nothing
          const sure = cases.length === 1 && !opts.check && (cases[0].pat === '_' || (p.cases[p.cases.length - 1].pat === '_' && /^(?:Int|BigInt|String|Nil|true|false)$/.test(cases[0].pat)));
          return !cases.length ? Nil : sure || cases[0].pat === '_' ? cases[0].body : match(p.expr, cases);
        }
        case 'send': {
          const only = flow.targets.get(p);
          // the one method that can answer is called without asking the dispatcher
          const chan = only?.size === 1 && !only.has('') && !opts.check
            ? `@(*st, ${[...only][0].split('\n').map(str).join(', ')})` : p.chan;
          needed.add(chan);
          return { ...p, chan };
        }
        default:
          return p;
      }
    };
    /** @type {Proc[]} */
    const kept = [];
    /** @type {Proc[]} */
    const methods = [];
    for (const p of procs) {
      if (p.t === 'send') {
        if (flow.isRead(p.chan)) kept.push(p);
      } else if (p.t !== 'contract') kept.push(prune(p));
      else if (flow.reached.has(p) && !tables.has(p)) (kinds.has(p) && kinds.get(p) !== 'block' ? methods : kept).push({ ...p, body: prune(p.body) });
    }
    const pruned = new Map(methods.map((p) => [p.t === 'contract' ? p.name : '', p]));
    const usable = flow.dispatchers.filter((d) => d.dynamic || needed.has(`@(*st, ${str(d.selector)})`));
    answered = usable.length;
    dispatched = usable.filter((d) => d.dynamic).map((d) => d.selector);
    for (const [p, make] of tables) if (flow.reached.has(p)) kept.push(make(true));
    for (const d of usable) {
      kept.push(dispatcher(d.selector, {
        ...d,
        need: (impl) => needed.add(methodChan(impl)),
        inline: (impl) => {
          const name = methodChan(impl);
          const m = pruned.get(name);
          if (!impl.method.primitive || !m || m.t !== 'contract') return null;
          const text = print(m.body).trim();
          return text.length < 600 ? text : null;
        },
      }));
    }
    return [...methods.filter((p) => p.t === 'contract' && needed.has(p.name)), ...kept];
  }

  // rholo's normalizer copies the whole parallel composition for each process it adds to it, which
  // makes a flat program take quadratic time to load. A `new` starts a fresh composition, so the
  // contracts are put in a tree of small ones.
  /** @param {Proc[]} ps */
  const asCalls = (ps) => {
    try {
      return compact(ps);
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      return ps;
    }
  };
  /** @type {Proc[]} */
  const split = [];
  let pieces = 0;
  const flat = (readable ? program : asCalls(program)).map((p) => outline(p, new Map(), () => `@(*st, "k", "${(pieces += 1)}")`, (q) => split.push(q)));
  flat.push(...split);
  let origin = [...flat];
  /** @type {string[]} */
  let short = [];
  if (!readable) {
    const small = minify(flat.map((p) => print(p)), new Set(['st', ...decls.map(([n]) => n)]));
    // `minify` leaves nothing of a contract that says the same as another
    const kept = small.pieces.flatMap((text, i) => (text ? [i] : []));
    flat.splice(0, flat.length, ...kept.map((i) => raw(small.pieces[i])));
    origin = kept.map((i) => origin[i]);
    short = small.names;
  }
  /** @param {Proc[]} groups @returns {Proc} */
  const tree = (groups) => {
    for (let level = 0; groups.length > GROUP; level += 1) {
      const next = [];
      for (let i = 0; i < groups.length; i += GROUP) next.push(new_([`g${level}`], par(...groups.slice(i, i + GROUP))));
      groups = next;
    }
    return par(...groups);
  };
  const rholang = print(new_([...decls, 'st', ...short], tree(flat)), { indent: readable ? '  ' : '' });

  /**
   * The program as several deploys of at most `max` bytes, the last at most `lastMax`. All but the
   * last install contracts. Each passes the private names on to the next, on a channel that only
   * deploys signed with the same key can name. A message has all the names of one installation and is
   * received once, so installations of the same program share nothing, also when their deploys mix.
   * @param {number} [max] @param {number} [lastMax] @returns {string[]}
   */
  function deploys(max = MAX_DEPLOY, lastMax = max) {
    if (byteLength(rholang) <= lastMax) return [rholang];
    // a deploy's own names mean something else in another one, so what uses them goes last
    const own = decls.filter(([, uri]) => /^rho:rchain:deploy(er)?Id$/.test(uri)).map(([n]) => n);
    const uses = (/** @type {string} */ text, /** @type {string} */ n) => new RegExp(`(?<![\\w'])${n}(?![\\w'])`).test(text);
    const moves = flat.map((p, i) => origin[i].t === 'contract' && !own.some((n) => uses(print(p), n)));
    const shared = ['st', ...short];
    /** @param {import('../rho.js').Decl[]} names @param {Proc} body */
    const text = (names, body) => print(new_(names, body), { indent: '' });
    // The final budget can change which contracts move to the last deploy.
    const key = str(hash(`${max} ${lastMax} ${rholang}`));
    const pass = (/** @type {number} */ n) => `@(*js2rhoKey, "js2rho", ${key}, ${n})`;
    // names and what is around the pieces: the header, and up to 12 bytes to join each piece
    const around = byteLength(text([...decls, ...shared], Nil)) + 2 * shared.join(', ').length + shared.length + 400;
    /** @param {Proc} p */
    const size = (p) => byteLength(print(p, { indent: '' })) + 12;
    /** @type {Proc[][]} */
    const parts = [[]];
    /** @type {Proc[]} */
    const last = flat.filter((_, i) => !moves[i]);
    let room = max - around;
    let lastRoom = lastMax - around - last.reduce((n, p) => n + size(p), 0);
    if (lastRoom < 0) warn(`the last deploy is ${-lastRoom} bytes too big, and what is left in it cannot move to another`);
    flat.forEach((p, i) => {
      if (!moves[i]) return;
      const n = size(p);
      if (n > max - around) warn(`one contract of ${n} bytes is too big for a deploy`);
      if (n > room) {
        parts.push([]);
        room = max - around;
      }
      parts[parts.length - 1].push(p);
      room -= n;
    });
    // what is left over goes with the statements, if it fits
    if (parts.length > 1 && max - around - room <= lastRoom) last.unshift(.../** @type {Proc[]} */ (parts.pop()));
    const deployer = /** @type {[string, string]} */ (['js2rhoKey', 'rho:rchain:deployerId']);
    const texts = parts.map((ps, i) => {
      const go = par(send(pass(i + 1), shared.map((x) => `*${x}`)), tree(ps));
      const code = print(go);
      const outer = [...decls.filter(([n]) => uses(code, n)), deployer];
      return i ? text(outer, for_([{ pats: shared, chan: pass(i) }], go)) : text([...outer, ...shared], go);
    });
    return [...texts, text([...decls, deployer], for_([{ pats: shared, chan: pass(parts.length) }], tree(last)))];
  }

  return {
    rholang,
    deploys,
    warnings,
    stats: { classes: live.size, methods: reached.size, selectors: answered, bytes: byteLength(rholang) },
  };
}
