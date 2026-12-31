// @ts-check
// Smalltalk programs in test/smalltalk/NAME.st must compile. With RHOCHECK set they also run on a
// fresh rholo runtime, and what they print and answer must equal NAME.out. NAME.do.st, when there
// is one, holds the statements to run after NAME.st is loaded.
//
// UPDATE_GOLDEN=1 RHOCHECK=... npm test   rewrites the .out files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { compileImage, compileSmalltalk, newImage, readPath, readSource } from '../lib/smalltalk/index.js';
import { Parser, parseMethod } from '../lib/smalltalk/parser.js';
import { parseProc } from '../lib/rho-parse.js';
import { print } from '../lib/rho.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, 'smalltalk');
const { RHOCHECK, UPDATE_GOLDEN } = process.env;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smalltalk2rho-'));

/** @param {string} name @param {string[]} deploys that run one after the other */
function run(name, ...deploys) {
  const files = deploys.map((rho, i) => {
    const file = path.join(tmp, `${name}-${i}.rho`);
    fs.writeFileSync(file, rho);
    return file;
  });
  return execFileSync(/** @type {string} */ (RHOCHECK), ['--eval', ...files, '--steps', '10000000'], { encoding: 'utf-8' }).replace(/^== .*\n/gm, '');
}

const names = fs
  .readdirSync(dir)
  .filter((n) => /^\w+\.st$/.test(n))
  .map((n) => n.replace(/\.st$/, ''))
  .sort();

for (const name of names) {
  test(`smalltalk ${name}`, () => {
    const image = newImage();
    for (const n of [`${name}.st`, `${name}.do.st`]) {
      if (fs.existsSync(path.join(dir, n))) readSource(image, fs.readFileSync(path.join(dir, n), 'utf-8'), n);
    }
    const { rholang } = compileImage(image);
    if (!RHOCHECK) return;
    const actual = run(name, rholang);
    const outFile = path.join(dir, `${name}.out`);
    if (UPDATE_GOLDEN) fs.writeFileSync(outFile, actual);
    else assert.equal(actual, fs.readFileSync(outFile, 'utf-8'));
    // with a report in the place of the code that is left out: none may be printed
    assert.equal(run(`${name}-check`, compileImage(image, { check: true }).rholang), actual);
  });
}

const vendored = path.join(here, '../smalltalk');

test('the libraries in smalltalk/ work together, unchanged', () => {
  const image = newImage();
  for (const n of fs.readdirSync(vendored).sort()) if (fs.statSync(path.join(vendored, n)).isDirectory()) readPath(image, path.join(vendored, n));
  readSource(image, `| queue tree deque map treap sums grid |
queue := CTPriorityQueue new: 4. #(5 1 3) do: [ :x | queue add: x ].
tree := CTRedBlackTree new. #(4 2 9 7) do: [ :x | tree add: x ].
deque := CTDeque new. deque addLast: 1; addLast: 2; addFirst: 0.
map := CTBPlusTree new. #(3 1 2) do: [ :x | map at: x put: x * x ].
treap := CTTreap new. #(#b #a) doWithIndex: [ :k :i | treap at: k put: i ].
sums := CTBinaryIndexedTree new: 5. 1 to: 5 do: [ :i | sums add: i at: i ].
grid := CTArray2D width: 2 height: 2. grid atColumn: 1 atRow: 2 put: #x.
{ queue removeFirst. queue removeFirst.
  tree asArray. (tree elementsFrom: 3 to: 8) asArray.
  deque removeLast. deque asArray.
  map at: 3. map size.
  treap asArray.
  sums rangeSumFrom: 2 to: 4.
  (grid atColumn: 1 atRow: 2) }`);
  const { rholang, warnings } = compileImage(image);
  assert.deepEqual(warnings.filter((w) => !/random numbers without a seed/.test(w)), []);
  if (RHOCHECK) assert.equal(run('containers', rholang), 'deployId: [1, 3, [2, 4, 7, 9], [4, 7], 2, [0, 1], 9, 3, [2, 1], 9, "x"]\n');
});

