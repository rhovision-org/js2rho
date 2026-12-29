#!/usr/bin/env node
// Run the Minitest tests of Newspeak code on rholo, each test in a program of its own.
//
//   node tools/minitest.js [--jobs N] [--timeout SECONDS] [--only REGEXP] [-v] FILE.ns...
//   node tools/minitest.js [options] --library NAME
//
// The files hold Minitest itself, the modules under test and a test configuration, a class with the
// factory packageTestsUsing:. --library runs one of the test suites of Primordial Soup that
// test/newspeak/libraries.json lists, fetched at the commit named there, without the tests it leaves
// out. Needs a build of tools/rhocheck (RHOCHECK names the binary).
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileNewspeak } from '../lib/newspeak/index.js';
import { parseClasses } from '../lib/newspeak/parser.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const RHOCHECK = process.env.RHOCHECK || path.join(here, 'rhocheck/target/release/rhocheck');
/** @type {Set<import('node:child_process').ChildProcess>} */
const running = new Set();

/** Fetch the library once. @param {string} name */
function library(name) {
  const all = JSON.parse(fs.readFileSync(path.join(here, '../test/newspeak/libraries.json'), 'utf-8'));
  const suite = all.suites[name];
  if (!suite) throw Error(`no library ${name}; there are ${Object.keys(all.suites).join(', ')}`);
  const dir = process.env.NSLIBS || path.join(here, 'nslibs');
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf-8' }).trim();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    git('init', '-q');
    git('fetch', '-q', '--depth', '1', all.repo, all.commit);
    git('checkout', '-q', 'FETCH_HEAD');
  }
  if (git('rev-parse', 'HEAD') !== all.commit) throw Error(`${dir} is not at ${all.commit}`);
  return { files: suite.files.map((/** @type {string} */ f) => path.join(dir, 'newspeak', `${f}.ns`)), skip: suite.skip };
}

/** @param {string[]} argv */
function options(argv) {
  const opts = { jobs: Math.max(1, os.cpus().length), timeout: 120, only: /./, verbose: false, skip: /** @type {Record<string, string>} */ ({}), files: /** @type {string[]} */ ([]) };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--jobs') opts.jobs = Number(argv[(i += 1)]);
    else if (argv[i] === '--timeout') opts.timeout = Number(argv[(i += 1)]);
    else if (argv[i] === '--only') opts.only = new RegExp(argv[(i += 1)]);
    else if (argv[i] === '--library') {
      const lib = library(argv[(i += 1)]);
      opts.files.push(...lib.files);
      Object.assign(opts.skip, lib.skip);
    } else if (argv[i] === '-v') opts.verbose = true;
    else opts.files.push(argv[i]);
  }
  return opts;
}

/**
 * The tests, as Minitest finds them through mirrors: the methods named test... of the classes that have
 * a class-side method TEST_CONTEXT, nested in the modules that a test configuration makes.
 * @param {{ src: string, fileName: string }[]} sources
 * @returns {{ name: string, code: string }[]} `code` runs the test and answers `pass` or what went wrong
 */
export function testsOf(sources) {
  const classes = sources.flatMap((s) => parseClasses(s.src, s.fileName));
  /** @type {{ name: string, code: string }[]} */
  const tests = [];
  for (const config of classes.filter((c) => c.factory === 'packageTestsUsing:')) {
    const making = config.methods.find((m) => m.selector === 'testModulesUsingPlatform:minitest:');
    const made = making?.body.find((/** @type {any} */ s) => s.type === 'return')?.value;
    if (made?.type !== 'tuple') throw Error(`${config.name}: cannot tell which modules it tests`);
    made.elements.forEach((/** @type {any} */ e, /** @type {number} */ i) => {
      const module = classes.find((c) => c.name === e.receiver?.selector);
      if (!module) throw Error(`${config.name}: cannot tell which modules it tests`);
      /** @param {import('../lib/newspeak/parser.js').ClassDecl} c @param {string} make an expression for the enclosing object */
      const visit = (c, make) => {
        for (const n of c.classes) {
          const here2 = `(${make} ${n.name} ${n.factory})`;
          if (!n.classMethods.some((m) => m.selector === 'TEST_CONTEXT')) { if (n.factory === 'new') visit(n, here2); continue; }
          for (const { selector } of n.methods.filter((m) => /^test[^:]*$/.test(m.selector))) {
            tests.push({
              name: `${n.name}>>${selector}`,
              code: `| modules result |
modules:: (${config.name} packageTestsUsing: self) testModulesUsingPlatform: platform minitest: (Minitest usingPlatform: platform).
result:: [${here2} ${selector}. nil] on: platform kernel Exception do: [:e | 'error: ', e printString].`,
            });
          }
        }
      };
      visit(module, `(modules at: ${i + 1})`);
    });
  }
  return tests;
}

