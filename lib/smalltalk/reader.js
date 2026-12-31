// @ts-check
// Reads Smalltalk source files into an image: classes, their methods, and top-level statements.
//
// Formats, told apart by content:
//   Tonel      Class { #name : 'X', ... } then `X >> selector [ ... ]` (Pharo, iceberg)
//   chunks     !X methodsFor: 'y'! ... ! ! (Squeak, Cuis, VisualWorks, Pharo fileouts)
//   FileTree   X.class/instance/selector.st directories (older Pharo and Squeak git repositories)
//   script     statements only
import fs from 'node:fs';
import path from 'node:path';
import { Parser, parseMethod } from './parser.js';

/**
 * @typedef {import('./parser.js').Method & { file: string, category?: string, owner?: string }} ImageMethod
 * @typedef {{
 *   name: string, superclass: string | null, instVars: string[], classInstVars: string[],
 *   classVars: string[], pools: string[], category: string, comment: string, isTrait: boolean,
 *   traits: any, classTraits: any, kernel: boolean, defined: boolean,
 *   methods: Map<string, ImageMethod>, classMethods: Map<string, ImageMethod>,
 * }} ClassDef
 * @typedef {{ classes: Map<string, ClassDef>, script: { body: any[], temps: string[], file: string }[], warnings: string[], loadingKernel: boolean }} Image
 */

/** @returns {Image} */
export const makeImage = () => ({ classes: new Map(), script: [], warnings: [], loadingKernel: false });

/** @param {Image} image @param {string} name @returns {ClassDef} */
function classNamed(image, name) {
  let c = image.classes.get(name);
  if (!c) {
    c = {
      name, superclass: 'Object', instVars: [], classInstVars: [], classVars: [], pools: [],
      category: '', comment: '', isTrait: false, traits: null, classTraits: null,
      kernel: image.loadingKernel, defined: false, methods: new Map(), classMethods: new Map(),
    };
    image.classes.set(name, c);
  }
  return c;
}

/** @param {Image} image @param {string} name @param {Partial<ClassDef>} def @param {string} file */
function defineClass(image, name, def, file) {
  const c = classNamed(image, name);
  if (c.defined && c.kernel && !image.loadingKernel) {
    image.warnings.push(`${file}: class ${name} replaces the base library's`);
    c.methods.clear();
    c.classMethods.clear();
    c.kernel = false;
  }
  Object.assign(c, def, { defined: true });
  return c;
}

/**
 * A class with indexed slots, such as `Object variableSubclass: #Keys`: `new: 5` makes five of them.
 * @param {Image} image @param {string} name @param {any} kind how the format names the class's layout
 */
function indexedSlots(image, name, kind) {
  if (!/^(variable|bytes|words|weak|\w+Layout$)/.test(kind || '') || /^(Fixed|Empty|Ephemeron)Layout$/.test(kind)) return;
  const filler = /^(bytes|words|variable(Byte|Word)|(Byte|Word|DoubleByte|DoubleWord)Layout)/.test(kind) ? '0' : 'nil';
  addMethod(image, name, true, { ...parseMethod(`basicNew: anInteger ^ self basicNew: anInteger withAll: ${filler}`, name), file: name });
}

/** @param {Image} image @param {string} name @param {boolean} meta @param {ImageMethod} m */
function addMethod(image, name, meta, m) {
  const c = classNamed(image, name);
  (meta ? c.classMethods : c.methods).set(m.selector, m);
}

