// @ts-check
// Libraries deployed once, that programs share. With RHOCHECK set, a program that gets its modules
// from a deployed library must give the same answer as one that has them linked in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { linkDeploys, linkFile, linkLibrary } from '../lib/link.js';
import { fitting } from '../lib/output.js';
import { MAX_DEPLOY } from '../lib/rho.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const { RHOCHECK = '' } = process.env;
const skip = RHOCHECK ? false : 'needs RHOCHECK';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'js2rho-shared-'));
const URI = 'rho:id:aaaa';
const ISSUER_KIT = '@rhovision-org/js2rho/ertp/issuerKit.js';
/** @param {string[]} names */
const at = (...names) => path.join(here, ...names);

let files = 0;
/** Deploy programs one after another on one runtime. @param {string[]} rhos @returns {string[]} what each printed */
const run = (...rhos) => {
  const paths = rhos.map((rho) => {
    const p = path.join(tmp, `${files += 1}.rho`);
    fs.writeFileSync(p, rho);
    return p;
  });
  const out = execFileSync(RHOCHECK, ['--eval', ...paths], { encoding: 'utf-8' });
  return rhos.length === 1 ? [out] : out.split(/^== .*\n/m).slice(1);
};
/** The URI that a library gets when it is the first deploy on a runtime. @param {string} library */
const uriOf = (library) => {
  const m = run(library)[0].match(/rho:id:[a-z0-9]+/);
  assert.ok(m);
  return m[0];
};
/** @param {string} main @param {string[]} modules @returns {string} what main prints when it shares these */
const shared = (main, modules) => {
  const library = linkLibrary(modules);
  return run(library, linkFile(main, { use: [{ uri: uriOf(library), files: modules }] }))[1];
};
/** @param {string} name @param {string} src @returns {string} its path */
const write = (name, src) => {
  fs.writeFileSync(path.join(tmp, name), src);
  return path.join(tmp, name);
};

