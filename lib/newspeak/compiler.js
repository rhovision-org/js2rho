// @ts-check
// Newspeak to Rholang.
//
// How values and code look on Rholang is described in docs/newspeak-decisions.md. In short:
//   numbers, strings, booleans, nil     themselves
//   an object                           (class, id); class is "Name" for a base class, else a name
//   a class                             ("Class", class)
//   a class application `app`           (class, enclosing object, its application, superclass)
//   @(*st, "sel", "M")(self, app, args..., ctx, ret)      the method `sel` of the class declaration M
//   @(*st, "sel")(self, args..., own, ctx, ret)           send `sel`; own: may reach protected methods
//   @(*st, ".s", id, class)              one list with the slots a declaration adds to an object
//   @(*st, ".n", id, class)              the nested classes made so far for an enclosing object
//   @(*st, ".c", class)                  (method table, applications, base class)
//   @(*st, ".k", class)                  (declaration, application, ancestors, class-side table)
//
// The code is in continuation-passing style: K functions take Rholang expressions.
import { contract, for_, if_, match, new_, par, print, raw, send, str } from '../rho.js';
import { minify } from '../minify.js';
import { outline } from '../outline.js';
import { NewspeakError } from './parser.js';
import { runtime } from './runtime.js';

/**
 * @typedef {import('../rho.js').Proc} Proc
 * @typedef {import('./parser.js').ClassDecl} ClassDecl
 * @typedef {any} Node
 * @typedef {(v: string) => Proc} K
 * @typedef {{ chan: string, val: string }} Chan a channel as a send target and as a value
 * @typedef {{ name: string, rho: string, mutable: boolean, assigns: number, simple: boolean, level: any, lazy: boolean, refs: Node[] }} Var
 * @typedef {'inst' | 'class'} Side
 * @typedef {{
 *   selector: string, mixin: Mixin, side: Side, access: import('./parser.js').Access,
 *   kind: 'method' | 'getter' | 'setter' | 'force' | 'class' | 'factory',
 *   node?: any, index: number, nested?: Mixin,
 * }} Member
 * @typedef {{
 *   id: string, decl: ClassDecl, kernel: boolean, file: string, outer: Mixin | null, holder: Mixin | null,
 *   members: Map<string, Member>, classMembers: Map<string, Member>, nested: Mixin[], slots: any[], isManifest?: boolean,
 * }} Mixin
 */

const GROUP = 8; // contracts in one parallel composition, see the end of compile
const RESERVED = ['self', 'super', 'outer', 'true', 'false', 'nil'];
const CONDITIONALS = { 'ifTrue:': [0, null], 'ifFalse:': [null, 0], 'ifTrue:ifFalse:': [0, 1], 'ifFalse:ifTrue:': [1, 0] };
const FAST = { '+': '+', '-': '-', '*': '*', '<': '<', '>': '>', '<=': '<=', '>=': '>=', '=': '==' };
/** Rholang types of the values that are not pairs. */
const NATIVE = [['Int', 'Integer'], ['String', 'String'], ['Bool', 'Boolean'], ['Nil', 'UndefinedObject'], ['BigInt', 'Integer']];
/** Base classes whose objects are more than their slots, so that they cannot have subclasses. */
const FINAL = new Set(['Array', 'ByteArray', 'Integer', 'Float', 'Fraction', 'String', 'Boolean', 'Closure', 'UndefinedObject', 'Class', 'Promise', 'Outside']);
/** Base classes that only have instances through subclasses. */
const ABSTRACT = new Set(['Number', 'Collection']);
const ALWAYS = ['Object', 'Integer', 'String', 'Boolean', 'UndefinedObject', 'Class', 'Exception'];

/** @param {string} selector */
const arity = (selector) => (/^[A-Za-z_]/.test(selector) ? (selector.match(/:/g) || []).length : 1);
/** @param {string} x */
const isInt = (x) => /^-?[0-9]+$/.test(x);
/** @param {bigint} v */
const integer = (v) => (v > -(2n ** 63n) && v < 2n ** 63n ? String(v) : `("${v}".toBigInt())`);

/**
 * @param {{
 *   kernel: { classes: ClassDecl[], file: string }[],
 *   files: { classes: ClassDecl[], file: string }[],
 *   main: { temps: any[], lazy: boolean, body: Node[] },
 * }} program
 * @param {{ answer?: boolean, keepAll?: boolean, readable?: boolean, privileged?: boolean, onWarning?: (w: string) => void }} [opts]
 */