const words = (/** @type {any} */ x) => {
  if (!x) return [];
  if (Array.isArray(x)) return x.map((e) => String(Array.isArray(e) ? e[0] : e).replace(/^#/, '').split(/[\s:=]/)[0]);
  return String(x).split(/\s+/).filter(Boolean);
};

// ---------------------------------------------------------------------- Tonel

/** STON, as far as Tonel headers use it. */
class Ston {
  /** @param {string} src @param {number} pos @param {string} file */
  constructor(src, pos, file) {
    this.p = new Parser(src, pos, file);
  }

  /** @returns {any} */
  value() {
    const { p } = this;
    const { tok } = p;
    if (tok.t === '{') return this.map();
    if (tok.t === '[') {
      p.next();
      const out = [];
      while (!p.at(']')) {
        if (p.at('bin', ',')) p.next();
        else out.push(this.value());
      }
      p.next();
      return out;
    }
    p.next();
    if (tok.t === 'num') return Number(tok.v);
    if (tok.v === undefined) p.fail(`unexpected ${tok.t} in a Tonel header`, tok.pos);
    return tok.v;
  }

  map() {
    const { p } = this;
    /** @type {Record<string, any>} */
    const out = {};
    p.expect('{');
    while (!p.at('}')) {
      if (p.at('bin', ',')) {
        p.next();
        continue;
      }
      const k = p.next();
      let key = String(k.v);
      if (key.endsWith(':')) key = key.slice(0, -1); // `#name:` lexes with its colon
      else p.expect(':');
      out[key] = this.value();
    }
    p.next();
    return out;
  }
}

/** @param {string} src */
const isTonel = (src) => /^\s*(?:"(?:[^"]|"")*"\s*)*(?:Class|Extension|Trait|Package)\s*\{/.test(src);

/** @param {Image} image @param {string} src @param {string} file */
function readTonel(image, src, file) {
  let pos = 0;
  let current = '';
  for (;;) {
    let p = new Parser(src, pos, file);
    if (p.at('eof')) return;
    // the comment, if any, is what the lexer skipped
    const skipped = src.slice(pos, p.tok.pos).trim();
    let category = '';
    if (p.at('{')) {
      const ston = new Ston(src, p.tok.pos, file);
      category = ston.map().category || '';
      p = ston.p;
    }
    if (p.at('id') && /^(Class|Extension|Trait|Package)$/.test(p.tok.v) && src[p.skip(p.tok.end)] === '{') {
      const kind = p.next().v;
      const ston = new Ston(src, p.tok.pos, file);
      const h = ston.map();
      pos = ston.p.tok.pos;
      if (kind === 'Package') continue;
      const [name, classSide] = String(h.name).split(' ');
      current = name;
      if (kind === 'Extension' || classSide) continue;
      const vars = (/** @type {string} */ k) => words(h[k]);
      const isTrait = kind === 'Trait';
      defineClass(image, name, {
        superclass: isTrait || h.superclass === 'nil' ? null : String(h.superclass).replace(/^#/, ''),
        instVars: vars('instVars'),
        classInstVars: vars('classInstVars'),
        classVars: vars('classVars'),
        pools: vars('pools'),
        category: h.category || h.package || '',
        comment: skipped.replace(/^"|"$/g, '').replace(/""/g, '"').trim(),
        isTrait,
        traits: h.traits ? traitExpression(h.traits, file) : null,
        classTraits: h.classTraits ? traitExpression(h.classTraits, file) : null,
      }, file);
      if (!isTrait) indexedSlots(image, name, h.type || h.layout);
      continue;
    }
    // X >> selector [ ... ]   or   X class >> selector [ ... ]
    const name = p.expect('id').v;
    let meta = false;
    if (p.at('id', 'class') || p.at('id', 'classSide')) {
      p.next();
      meta = true;
    }
    p.expect('bin', '>>');
    const m = p.method(']');
    pos = p.tok.end;
    if (current && !image.classes.has(name)) classNamed(image, name);
    addMethod(image, name, meta, { ...m, file, category });
  }
}

/** @param {string} src @param {string} file */
function traitExpression(src, file) {
  return new Parser(String(src), 0, file).expression();
}

// --------------------------------------------------------------------- chunks

/**
 * Split on `!`, undoing `!!`.
 * @param {string} src @returns {{ text: string, pos: number }[]}
 */
function chunks(src) {
  const out = [];
  let text = '';
  let start = 0;
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] !== '!') text += src[i];
    else if (src[i + 1] === '!') {
      text += '!';
      i += 1;
    } else {
      out.push({ text, pos: start });
      text = '';
      start = i + 1;
    }
  }
  out.push({ text, pos: start });
  return out;
}

