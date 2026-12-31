#!/usr/bin/env node
// Run the SUnit tests of Smalltalk code on rholo, each test in a program of its own.
//
//   node tools/sunit.js [--jobs N] [--timeout SECONDS] [--only REGEXP] [--check] [--sizes] [-v] PATH...
//   node tools/sunit.js [options] --library NAME
//
// --library runs one of the published libraries listed in test/smalltalk/libraries.json, fetched
// at the commit named there, without the tests that are expected to fail. --check puts a report in
// the place of all code that the compiler leaves out as unreachable, and a test that prints one
// fails. --sizes compiles the tests and does not run them. Needs a build of tools/rhocheck
// (RHOCHECK names the binary).
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { MAX_DEPLOY, compileImage, newImage, readPath, readSource } from '../lib/smalltalk/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const RHOCHECK = process.env.RHOCHECK || path.join(here, 'rhocheck/target/release/rhocheck');

/** Fetch a library once. @param {string} name */
function library(name) {
  const all = JSON.parse(fs.readFileSync(path.join(here, '../test/smalltalk/libraries.json'), 'utf-8'));
  const lib = all[name];
  if (!lib) throw Error(`no library ${name}; there are ${Object.keys(all).join(', ')}`);
  const dir = path.join(process.env.STLIBS || path.join(here, 'stlibs'), name);
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf-8' }).trim();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    git('init', '-q');
    if (lib.sparse) {
      // a few files of a big repository
      git('remote', 'add', 'origin', lib.repo);
      git('sparse-checkout', 'set', '--no-cone', ...lib.paths.map((/** @type {string} */ p) => `/${p}`));
      git('fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', lib.commit);
    } else git('fetch', '-q', '--depth', '1', lib.repo, lib.commit);
    git('checkout', '-q', 'FETCH_HEAD');
  }
  if (git('rev-parse', 'HEAD') !== lib.commit) throw Error(`${dir} is not at ${lib.commit}`);
  return { paths: lib.paths.map((/** @type {string} */ p) => path.join(dir, p)), skip: lib.skip };
}

/** @param {string[]} argv */
function options(argv) {
  const opts = { jobs: Math.max(1, os.cpus().length), timeout: 120, check: false, sizes: false, only: /./, verbose: false, skip: /** @type {Record<string, string>} */ ({}), paths: /** @type {string[]} */ ([]) };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--jobs') opts.jobs = Number(argv[(i += 1)]);
    else if (argv[i] === '--timeout') opts.timeout = Number(argv[(i += 1)]);
    else if (argv[i] === '--check') opts.check = true;
    else if (argv[i] === '--sizes') opts.sizes = true;
    else if (argv[i] === '--only') opts.only = new RegExp(argv[(i += 1)]);
    else if (argv[i] === '--library') {
      const lib = library(argv[(i += 1)]);
      opts.paths.push(...lib.paths);
      Object.assign(opts.skip, lib.skip);
    } else if (argv[i] === '-v') opts.verbose = true;
    else opts.paths.push(argv[i]);
  }
  return opts;
}

/**
 * The tests of an image, as SUnit collects them: a class runs its own test methods and those it
 * inherits from abstract test classes.
 * @param {import('../lib/smalltalk/reader.js').Image} image
 */
export function testsOf(image) {
  /** @param {string | null} name @returns {any[]} the class and its superclasses, up to TestCase */
  const chain = (name) => {
    const c = name ? image.classes.get(name) : undefined;
    if (!c) return [];
    if (c.name === 'TestCase') return [c];
    const up = chain(c.superclass);
    return up.length ? [c, ...up] : [];
  };
  const abstract = (/** @type {any} */ c) => c.name === 'TestCase' || c.classMethods.has('isAbstract');
  /** @type {{ cls: string, selector: string }[]} */
  const tests = [];
  for (const c of image.classes.values()) {
    if (c.kernel || c.isTrait || abstract(c)) continue;
    const up = chain(c.name);
    if (!up.length) continue;
    const names = new Set();
    up.forEach((k, i) => {
      if (i === 0 || up.slice(1, i + 1).every(abstract)) {
        for (const [s, m] of k.methods) if (/^test/.test(s) && !m.params.length) names.add(s);
        for (const t of k.traits ? traitNames(k.traits) : []) for (const [s, m] of image.classes.get(t)?.methods || []) if (/^test/.test(s) && !m.params.length) names.add(s);
      }
    });
    for (const s of names) tests.push({ cls: c.name, selector: s });
  }
  return tests;
}

/** @param {any} e @returns {string[]} */
function traitNames(e) {
  if (!e || typeof e !== 'object') return [];
  if (e.type === 'var') return [e.name];
  return Object.values(e).flatMap((x) => (Array.isArray(x) ? x.flatMap(traitNames) : traitNames(x)));
}