/** @param {string} program @param {number} timeout @returns {Promise<string>} */
function run(program, timeout) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minitest-'));
  const file = path.join(dir, 'test.rho');
  fs.writeFileSync(file, program);
  return new Promise((resolve) => {
    const p = spawn(RHOCHECK, ['--eval', file, '--steps', '100000000']);
    running.add(p);
    let out = '';
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      p.kill('SIGKILL');
    }, timeout * 1000);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('error', (e) => (out += `errors: ${e.message}`));
    p.on('close', () => {
      clearTimeout(timer);
      running.delete(p);
      fs.rmSync(dir, { recursive: true });
      const errors = /^errors?: .*/m.exec(out);
      const answer = /^deployId: "((?:pass|error)[\s\S]*)"$/m.exec(out);
      if (late) resolve(`timeout: no answer in ${timeout} s`);
      else if (errors) resolve(`rholo ${errors[0]}`);
      else resolve(answer ? answer[1] : `no answer: ${out.trim() || 'the test stopped without a result'}`);
    });
  });
}

// A test that is running stops when this program is stopped.
for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])) {
  process.on(signal, () => {
    for (const p of running) p.kill('SIGKILL');
    process.exit(1);
  });
}

async function main() {
  const opts = options(process.argv.slice(2));
  const sources = opts.files.map((f) => ({ src: fs.readFileSync(f, 'utf-8'), fileName: path.basename(f) }));
  const found = testsOf(sources).filter((t) => opts.only.test(t.name));
  const tests = found.filter((t) => !(t.name in opts.skip));
  // a test of asynchronous code answers a promise
  const async = sources.some((s) => /Test/.test(s.fileName) && !/^Minitest\.ns$/.test(s.fileName) && /<-:|\bPromise\b/.test(s.src));
  /** @type {Record<string, number>} */
  const counts = {};
  const warnings = new Set();
  /** @type {number[]} */
  const sizes = [];
  let next = 0;
  const worker = async () => {
    while (next < tests.length) {
      const { name, code } = tests[next];
      next += 1;
      let result;
      const start = Date.now();
      try {
        const expression = async
          ? `${code.replace(/\. nil\]/, ']')}
result isKindOfPromise ifTrue: [^platform actors Promise when: result fulfilled: [:x | 'pass'] broken: [:e | 'error: ', e printString]].
(result isKindOfString and: [result startsWith: 'error: ']) ifTrue: [result] ifFalse: ['pass']`
          : `${code} nil = result ifTrue: ['pass'] ifFalse: [result]`;
        const out = compileNewspeak(sources, { expression, privileged: true });
        out.warnings.forEach((w) => warnings.add(w));
        sizes.push(out.stats.bytes);
        result = await run(out.rholang, opts.timeout);
      } catch (e) {
        result = `compiler: ${/** @type {Error} */ (e).message}`;
      }
      const kind = /^[a-z ]+/.exec(result)?.[0] || result;
      counts[kind] = (counts[kind] || 0) + 1;
      if (kind !== 'pass' || opts.verbose) console.log(`${name} ${result.slice(0, 400)} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
    }
  };
  await Promise.all(Array.from({ length: opts.jobs }, worker));
  if (opts.verbose) warnings.forEach((w) => console.log(`warning: ${w}`));
  if (tests.length < found.length) console.log(`${found.length - tests.length} tests left out, as test/newspeak/libraries.json explains`);
  if (sizes.length) console.log(`programs of ${Math.round(Math.min(...sizes) / 1024)} to ${Math.round(Math.max(...sizes) / 1024)} KB`);
  console.log(`${tests.length} tests: ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')}`);
  process.exitCode = counts.pass === tests.length ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