/** Is this `X subclass: #Y instanceVariableNames: ...` or a relative? @param {any} e */
function classDefinition(e) {
  if (e.type === 'cascade') return null;
  if (e.type !== 'send') return null;
  if (e.selector === '<<' && e.args[0].type === 'literal') return { name: e.args[0].value, parts: {}, superNode: e.receiver };
  const kws = e.selector.split(':').filter(Boolean);
  if (/ubclass:|^named:/.test(e.selector) && e.args[0] && e.args[0].type === 'literal') {
    /** @type {Record<string, any>} */
    const parts = {};
    kws.forEach((/** @type {string} */ k, /** @type {number} */ i) => {
      parts[k] = e.args[i];
    });
    if (kws.length < 2 && !/ubclass/.test(kws[0])) return null;
    return { name: e.args[0].value, parts, superNode: e.receiver };
  }
  return null;
}

/** @param {any} n */
const literalWords = (n) => {
  if (!n) return [];
  if (n.type === 'literal' && (n.kind === 'str' || n.kind === 'sym')) return words(n.value);
  if (n.type === 'array') return n.elements.map((/** @type {any} */ x) => (x.type === 'literal' ? x.value : x.receiver && x.receiver.value)).filter(Boolean);
  if (n.type === 'literal' && n.kind === 'array') return n.value.map((/** @type {any} */ x) => x.value);
  return [];
};

/**
 * Apply a top-level statement that defines something; answers false for ordinary statements.
 * @param {Image} image @param {any} e @param {string} file
 */
function declare(image, e, file) {
  // fluid definition: Object << #Foo slots: {...}; package: 'x'
  if (e.type === 'cascade' || (e.type === 'send' && e.receiver && e.receiver.type === 'send' && e.receiver.selector === '<<')) {
    const head = e.receiver && e.receiver.selector === '<<' ? e.receiver : null;
    const def = head && classDefinition(head);
    if (def) {
      /** @type {Record<string, any>} */
      const parts = {};
      for (const m of e.type === 'cascade' ? e.messages : [e]) {
        m.selector.split(':').filter(Boolean).forEach((/** @type {string} */ k, /** @type {number} */ i) => {
          parts[k] = m.args[i];
        });
      }
      defineClass(image, def.name, {
        superclass: superName(def.superNode),
        instVars: literalWords(parts.slots),
        classVars: literalWords(parts.sharedVariables),
        pools: literalWords(parts.sharedPools),
        traits: parts.traits || null,
      }, file);
      if (parts.layout) indexedSlots(image, def.name, parts.layout.name);
      return true;
    }
  }
  const def = classDefinition(e);
  if (def) {
    const { parts } = def;
    defineClass(image, def.name, {
      superclass: superName(def.superNode),
      instVars: literalWords(parts.instanceVariableNames),
      classVars: literalWords(parts.classVariableNames),
      pools: literalWords(parts.poolDictionaries),
      category: String((parts.category || parts.package || { value: '' }).value),
      traits: parts.uses || null,
      isTrait: def.superNode.name === 'Trait' && e.selector.startsWith('named:'),
    }, file);
    indexedSlots(image, def.name, /^(variable\w*|weak)Subclass:/.exec(e.selector)?.[1]);
    return true;
  }
  if (e.type === 'send' && /^(uses:)?instanceVariableNames:$/.test(e.selector) &&
      e.receiver.type === 'send' && e.receiver.selector === 'class' && e.receiver.receiver.type === 'var') {
    classNamed(image, e.receiver.receiver.name).classInstVars = literalWords(e.args[e.args.length - 1]);
    return true;
  }
  // image bookkeeping that has no meaning here
  return e.type === 'send' && /^(removeSelector:|reorganize|category:|provides:|requires:|classDefinition:)/.test(e.selector);
}

/** @param {any} n */
const superName = (n) => (n.type === 'var' && n.name !== 'nil' ? n.name : null);