test('random numbers without a seed get a warning', () => {
  const seeds = (/** @type {string} */ src) => compileSmalltalk(src).warnings.filter((w) => /without a seed/.test(w)).length;
  assert.equal(seeds('Random new next'), 1);
  assert.equal(seeds('#(1 2 3) shuffled'), 1);
  assert.equal(seeds('10 atRandom'), 1);
  assert.equal(seeds('(Random seed: 7) next'), 0);
  assert.equal(seeds('Random new seed: 7; next'), 0);
  assert.equal(seeds('#(1 2 3) shuffledBy: (Random seed: 7)'), 0);
});

/**
 * Put a compiled program next to other Rholang, and send its answer to `result` instead.
 * @param {string[]} sources @param {string} rest
 */
function beside(sources, rest) {
  const image = newImage();
  for (const src of sources) readSource(image, src);
  const { rholang } = compileImage(image);
  const inner = rholang.replace(/, ?deployId\(`rho:rchain:deployId`\)/, '').replace(/\bdeployId!/g, 'result!');
  return `new deployId(\`rho:rchain:deployId\`), result in {\n${inner}\n|\n${rest}\n}`;
}

test('Rholang and JavaScript can call a Smalltalk object', { skip: !RHOCHECK }, () => {
  const program = beside(
    [`Class { #name : 'Purse', #superclass : 'Object', #instVars : [ 'n' ] }
Purse >> initialize [ n := 0 ]
Purse >> deposit: a from: other [ n := n + a. ^ n ]
Purse >> balance [ ^ n ]`,
    'Rholang export: Purse new'],
    `for (@purse <- result) { new r in {
  @purse!("deposit", 5, "me", *r) | for (@a <- r) {
    @purse!("deposit:from:", 7, "me", *r) | for (@b <- r) {
      @purse!("balance", *r) | for (@c <- r) { deployId!([a, b, c]) }
    }
  }
} }`,
  );
  assert.equal(run('called', program), 'deployId: [5, 12, 12]\n');
});

test('nobody outside can make a Smalltalk object or block', { skip: !RHOCHECK }, () => {
  const program = beside(
    [`Class { #name : 'Desk', #superclass : 'Object' }
Desk >> kindOf: x [ ^ x class name ]`,
    'Rholang export: Desk new'],
    `for (@desk <- result) { new r in {
  @desk!("kindOf", ("Desk", 1), *r) | for (@a <- r) {
    @desk!("kindOf", ("BlockClosure", ("b1", 0, [])), *r) | for (@b <- r) {
      @desk!(3, *r) | for (@c <- r) { deployId!([a, b, c]) }
    }
  }
} }`,
  );
  assert.equal(run('forged', program), 'deployId: ["Array", "Array", {"js2rho:throw" : "a message must begin with its selector, a string"}]\n');
});

test('Smalltalk can call a Rholang or JavaScript object', { skip: !RHOCHECK }, () => {
  const program = beside(
    ["| counter | counter := Rholang receiveFrom: 'counter'. { counter add: 2 times: 10. counter total }"],
    `new counter in { @"counter"!(*counter) |
  contract counter(@"add", @x, @y, ret) = { ret!(x * y) } |
  contract counter(@"total", ret) = { ret!("total") }
} | for (@v <- result) { deployId!(v) }`,
  );
  assert.equal(run('calls', program), 'deployId: [20, "total"]\n');
});