/** A library can't have Smalltalk in it, imported from a `.st` file or a directory. @param {string} main */
const importsSmalltalk = (main) => / from '[^']*(\.st|\/smalltalk\/[^']*)'/.test(fs.readFileSync(main, 'utf-8'));
for (const main of [at('shared', 'main.js'), ...fs.readdirSync(at('linked')).map((d) => at('linked', d, 'main.js')).filter((m) => !importsSmalltalk(m))]) {
  test(`${path.relative(here, main)} gives the same answer when it shares its modules`, { skip }, () => {
    const imports = [...fs.readFileSync(main, 'utf-8').matchAll(/ from '(\.[^']*|@rhovision-org\/js2rho\/[^']*)'/g)]
      .map(([, spec]) => (spec.startsWith('.') ? path.join(path.dirname(main), spec) : spec));
    assert.ok(imports.length);
    assert.equal(shared(main, imports), fs.readFileSync(main.replace(/js$/, 'out'), 'utf-8'));
  });
}

test('test/shared/main.js gives that answer with its modules linked in', { skip }, () => {
  assert.deepEqual(run(linkFile(at('shared', 'main.js'))), [fs.readFileSync(at('shared', 'main.out'), 'utf-8')]);
});

test('programs that share a library have instances of their own', { skip }, () => {
  const lib = write('count.js', 'let n = 0;\nexport const next = () => { n += 1; return n; };\n');
  const a = write('a.js', "import { next } from './count.js';\nexport default function main() { next(); return next(); }\n");
  const b = write('b.js', "import { next } from './count.js';\nexport default function main() { return next(); }\n");
  const library = linkLibrary([lib]);
  const use = [{ uri: uriOf(library), files: [lib] }];
  assert.deepEqual(run(library, linkFile(a, { use }), linkFile(b, { use })).slice(1), ['deployId: 2\n', 'deployId: 1\n']);
});

test('a library too big for a deploy is written shorter, and works the same', { skip }, () => {
  const whole = linkLibrary([ISSUER_KIT]);
  const library = fitting(whole);
  assert.ok(Buffer.byteLength(whole) > MAX_DEPLOY);
  assert.ok(Buffer.byteLength(library) < MAX_DEPLOY);
  const programs = linkDeploys(at('linked', 'library', 'main.js'), { use: [{ uri: uriOf(library), files: [ISSUER_KIT] }] });
  assert.equal(run(library, ...programs).at(-1), fs.readFileSync(at('linked', 'library', 'main.out'), 'utf-8'));
});

test('the code of a shared module is not in the program', () => {
  const main = at('linked', 'library', 'main.js');
  const program = linkFile(main, { use: [{ uri: URI, files: [ISSUER_KIT, '@rhovision-org/js2rho/endo/copyBag.js'] }] });
  assert.match(linkFile(main), /cannot subtract/);
  assert.doesNotMatch(program, /cannot subtract/);
  assert.match(linkLibrary([ISSUER_KIT]), /cannot subtract/);
});

test('a module that is not in the library is linked in', { skip }, () => {
  const main = at('shared', 'main.js');
  assert.equal(shared(main, [at('shared', 'double.js')]), fs.readFileSync(at('shared', 'main.out'), 'utf-8'));
});

test('a throw while a shared module is set up is that of the program', { skip }, () => {
  const main = write('uses-broken.js', "import { y } from './broken.js';\nexport default function main() { return y; }\n");
  const broken = write('broken.js', fs.readFileSync(at('shared', 'broken.js'), 'utf-8'));
  assert.match(shared(main, [broken]), /js2rho:throw.*broken when it is set up/);
});

test('a program does not run with a library of other source, or without it', { skip }, () => {
  const lib = write('changing.js', 'export const v = 1;\n');
  const main = write('uses-changing.js', "import { v } from './changing.js';\nexport default function main() { return v; }\n");
  const library = linkLibrary([lib]);
  const uri = uriOf(library);
  write('changing.js', 'export const v = 2;\n');
  const program = linkFile(main, { use: [{ uri, files: [lib] }] });
  assert.match(run(library, program)[1], /js2rho:throw.*compiled from other source/);
  assert.match(run(program)[0], /js2rho:throw.*no library is deployed at/);
});

test('wrong calls to a shared module are still compile errors', () => {
  const lib = write('fns.js', "import { Far } from '@endo/far';\nexport const f = (a, b) => a;\nexport const o = Far('o', { m() { return 1; } });\n");
  /** @param {string} call */
  const linking = (call) => () => linkFile(
    write('wrong.js', `import { f, o } from './fns.js';\nexport default function main() { return ${call}; }\n`), { use: [{ uri: URI, files: [lib] }] });
  assert.throws(linking('f(1)'), /calling f with 1 arguments/);
  assert.throws(linking('o.n()'), /calling o\.n with 0 arguments/);
  linking('[f(1, 2), o.m()]')();
});

test('a library cannot import Smalltalk', () => {
  assert.throws(() => linkLibrary([at('linked', 'smalltalk', 'main.js')]), /cannot import Smalltalk/);
});

test('the js2rho command makes and uses libraries', () => {
  /** @param {string[]} args */
  const js2rho = (...args) => spawnSync(process.execPath, [at('..', 'bin', 'js2rho.js'), ...args], { encoding: 'utf-8' });
  const main = at('linked', 'library', 'main.js');
  const use = [{ uri: URI, files: [ISSUER_KIT] }];
  assert.equal(js2rho('--library', ISSUER_KIT).stdout, linkLibrary([ISSUER_KIT]));
  assert.equal(js2rho('--use', `${URI}=${ISSUER_KIT}`, main).stdout, linkFile(main, { use }));
  assert.equal(js2rho().status, 2);
  assert.equal(js2rho('--library', '--use', `${URI}=${main}`, main).status, 2);
  assert.match(js2rho('--use', `rho:other=${ISSUER_KIT}`, main).stderr, /not the URI of a deployed library/);
});