export function compile(program, opts = {}) {
  const MANIFEST = '("Manifest", Nil, Nil, "Object")';
  /** @type {string[]} */
  const warnings = [];
  const warn = (/** @type {string} */ w) => { if (!warnings.includes(w)) warnings.push(w); };

  // ------------------------------------------------------------ declarations

  /** @type {Mixin[]} */
  const mixins = [];
  /** @type {Map<string, Mixin>} */
  const kernel = new Map();
  /** @type {Map<string, Mixin[]>} user classes by name */
  const byName = new Map();
  const ids = new Set(['Manifest']);

  /** @param {Mixin} m @param {number} line @param {string} text @returns {never} */
  const error = (m, line, text) => { throw new NewspeakError(text, m.file, line); };

  /** @param {ClassDecl} decl @param {string} file @param {boolean} isKernel @param {Mixin | null} outer @param {Mixin | null} holder @returns {Mixin} */
  function declare(decl, file, isKernel, outer, holder) {
    let id = decl.name;
    for (let i = 2; ids.has(id); i += 1) id = `${decl.name}'${i}`;
    ids.add(id);
    /** @type {Mixin} */
    const m = { id, decl, kernel: isKernel, file, outer, holder, members: new Map(), classMembers: new Map(), nested: [], slots: [...decl.slots, ...decl.transients] };
    mixins.push(m);
    if (isKernel) kernel.set(decl.name, m);
    else byName.set(decl.name, [...(byName.get(decl.name) || []), m]);

    const reserved = (/** @type {string} */ name, /** @type {number} */ line) => {
      if (RESERVED.includes(name)) error(m, line, `${name} is a reserved word`);
    };
    /** @param {Omit<Member, 'mixin' | 'side' | 'index'> & { index?: number, line: number }} x */
    const add = ({ line, ...x }) => {
      reserved(x.selector, line);
      if (m.members.has(x.selector)) error(m, line, `class ${decl.name} has multiple definitions for ${x.selector}`);
      m.members.set(x.selector, { index: 0, ...x, mixin: m, side: 'inst' });
    };
    reserved(decl.name, decl.line);
    if (new Set(decl.params).size !== decl.params.length) error(m, decl.line, 'conflicting parameters');
    decl.params.forEach((p) => reserved(p, decl.line));
    decl.slots.forEach((s, index) => {
      add({ selector: s.name, access: s.access, kind: decl.lazySlots && s.init ? 'force' : 'getter', node: s, index, line: s.line });
      if (s.mutable) add({ selector: `${s.name}:`, access: s.access, kind: 'setter', index, line: s.line });
    });
    decl.transients.forEach((s, i) => {
      const index = decl.slots.length + i;
      add({ selector: s.name, access: s.access, kind: 'force', node: { ...s, transient: true }, index, line: s.line });
      if (s.mutable) add({ selector: `${s.name}:`, access: s.access, kind: 'setter', index, line: s.line });
    });
    for (const x of decl.methods) add({ selector: x.selector, access: x.access, kind: 'method', node: x, line: x.line });
    for (const x of decl.classMethods) {
      reserved(x.selector, x.line);
      if (m.classMembers.has(x.selector) || (x.selector === decl.factory && !isKernel)) error(m, x.line, `class ${decl.name} has multiple definitions for ${x.selector} on its class side`);
      m.classMembers.set(x.selector, { selector: x.selector, access: x.access, kind: 'method', node: x, mixin: m, side: 'class', index: 0 });
    }
    if (!m.classMembers.has(decl.factory) && !(isKernel && FINAL.has(id))) m.classMembers.set(decl.factory, { selector: decl.factory, access: 'public', kind: 'factory', mixin: m, side: 'class', index: 0 });
    decl.classes.forEach((c, index) => {
      const n = declare(c, file, isKernel, m, m);
      m.nested.push(n);
      add({ selector: c.name, access: c.access, kind: 'class', nested: n, index, line: c.line });
    });
    return m;
  }
  for (const k of program.kernel) for (const c of k.classes) declare(c, k.file, true, null, null);

  // Every top-level class of the program is a nested class of one object, the manifest.
  /** @type {any} */
  const blank = { access: 'public', line: 1, comment: '', params: [], superArgs: [], superSelector: 'new', slots: [], lazySlots: false, inits: [], classes: [], transients: [], methods: [], classMethods: [] };
  /** @type {Mixin} */
  const manifest = {
    id: 'Manifest', decl: { ...blank, name: 'Manifest', factory: 'new', superclass: { type: 'implicit', selector: 'Object', args: [], line: 1 } },
    kernel: false, file: '', outer: null, holder: null, members: new Map(), classMembers: new Map(), nested: [], slots: [], isManifest: true,
  };
  for (const f of program.files) {
    for (const c of f.classes) {
      if (manifest.members.has(c.name)) throw new NewspeakError(`the program has two top-level classes named ${c.name}`, f.file, c.line);
      const m = declare(c, f.file, false, null, manifest);
      manifest.members.set(c.name, { selector: c.name, access: 'public', kind: 'class', nested: m, mixin: manifest, side: 'inst', index: manifest.nested.length });
      manifest.nested.push(m);
    }
  }
  mixins.push(manifest);
  const userMixins = mixins.filter((m) => !m.kernel);

  /** @param {Mixin} m @param {Side} side */
  const membersOf = (m, side) => (side === 'inst' ? m.members : m.classMembers);

  // --------------------------------------------------- what may inherit what

  // A superclass is an expression, evaluated when the class is made. Programs mostly name a class, or
  // a slot that holds one, so that the declarations it can be are known by name.
  let mixesAnything = false; // `mixinApply:` makes any class a superclass of any declaration
  /** @typedef {{ any: boolean, set: Set<Mixin> }} Supers */
  /** @type {Map<Mixin, Supers>} */
  const supersCache = new Map();
  /** @param {Mixin} m @returns {Supers} */
  function possibleSupers(m) {
    const known = supersCache.get(m);
    if (known) return known;
    /** @type {Supers} */
    const out = { any: false, set: new Set() };
    supersCache.set(m, out);
    const seen = new Set();
    /** @param {Node} e @param {Mixin | null} at the class whose header the expression is in */
    const ofExpr = (e, at) => {
      if (e.type === 'send' && e.args.length === 0) return named(e.selector);
      if (e.type !== 'implicit' || e.args.length) { out.any = true; return undefined; }
      if (at && at.decl.params.includes(e.selector)) { out.any = true; return undefined; }
      return named(e.selector);
    };
    /** @param {string} name */
    const named = (name) => {
      if (seen.has(name)) return;
      seen.add(name);
      let found = false;
      for (const x of userMixins) {
        const b = x.members.get(name);
        if (!b) continue;
        found = true;
        if (b.kind === 'class') out.set.add(/** @type {Mixin} */ (b.nested));
        else if (b.kind === 'method') {
          const [s] = b.node.body;
          if (b.node.body.length === 1 && s.type === 'return') ofExpr(s.value, null);
          else out.any = true;
        } else if (b.node.init) ofExpr(b.node.init, x);
      }
      const k = kernel.get(name);
      if (k) out.set.add(k);
      else if (!found) out.any = true;
    };
    if (m.kernel) {
      if (m.decl.name !== 'Object') out.set.add(/** @type {Mixin} */ (kernel.get(m.decl.superclass.selector)));
    } else ofExpr(m.decl.superclass, null);
    return out;
  }
  /** @type {Map<Mixin, Supers>} */
  const aboveCache = new Map();
  /** Everything `m` may inherit from, itself left out unless it may repeat. @param {Mixin} m @returns {Supers} */
  function above(m) {
    const known = aboveCache.get(m);
    if (known) return known;
    /** @type {Supers} */
    const out = { any: mixesAnything && !m.kernel, set: new Set() };
    const go = (/** @type {Mixin} */ x) => {
      const s = possibleSupers(x);
      if (s.any) out.any = true;
      for (const y of s.set) if (!out.set.has(y)) { out.set.add(y); go(y); }
    };
    go(m);
    aboveCache.set(m, out);
    return out;
  }
  /** @param {Mixin} x @param {Mixin} m */
  const mayInherit = (x, m) => { const a = above(x); return a.any ? !(m.kernel && FINAL.has(m.id)) : a.set.has(m); };
  /** The superclass declaration, where only one is possible. @param {Mixin} m @returns {Mixin | null} */
  const superOf = (m) => {
    const s = possibleSupers(m);
    return !s.any && s.set.size === 1 && !(mixesAnything && !m.kernel) ? [...s.set][0] : null;
  };

  /** Look a selector up in the base library, as a message to an instance does. @param {Mixin | null} m @param {string} sel @returns {Member | null} */
  function kernelLookup(m, sel) {
    for (let k = m; k; k = superOf(k)) {
      const b = k.members.get(sel);
      if (b && b.access !== 'private') return b;
    }
    return null;
  }
  const K_ = (/** @type {string} */ name) => /** @type {Mixin} */ (kernel.get(name));

  /** @type {Map<string, Member | null>} */
  const targetCache = new Map();
  /**
   * The method that a send to `self` in code of `m` runs, or null when that depends on the object.
   * @param {Mixin} m @param {Side} side @param {string} sel @returns {Member | null}
   */
  function target(m, side, sel) {
    const id = `${m.id} ${side} ${sel}`;
    const known = targetCache.get(id);
    if (known !== undefined) return known;
    const go = () => {
      const own = membersOf(m, side).get(sel);
      if (own && own.access === 'private') return own;
      if (side === 'class') return own || kernelLookup(K_('Class'), sel);
      for (const x of mixins) {
        const b = x.members.get(sel);
        if (b && b.access !== 'private' && (x !== m || above(m).set.has(m)) && mayInherit(x, m)) return null;
      }
      if (own) return own;
      for (let s = superOf(m); s; s = superOf(s)) {
        const b = s.members.get(sel);
        if (b && b.access !== 'private') return s.kernel ? b : null;
      }
      return null;
    };
    const r = go();
    targetCache.set(id, r);
    return r;
  }

  // --------------------------------------------------------------- analysis

  /** @typedef {{ sends: Set<string>, supers: Set<string>, eventual: Set<string>, direct: Set<Member>, classes: Set<Mixin>, strings: Set<string>, runtime: Set<string> }} Uses */
  /** @returns {Uses} */
  const newUses = () => ({ sends: new Set(), supers: new Set(), eventual: new Set(), direct: new Set(), classes: new Set(), strings: new Set(), runtime: new Set() });
  const newLevel = (/** @type {any} */ parent, /** @type {string} */ kind) => ({ parent, kind, free: new Set(), state: new Set(), objs: new Set(), sup: false });

  /** @param {Node} n */
  const isBlock = (n, params = 0) => n.type === 'block' && n.params.length === params;
  /** Control messages that are compiled in place. @param {Node} n @returns {string | null} */
  function inlined(n) {
    if (n.eventual || n.receiver.type === 'super') return null;
    const [a, b, c] = n.args;
    switch (n.selector) {
      case 'ifTrue:': case 'ifFalse:': return isBlock(a) ? 'if' : null;
      case 'ifTrue:ifFalse:': case 'ifFalse:ifTrue:': return isBlock(a) && isBlock(b) ? 'if' : null;
      case 'and:': case 'or:': return isBlock(a) ? 'logic' : null;
      case 'whileTrue:': case 'whileFalse:': return isBlock(n.receiver) && isBlock(a) ? 'while' : null;
      case 'whileTrue': case 'whileFalse': case 'repeat': return isBlock(n.receiver) ? 'while' : null;
      case 'to:do:': return isBlock(b, 1) ? 'to' : null;
      case 'to:by:do:': return a && b.type === 'num' && b.value !== 0n && isBlock(c, 1) ? 'to' : null;
      case 'timesRepeat:': return isBlock(a) ? 'to' : null;
      default: return null;
    }
  }
  /** @param {Node} n */
  const inlineBlocks = (n) => [...(n.inline === 'while' ? [n.receiver] : []), ...n.args.filter((/** @type {Node} */ a, /** @type {number} */ i) => a.type === 'block' && (n.inline !== 'to' || i === n.args.length - 1))];

  /**
   * Resolve names, find what each closure captures, and note what the code uses.
   * @param {any} m { params, temps, lazy, body }: a method, a class header or an expression
   * @param {Mixin} mixin @param {Side} side @param {{ init?: boolean, script?: boolean, outside?: boolean }} [how]
   */
  function analyze(m, mixin, side, how = {}) {
    if (m.uses) return;
    /** @type {Uses} */
    const uses = newUses();
    m.uses = uses;
    m.nonLocal = false;
    m.awaits = false;
    const root = newLevel(null, 'method');
    m.level = root;
    let count = 0;

    /** Mark `f` as captured by every closure between `level` and `home`. @param {any} f @param {any} level @param {any} home */
    const use = (f, level, home) => { for (let l = level; l && l !== home; l = l.parent) l.free.add(f); };
    const useSelf = (/** @type {any} */ level) => use('self', level, root);
    const useApp = (/** @type {any} */ level) => use('app', level, root);
    /** The object at lexical depth `d`, 0 is self. @param {any} level @param {number} d */
    const useObj = (level, d) => { if (d) { useApp(level); level.objs.add(d); } else useSelf(level); };
    /** @param {any} level @param {number} d */
    const useState = (level, d) => { if (!d) useSelf(level); if (d || !mixin.kernel) useApp(level); level.state.add(d); };

    /** @param {string[]} params @param {any[]} temps @param {boolean} lazy @param {any} level @param {Map<string, Var>} scope @param {number} line */
    const extend = (params, temps, lazy, level, scope, line) => {
      const inner = new Map(scope);
      const own = new Set();
      /** @param {string} name @param {boolean} mutable @param {boolean} isLazy */
      const add = (name, mutable, isLazy) => {
        if (RESERVED.includes(name)) error(mixin, line, `${name} is a reserved word`);
        if (own.has(name)) error(mixin, line, `conflicting slots named ${name}`);
        own.add(name);
        count += 1;
        /** @type {Var} */
        const v = { name, rho: `${name.replace(/_/g, '')}_${count}`, mutable, assigns: 0, simple: true, level, lazy: isLazy, refs: [] };
        if (!/^[a-zA-Z]/.test(v.rho)) v.rho = `t${v.rho}`;
        inner.set(name, v);
        return v;
      };
      const paramVars = params.map((p) => add(p, false, false));
      const tempVars = temps.map((t) => add(t.name, t.mutable, lazy && !!t.init));
      return { scope: inner, paramVars, tempVars };
    };

    /** @param {string} name @returns {{ depth: number, member: Member } | null} */
    const lexical = (name) => {
      let depth = 0;
      /** @type {Side} */
      let s = side;
      for (let x = /** @type {Mixin | null} */ (mixin); x; x = x.outer) {
        const b = membersOf(x, s).get(name);
        if (b && b.kind !== 'factory' && !(x.kernel && kernel.has(name))) return { depth, member: b };
        depth += 1;
        s = 'inst';
      }
      return null;
    };

    /**
     * A message to the object at lexical depth `depth`, whose class is or inherits from `at`.
     * @param {Node} n @param {number} depth @param {Mixin} at @param {Side} s @param {any} level
     */
    const toLexical = (n, depth, at, s, level) => {
      const b = target(at, s, n.selector);
      if (!b) {
        useObj(level, depth);
        uses.sends.add(n.selector);
        n.op = { kind: 'send', depth };
        return;
      }
      if (b.mixin.kernel && kernel.has(n.selector) && b.side === 'inst' && n.args.length === 0) { // `Array`, `Exception`, ...
        uses.classes.add(K_(n.selector));
        n.op = { kind: 'const', rho: `("Class", ${str(n.selector)})`, cls: K_(n.selector) };
        return;
      }
      if (b.kind === 'getter') {
        useState(level, depth);
        n.op = { kind: 'slot', depth, index: b.index, member: b };
        return;
      }
      if (b.kind === 'setter') {
        useState(level, depth);
        useObj(level, depth);
        n.op = { kind: 'setslot', depth, index: b.index, member: b };
        return;
      }
      useObj(level, depth);
      if (b.mixin === at && !b.mixin.kernel) useApp(level);
      uses.direct.add(b);
      n.op = { kind: 'call', depth, member: b, hasApp: b.mixin === at };
    };

    /** A send without a receiver, or the setter form of one. @param {Node} n @param {any} level @param {Map<string, Var>} scope */
    const implicit = (n, level, scope) => {
      const { selector } = n;
      if (n.args.length === 0) {
        if (selector === 'nil' || selector === 'true' || selector === 'false') { n.op = { kind: 'const', rho: selector === 'nil' ? 'Nil' : selector }; return; }
        const v = scope.get(selector);
        if (v) {
          use(v, level, v.level);
          v.refs.push(n);
          n.op = { kind: 'var', v };
          return;
        }
      } else if (n.args.length === 1 && selector.endsWith(':')) {
        const v = scope.get(selector.slice(0, -1));
        if (v && v.mutable) {
          use(v, level, v.level);
          v.assigns += 1;
          n.op = { kind: 'assign', v };
          return;
        }
      }
      if (mixin.kernel) {
        if (selector === 'rholang:') { macros(n.args[0].value.replace(/«[^»]*»/g, ''), uses); n.op = { kind: 'const', rho: 'Nil' }; return; }
        const k = n.args.length === 0 && kernel.get(selector);
        if (k) { uses.classes.add(k); n.op = { kind: 'const', rho: `("Class", ${str(k.id)})`, cls: k }; return; }
      }
      const found = lexical(selector);
      if (selector === 'await:' && !found) {
        use('ret', level, root);
        m.awaits = true;
        uses.runtime.add('await');
        n.op = { kind: 'await' };
        return;
      }
      if (found) toLexical(n, found.depth, found.member.mixin, found.member.side, level);
      else if (how.outside && !target(mixin, side, selector)) { // the header of a top-level class: nothing encloses it
        warn(`${mixin.file}:${n.line}: nothing named ${selector} is visible to a top-level class`);
        uses.sends.add(selector);
        n.op = { kind: 'const', rho: 'Nil' };
      } else toLexical(n, 0, mixin, side, level);
    };

    /** Can a temporary be a plain Rholang variable? @param {Var[]} vars @param {Node[]} body */
    const settle = (vars, body) => {
      for (const v of vars) {
        if (v.lazy) { v.simple = false; continue; }
        if (v.assigns !== 1) { v.simple = v.assigns === 0; continue; }
        const stmt = body.find((s) => (s.type === 'inittemp' ? s.v === v : s.type === 'setter' && s.op.kind === 'assign' && s.op.v === v));
        v.simple = !!stmt && v.refs.every((r) => r.order > stmt.order);
      }
    };

    let order = 0;
    /** @param {Node} n @param {any} level @param {Map<string, Var>} scope */
    const walk = (n, level, scope) => {
      order += 1;
      n.order = order;
      switch (n.type) {
        case 'num': break;
        case 'platform': uses.classes.add(K_('Platform')); break;
        case 'fraction': uses.classes.add(K_('Fraction')); break;
        case 'str': uses.strings.add(n.value); break;
        case 'tuple':
          uses.classes.add(K_('Array'));
          n.elements.forEach((/** @type {Node} */ x) => walk(x, level, scope));
          break;
        case 'self': useSelf(level); break;
        case 'super': error(mixin, n.line, 'super needs a message'); break;
        case 'outer': { // the enclosing object itself
          const [depth] = enclosing(n);
          useObj(level, depth);
          n.op = { kind: 'object', depth };
          break;
        }
        case 'implicit':
          n.args.forEach((/** @type {Node} */ x) => walk(x, level, scope));
          implicit(n, level, scope);
          break;
        case 'setter': {
          walk(n.value, level, scope);
          const s = { type: 'implicit', selector: `${n.name}:`, args: [n.value], line: n.line, op: /** @type {any} */ (null) };
          implicit(s, level, scope);
          n.op = s.op;
          n.selector = s.selector;
          order += 1;
          n.order = order; // the assignment happens after its value is computed
          break;
        }
        case 'inittemp':
          walk(n.value, level, scope);
          n.v.assigns += 1;
          order += 1;
          n.order = order;
          break;
        case 'initslot':
          walk(n.value, level, scope);
          useState(level, 0);
          break;
        case 'return':
          if (how.init) error(mixin, n.line, 'cannot return from an initializer');
          if (level.kind !== 'method') use('ret', level, root);
          for (let l = level; l; l = l.parent) if (l.kind === 'block') m.nonLocal = true;
          walk(n.value, level, scope);
          break;
        case 'cascade':
          messageReceiver(n, n.messages[0], level, scope);
          for (const x of n.messages) {
            x.args.forEach((/** @type {Node} */ a) => walk(a, level, scope));
            sendOp(n, x, level);
          }
          break;
        case 'send': {
          n.inline = inlined(n);
          if (!n.inline) {
            messageReceiver(n, n, level, scope);
            n.args.forEach((/** @type {Node} */ a) => walk(a, level, scope));
            sendOp(n, n, level);
            break;
          }
          uses.runtime.add(n.inline === 'to' ? 'notInteger' : 'notBoolean');
          if (n.inline === 'while' || n.inline === 'to') {
            // the loop is a contract of its own
            n.level = newLevel(level, 'loop');
            const run = inlineBlocks(n);
            for (const x of [n.receiver, ...n.args]) if (!run.includes(x)) walk(x, level, scope);
            run.forEach((b) => block(b, n.level, scope));
          } else {
            const run = inlineBlocks(n);
            for (const x of [n.receiver, ...n.args]) {
              if (run.includes(x)) block(x, level, scope);
              else walk(x, level, scope);
            }
          }
          break;
        }
        case 'block':
          uses.classes.add(K_('Closure'));
          n.level = newLevel(level, 'block');
          block(n, n.level, scope);
          break;
        default:
          throw Error(`unknown node ${n.type}`);
      }
    };
    /** @param {Node} n an `outer` node @returns {[number, Mixin, Side]} */
    const enclosing = (n) => {
      let depth = 0;
      for (let x = /** @type {Mixin | null} */ (mixin); x; x = x.outer) {
        if (x.decl.name === n.name) return [depth, x, depth ? 'inst' : side];
        depth += 1;
      }
      return error(mixin, n.line, `no enclosing class named "${n.name}"`);
    };
    /** @param {Node} n @param {Node} first @param {any} level @param {Map<string, Var>} scope */
    const messageReceiver = (n, first, level, scope) => {
      if (n.receiver.type === 'outer') n.receiver.at = enclosing(n.receiver);
      else if (n.receiver.type !== 'super' && !(n.receiver.type === 'self' && !first.eventual)) walk(n.receiver, level, scope);
    };
    /** Decide how message `x` to `n.receiver` is sent. @param {Node} n @param {Node} x @param {any} level */
    const sendOp = (n, x, level) => {
      const { type } = n.receiver;
      if (x.eventual) {
        if (type === 'super') error(mixin, n.line, 'an eventual send cannot go to super');
        if (type === 'outer') { useObj(level, n.receiver.at[0]); n.receiver.op = { kind: 'object', depth: n.receiver.at[0] }; }
        if (type === 'self') useSelf(level);
        uses.eventual.add(x.selector);
        uses.sends.add(x.selector);
        uses.runtime.add('eventual');
        x.op = { kind: 'eventual' };
      } else if (type === 'self') toLexical(x, 0, mixin, side, level);
      else if (type === 'outer') toLexical(x, n.receiver.at[0], n.receiver.at[1], n.receiver.at[2], level);
      else if (type === 'super') {
        useSelf(level);
        const s = side === 'class' ? K_('Class') : superOf(mixin);
        const b = s && s.kernel ? kernelLookup(s, x.selector) : null;
        if (b) {
          uses.direct.add(b);
          x.op = { kind: 'call', depth: 0, member: b, hasApp: false };
        } else {
          useApp(level);
          level.sup = true;
          uses.supers.add(x.selector);
          x.op = { kind: 'super' };
        }
      } else {
        uses.sends.add(x.selector);
        if (!mixin.kernel && x.selector === 'selector:arguments:' && x.args[0].type !== 'str' && x.args[0].selector !== 'selector') {
          warn(`${mixin.file || 'expression'}:${n.line}: a message with a selector made at run time reaches only methods whose selector the program sends or mentions elsewhere`);
        }
        // `Array new: 3`: which method it is, is known
        const c = n.receiver.op && n.receiver.op.kind === 'const' && n.receiver.op.cls;
        const b = c && (c.classMembers.get(x.selector) || kernelLookup(K_('Class'), x.selector));
        if (b && b.access === 'public') { uses.direct.add(b); x.op = { kind: 'known', member: b }; } else x.op = { kind: 'ordinary' };
      }
    };
    /** @param {Node} b @param {any} level @param {Map<string, Var>} scope */
    const block = (b, level, scope) => {
      const { scope: inner, paramVars, tempVars } = extend(b.params, b.temps, b.lazy, level, scope, b.line);
      b.paramVars = paramVars;
      b.tempVars = tempVars;
      const inits = b.temps.map((/** @type {any} */ t, /** @type {number} */ i) => ({ type: 'inittemp', v: tempVars[i], value: b.lazy ? thunk(t.init) : t.init, line: t.line })).filter((/** @type {any} */ x) => x.value);
      b.code = [...inits, ...b.body];
      b.code.forEach((/** @type {Node} */ s) => walk(s, level, inner));
      settle(tempVars, b.code);
    };
    m.pre = m.pre || [];
    block(m, root, new Map());
  }
  /** @param {Node | null} e */
  const thunk = (e) => e && { type: 'block', params: [], temps: [], lazy: false, body: [e], line: e.line };

  /** @param {string} text Rholang with macros @param {Uses} uses */
  function macros(text, uses) {
    for (const [, s] of text.matchAll(/\$send\("([^"]+)"\)/g)) uses.sends.add(s);
    for (const [, s] of text.matchAll(/\$super\("([^"]+)"\)/g)) uses.supers.add(s);
    for (const [, r] of text.matchAll(/\$rt\("([^"]+)"\)/g)) uses.runtime.add(r);
    for (const m of text.matchAll(/\("([A-Z][A-Za-z]+)", /g)) { // a value being made, not a pattern
      const k = kernel.get(m[1]);
      let i = m.index + 1;
      for (let open = 1; open; i += 1) { if (text[i] === '(') open += 1; else if (text[i] === ')') open -= 1; }
      if (k && !/^[^{}|!]*=>/.test(text.slice(i))) uses.classes.add(k);
    }
    for (const [, c, s] of text.matchAll(/\$new\("([^"]+)", "([^"]+)"\)/g)) { uses.classes.add(K_(c)); uses.direct.add(/** @type {Member} */ (K_(c).classMembers.get(s))); }
  }
  /** @param {string} text */
  const expand = (text) => text
    .replace(/\$send\(("[^"]+")\)/g, '@(*st, $1)')
    .replace(/\$super\(("[^"]+")\)/g, '@(*st, $1, "super")')
    .replace(/\$rt\(("[^"]+")\)/g, '@(*st, ".rt", $1)')
    .replace(/\$new\("([^"]+)", ("[^"]+")\)/g, '@(*st, $2, "$1 class")')
    .replace(/\$slots\((\*?\w+), ("[^"]+")\)/g, '@(*st, ".s", $1, $2)')
    .replace(/\$prim\((\*?\w+)\)/g, '@(*st, ".p", $1)');

  /** The Rholang of a base method written `( rholang: '...' )`. @param {Member} b @returns {string | null} */
  const primitive = (b) => {
    const s = b.mixin.kernel && b.kind === 'method' && b.node.body[0];
    return s && s.type === 'implicit' && s.selector === 'rholang:' ? s.args[0].value : null;
  };

  // A class header as code: the superclass's initializer, then the slots, then the expressions.
  /** @type {Map<Mixin, any>} */
  const headers = new Map();
  /** @param {Mixin} m */
  function header(m) {
    let h = headers.get(m);
    if (h) return h;
    const d = m.decl;
    const calls = !(d.superclass.type === 'implicit' && d.superclass.selector === 'Object' && d.superSelector === 'new');
    h = {
      params: d.params, temps: [], lazy: false, superArgs: d.superArgs, calls,
      body: [
        ...(calls && d.superArgs.length ? [{ type: 'tuple', elements: d.superArgs, line: d.line, superArgs: true }] : []),
        ...d.slots.map((s, index) => ({ type: 'initslot', index, lazy: d.lazySlots, value: d.lazySlots ? thunk(s.init) : s.init, line: s.line })).filter((s) => s.value),
        ...d.inits,
      ],
    };
    headers.set(m, h);
    analyze(h, m, 'inst', { init: true });
    h.level.state.add(0);
    return h;
  }
  /** The superclass clause, which is evaluated in the enclosing object. @type {Map<Mixin, any>} */
  const clauses = new Map();
  /** @param {Mixin} m */
  function clause(m) {
    let c = clauses.get(m);
    if (c) return c;
    c = { params: [], temps: [], lazy: false, body: [m.decl.superclass] };
    clauses.set(m, c);
    const at = m.outer || /** @type {Mixin} */ (m.holder);
    if (!m.outer) {
      const s = m.decl.superclass;
      if (s.type === 'implicit' && kernel.has(s.selector) && target(at, 'inst', s.selector)) analyze(c, at, 'inst');
      else analyze(c, { ...at, members: new Map() }, 'inst', { outside: true });
    } else analyze(c, at, 'inst');
    return c;
  }
  /** @type {Map<Member, any>} the code of a lazy or transient slot */
  const forces = new Map();
  /** @param {Member} b */
  function force(b) {
    let c = forces.get(b);
    if (c) return c;
    c = { params: [], temps: [], lazy: false, body: b.node.transient ? [b.node.init] : [] };
    forces.set(b, c);
    analyze(c, b.mixin, 'inst', { init: true });
    c.level.state.add(0);
    return c;
  }

  // ------------------------------------------------------------- reachability

  /** @type {Set<Mixin>} */
  const live = new Set();
  /** @type {Set<Member>} */
  const reached = new Set();
  const sent = new Set(['doesNotUnderstand:', 'printString', 'value']);
  /** @type {Set<string>} */
  const superSent = new Set();
  /** @type {Set<string>} */
  const eventualSent = new Set();
  /** @type {Set<string>} */
  const runtimeUsed = new Set();
  /** @type {Set<string>} */
  const strings = new Set();
  const allSelectors = new Set(mixins.flatMap((m) => [...m.members.keys(), ...m.classMembers.keys()]));
  /** @type {any} */
  const script = { params: [], ...program.main };

  for (const f of program.files) for (const c of f.classes) scanForMixins(c);
  /** @param {any} x */
  function scanForMixins(x) {
    if (Array.isArray(x)) x.forEach(scanForMixins);
    else if (x && typeof x === 'object') {
      if (x.selector === 'mixinApply:') mixesAnything = true;
      Object.values(x).forEach(scanForMixins);
    }
  }
  scanForMixins(program.main.body);

  /** «x|...» in base library code is for programs that use the runtime contract or base class x. @param {string} text */
  const pick = (text) => text.replace(/«(\w+)\|([^»]*)»/g, (_, x, part) => (runtimeUsed.has(x) || (kernel.has(x) && live.has(K_(x))) || (x === 'iterable' && iterable()) || (x === 'untimed' && !runtimeUsed.has('timer') && !runtimeUsed.has('now')) ? part : ''));
  /** Is there a kind of collection besides arrays? */
  const iterable = () => [...live].some((m) => (m.kernel ? ['List', 'Map', 'Set', 'WeakArray'].includes(m.id) : m.members.has('do:')));
  /** The body of runtime contract `r`. @param {string} r */
  const runtimeText = (r) => {
    const x = runtime[r];
    return pick((runtimeUsed.has('turn') && x.turns) || (live.has(K_('Outside')) && x.outside) || x.body);
  };
  function reach() {
    let changed = true;
    /** @param {Uses} u */
    const take = (u) => {
      for (const s of u.sends) sent.add(s);
      for (const s of u.supers) { superSent.add(s); sent.add(s); if (s !== 'doesNotUnderstand:') useRuntime('dnuSuper'); }
      for (const s of u.eventual) eventualSent.add(s);
      for (const s of u.strings) strings.add(s);
      for (const c of u.classes) enliven(c);
      for (const b of u.direct) mark(b);
      for (const r of u.runtime) useRuntime(r);
    };
    /** @param {string} r */
    const useRuntime = (r) => {
      if (runtimeUsed.has(r)) return;
      runtimeUsed.add(r);
      changed = true;
      if (!runtime[r]) { if (!GENERATED.has(r)) throw Error(`no runtime contract ${r}`); return; }
      scan(r);
    };
    /** What runtime contract `r` uses, given what is in use so far. @param {string} r */
    const scan = (r) => {
      if (!runtime[r]) return;
      const u = newUses();
      macros(runtimeText(r), u);
      take(u);
    };
    /** @param {Mixin} m */
    const enliven = (m) => {
      if (live.has(m)) return;
      live.add(m);
      changed = true;
      if (m.kernel) {
        const s = superOf(m);
        if (s) enliven(s);
      } else if (!m.isManifest) {
        take(clause(m).uses);
        take(header(m).uses);
        const s = superOf(m);
        if (header(m).calls && !(s && s.kernel && plainInit(s))) useRuntime('init');
      }
    };
    /** @param {Member} b */
    const mark = (b) => {
      if (reached.has(b)) return;
      reached.add(b);
      changed = true;
      enliven(b.mixin);
      if (b.kind === 'method') { analyze(b.node, b.mixin, b.side); take(b.node.uses); }
      if (b.kind === 'force') take(force(b).uses);
      if (b.kind === 'class') enliven(/** @type {Mixin} */ (b.nested));
      if (b.kind === 'factory') take(header(b.mixin).uses);
    };
    ALWAYS.forEach((k) => enliven(K_(k)));
    enliven(manifest);
    analyze(script, manifest, 'inst', { script: true });
    take(script.uses);
    if (opts.answer !== false) useRuntime('answer');
    for (const r of ['unwind', 'nonLocalReturn', 'dnu', 'raise', 'raiseNew', 'uncaught', 'end']) useRuntime(r);
    while (changed) {
      changed = false;
      if (opts.keepAll) for (const m of userMixins) { enliven(m); for (const b of [...m.members.values(), ...m.classMembers.values()]) if (b.access !== 'private') sent.add(b.selector); }
      // an object handed to code outside can be sent any public message
      if (runtimeUsed.has('export')) for (const m of live) if (!m.kernel && !m.isManifest) for (const b of m.members.values()) if (b.access === 'public' && !sent.has(b.selector)) { sent.add(b.selector); eventualSent.add(b.selector); }
      if (runtimeUsed.has('perform') && live.has(K_('Message'))) for (const s of strings) if (allSelectors.has(s)) { sent.add(s); eventualSent.add(s); }
      if (['eventual', 'enqueue', 'timer', 'now', 'when'].some((r) => runtimeUsed.has(r))) { useRuntime('turn'); useRuntime('queue'); enliven(K_('Promise')); }
      if (runtimeUsed.has('post') && live.has(K_('Outside'))) useRuntime('outsideSend');
      for (const r of [...runtimeUsed]) scan(r);
      for (const b of reached) {
        const text = primitive(b);
        if (text && text.includes('«')) { const u = newUses(); macros(pick(text), u); take(u); }
      }
      for (const m of [...live]) {
        for (const b of [...m.members.values(), ...m.classMembers.values()]) if (isVisible(b) && sent.has(b.selector)) mark(b);
      }
    }
  }

  /** Can messages find `b`? The system sends `doesNotUnderstand:` whatever its access. @param {Member} b */
  const isVisible = (b) => b.access !== 'private' || b.selector === 'doesNotUnderstand:';
  /** Does making an object of base class `m` run no code? @param {Mixin} m @returns {boolean} */
  const plainInit = (m) => {
    const d = m.decl;
    if (d.slots.length || d.transients.length || d.classes.length || d.inits.length || d.params.length) return false;
    const s = superOf(m);
    return !s || plainInit(s);
  };
  const GENERATED = new Set(['perform', 'init', 'exports', 'uri', 'isA', 'className']);
  reach();
  const hasTurns = runtimeUsed.has('turn');

  // ---------------------------------------------------------- code generation

  /** @type {Proc[]} contracts for closures and loops */
  const lifted = [];
  let liftedCount = 0;
  let nameCount = 0;
  const fresh = (/** @type {string} */ h) => `${h}${(nameCount += 1)}`;

  /** @param {string} name @returns {Chan} */
  const nameChan = (name) => ({ chan: name, val: `*${name}` });
  /** a channel held in a process variable @param {string} v @returns {Chan} */
  const heldChan = (v) => ({ chan: `@${v}`, val: v });
  const rt = (/** @type {string} */ name) => `@(*st, ".rt", ${str(name)})`;
  /** The first part of a method's channel. minify.js has a use of its own for two of them. @param {string} sel */
  const methodName = (sel) => str(sel === 'b' || sel === 'held' ? `${sel} ` : sel);
  /** @param {Member} b */
  const memberChan = (b) => `@(*st, ${methodName(b.selector)}, ${str(b.mixin.id + (b.side === 'class' ? ' class' : ''))})`;

  /**
   * @typedef {{
   *   mixin: Mixin, side: Side, kind: string, self: string, app: string, inBlock?: boolean, script?: boolean,
   *   ret: Chan, live: Chan | null, homeCtx: string, binds: Map<Var, Chan & { cell: boolean }>,
   *   objs: Map<number, { self: string, app: string }>, state: Map<number, string>, sup: string,
   *   pending: Map<number, string> | null,
   * }} Unit
   */

  /** Open the pairs that `level` reads from: enclosing objects, and where slots are. @param {any} level @param {Unit} u @param {() => Proc} body */
  function enter(level, u, body) {
    u.objs = new Map([[0, { self: u.self, app: u.app }]]);
    u.state = new Map();
    const deepest = Math.max(0, ...level.objs, ...level.state);
    if (u.mixin.kernel) {
      if (!level.state.has(0)) return body();
      const o = fresh('o');
      u.state.set(0, `@(*st, ".s", ${o}, ${str(u.mixin.id)})`);
      return match(u.self, [{ pat: `(_, ${o})`, body: body() }]);
    }
    /** @param {number} d @returns {Proc} */
    const go = (d) => {
      const here = /** @type {{ self: string, app: string }} */ (u.objs.get(d));
      const wantState = level.state.has(d);
      const sup = d === 0 && level.sup;
      if (d >= deepest && !wantState && !sup) return body();
      const [o, k, s, a, sc] = ['o', 'k', 's', 'a', 'sc'].map(fresh);
      const more = d < deepest;
      if (more) u.objs.set(d + 1, { self: s, app: a });
      if (wantState) u.state.set(d, `(${o}, ${k})`);
      if (sup) u.sup = sc;
      const appPat = `(${wantState ? k : '_'}, ${more ? s : '_'}, ${more ? a : '_'}, ${sup ? sc : '_'})`;
      if (wantState) return match(`(${here.self}, ${here.app})`, [{ pat: `((_, ${o}), ${appPat})`, body: more ? go(d + 1) : body() }]);
      return match(here.app, [{ pat: appPat, body: more ? go(d + 1) : body() }]);
    };
    return go(0);
  }
  /** @param {Unit} u @param {number} depth */
  const slotsChan = (u, depth) => {
    const s = u.state.get(depth);
    if (!s) throw Error('no slots here');
    return s.startsWith('@') ? s : `@(*st, ".s", ${s.slice(1, -1)})`;
  };
  /** @param {Unit} u @param {number} depth */
  const nestedChan = (u, depth) => `@(*st, ".n", ${/** @type {string} */ (u.state.get(depth)).slice(1, -1)})`;
  /** @param {Unit} u @param {number} depth */
  const objectAt = (u, depth) => {
    const x = u.objs.get(depth);
    if (!x) throw Error(`no enclosing object ${depth}`);
    return x;
  };

  /** Read element `i` of the list on `chan`. @param {string} chan @param {number} i @param {K} k */
  function readAt(chan, i, k) {
    const v = fresh('v');
    if (i < 6) return for_([{ pats: [`@[${'_, '.repeat(i)}${v} ..._]`], chan, peek: true }], k(v));
    const s = fresh('s');
    return for_([{ pats: [`@${s}`], chan, peek: true }], match(`${s}.nth(${i})`, [{ pat: v, body: k(v) }]));
  }
  /** Replace element `i`. @param {string} chan @param {number} i @param {string} v @param {() => Proc} next */
  function writeAt(chan, i, v, next) {
    const s = fresh('s');
    if (i < 6) {
      const vars = Array.from({ length: i }, (_, j) => `${s}_${j}`);
      return for_([{ pats: [`@[${[...vars, '_'].join(', ')} ...${s}]`], chan }], par(send(chan, [`[${[...vars, v].join(', ')}] ++ ${s}`]), next()));
    }
    return for_([{ pats: [`@${s}`], chan }], par(send(chan, [`${s}.slice(0, ${i}) ++ [${v}] ++ ${s}.slice(${i + 1}, ${s}.length())`]), next()));
  }

  /** Evaluate `n`, then go on with its value, which is always a variable or a constant. @param {Node} n @param {Unit} u @param {K} k @returns {Proc} */
  function expr(n, u, k) {
    switch (n.type) {
      case 'num': return k(integer(n.value));
      case 'platform': return k('("Platform", 1)');
      case 'str': return k(str(n.value));
      case 'fraction': return k(`("Fraction", (${integer(n.num)}, ${integer(n.den)}))`);
      case 'self': return k(u.self);
      case 'outer': return k(objectAt(u, n.op.depth).self);
      case 'tuple': return exprs(n.elements, u, (vs) => newArray(vs, k));
      case 'block': return k(closure(n, u));
      case 'inittemp': return expr(n.value, u, (v) => setVar(n.v, u, n.v.lazy ? `("Lazy", ${v})` : v, () => k(v)));
      case 'initslot': return expr(n.value, u, (v) => writeAt(slotsChan(u, 0), n.index, n.lazy ? `("Lazy", ${v})` : v, () => k('Nil')));
      case 'setter':
        return expr(n.value, u, (v) => {
          const plain = /^(-?\w+|"[^"]*")$/.test(v);
          const x = plain ? v : fresh('v');
          /** @type {Proc} */
          let p;
          if (n.op.kind === 'assign') p = setVar(n.op.v, u, x, () => k(x));
          else if (n.op.kind === 'setslot') p = writeAt(slotsChan(u, n.op.depth), n.op.index, x, () => k(x));
          else {
            const r = fresh('r');
            p = new_([r], par(messageTo(n, [x], u, nameChan(r)), for_([{ pats: ['_'], chan: r }], k(x))));
          }
          return plain ? p : match(v, [{ pat: x, body: p }]);
        });
      case 'implicit': {
        const { op } = n;
        if (op.kind === 'const') return n.args.length ? exprs(n.args, u, () => k(op.rho)) : k(op.rho);
        if (op.kind === 'var') return readVar(op.v, u, k);
        if (op.kind === 'assign') return expr(n.args[0], u, (v) => setVar(op.v, u, v, () => k(v)));
        if (op.kind === 'slot') {
          const pending = op.depth === 0 && u.pending && u.pending.get(op.index);
          return pending ? k(pending) : readAt(slotsChan(u, op.depth), op.index, k);
        }
        return viaReply(n, u, k);
      }
      case 'cascade':
        return viaReply(n, u, k);
      case 'send': {
        if (n.op && n.op.kind === 'slot') return readAt(slotsChan(u, n.op.depth), n.op.index, k);
        if (n.op && n.op.kind === 'const') return k(n.op.rho);
        const nil = nilTest(n);
        if (nil) return expr(nil, u, (a) => { const v = fresh('v'); return match(`(${a} == Nil)`, [{ pat: v, body: k(v) }]); });
        return viaReply(n, u, k);
      }
      default:
        throw Error(`unknown expression ${n.type}`);
    }
  }
  /** @param {Node} n @param {Unit} u @param {K} k */
  function viaReply(n, u, k) {
    const r = fresh('r');
    const v = fresh('v');
    return new_([r], par(deliver(n, u, nameChan(r)), for_([{ pats: [`@${v}`], chan: r }], k(v))));
  }

  /** @param {Node[]} ns @param {Unit} u @param {(vs: string[]) => Proc} k */
  function exprs(ns, u, k) {
    /** @param {number} i @param {string[]} acc @returns {Proc} */
    const go = (i, acc) => (i === ns.length ? k(acc) : expr(ns[i], u, (v) => go(i + 1, [...acc, v])));
    return go(0, []);
  }

  /** `nil = x` needs no message. @param {Node} n @returns {Node | null} the x */
  const nilTest = (n) => (n.type === 'send' && n.selector === '=' && !n.eventual && n.receiver.op && n.receiver.op.rho === 'Nil' ? n.args[0] : null);

  /** Like expr, but the value may be a comparison. @param {Node} n @param {Unit} u @param {K} k */
  function condition(n, u, k) {
    const nil = nilTest(n);
    return nil ? expr(nil, u, (a) => k(`(${a} == Nil)`)) : expr(n, u, k);
  }

  /** @param {string[]} vs @param {K} k */
  function newArray(vs, k) {
    const o = fresh('a');
    return new_([o], par(send(`@(*st, ".p", *${o})`, [`[${vs.join(', ')}]`]), k(`("Array", *${o})`)));
  }

  /** @param {Var} v @param {Unit} u @param {K} k @returns {Proc} */
  function readVar(v, u, k) {
    const b = u.binds.get(v);
    if (!b) return k('Nil');
    if (!b.cell) return k(b.val);
    const x = fresh('v');
    if (v.lazy) {
      const r = fresh('r');
      return new_([r], par(send(rt('forceTemp'), [b.val, 'ctx', `*${r}`]), for_([{ pats: [`@${x}`], chan: r }], k(x))));
    }
    return for_([{ pats: [`@${x}`], chan: b.chan, peek: true }], k(x));
  }
  /** @param {Var} v @param {Unit} u @param {string} x @param {() => Proc} next @returns {Proc} */
  function setVar(v, u, x, next) {
    if (v.simple) {
      const plain = /^(-?\w+|"[^"]*")$/.test(x);
      const y = plain ? x : fresh('v');
      u.binds.set(v, { chan: '', val: y, cell: false });
      return plain ? next() : match(x, [{ pat: y, body: next() }]);
    }
    const b = u.binds.get(v);
    if (!b) throw Error(`cannot assign ${v.name}`);
    return for_([{ pats: ['_'], chan: b.chan }], par(send(b.chan, [x]), next()));
  }

  // ------------------------------------------------- captured values, closures

  /** What a lifted contract captures, as parallel lists of values and patterns. @param {any} level @param {Unit} u */
  function captures(level, u) {
    /** @type {string[]} */
    const values = [];
    /** @type {string[]} */
    const pats = [];
    /** @type {Unit} */
    const inner = { ...u, kind: level.kind, binds: new Map(), self: 'self', app: 'app', objs: new Map(), state: new Map(), pending: null };
    for (const f of level.free) {
      if (f === 'self' || f === 'app') {
        values.push(u[/** @type {'self'} */ (f)]);
        pats.push(f);
      } else if (f === 'ret') {
        values.push(u.ret.val, u.live ? u.live.val : 'Nil', u.homeCtx);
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

  /** @param {Node} n a block @param {Unit} u @returns {string} its value */
  function closure(n, u) {
    const id = `b${(liftedCount += 1)}`;
    const { values, pat, inner } = captures(n.level, u);
    const params = n.paramVars.map((/** @type {Var} */ p) => {
      inner.binds.set(p, { chan: '', val: p.rho, cell: false });
      return `@${p.rho}`;
    });
    const ret = nameChan('ret');
    lifted.push(contract(`@(*st, ".b", ${str(id)})`, [pat, ...params, '@ctx', 'ret'], enter(n.level, inner, () => blockBody(n, inner, ret))));
    return `("Closure", (${str(id)}, ${n.params.length}, ${values}))`;
  }

  /** Declare temporaries. @param {Var[]} vars @param {Unit} u @param {() => Proc} body */
  function withTemps(vars, u, body) {
    const cells = vars.filter((v) => !v.simple);
    for (const v of vars) u.binds.delete(v);
    for (const v of cells) u.binds.set(v, { ...nameChan(v.rho), cell: true });
    return new_(cells.map((v) => v.rho), par(...cells.map((v) => send(v.rho, ['Nil'])), body()));
  }

  /** Run a block's statements and send the value of the last one on `to`. @param {Node} n @param {Unit} u @param {Chan} to */
  const blockBody = (n, u, to) => withTemps(n.tempVars, u, () => statements(n.code, 0, u, () => send(to.chan, ['Nil']), (last) => deliver(last, u, to)));
  /** Run a block for effect, then `next`. @param {Node} n @param {Unit} u @param {() => Proc} next */
  const blockEffect = (n, u, next) => withTemps(n.tempVars, u, () => statements(n.code, 0, u, next));

  /** Does control reach the end of this block? @param {Node} b */
  function falls(b) {
    const last = b.code[b.code.length - 1];
    if (!last) return true;
    if (last.type === 'return') return false;
    if (last.type === 'send' && last.inline === 'if' && last.args.length === 2) return last.args.some(falls);
    return true;
  }

  /**
   * @param {Node[]} body @param {number} i @param {Unit} u @param {() => Proc} end what follows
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
    if (s.type === 'send' && s.inline === 'if') {
      const falling = armsOf(s).filter((a) => !a || falls(a)).length;
      const branch = (/** @type {() => Proc} */ after) => test(s, u, (arm) => (arm ? blockEffect(arm, u, after) : after()));
      if (falling <= 1) return branch(next);
      const j = fresh('j');
      return new_([j], par(branch(() => send(j, ['Nil'])), for_([{ pats: ['_'], chan: j }], next())));
    }
    if (s.type === 'implicit' && s.op.kind === 'setslot') return expr(s.args[0], u, (v) => writeAt(slotsChan(u, s.op.depth), s.op.index, v, next));
    return expr(s, u, () => next());
  }

  /** `^ value` @param {Node} value @param {Unit} u @returns {Proc} */
  function doReturn(value, u) {
    if (u.kind === 'block' || u.inBlock) {
      return expr(value, u, (v) => send(rt('nonLocalReturn'), [v, u.ret.val, u.live ? u.live.val : 'Nil', u.homeCtx, 'ctx']));
    }
    if (!u.live) return deliver(value, u, u.ret);
    return expr(value, u, (v) => finish(u, v));
  }
  /** Leave a method that has closures which may outlive it. @param {Unit} u @param {string} v */
  function finish(u, v) {
    if (!u.live) return send(u.ret.chan, [v]);
    return for_([{ pats: ['_'], chan: u.live.chan }], par(send(u.live.chan, ['false']), send(u.ret.chan, [v])));
  }

  /** The branches of an if: [when true, when false]. @param {Node} n @returns {Array<Node | null>} */
  const armsOf = (n) => CONDITIONALS[/** @type {'ifTrue:'} */ (n.selector)].map((i) => (i === null ? null : n.args[i]));
  /** @param {Node} n @param {Unit} u @param {(arm: Node | null) => Proc} run @returns {Proc} */
  function test(n, u, run) {
    const [a, b] = armsOf(n);
    return condition(n.receiver, u, (c) => branches(c, run(a), run(b)));
  }
  /** @param {string} c @param {Proc} yes @param {Proc} no */
  const branches = (c, yes, no) => match(c, [
    { pat: 'true', body: yes },
    { pat: 'false', body: no },
    ...(c.startsWith('(') ? [] : [{ pat: '_', body: send(rt('notBoolean'), [c, 'ctx']) }]),
  ]);

  /** Evaluate `n` and send its value on `to`. @param {Node} n @param {Unit} u @param {Chan} to @returns {Proc} */
  function deliver(n, u, to) {
    if (n.type === 'cascade') {
      return receiver(n.receiver, u, (o) => {
        /** @param {number} i @returns {Proc} */
        const go = (i) => {
          const m = n.messages[i];
          return exprs(m.args, u, (vs) => {
            if (i === n.messages.length - 1) return message(n.receiver, m, o, vs, u, to);
            const r = fresh('r');
            return new_([r], par(message(n.receiver, m, o, vs, u, nameChan(r)), for_([{ pats: ['_'], chan: r }], go(i + 1))));
          });
        };
        return go(0);
      });
    }
    if (n.type === 'implicit' && !['const', 'var', 'assign', 'slot'].includes(n.op.kind)) return exprs(n.args, u, (vs) => messageTo(n, vs, u, to));
    if (n.type !== 'send' || nilTest(n) || (n.op && ['slot', 'const'].includes(n.op.kind))) return expr(n, u, (v) => send(to.chan, [v]));
    switch (n.inline) {
      case 'if':
        return test(n, u, (arm) => (arm ? blockBody(arm, u, to) : send(to.chan, ['Nil'])));
      case 'logic': {
        const and = n.selector === 'and:';
        const rest = blockBody(n.args[0], u, to);
        const known = send(to.chan, [String(!and)]);
        return condition(n.receiver, u, (c) => branches(c, and ? rest : known, and ? known : rest));
      }
      case 'while': return whileLoop(n, u, to);
      case 'to': return countingLoop(n, u, to);
      default:
        return receiver(n.receiver, u, (o) => exprs(n.args, u, (vs) => message(n.receiver, n, o, vs, u, to)));
    }
  }
  /** @param {Node} r @param {Unit} u @param {K} k */
  function receiver(r, u, k) {
    if (r.type === 'super' || r.type === 'self') return k(u.self);
    if (r.type === 'outer') return k(u.objs.has(r.at[0]) ? objectAt(u, r.at[0]).self : 'Nil');
    return expr(r, u, k);
  }

  /** A message whose receiver is known from the program's structure. @param {Node} n with `op` @param {string[]} vs @param {Unit} u @param {Chan} to @returns {Proc} */
  function messageTo(n, vs, u, to) {
    const { op } = n;
    switch (op.kind) {
      case 'send': return send(`@(*st, ${str(n.selector)})`, [objectAt(u, op.depth).self, ...vs, 'true', 'ctx', to.val]);
      case 'call': {
        const at = objectAt(u, op.depth);
        const app = op.hasApp && !op.member.mixin.kernel ? at.app : 'Nil';
        return send(memberChan(op.member), [at.self, app, ...vs, 'ctx', to.val]);
      }
      case 'setslot': return writeAt(slotsChan(u, op.depth), op.index, vs[0], () => send(to.chan, [objectAt(u, op.depth).self]));
      case 'slot': return readAt(slotsChan(u, op.depth), op.index, (v) => send(to.chan, [v]));
      case 'const': return send(to.chan, [op.rho]);
      case 'super': return send(`@(*st, ${str(n.selector)}, "super")`, [u.self, u.sup, ...vs, 'ctx', to.val]);
      case 'await': return send(rt('await'), [vs[0], u.homeCtx, 'ctx', to.val]);
      default: throw Error(`unknown send ${op.kind}`);
    }
  }

  /** Send message `m` (selector, op) to the value `o` of `r`. @param {Node} r @param {Node} m @param {string} o @param {string[]} vs @param {Unit} u @param {Chan} to @returns {Proc} */
  function message(r, m, o, vs, u, to) {
    const { op, selector } = m;
    if (op.kind === 'eventual') return send(rt('eventual'), [o, str(selector), `[${vs.join(', ')}]`, 'ctx', to.val]);
    if (op.kind === 'known') return send(memberChan(op.member), [o, 'Nil', ...vs, 'ctx', to.val]);
    if (op.kind !== 'ordinary') return messageTo(m, vs, u, to);
    const args = [o, ...vs, String(!!(u.script && opts.privileged)), 'ctx', to.val];
    if (selector === 'not') {
      return match(o, [
        { pat: 'true', body: send(to.chan, ['false']) },
        { pat: 'false', body: send(to.chan, ['true']) },
        { pat: '_', body: send('@(*st, "not")', args) },
      ]);
    }
    const slow = send(`@(*st, ${str(selector)})`, args);
    const fast = FAST[/** @type {'+'} */ (selector)];
    if (fast) {
      const [a] = vs;
      const quick = send(to.chan, [`${o} ${fast} ${a}`]);
      const text = (/** @type {string} */ x) => /^["`]/.test(x);
      if (isInt(a) && isInt(o)) return quick;
      if (fast === '==' && (a === 'Nil' || a === 'true' || a === 'false' || o === 'true' || o === 'false' || (text(o) && text(a)))) {
        if (/^(true|false|["`])/.test(o)) return quick;
        return match(o, [{ pat: '(_, _)', body: slow }, { pat: '_', body: quick }]);
      }
      if (fast === '==' && (text(a) || text(o))) return match(text(a) ? o : a, [{ pat: 'String', body: quick }, { pat: '_', body: slow }]);
      if (!/^["(`N]/.test(a) && !/^["(`N]/.test(o)) {
        if (isInt(a)) return match(o, [{ pat: 'Int', body: quick }, { pat: '_', body: slow }]);
        if (isInt(o)) return match(a, [{ pat: 'Int', body: quick }, { pat: '_', body: slow }]);
        return match(`(${o}, ${a})`, [{ pat: '(Int, Int)', body: quick }, ...(fast === '==' ? [{ pat: '(String, String)', body: quick }] : []), { pat: '_', body: slow }]);
      }
    }
    return slow;
  }

  // ------------------------------------------------------------------- loops

  /** @param {any} level @param {Unit} u @param {(id: string, inner: Unit) => { params: string[], body: Proc }} make @returns {{ id: string, values: string }} */
  function lift(level, u, make) {
    const id = `@(*st, ".l${(liftedCount += 1)}")`;
    const { values, pat, inner } = captures(level, u);
    if (u.kind === 'block' || u.inBlock) inner.inBlock = true;
    const { params, body } = make(id, inner);
    lifted.push(contract(id, [pat, ...params, '@ctx', 'done'], body));
    return { id, values };
  }
  /** The capture list as a lifted contract passes it to itself. @param {any} level @param {Unit} u */
  function recapture(level, u) {
    const vals = [];
    for (const f of level.free) {
      if (f === 'self' || f === 'app') vals.push(f);
      else if (f === 'ret') vals.push('hret', 'hlive', 'hctx');
      else if (u.binds.get(f)) vals.push(f.rho);
    }
    return `[${vals.join(', ')}]`;
  }
  /** @param {Node} n @param {Unit} u @param {Chan} to */
  function whileLoop(n, u, to) {
    const { id, values } = lift(n.level, u, (self, inner) => ({
      params: [],
      body: enter(n.level, inner, () => {
        const again = send(self, [recapture(n.level, u), 'ctx', '*done']);
        if (n.selector === 'repeat') return blockEffect(n.receiver, inner, () => again);
        const go = n.selector.startsWith('whileTrue');
        const body = n.args[0];
        const stop = send('done', ['Nil']);
        return withTemps(n.receiver.tempVars, inner, () => statements(n.receiver.code, 0, inner, () => send(rt('notBoolean'), ['Nil', 'ctx']), (last) =>
          condition(last, inner, (c) => {
            const on = body ? blockEffect(body, inner, () => again) : again;
            return branches(c, go ? on : stop, go ? stop : on);
          })));
      }),
    }));
    return send(id, [values, 'ctx', to.val]);
  }
  /** @param {Node} n @param {Unit} u @param {Chan} to */
  function countingLoop(n, u, to) {
    const times = n.selector === 'timesRepeat:';
    const body = n.args[n.args.length - 1];
    const step = n.selector === 'to:by:do:' ? n.args[1].value : 1n;
    const start = times ? { type: 'num', value: 1n } : n.receiver;
    const limit = times ? n.receiver : n.args[0];
    const { id, values } = lift(n.level, u, (self, inner) => {
      const i = fresh('i');
      if (!times) inner.binds.set(body.paramVars[0], { chan: '', val: i, cell: false });
      return {
        params: [`@${i}`, '@limit'],
        body: match(`${i} ${step > 0n ? '<=' : '>='} limit`, [
          {
            pat: 'true',
            body: enter(n.level, inner, () => blockEffect(body, inner, () =>
              send(self, [recapture(n.level, u), `${i} ${step > 0n ? '+' : '-'} ${step > 0n ? step : -step}`, 'limit', 'ctx', '*done']))),
          },
          { pat: '_', body: send('done', ['Nil']) },
        ]),
      };
    });
    return expr(start, u, (a) => expr(limit, u, (z) => {
      const go = send(id, [values, a, z, 'ctx', to.val]);
      const bad = (/** @type {string} */ x) => send(rt('notInteger'), [x, 'ctx']);
      const checkZ = isInt(z) ? go : match(z, [{ pat: 'Int', body: go }, { pat: '_', body: bad(z) }]);
      return isInt(a) ? checkZ : match(a, [{ pat: 'Int', body: checkZ }, { pat: '_', body: bad(a) }]);
    }));
  }

  // ------------------------------------------------------------------ methods

  /** @param {Mixin} mixin @param {Side} side @returns {Unit} */
  const newUnit = (mixin, side) => ({
    mixin, side, kind: 'method', self: 'self', app: 'app', ret: nameChan('ret'), live: null, homeCtx: 'ctx', binds: new Map(),
    objs: new Map(), state: new Map(), sup: '', pending: null,
  });
  /** @param {any} m @param {Mixin} mixin @param {Side} side @returns {Proc} */
  function methodBody(m, mixin, side) {
    const u = newUnit(mixin, side);
    u.live = m.nonLocal ? nameChan('alive') : null;
    u.script = m === script;
    for (const p of m.paramVars) u.binds.set(p, { chan: '', val: p.rho, cell: false });
    const code = () => enter(m.level, u, () => withTemps(m.tempVars, u, () =>
      statements(m.code, 0, u, () => finish(u, u.script ? 'Nil' : 'self'), u.script ? (last) => doReturn(last, u) : undefined)));
    const body = m.nonLocal ? new_(['alive'], par(send('alive', ['true']), code())) : code();
    if (!m.awaits) return body;
    // `await:` answers a promise to the caller, and the rest of the method runs in later turns
    return new_(['ret', 'back', 'frame'], par(
      send('back', ['*cret']),
      send('@(*st, ".f", *frame)', ['"async"', '*back', 'cctx']),
      for_([{ pats: ['@v'], chan: 'ret' }], for_([{ pats: ['@r'], chan: 'back' }], send('@r', ['v']))),
      match('cctx', [{ pat: '(d, _)', body: match('(d + 1, *frame)', [{ pat: 'ctx', body }]) }]),
    ));
  }
  /** @param {any} m */
  const lastParams = (m) => (m.awaits ? ['@cctx', 'cret'] : ['@ctx', 'ret']);

  /** @param {Member} b @returns {Proc[]} */
  function compileMember(b) {
    const chan = memberChan(b);
    const u = newUnit(b.mixin, b.side);
    /** @param {any} level @param {() => Proc} body */
    const accessor = (level, body) => enter(level, u, body);
    const own = { objs: new Set(), state: new Set([0]), sup: false };
    switch (b.kind) {
      case 'method': {
        const m = b.node;
        const text = primitive(b);
        const params = m.paramVars.map((/** @type {Var} */ p) => `@${p.rho}`);
        if (!text) return [contract(chan, ['@self', '@app', ...params, ...lastParams(m)], methodBody(m, b.mixin, b.side))];
        const out = [contract(chan, ['@self', '@app', ...m.params.map((/** @type {string} */ p) => `@${p}`), '@ctx', 'ret'], raw(primitiveText(b, m.params)))];
        if (/\$fail\b/.test(text)) out.push(contract(bodyChan(b), ['@self', '@app', ...params, ...lastParams(m)], methodBody({ ...m, code: m.code.filter((/** @type {Node} */ s) => !(s.type === 'implicit' && s.selector === 'rholang:')) }, b.mixin, b.side)));
        return out;
      }
      case 'getter':
        return [contract(chan, ['@self', '@app', '@ctx', 'ret'], accessor(own, () => readAt(slotsChan(u, 0), b.index, (v) => send('ret', [v]))))];
      case 'setter':
        return [contract(chan, ['@self', '@app', '@v', '@ctx', 'ret'], accessor(own, () => writeAt(slotsChan(u, 0), b.index, 'v', () => send('ret', ['self']))))];
      case 'force': {
        const c = force(b);
        const store = (/** @type {string} */ v) => writeAt(slotsChan(u, 0), b.index, v, () => send('ret', [v]));
        return [contract(chan, ['@self', '@app', '@ctx', 'ret'], accessor(c.level, () => readAt(slotsChan(u, 0), b.index, (v) => {
          if (b.node.transient) {
            for (const x of c.tempVars) u.binds.delete(x);
            return match(v, [{ pat: 'Nil', body: expr(c.code[0], u, store) }, { pat: '_', body: send('ret', [v]) }]);
          }
          const r = fresh('r');
          const w = fresh('w');
          return match(v, [
            { pat: '("Lazy", f)', body: new_([r], par(send(rt('valueWith'), ['f', '[]', 'ctx', `*${r}`]), for_([{ pats: [`@${w}`], chan: r }], store(w)))) },
            { pat: '_', body: send('ret', [v]) },
          ]);
        })))];
      }
      case 'class': return [compileClass(b)];
      case 'factory': return [];
      default: throw Error(b.kind);
    }
  }
  /** @param {Member} b */
  const bodyChan = (b) => memberChan(b).replace(/\)$/, ', "body")');
  /** The Rholang of a primitive method with its parameters named `names`. @param {Member} b @param {string[]} names */
  function primitiveText(b, names) {
    const m = b.node;
    let text = /** @type {string} */ (primitive(b));
    if (names !== m.params) {
      const to = new Map(m.params.map((/** @type {string} */ p, /** @type {number} */ i) => [p, names[i]]));
      text = text.replace(/"[^"]*"|\b[A-Za-z_]\w*\b/g, (w) => to.get(w) || w);
    }
    return expand(pick(text)).replace(/\$fail\b/g, `${bodyChan(b)}!(self, Nil, ${[...names, 'ctx', '*ret'].join(', ')})`);
  }

  // ------------------------------------------------------------------ classes

  /** Members that a message can reach through a method table. @param {Mixin} m @param {Side} side */
  const tabled = (m, side) => [...membersOf(m, side).values()].filter((b) => reached.has(b) && isVisible(b) && sent.has(b.selector));
  /** @param {Mixin} m @returns {string[]} */
  const ancestors = (m) => { const out = []; for (let k = /** @type {Mixin | null} */ (m); k; k = superOf(k)) out.push(k.id); return out; };
  /** @param {string[]} xs */
  const setOf = (xs) => `Set(${xs.map(str).join(', ')})`;

  /** The accessor of a nested class: makes the class when it is first asked for. @param {Member} b */
  function compileClass(b) {
    const m = /** @type {Mixin} */ (b.nested);
    const c = clause(m);
    const u = newUnit(b.mixin, 'inst');
    const level = { objs: c.level.objs, state: new Set([...c.level.state, 0]), sup: c.level.sup };
    const chan = () => nestedChan(u, 0);
    const outerApp = m.outer ? '(self, app)' : '(Nil, Nil)';
    const body = enter(level, u, () => readAt(chan(), b.index, (v) => match(v, [
      {
        pat: 'Nil',
        body: expr(c.code[0], u, (sv) => {
          const kernelSuper = /^\("Class", "(\w+)"\)$/.exec(sv);
          /** @param {string} sc @param {string} vt @param {string} apps @param {string} base @param {string} kinds @param {string} depth */
          const make = (sc, vt, apps, base, kinds, depth) => {
            const table = `{${tabled(m, 'inst').map((x) => `${str(x.selector)}: (${str(m.id)}, ${x.access === 'public'}, ${depth})`).join(', ')}}`;
            const ct = `{${tabled(m, 'class').map((x) => `${str(x.selector)}: ${x.access === 'public'}`).join(', ')}}`;
            return new_(['c'], match(`(*c, ${outerApp.slice(1, -1)}, ${sc})`, [{
              pat: 'mine',
              body: par(
                send('@(*st, ".c", *c)', [vt === '{}' ? table : `${vt}.union(${table})`, apps === '[]' ? '[mine]' : `${apps} ++ [mine]`, base]),
                send('@(*st, ".k", *c)', [str(m.id), 'mine', kinds, ct]),
                writeAt(chan(), b.index, '("Class", *c)', () => send('ret', ['("Class", *c)'])),
              ),
            }]));
          };
          if (kernelSuper) {
            const s = K_(kernelSuper[1]);
            if (FINAL.has(s.id)) return send(rt('raiseNew'), [str(`${s.id} cannot have subclasses`), 'ctx', '*ret']);
            return make(str(s.id), '{}', '[]', str(s.id), setOf([m.id, ...ancestors(s)]), '0');
          }
          return match(sv, [
            {
              pat: '("Class", sc)',
              body: match('sc', [
                { pat: setPattern([...live].filter((k) => k.kernel && FINAL.has(k.id)).map((k) => k.id)), body: send(rt('raiseNew'), ['"this class cannot have subclasses"', 'ctx', '*ret']) },
                {
                  pat: '_',
                  body: for_([{ pats: ['@vt', '@apps', '@base'], chan: '@(*st, ".c", sc)', peek: true }, { pats: ['_', '_', '@kinds', '_'], chan: '@(*st, ".k", sc)', peek: true }],
                    make('sc', 'vt', 'apps', 'base', `kinds.add(${str(m.id)})`, 'apps.length()')),
                },
              ].filter((x) => x.pat)),
            },
            { pat: '_', body: send(rt('raiseNew'), [str(`the superclass of ${m.decl.name} is not a class`), 'ctx', '*ret']) },
          ]);
        }),
      },
      { pat: '_', body: send('ret', [v]) },
    ])));
    return contract(memberChan(b), ['@self', '@app', '@ctx', 'ret'], body);
  }
  /** @param {string[]} xs a pattern that matches one of these strings */
  const setPattern = (xs) => (xs.length ? `{${xs.map((x) => str(x)).join(' \\/ ')}}` : '');

  /** Contracts that make an object of `m` and initialize the part of an object that `m` declares. @param {Mixin} m @returns {Proc[]} */
  function compileInit(m) {
    const d = m.decl;
    const h = header(m);
    const u = newUnit(m, 'inst');
    for (const p of h.paramVars) u.binds.set(p, { chan: '', val: p.rho, cell: false });
    const params = h.paramVars.map((/** @type {Var} */ p) => p.rho);
    const own = m.kernel ? str(m.id) : 'k';
    const n = m.slots.length;
    /** @type {Map<number, string>} */
    const values = new Map();
    const flush = () => send(slotsChan(u, 0), [`[${m.slots.map((_, i) => values.get(i) || 'Nil').join(', ')}]`]);
    const steps = h.code.filter((/** @type {any} */ s) => !s.superArgs);
    const s = superOf(m);
    const callsSuper = h.calls && !(s && s.kernel && plainInit(s) && d.superSelector === s.decl.factory);

    /** Slots whose values do not depend on the object itself are computed before its slots are made. @param {number} i @returns {Proc} */
    const early = (i) => {
      const x = steps[i];
      if (x && x.type === 'initslot' && !callsSuper && !needsSelf(x.value, true)) {
        return expr(x.value, u, (v) => {
          const plain = /^(-?\w+|"[^"]*")$/.test(v);
          const y = plain ? v : fresh('v');
          values.set(x.index, x.lazy ? `("Lazy", ${y})` : y);
          if (!x.lazy) u.pending?.set(x.index, y);
          return plain ? early(i + 1) : match(v, [{ pat: y, body: early(i + 1) }]);
        });
      }
      u.pending = null;
      const rest = () => statements(steps.slice(i), 0, u, () => send('ret', ['self']));
      return par(...(n ? [flush()] : []), callsSuper ? superInit(rest) : rest());
    };
    /** @param {() => Proc} next */
    const superInit = (next) => {
      const args = h.calls && d.superArgs.length ? h.code[0].elements : [];
      return exprs(args, u, (vs) => {
        const r = fresh('r');
        const call = s && s.kernel && d.superSelector === s.decl.factory
          ? send(`@(*st, ".init", ${str(s.id)})`, ['self', 'Nil', ...vs, 'ctx', `*${r}`])
          : match('app', [{ pat: '(_, _, _, sc)', body: send(rt('init'), ['self', 'sc', str(d.superSelector), `[${vs.join(', ')}]`, 'ctx', `*${r}`]) }]);
        return new_([r], par(call, for_([{ pats: ['_'], chan: r }], next())));
      });
    };
    u.pending = new Map();
    const level = { ...h.level, state: new Set([...h.level.state, ...(n || m.nested.length ? [0] : [])]) };
    if (!n && !m.nested.length && !usesOwnState(h)) level.state.delete(0);
    const initBody = enter(level, u, () => par(...(m.nested.length ? [send(nestedChan(u, 0), [`[${m.nested.map(() => 'Nil').join(', ')}]`])] : []), early(0)));
    const init = contract(`@(*st, ".init", ${str(m.id)})`, ['@self', '@app', ...params.map((/** @type {string} */ p) => `@${p}`), '@ctx', 'ret'], initBody);
    const factory = m.classMembers.get(d.factory);
    if (!factory || factory.kind !== 'factory' || !reached.has(factory)) return [init];
    const simple = !n && !m.nested.length && !steps.length && !callsSuper;
    const obj = m.kernel ? `(${str(m.id)}, *o)` : '(k, *o)';
    const make = new_(['o'], simple ? send('ret', [obj]) : send(`@(*st, ".init", ${str(m.id)})`, [obj, m.kernel ? 'Nil' : 'app', ...params, 'ctx', '*ret']));
    const isDirect = m.kernel || own !== 'k';
    return [init, contract(memberChan(factory), ['@self', '@app', ...params.map((/** @type {string} */ p) => `@${p}`), '@ctx', 'ret'], isDirect ? make : match('app', [{ pat: '(k, _, _, _)', body: make }]))];
  }
  /** @param {any} h */
  const usesOwnState = (h) => h.code.some((/** @type {any} */ x) => x.type === 'initslot');

  /** Does evaluating `n` need more of self than slots that already have values? @param {any} n @param {boolean} direct @returns {boolean} */
  function needsSelf(n, direct) {
    if (Array.isArray(n)) return n.some((x) => needsSelf(x, direct));
    if (!n || typeof n !== 'object') return false;
    switch (n.type) {
      case 'self': return true;
      case 'num': case 'str': case 'fraction': return false;
      case 'outer': return n.op.depth === 0;
      case 'tuple': return needsSelf(n.elements, direct);
      case 'block': return needsSelf(n.code, false);
      case 'return': case 'inittemp': case 'initslot': return needsSelf(n.value, direct);
      default:
    }
    const ops = n.type === 'cascade' ? n.messages.map((/** @type {any} */ x) => x.op) : [n.op];
    for (const op of ops) {
      if (!op) continue;
      if (op.kind === 'slot' && op.depth === 0) { if (!direct) return true; } else if (op.kind === 'super' || op.kind === 'await') return true;
      else if (op.depth === 0 && op.kind !== 'const') return true;
    }
    const direct2 = direct && !n.inline;
    return [n.receiver && n.receiver.type !== 'self' && n.receiver.type !== 'super' && n.receiver.type !== 'outer' ? n.receiver : null, n.value, n.args || [], ...(n.messages || []).map((/** @type {any} */ x) => x.args)].some((x) => needsSelf(x, n.inline ? direct2 : direct));
  }

  // -------------------------------------------------------------- dispatchers

  /** Run base method `b` for `self`, or say that the message was not understood. @param {Member | null} b @param {string} selector @param {string[]} args @param {boolean} [own] sent to super @returns {Proc} */
  function runKernel(b, selector, args, own = false) {
    const dnu = own ? send(rt('dnuSuper'), ['self', str(selector), `[${args.join(', ')}]`, 'sc', 'ctx', '*ret']) : send(rt('dnu'), ['self', str(selector), `[${args.join(', ')}]`, 'ctx', '*ret']);
    if (!b) return dnu;
    const text = primitive(b);
    const go = text && text.length < 250 ? raw(primitiveText(b, args)) : send(memberChan(b), ['self', 'Nil', ...args, 'ctx', '*ret']);
    return b.access === 'public' || own ? go : if_('own', go, dnu);
  }
  const liveKernel = [...live].filter((m) => m.kernel);
  const liveUser = [...live].filter((m) => !m.kernel);
  /** Base classes that a class of the program may extend. */
  const bases = liveKernel.filter((k) => !FINAL.has(k.id) && liveUser.some((x) => mayInherit(x, k)));

  /** Find `selector` for an object whose class is not a base class. @param {string} selector @param {string[]} args @param {string} cls @param {boolean} own */
  function lookupAndRun(selector, args, cls, own) {
    const users = liveUser.filter((m) => tabled(m, 'inst').some((b) => b.selector === selector));
    const inBase = bases.map((k) => ({ k, impl: kernelLookup(k, selector) }));
    const common = kernelLookup(K_('Object'), selector);
    const others = inBase.filter((x) => x.impl !== common);
    const base = others.length
      ? match('base', [...others.map(({ k, impl }) => ({ pat: str(k.id), body: runKernel(impl, selector, args, own) })), { pat: '_', body: runKernel(common, selector, args, own) }])
      : runKernel(common, selector, args, own);
    if (!users.length && !others.length) return base;
    const call = send(`@(*st, ${methodName(selector)}, m)`, ['self', 'apps.nth(d)', ...args, 'ctx', '*ret']);
    const allPublic = own || users.every((m) => /** @type {Member} */ (m.members.get(selector)).access === 'public');
    return for_([{ pats: users.length ? ['@vt', '@apps', others.length ? '@base' : '_'] : ['_', '_', '@base'], chan: `@(*st, ".c", ${cls})`, peek: true }],
      !users.length ? base : match(`vt.get(${str(selector)})`, [
        { pat: allPublic ? '(m, _, d)' : '(m, true, d)', body: call },
        ...(allPublic ? [] : [{ pat: '(m, _, d)', body: if_('own', call, send(rt('dnu'), ['self', str(selector), `[${args.join(', ')}]`, 'ctx', '*ret'])) }]),
        { pat: '_', body: base },
      ]));
  }

  /** @param {string} selector */
  const argNames = (selector) => Array.from({ length: arity(selector) }, (_, i) => `a${i + 1}`);

  /** @param {string} selector @returns {Proc} */
  function dispatcher(selector) {
    const args = argNames(selector);
    const common = kernelLookup(K_('Object'), selector);
    /** @type {{ pat: string, body: Proc }[]} */
    const cases = [];
    // objects of base classes
    /** @type {Map<Member | null, string[]>} */
    const byImpl = new Map();
    for (const k of liveKernel) {
      if (k.id === 'Class' || NATIVE.some(([, c]) => c === k.id) || ABSTRACT.has(k.id)) continue;
      const impl = kernelLookup(k, selector);
      if (impl !== common) byImpl.set(impl, [...(byImpl.get(impl) || []), k.id]);
    }
    for (const [impl, ks] of byImpl) cases.push({ pat: `(${ks.length > 1 ? setPattern(ks) : str(ks[0])}, _)`, body: runKernel(impl, selector, args) });
    const ofManifest = tabled(manifest, 'inst').find((b) => b.selector === selector);
    if (ofManifest) cases.push({ pat: '("Manifest", _)', body: send(memberChan(ofManifest), ['self', MANIFEST, 'ctx', '*ret']) });
    // classes
    const onClass = kernelLookup(K_('Class'), selector);
    const classCases = [];
    for (const k of liveKernel) {
      const b = k.classMembers.get(selector);
      if (b && reached.has(b) && b.access !== 'private') classCases.push({ pat: str(k.id), body: send(memberChan(b), ['self', 'Nil', ...args, 'ctx', '*ret']) });
    }
    const users = liveUser.filter((m) => tabled(m, 'class').some((b) => b.selector === selector));
    if (users.length) {
      const allPublic = users.every((m) => /** @type {Member} */ (m.classMembers.get(selector)).access === 'public');
      const call = send(`@(*st, ${methodName(selector)}, m ++ " class")`, ['self', 'app', ...args, 'ctx', '*ret']);
      const dnu = runKernel(onClass, selector, args);
      classCases.push(
        { pat: 'String', body: dnu },
        {
          pat: '_',
          body: for_([{ pats: ['@m', '@app', '_', '@ct'], chan: '@(*st, ".k", c)', peek: true }], match(`ct.get(${str(selector)})`, [
            { pat: allPublic ? 'Bool' : 'true', body: call },
            ...(allPublic ? [] : [{ pat: 'false', body: if_('own', call, dnu) }]),
            { pat: '_', body: dnu },
          ])),
        },
      );
    } else if (classCases.length) classCases.push({ pat: '_', body: runKernel(onClass, selector, args) });
    if (classCases.length) cases.push({ pat: '("Class", c)', body: match('c', classCases) });
    else if (onClass !== common) cases.push({ pat: '("Class", _)', body: runKernel(onClass, selector, args) });
    // everything else that is a pair
    const custom = liveUser.some((m) => tabled(m, 'inst').some((b) => b.selector === selector)) || bases.some((k) => kernelLookup(k, selector) !== common);
    if (custom) cases.push({ pat: '(String, _)', body: runKernel(common, selector, args) }, { pat: '(c, _)', body: lookupAndRun(selector, args, 'c', false) });
    // plain Rholang values
    for (const [pat, cls] of NATIVE) {
      const impl = kernelLookup(K_(cls), selector);
      if (impl !== common) cases.push({ pat, body: runKernel(impl, selector, args) });
    }
    const outside = live.has(K_('Outside')) ? kernelLookup(K_('Outside'), selector) : common;
    if (outside !== common) cases.push({ pat: '(_, _)', body: runKernel(common, selector, args) });
    cases.push({ pat: '_', body: runKernel(outside, selector, args) });
    return contract(`@(*st, ${str(selector)})`, ['@self', ...args.map((a) => `@${a}`), '@own', '@ctx', 'ret'], match('self', cases));
  }

  /** `super foo` where the superclass is known only when the class is made. @param {string} selector */
  function superDispatcher(selector) {
    const args = argNames(selector);
    return contract(`@(*st, ${str(selector)}, "super")`, ['@self', '@sc', ...args.map((a) => `@${a}`), '@ctx', 'ret'], lookupAndRun(selector, args, 'sc', true));
  }

  // ------------------------------------------------------------ whole program

  /** @type {Proc[]} */
  const procs = [];
  for (const b of reached) procs.push(...compileMember(b));
  for (const m of live) if (!m.isManifest && (!m.kernel || needsInit(m))) procs.push(...compileInit(m));
  /** @param {Mixin} m */
  function needsInit(m) {
    const f = m.classMembers.get(m.decl.factory);
    return !!((f && f.kind === 'factory' && reached.has(f)) || (!FINAL.has(m.id) && m.id !== 'Object' && !plainInit(m)));
  }
  procs.push(contract('@(*st, ".main")', ['@self', '@app', ...lastParams(script)], methodBody(script, manifest, 'inst')));
  const dispatched = [...sent].sort();
  for (const s of dispatched) procs.push(dispatcher(s));
  for (const s of superSent) procs.push(superDispatcher(s));
  procs.push(...lifted);
  for (const k of bases) {
    procs.push(send(`@(*st, ".c", ${str(k.id)})`, ['{}', '[]', str(k.id)]), send(`@(*st, ".k", ${str(k.id)})`, [str(k.id), 'Nil', setOf(ancestors(k)), '{}']));
  }

  /** @type {[string, string][]} */
  const names = [['stdout', 'rho:io:stdout'], ['stderr', 'rho:io:stderr'], ['deployId', 'rho:rchain:deployId']];
  if (runtimeUsed.has('uri')) {
    const uris = [...strings].filter((s) => /^rho:[A-Za-z0-9:_]+$/.test(s));
    uris.forEach((uri, i) => names.push([`uri${i}`, uri]));
    procs.push(contract(rt('uri'), ['@uri', '@ctx', 'ret'], match('uri', [
      ...uris.map((uri, i) => ({ pat: str(uri), body: send('ret', [`*uri${i}`]) })),
      { pat: '_', body: send(rt('raiseNew'), ['"not a system name that this program was compiled with"', 'ctx', '*ret']) },
    ])));
  }
  if (runtimeUsed.has('perform')) procs.push(performer());
  if (runtimeUsed.has('init')) procs.push(initializer());
  if (runtimeUsed.has('exports')) procs.push(exportsTable());
  if (runtimeUsed.has('isA')) {
    // Is an object of class `c` one of class `d`, or of another class made from the same declaration?
    const table = `{${liveKernel.map((k) => `${str(k.id)}: ${setOf(ancestors(k))}`).join(', ')}}`;
    /** @param {string} x @param {string} name what to bind @param {number} at which part of `(*st, .k, x)` @param {string} base for a base class @param {Proc} next */
    const read = (x, name, at, base, next) => new_(['r'], par(
      match(x, [
        { pat: 'String', body: send('r', [base]) },
        { pat: '_', body: for_([{ pats: ['_', '_', '_', '_'].map((p, i) => (i === at ? '@v' : p)), chan: `@(*st, ".k", ${x})`, peek: true }], send('r', ['v'])) },
      ]),
      for_([{ pats: [`@${name}`], chan: 'r' }], next),
    ));
    // one after the other: rholo can lose one of two peeks at the same channel
    procs.push(contract(rt('isA'), ['@c', '@d', 'ret'], if_('c == d', send('ret', ['true']),
      read('c', 'all', 2, `${table}.getOrElse(c, Set())`, read('d', 'one', 0, 'd', send('ret', ['all.contains(one)']))))));
  }
  if (runtimeUsed.has('className')) {
    const table = liveUser.filter((m) => m.id !== m.decl.name).map((m) => `${str(m.id)}: ${str(m.decl.name)}`);
    procs.push(contract(rt('className'), ['@c', 'ret'], match('c', [
      { pat: 'String', body: send('ret', ['c']) },
      { pat: '_', body: for_([{ pats: ['@id', '_', '_', '_'], chan: '@(*st, ".k", c)', peek: true }], send('ret', [table.length ? `{${table.join(', ')}}.getOrElse(id, id)` : 'id'])) },
    ])));
  }
  for (const r of runtimeUsed) {
    if (runtime[r]) procs.push(contract(rt(r), runtime[r].params, raw(expand(runtimeText(r)))));
  }

  /** Send a message whose selector is a value, as an ordinary send. */
  function performer() {
    const all = runtimeUsed.has('performAny') ? dispatched : dispatched.filter((s) => eventualSent.has(s) || PERFORMED.has(s));
    /** @type {Map<number, string[]>} */
    const byArity = new Map();
    for (const s of all) byArity.set(arity(s), [...(byArity.get(arity(s)) || []), s]);
    const dnu = send(rt('dnu'), ['self', 'sel', 'args', 'ctx', '*ret']);
    const cases = [...byArity].map(([n, ss]) => {
      const as = Array.from({ length: n }, (_, i) => `a${i}`);
      return {
        pat: `[${as.join(', ')}]`,
        body: match(`${setOf(ss)}.contains(sel)`, [{ pat: 'true', body: send('@(*st, sel)', ['self', ...as, 'false', 'ctx', '*ret']) }, { pat: '_', body: dnu }]),
      };
    });
    return contract(rt('perform'), ['@self', '@sel', '@args', '@ctx', 'ret'], match('args', [...cases, { pat: '_', body: dnu }]));
  }

  /** Run the initializer of superclass `sc`, when the factory message is the one it has. */
  function initializer() {
    const factories = [...live].filter((m) => !m.isManifest && (m.kernel ? bases.includes(m) : true));
    /** @type {Map<number, Mixin[]>} */
    const byArity = new Map();
    for (const m of factories) byArity.set(m.decl.params.length, [...(byArity.get(m.decl.params.length) || []), m]);
    const table = `{${factories.map((m) => `${str(m.id)}: ${str(m.decl.factory)}`).join(', ')}}`;
    const wrong = send(rt('dnu'), ['("Class", sc)', 'sel', 'args', 'ctx', '*ret']);
    return contract(rt('init'), ['@self', '@sc', '@sel', '@args', '@ctx', 'ret'],
      for_([{ pats: ['@id', '@app', '_', '_'], chan: '@(*st, ".k", sc)', peek: true }], match(`${table}.get(id) == sel`, [
        {
          pat: 'true',
          body: match('args', [...byArity.keys()].map((n) => {
            const as = Array.from({ length: n }, (_, i) => `a${i}`);
            return { pat: `[${as.join(', ')}]`, body: send('@(*st, ".init", id)', ['self', 'app', ...as, 'ctx', '*ret']) };
          })),
        },
        { pat: '_', body: wrong },
      ])));
  }

  /** The names an object handed outside answers to: whole selectors, and the first keyword alone (as JavaScript calls it). */
  function exportsTable() {
    /** @type {Map<string, string>} */
    const table = new Map();
    const own = [...new Set(liveUser.filter((m) => !m.isManifest).flatMap((m) => [...m.members.values()].filter((b) => b.access === 'public').map((b) => b.selector)))].filter((s) => sent.has(s));
    for (const s of own) table.set(`${s}/${arity(s)}`, s);
    for (const s of own) {
      const alias = `${s.split(':')[0]}/${arity(s)}`;
      if (table.has(alias) && table.get(alias) !== s) warn(`exported objects: ${alias.split('/')[0]} with ${arity(s)} arguments means ${table.get(alias)}, not ${s}`);
      else table.set(alias, s);
    }
    return contract(rt('exports'), ['ret'], send('ret', [`{${[...table].map(([k, v]) => `${str(k)}: ${str(v)}`).join(', ')}}`]));
  }

  // the manifest, then the program
  const app = MANIFEST;
  procs.push(
    send('@(*st, ".n", "manifest", "Manifest")', [`[${manifest.nested.map(() => 'Nil').join(', ')}]`]),
    send('@(*st, ".s", "manifest", "Manifest")', ['[]']),
    send('@(*st, ".c", "Manifest")', [`{${tabled(manifest, 'inst').map((b) => `${str(b.selector)}: ("Manifest", true, 0)`).join(', ')}}`, `[${app}]`, '"Object"']),
    send('@(*st, ".k", "Manifest")', ['"Manifest"', app, 'Set("Manifest", "Object")', '{}']),
    new_(['ret'], par(
      ...(hasTurns ? [send(rt('queue'), ['true', '[]']), send('@(*st, ".actor")', ['"main"']), send('@(*st, ".clock")', ['0', '[]', '0'])] : []),
      send('@(*st, ".main")', ['("Manifest", "manifest")', app, '(0, Nil)', '*ret']),
      for_([{ pats: ['@v'], chan: 'ret' }], opts.answer === false ? send(rt('end'), ['Nil']) : send(rt('answer'), ['v'])),
    )),
  );

  // rholo's normalizer copies the whole parallel composition for each process it adds to it, which
  // makes a flat program take quadratic time to load. A `new` starts a fresh composition, so the
  // contracts are put in a tree of small ones.
  /** @type {Proc[]} */
  const split = [];
  let pieces = 0;
  const flat = procs.map((p) => outline(p, new Map(), () => `@(*st, ".k${(pieces += 1)}")`, (q) => split.push(q)));
  flat.push(...split);
  let groups = flat;
  /** @type {string[]} */
  let short = [];
  if (!opts.readable) {
    const small = minify(flat.map((p) => print(p)), new Set(['st', ...names.map(([n]) => n)]));
    groups = small.pieces.filter((x) => x).map((x) => raw(x)); // two contracts that say the same are one
    short = small.names;
  }
  let depth = 0;
  while (groups.length > GROUP) {
    const next = [];
    for (let i = 0; i < groups.length; i += GROUP) next.push(new_([`g${depth}`], par(...groups.slice(i, i + GROUP))));
    groups = next;
    depth += 1;
  }
  const text = print({ t: 'new', decls: [...names, 'st', ...short], body: par(...groups) });
  const rholang = opts.readable ? text : compact(text);
  (opts.onWarning ? warnings : []).forEach((w) => /** @type {(w: string) => void} */ (opts.onWarning)(w));
  return { rholang, warnings, stats: { classes: live.size, methods: reached.size, selectors: dispatched.length, bytes: Buffer.byteLength(rholang) } };
}

/** Selectors the runtime sends through `perform`. */
const PERFORMED = new Set(['cull:', 'value', 'value:']);

/** Without line breaks and indentation, which are a quarter of a program. The line that names the system channels stays. @param {string} text */
const compact = (text) => {
  const start = text.indexOf('{') + 1;
  const parts = text.slice(start).split(/("[^"]*"|`[^`]*`)/);
  return `${text.slice(0, start)}\n${parts.map((x, i) => (i % 2 ? x : x.replace(/\s+/g, ' ').replace(/ ?([{}();,|]) ?/g, '$1').replace(/\)(in|for|match)\b/g, ') $1'))).join('')}\n`;
};