/** @param {string} program @param {number} timeout @returns {Promise<string>} */
function run(program, timeout) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunit-'));
  const file = path.join(dir, 'test.rho');
  fs.writeFileSync(file, program);
  return new Promise((resolve) => {
    const p = spawn(RHOCHECK, ['--eval', file, '--steps', '100000000']);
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
      fs.rmSync(dir, { recursive: true });
      const errors = /^errors?: .*/m.exec(out);
      const mistake = /left out by mistake: .*/.exec(out);
      const answer = /^deployId: "((?:pass|skip|fail|error)[\s\S]*)"$/m.exec(out);
      if (late) resolve(`timeout: no answer in ${timeout} s`);
      else if (mistake) resolve(`error: ${mistake[0]}`);
      else if (errors) resolve(`rholo ${errors[0]}`);
      else resolve(answer ? answer[1] : `no answer: ${out.trim() || 'the test stopped without a result'}`);
    });
  });
}

/** The classes of a library, without the statements beside them. @param {string[]} paths */
function load(paths) {
  const image = newImage();
  paths.forEach((p) => readPath(image, p));
  image.script = [];
  return image;
}

/** @typedef {{ rholang: string, warnings: string[] } | { error: string }} Compiled */

/** In a thread: compile each test that is asked for. */
function compiler() {
  const { paths, check, sizes } = workerData;
  // It takes long to find out that a program is too big to follow, and rholo takes long to load one
  // with thousands of short names. After two such programs in a row, the tests of this library are
  // compiled without trying, and with the readable names, which gives programs that do the same.
  let tooBig = 0;
  parentPort?.on('message', ({ cls, selector }) => {
    /** @type {Compiled} */
    let answer;
    try {
      const image = load(paths);
      readSource(image, `| t | t := ${cls} selector: #${selector}. t outcomeOf: [ t ${selector} ]`, 'test');
      const { rholang, warnings } = compileImage(image, { check, shake: tooBig < 2, readable: tooBig === 2 && !sizes });
      tooBig = tooBig === 2 || warnings.some((w) => /too big to follow/.test(w)) ? Math.min(tooBig + 1, 2) : 0;
      answer = { rholang, warnings };
    } catch (e) {
      answer = { error: /** @type {Error} */ (e).message };
    }
    parentPort?.postMessage(answer);
  });
}

async function main() {
  const opts = options(process.argv.slice(2));
  const found = testsOf(load(opts.paths)).filter((t) => opts.only.test(`${t.cls}>>${t.selector}`));
  const tests = found.filter((t) => !(`${t.cls}>>${t.selector}` in opts.skip || t.cls in opts.skip));
  /** @type {Record<string, number>} */
  const counts = {};
  const warnings = new Set();
  /** @type {number[]} */
  const sizes = [];
  let next = 0;
  const worker = async () => {
    const thread = new Worker(new URL(import.meta.url), { workerData: { paths: opts.paths, check: opts.check, sizes: opts.sizes } });
    while (next < tests.length) {
      const { cls, selector } = tests[next];
      next += 1;
      let result;
      const start = Date.now();
      const out = await new Promise((/** @type {(c: Compiled) => void} */ resolve) => {
        thread.once('message', resolve);
        thread.postMessage({ cls, selector });
      });
      if ('error' in out) result = `compiler: ${out.error}`;
      else {
        out.warnings.forEach((w) => warnings.add(w));
        sizes.push(Buffer.byteLength(out.rholang));
        result = opts.sizes ? 'pass' : await run(out.rholang, opts.timeout);
      }
      const kind = /^[a-z ]+/.exec(result)?.[0] || result;
      counts[kind] = (counts[kind] || 0) + 1;
      if (kind !== 'pass' || opts.verbose) console.log(`${cls}>>${selector} ${result.slice(0, 400)} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
    }
    await thread.terminate();
  };
  await Promise.all(Array.from({ length: opts.jobs }, worker));
  if (opts.verbose) warnings.forEach((w) => console.log(`warning: ${w}`));
  if (tests.length < found.length) console.log(`${found.length - tests.length} tests left out, as test/smalltalk/libraries.json explains`);
  console.log(`${tests.length} tests: ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')}`);
  if (sizes.length) {
    sizes.sort((a, b) => a - b);
    console.log(`program sizes: median ${sizes[sizes.length >> 1]}, largest ${sizes[sizes.length - 1]} bytes; ${sizes.filter((n) => n > MAX_DEPLOY).length} over the ${MAX_DEPLOY} bytes that a node accepts`);
  }
  process.exitCode = counts.pass + (counts.skip || 0) === tests.length ? 0 : 1;
}

if (!isMainThread) compiler();
else if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