/** @param {Image} image @param {string} src @param {string} file */
function readChunks(image, src, file) {
  const cs = chunks(src);
  for (let i = 0; i < cs.length; i += 1) {
    const text = cs[i].text.trim();
    if (!text) continue;
    const m = /^([A-Z]\w*)( class)?\s+(methodsFor:\s*(?:'((?:[^']|'')*)'|#(\S+))|commentStamp:|class\s*$)/.exec(text);
    if (m && m[3].startsWith('methodsFor:')) {
      const category = m[4] || m[5] || '';
      for (i += 1; i < cs.length && cs[i].text.trim(); i += 1) {
        const line = src.slice(0, cs[i].pos).split('\n').length;
        const method = parseMethod(cs[i].text, file);
        addMethod(image, m[1], !!m[2], { ...method, line: method.line + line - 1, file, category });
      }
      continue;
    }
    if (m && m[3] === 'commentStamp:') {
      i += 1;
      if (cs[i]) classNamed(image, m[1]).comment = cs[i].text.trim();
      continue;
    }
    if (/^(provides|requires|classDefinition):/.test(text)) continue; // Cuis package headers
    readScript(image, cs[i].text, file);
  }
}

/** @param {Image} image @param {string} src @param {string} file */
function readScript(image, src, file) {
  const { body, temps } = new Parser(src, 0, file).statementsUpTo('eof');
  const banner = (/** @type {any} */ s) => s.type === 'literal' && typeof s.value === 'string' && /^From /.test(s.value);
  const rest = body.filter((s) => !(banner(s) || declare(image, s, file)));
  if (rest.length) image.script.push({ body: rest, temps, file });
}

// ---------------------------------------------------------------------- files

/** Read one source text. @param {Image} image @param {string} src @param {string} [file] */
export function readSource(image, src, file = 'stdin') {
  const text = src.replace(/\r\n?/g, '\n');
  if (isTonel(text)) readTonel(image, text, file);
  else if (/!\s*(\n|$)/.test(text.replace(/'(?:[^']|'')*'|"[^"]*"/g, "''"))) readChunks(image, text, file);
  else readScript(image, text, file);
}

/** @param {Image} image @param {string} dir */
function readFileTreeClass(image, dir) {
  const name = path.basename(dir).replace(/\.(class|extension|trait)$/, '');
  const props = path.join(dir, 'properties.json');
  if (/\.(class|trait)$/.test(dir) && fs.existsSync(props)) {
    const h = JSON.parse(fs.readFileSync(props, 'utf-8'));
    defineClass(image, name, {
      superclass: !h.super || h.super === 'nil' ? null : h.super,
      instVars: words(h.instvars),
      classInstVars: words(h.classinstvars),
      classVars: words(h.classvars),
      pools: words(h.pools),
      category: h.category || '',
      isTrait: dir.endsWith('.trait'),
      traits: h.traitcomposition && h.traitcomposition !== '{}' ? traitExpression(h.traitcomposition, dir) : null,
    }, dir);
    if (!dir.endsWith('.trait')) indexedSlots(image, name, h.type);
  }
  for (const side of ['instance', 'class']) {
    const sub = path.join(dir, side);
    if (!fs.existsSync(sub)) continue;
    for (const f of fs.readdirSync(sub).filter((x) => x.endsWith('.st')).sort()) {
      const file = path.join(sub, f);
      const src = fs.readFileSync(file, 'utf-8').replace(/\r\n?/g, '\n');
      const nl = src.indexOf('\n');
      const m = parseMethod(src.slice(nl + 1), file);
      addMethod(image, name, side === 'class', { ...m, line: m.line + 1, file, category: src.slice(0, nl) });
    }
  }
}

/** Read a file, or every Smalltalk file under a directory. @param {Image} image @param {string} p */
export function readPath(image, p) {
  if (!fs.statSync(p).isDirectory()) {
    readSource(image, fs.readFileSync(p, 'utf-8'), p);
    return;
  }
  if (/\.(class|extension|trait)$/.test(p)) {
    readFileTreeClass(image, p);
    return;
  }
  for (const f of fs.readdirSync(p).sort()) {
    // baselines describe how a Pharo image loads a project
    if (f.startsWith('.') || /^(BaselineOf|ConfigurationOf)/.test(f)) continue;
    const sub = path.join(p, f);
    if (fs.statSync(sub).isDirectory() || f.endsWith('.st')) readPath(image, sub);
  }
}
