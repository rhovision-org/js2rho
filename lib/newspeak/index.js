// @ts-check
// Newspeak to Rholang. See docs/newspeak.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compilers } from '../js2rho.js';
import { compile } from './compiler.js';
import { NewspeakError, parseClasses, parseCode } from './parser.js';

const here = path.join(path.dirname(fileURLToPath(import.meta.url)), 'kernel');
const KERNEL = ['Object.ns', 'Number.ns', 'String.ns', 'Collections.ns', 'Platform.ns'];

/** The base library is compiled again for each program, so its syntax trees are made afresh. */
const kernel = () => KERNEL.map((f) => ({ file: f, classes: parseClasses(fs.readFileSync(path.join(here, f), 'utf8'), f) }));

/**
 * @param {{ src: string, fileName: string }[]} sources files with top-level classes
 * @param {{ expression?: string, app?: string, keepAll?: boolean, readable?: boolean, privileged?: boolean, onWarning?: (w: string) => void }} [opts]
 *   app: the application to run, when the files have several
 *   expression: code to run instead of an application; it sees the top-level classes and `platform`
 */
export function compileNewspeak(sources, { expression, app, ...opts } = {}) {
  const files = sources.map(({ src, fileName }) => ({ file: fileName, classes: parseClasses(src, fileName) }));
  const answer = expression !== undefined;
  /** @type {{ temps: any[], lazy: boolean, body: any[] }} */
  let main;
  if (answer) main = parseCode(expression, 'expression');
  else {
    const apps = files.flatMap((f) => f.classes).filter((c) => c.factory === 'packageUsing:' && c.methods.some((m) => m.selector === 'main:args:') && (app === undefined || c.name === app));
    if (apps.length !== 1) {
      const names = apps.map((a) => a.name).join(', ');
      throw new NewspeakError(`a program needs one application, a class with the factory packageUsing: and a method main:args:; found ${names || 'none'}`, files[0]?.file || '', 1);
    }
    main = parseCode(`(${apps[0].name} packageUsing: self) main: platform args: {}`, 'application');
  }
  if (!answer || /\bplatform\b/.test(expression)) main.temps.unshift({ name: 'platform', access: 'public', mutable: false, init: { type: 'platform', line: 1 }, line: 1 });
  return compile({ kernel: kernel(), files, main }, { ...opts, answer });
}

compilers.newspeak = (src, { fileName }) => compileNewspeak([{ src, fileName: fileName || 'program' }]).rholang;