test('calls from outside take turns, and let others in only while they wait', { skip: !RHOCHECK }, () => {
  const program = beside(
    [`Class { #name : 'Shop', #superclass : 'Object', #instVars : [ 'log', 'open' ] }
Shop >> initialize [ log := OrderedCollection new. open := Semaphore new ]
Shop >> count: n [ log add: n. 1 to: 20 do: [ :i | i printString ]. log add: n negated. ^ n ]
Shop >> buyFrom: seller [ | price | log add: 'ask'. price := seller price. log add: price. ^ price ]
Shop >> waitForOpen [ open wait. ^ 'open' ]
Shop >> waitWithLimit [ ^ open waitTimeoutSeconds: 60 ]
Shop >> open [ open signal. ^ 'opened' ]
Shop >> fail [ ^ self error: 'no' ]
Shop >> log [ ^ log asArray ]`,
    'Rholang export: Shop new'],
    `new seller in {
  // the seller calls the shop back before it answers
  for (@shop <- result) { new a, b, c, d, e, f, g, h in {
    contract seller(@"price", ret) = { new r in { @shop!("count", 7, *r) | for (_ <- r) { ret!(99) } } } |
    @shop!("count", 1, *a) | @shop!("count", 2, *b) | @shop!("fail", *h) |
    for (@x <- a) { for (@y <- b) {
      @shop!("log", *c) | for (@log <- c) {
      @"turns"!(log) |
      @shop!("buyFrom", *seller, *d) | for (@price <- d) {
        @shop!("log", *c) | for (@log2 <- c) {
          @shop!("waitForOpen", *e) | @shop!("open", *f) |
          for (@o <- e) { for (@p <- f) {
            @shop!("waitWithLimit", *g) | for (@late <- g) {
              for (@turns <- @"turns") { for (@failed <- h) { deployId!([turns, price, log2.slice(4, 8), o, p, late, failed]) } }
            }
          } }
        }
      } }
    } }
  } }
}`,
  );
  const out = run('turns', program);
  // either call may come first, but neither starts inside the other
  assert.match(out, /^deployId: \[\[(1, -1, 2, -2|2, -2, 1, -1)\], 99, \["ask", 7, -7, 99\], "open", "opened", true, \{"js2rho:throw" ?: "Error: no"\}\]$/m);
});

test('a program without processes does not carry the scheduler', () => {
  assert.ok(!/"sched"/.test(compileSmalltalk('[ 3 foo ] ensure: [ 4 ]', { readable: true }).rholang));
  assert.ok(/"sched"/.test(compileSmalltalk('[ 3 foo ] fork', { readable: true }).rholang));
});

test('fileouts are read like Tonel files', () => {
  const image = newImage();
  readSource(
    image,
    `Object subclass: #Dog
	instanceVariableNames: 'name'
	classVariableNames: ''
	package: 'Pets'!
!Dog methodsFor: 'accessing' stamp: 'x 1/1/2020 00:00'!
name
	^ name! !
!Dog methodsFor: 'accessing'!
name: aString
	name := aString , '!!'! !`,
    'Dog.st',
  );
  const dog = image.classes.get('Dog');
  assert.ok(dog);
  assert.deepEqual(dog.instVars, ['name']);
  assert.deepEqual([...dog.methods.keys()], ['name', 'name:']);
});

test('syntax errors name the file and line', () => {
  assert.throws(() => compileSmalltalk('| x |\nx := (3 + .\nx', { fileName: 'bad.st' }), /bad\.st:2/);
});

test('only what a program can reach is compiled', () => {
  const small = compileSmalltalk('3 + 4').rholang;
  assert.ok(!/asWords|DateAndTime/.test(small));
  assert.ok(small.length < 1000, `${small.length} bytes`);
});

test('a program holds what its own values need, not every method with the same selector', () => {
  const { rholang, warnings } = compileSmalltalk('| c | c := OrderedCollection new. c add: 3. c inject: 0 into: [ :a :b | a + b ]');
  assert.deepEqual(warnings, []);
  assert.ok(rholang.length < 20000, `${rholang.length} bytes`);
  assert.doesNotMatch(rholang, /"Fraction"|"Dictionary"/);
});

test('a program that cannot be followed keeps everything and says so', () => {
  const source = `Class { #name : 'Odd', #superclass : 'Object' }
Odd >> pick [ <rholang: 'match {"a": 7} { {"a": x} => { ret!(x) } }'> ]`;
  const image = newImage();
  readSource(image, source);
  readSource(image, 'Odd new pick');
  const { rholang, warnings } = compileImage(image);
  assert.match(warnings.join('\n'), /could not be followed: a map pattern with keys/);
  if (RHOCHECK) assert.equal(run('odd', rholang), 'deployId: 7\n');
});

test('a program too big for one deploy runs as several', () => {
  const image = newImage();
  readSource(image, fs.readFileSync(path.join(dir, 'exceptions.st'), 'utf-8'));
  const { rholang, deploys } = compileImage(image);
  assert.deepEqual(deploys(), [rholang]);
  const max = 9000;
  const parts = deploys(max);
  assert.ok(parts.length > 2);
  for (const p of parts) assert.ok(Buffer.byteLength(p) <= max, `${Buffer.byteLength(p)} bytes`);
  if (!RHOCHECK) return;
  const expected = fs.readFileSync(path.join(dir, 'exceptions.out'), 'utf-8');
  assert.equal(run('parts', ...parts), expected);
  // a second time, the deploys make a program of their own
  assert.equal(run('twice', ...parts, ...parts).split('\n').sort().join('\n'), `${expected}${expected}`.split('\n').sort().join('\n'));
});

test('split plans with different final-deploy budgets have distinct handoff keys', () => {
  const image = newImage();
  readSource(image, fs.readFileSync(path.join(dir, 'exceptions.st'), 'utf-8'));
  const { deploys } = compileImage(image);
  const roomy = deploys(9000, 9000);
  const tight = deploys(9000, 5000);
  assert.notEqual(roomy.length, tight.length, 'fixture must produce different deployment plans');
  assert.ok(roomy.every((p) => Buffer.byteLength(p) <= 9000));
  assert.ok(tight.slice(0, -1).every((p) => Buffer.byteLength(p) <= 9000));
  assert.ok(Buffer.byteLength(tight.at(-1)) <= 5000);
  const handoff = (parts) => parts[0].match(/@\(\*js2rhoKey, \"js2rho\", \"([^\"]+)\", 1\)/)?.[1];
  assert.ok(handoff(roomy) && handoff(tight));
  assert.notEqual(handoff(roomy), handoff(tight), 'incompatible split plans must not share a handoff key');
  assert.equal(handoff(roomy), handoff(deploys(9000, 9000)), 'the same split plan stays deterministic');
});

test('installations of a program in several deploys stay apart, however their deploys mix', { skip: !RHOCHECK }, () => {
  const image = newImage();
  readSource(image, `Class { #name : 'Tally', #superclass : 'Object', #classVars : [ 'Count' ] }
Tally class >> next [ Count := (Count ifNil: [ 0 ]) + 1. ^ Count ]`);
  readSource(image, 'Tally next. Tally next. { Tally next. #(3 1 2) asSortedCollection asArray } printString');
  const parts = compileImage(image).deploys(9000);
  assert.ok(parts.length > 2);
  const [first, second, ...rest] = parts;
  const answer = 'deployId: "#(3 #(1 2 3))"\n'; // a shared Count would make it more than 3
  const twice = answer + answer;
  assert.equal(run('mixed', ...parts.flatMap((p) => [p, p])), twice);
  assert.equal(run('interrupted', first, second, ...parts), answer);
  assert.equal(run('retried', first, second, second, ...rest), answer);
  assert.equal(run('retried-and-again', first, second, second, ...rest, ...parts), twice);
  assert.equal(run('backwards', ...[...parts].reverse()), answer);
  // rhocheck has one signer, so another one is played by another value for the deployer id
  const others = parts.map((p) => p.replaceAll('*js2rhoKey', '"another signer"'));
  assert.equal(run('wrong-signer', ...parts.slice(0, -1), ...others.slice(-1)), '');
  assert.equal(run('wrong-signer-first', first, ...others.slice(1), second, ...rest), answer);
});

test('short names mean the same as the readable ones', { skip: !RHOCHECK }, () => {
  const image = newImage();
  readSource(image, fs.readFileSync(path.join(dir, 'classes.st'), 'utf-8'));
  readSource(image, fs.readFileSync(path.join(dir, 'classes.do.st'), 'utf-8'));
  const { rholang } = compileImage(image, { readable: true });
  assert.match(rholang, /^ +contract @\(\*st, "/m);
  assert.equal(run('readable', rholang), fs.readFileSync(path.join(dir, 'classes.out'), 'utf-8'));
});

test('class variables start as nil, and those that a program uses are kept', { skip: !RHOCHECK }, () => {
  const image = newImage();
  readSource(image, `Class { #name : 'Ticket', #superclass : 'Object', #classVars : [ 'Count', 'Unused' ] }
Ticket class >> next [ Count := (Count ifNil: [ 0 ]) + 1. ^ Count ]`);
  readSource(image, 'Ticket next. Ticket next');
  const { rholang } = compileImage(image, { readable: true });
  assert.doesNotMatch(rholang, /Unused/);
  assert.equal(run('ticket', rholang), 'deployId: 2\n');
});

test('the class of a class answers messages, and finds the pragmas of class methods', { skip: !RHOCHECK }, () => {
  const image = newImage();
  readSource(image, `Class { #name : 'Shop', #superclass : 'Object' }
Shop class >> open [ <menu: 1> ^ 3 ]
Shop class >> menu [ ^ (Pragma allNamed: #menu: from: self class to: self class) collect: [ :p | self perform: p methodSelector ] ]`);
  readSource(image, '{ Shop menu. Shop class name. Shop class class name. Shop class = Shop class. Shop class = Object class } printString');
  const { rholang, warnings } = compileImage(image);
  assert.deepEqual(warnings, []);
  assert.equal(run('metaclass', rholang), `deployId: "#(#(3) 'Shop class' 'Metaclass' true false)"\n`);
});

test('arithmetic on integers alone brings in no other numbers', () => {
  const image = newImage();
  readSource(image, `Class { #name : 'Grid', #superclass : 'Object', #instVars : [ 'width' ] }
Grid >> width: n [ width := n ]
Grid >> row: i [ ^ (i - 1) // width + 1 ]
Grid >> index: x y: y [ ^ (y - 1) * width + x ]`);
  readSource(image, 'Rholang export: Grid new');
  const { rholang, warnings } = compileImage(image);
  assert.deepEqual(warnings, []);
  assert.doesNotMatch(rholang, /"Fraction"|"Float"|"ScaledDecimal"/);
});

test('a selector made at run time finds its method, but not the internal ones', { skip: !RHOCHECK }, () => {
  const comma = "| s | s := String new: 1. s at: 1 put: $,. {'ab' perform: s asSymbol with: 'cd'. [ #(1 2) perform: ('raw' , 'List') asSymbol ] on: MessageNotUnderstood do: [ :e | e messageText ]}";
  for (const keepAll of [false, true]) {
    const image = newImage();
    readSource(image, comma);
    assert.equal(run(`selector-${keepAll}`, compileImage(image, { keepAll }).rholang), 'deployId: ["abcd", "Array>>rawList"]\n');
  }
});

test('Rholang that is parsed and printed stays the same', () => {
  const squeeze = (/** @type {string} */ s) => s.replace(/\s+/g, '');
  const { rholang } = compileSmalltalk('#(3 1 2) asSortedCollection printString');
  assert.equal(squeeze(print(parseProc(rholang))), squeeze(rholang));
});

test('long methods stay within the nesting that rholo parses', { skip: !RHOCHECK }, () => {
  const body = Array.from({ length: 80 }, (_, i) => `x := x + (x max: ${i}).`).join(' ');
  assert.match(run('long', compileSmalltalk(`| x | x := 0. ${body} x > 0`).rholang), /^deployId: true$/m);
});

test('the parser keeps cascades, literals and pragmas', () => {
  const m = parseMethod("foo: x\n\t<primitive: 1>\n\t| a |\n\ta := #(1 $a 'b' #c #(d true)).\n\t^ a foo; bar: 3; + 4");
  assert.equal(m.selector, 'foo:');
  assert.equal(m.pragmas.length, 1);
  assert.equal(m.body.length, 2);
  assert.ok(new Parser('1', 0, 'x'));
});
