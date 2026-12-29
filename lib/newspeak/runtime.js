// @ts-check
// The part of the Newspeak runtime that is written directly in Rholang.
//
// Each entry is a contract `@(*st, ".rt", name)`, included only when something uses it. Where a program
// has turns (eventual sends, timers, objects handed outside), the body in `turns` is used if there is
// one. Macros, which `( rholang: '...' )` methods of the base library use too:
//   $rt("x")          the runtime contract x
//   $send("sel")      a send: (self, args..., own, ctx, ret)
//   $new("C", "sel")  a class-side method of base class C: (self, app, args..., ctx, ret)
//   $slots(o, "C")    the slots that C adds to object o
//   $prim(o)          what a primitive object holds: elements, a promise's state, ...
//
// A context `ctx` is (depth, frame name). The frame is one datum on @(*st, ".f", frame):
//   ("on", (exception class, handler, protected closure, return channel), outer context)
//   ("ensure", closure, outer context)
//   ("handling", context to search for handlers from, outer context)
//   ("async", cell with the return channel, outer context)     a method that uses `await:`
//   ("turn", promise that the turn resolves or Nil, (0, Nil))
import { runtime as shared } from '../smalltalk/runtime.js';

/** @param {number} from @param {number} to `"` is left out: Rholang strings cannot hold it */
const chars = (from, to) => Array.from({ length: to - from }, (_, i) => (from + i === 34 ? ' ' : String.fromCharCode(from + i))).join('');
/** Latin, Greek and Cyrillic; punctuation; currency; letter-like signs and arrows; Japanese kana. */
const RANGES = [[128, 0x530], [0x2010, 0x2028], [0x2030, 0x205f], [0x20a0, 0x20c0], [0x2100, 0x2200], [0x3000, 0x3100]];
const QUOTE = '`"`.toString()';
/** What control characters, quotes and backslashes look like in a string literal. */
const ESCAPES = [
  ...Array.from({ length: 32 }, (_, i) => [String.fromCharCode(i), { 8: 'b', 9: 't', 10: 'n', 12: 'f', 13: 'r' }[i] || `x${i.toString(16).toUpperCase().padStart(2, '0')}`]),
  ['\\', '\\'],
].map(([c, e]) => `"${c}": "\\${e}"`).concat(`${QUOTE}: "\\" ++ ${QUOTE}`).join(', ');
/** One ASCII character. @param {string} b */
const ascii = (b) => `t.slice(${b}, ${b} + 1)`;

/** @type {Record<string, { params: string[], body: string, turns?: string, outside?: string }>} */
export const runtime = {
  fill: shared.fill,
  gcd: shared.gcd,
  pow10: shared.pow10,
  float: shared.float,
  align: shared.align,
  repeat: shared.repeat,
  norm: shared.norm,
  bytesToList: shared.bytesToList,

  // ------------------------------------------------------------- exceptions

  // Run the ensure: closures between context `from` and its ancestor `to`. The on:do: messages that
  // are left can no longer be returned from.
  unwind: {
    params: ['@from', '@to', 'ret'],
    body: `match (from, to) { ((d, f), (e, _)) => {
  if (d <= e) { ret!(Nil) } else { for (@kind, @data, @outer <<- @(*st, ".f", f)) { match kind {
    "ensure" => { new r in { $send("value")!(data, false, outer, *r) | for (_ <- r) { $rt("unwind")!(outer, to, *ret) } } }
    "on" => { for (_, _, _ <- @(*st, ".f", f)) { @(*st, ".f", f)!("left", data, outer) | $rt("unwind")!(outer, to, *ret) } }
    _ => { $rt("unwind")!(outer, to, *ret) }
  } } }
} }`,
  },
  // `^ v` inside a closure whose method has the return channel `hret`. An ensure: closure that is run
  // on the way may return from the same method first.
  nonLocalReturn: {
    params: ['@v', '@hret', '@hlive', '@hctx', '@ctx'],
    body: `for (@alive <<- @hlive) { match alive {
  true => { new r in { $rt("unwind")!(ctx, hctx, *r) | for (_ <- r) { for (@still <- @hlive) { @hlive!(false) | if (still) { @hret!(v) } } } } }
  _ => { $rt("cannotReturn")!(v, ctx) }
} }`,
  },
  cannotReturn: {
    params: ['@v', '@ctx'],
    body: 'new r in { $new("CannotReturn", "result:")!(Nil, Nil, v, ctx, *r) | for (@e <- r) { $send("signal")!(e, false, ctx, Nil) } }',
  },
  dnu: {
    params: ['@self', '@sel', '@args', '@ctx', 'ret'],
    body: `new a, m in {
  $prim(*a)!(args) | $slots(*m, "Message")!([sel, ("Array", *a)]) |
  $send("doesNotUnderstand:")!(self, ("Message", *m), true, ctx, *ret)
}`,
  },
  // A message to super that no superclass understands: `sc` is the superclass.
  dnuSuper: {
    params: ['@self', '@sel', '@args', '@sc', '@ctx', 'ret'],
    body: `new a, m in {
  $prim(*a)!(args) | $slots(*m, "Message")!([sel, ("Array", *a)]) |
  $super("doesNotUnderstand:")!(self, sc, ("Message", *m), ctx, *ret)
}`,
  },
  raiseNew: { params: ['@text', '@ctx', 'ret'], body: '$new("Exception", "signal:")!(("Class", "Exception"), Nil, text, ctx, *ret)' },
  argumentError: {
    params: ['@v', '@ctx', 'ret'],
    body: 'new r in { $new("ArgumentError", "value:")!(("Class", "ArgumentError"), Nil, v, ctx, *r) | for (@e <- r) { $send("signal")!(e, false, ctx, *ret) } }',
  },
  notBoolean: { params: ['@v', '@ctx'], body: `new r in { $new("NonBooleanReceiver", "receiver:")!(Nil, Nil, v, ctx, *r) | for (@e <- r) { $send("signal")!(e, false, ctx, Nil) } }` },
  notInteger: { params: ['@v', '@ctx'], body: '$rt("raiseNew")!("a counting loop needs integers of at most 64 bits", ctx, Nil)' },
  onDo: {
    params: ['@blk', '@cls', '@handler', '@ctx', 'ret'],
    body: `new f in { @(*st, ".f", *f)!("on", (cls, handler, blk, *ret), ctx) | match ctx { (d, _) => { $send("value")!(blk, false, (d + 1, *f), *ret) } } }`,
  },
  // Answers (what the matching frame holds, its outer context, its name), ("turn", promise), or Nil.
  findHandler: {
    params: ['@exc', '@search', 'ret'],
    body: `match search { (0, _) => { ret!(Nil) } (_, f) => { for (@kind, @data, @outer <<- @(*st, ".f", f)) { match (kind, data) {
  ("on", (("Class", d), _, _, _)) => { new r in { match exc { (c, _) => { $rt("isA")!(c, d, *r) } _ => { r!(false) } } |
    for (@yes <- r) { if (yes) { ret!((data, outer, f)) } else { $rt("findHandler")!(exc, outer, *ret) } } } }
  ("handling", past) => { $rt("findHandler")!(exc, past, *ret) }
  «turn|("turn", _) => { ret!((kind, data)) }»
  _ => { $rt("findHandler")!(exc, outer, *ret) }
} } } }`,
  },
  // Signal \`exc\`: run the innermost matching handler found from context \`search\`.
  // The slots of Exception are signalReturn, signalContext, handler, messageText.
  raise: {
    params: ['@exc', '@search', '@ctx'],
    body: `new h in { $rt("findHandler")!(exc, search, *h) | for (@found <- h) { match (exc, found) {
  (_, Nil) => { $rt("uncaught")!(exc) }
  «turn|(_, ("turn", p)) => { $rt("failTurn")!(exc, p, ctx) }»
  ((_, o), ((cls, handler, blk, hret), outer, _)) => { for (@[sret, sctx, _, text] <- $slots(o, "Exception")) {
    $slots(o, "Exception")!([sret, sctx, found, text]) |
    new f, r in { @(*st, ".f", *f)!("handling", outer, ctx) | match ctx { (d, _) => {
      $send("value:")!(handler, exc, false, (d + 1, *f), *r) |
      for (@v <- r) { $rt("excReturn")!(exc, v, (d + 1, *f)) }
    } } }
  } }
} } }`,
  },
  // Give `ok` the handler that has `exc`, if its on:do: can still be returned from.
  handled: {
    params: ['@exc', '@ctx', 'ok', 'ret'],
    body: `match exc { (_, o) => { for (@[_, _, h, _] <<- $slots(o, "Exception")) { match h {
  (_, _, f) => { for (@kind, _, _ <<- @(*st, ".f", f)) { if (kind == "on") { ok!(h) } else { $rt("cannotReturn")!(exc, ctx) } } }
  _ => { $rt("raiseNew")!("the exception is not being handled", ctx, *ret) }
} } } }`,
  },
  // Leave the on:do: whose handler has `exc`, with value v.
  excReturn: {
    params: ['@exc', '@v', '@ctx'],
    body: `new ok in { $rt("handled")!(exc, ctx, *ok, Nil) | for (@((_, _, _, hret), outer, _) <- ok) { match exc { (_, o) => { for (@[_, _, _, text] <- $slots(o, "Exception")) {
  $slots(o, "Exception")!([Nil, Nil, Nil, text]) | new r in { $rt("unwind")!(ctx, outer, *r) | for (_ <- r) { @hret!(v) } }
} } } } }`,
  },
  // Nothing handled the exception.
  uncaught: { params: ['@exc'], body: '$rt("report")!(exc)', turns: '$rt("report")!(exc) | $rt("end")!(Nil)' },
  // Give up the program with a message.
  report: {
    params: ['@exc'],
    body: `new r in { $send("printString")!(exc, false, (0, Nil), *r) | for (@text <- r) {
  stderr!(["uncaught", text]) | deployId!({"js2rho:throw": text})
} }`,
  },
  isKind: {
    params: ['@x', '@name', 'ret'],
    body: `match x { (c, _) => { $rt("isA")!(c, name, *ret) } _ => { ret!(false) } }`,
  },

  // --------------------------------------------------------------- closures

  // Evaluate a closure with a Rholang list of arguments.
  valueWith: {
    params: ['@blk', '@args', '@ctx', 'ret'],
    body: `match (blk, args) {
  ((_, (id, 0, caps)), []) => { @(*st, ".b", id)!(caps, ctx, *ret) }
  ((_, (id, 1, caps)), [a]) => { @(*st, ".b", id)!(caps, a, ctx, *ret) }
  ((_, (id, 2, caps)), [a, b]) => { @(*st, ".b", id)!(caps, a, b, ctx, *ret) }
  ((_, (id, 3, caps)), [a, b, c]) => { @(*st, ".b", id)!(caps, a, b, c, ctx, *ret) }
  ((_, (id, 4, caps)), [a, b, c, d]) => { @(*st, ".b", id)!(caps, a, b, c, d, ctx, *ret) }
  ((_, (id, 5, caps)), [a, b, c, d, e]) => { @(*st, ".b", id)!(caps, a, b, c, d, e, ctx, *ret) }
  _ => { $rt("argumentError")!(blk, ctx, *ret) }
}`,
  },
  // Read a temporary of a simultaneous (\`||\`) declaration.
  forceTemp: {
    params: ['@cell', '@ctx', 'ret'],
    body: `for (@v <<- @cell) { match v {
  ("Lazy", f) => { new r in { $rt("valueWith")!(f, [], ctx, *r) | for (@w <- r) { for (_ <- @cell) { @cell!(w) | ret!(w) } } } }
  _ => { ret!(v) }
} }`,
  },

  // ----------------------------------------------------------------- lists

  // Call blk with each element of a Rholang list, then answer \`self\`.
  each: {
    params: ['@xs', '@blk', '@self', '@ctx', 'ret'],
    body: `match xs {
  [x ...rest] => { new r in { $send("value:")!(blk, x, false, ctx, *r) | for (_ <- r) { $rt("each")!(rest, blk, self, ctx, *ret) } } }
  _ => { ret!(self) }
}`,
  },
  // ... with its index first.
  eachWithIndex: {
    params: ['@xs', '@i', '@blk', '@self', '@ctx', 'ret'],
    body: `match xs {
  [x ...rest] => { new r in { $send("value:value:")!(blk, i, x, false, ctx, *r) | for (_ <- r) { $rt("eachWithIndex")!(rest, i + 1, blk, self, ctx, *ret) } } }
  _ => { ret!(self) }
}`,
  },
  collect: {
    params: ['@xs', '@blk', '@acc', '@ctx', 'ret'],
    body: `match xs {
  [x ...rest] => { new r in { $send("value:")!(blk, x, false, ctx, *r) | for (@y <- r) { $rt("collect")!(rest, blk, acc ++ [y], ctx, *ret) } } }
  _ => { ret!(acc) }
}`,
  },
  select: {
    params: ['@xs', '@blk', '@want', '@acc', '@ctx', 'ret'],
    body: `match xs {
  [x ...rest] => { new r in { $send("value:")!(blk, x, false, ctx, *r) | for (@y <- r) {
    if (y == want) { $rt("select")!(rest, blk, want, acc ++ [x], ctx, *ret) } else { $rt("select")!(rest, blk, want, acc, ctx, *ret) }
  } } }
  _ => { ret!(acc) }
}`,
  },
  // The 1-based index of the first element equal to x, or 0.
  indexOf: {
    params: ['@xs', '@x', '@i', '@ctx', 'ret'],
    body: `match xs {
  [y ...rest] => { new r in { $send("=")!(y, x, false, ctx, *r) | for (@same <- r) { if (same == true) { ret!(i) } else { $rt("indexOf")!(rest, x, i + 1, ctx, *ret) } } } }
  _ => { ret!(0) }
}`,
  },
  // The elements of a collection as a Rholang list.
  elements: {
    params: ['@x', '@ctx', 'ret'],
    body: `match x {
  String => { $rt("bytesToList")!(x.toUtf8Bytes(), [], *ret) }
  ("Array", o) => { for (@xs <<- $prim(o)) { ret!(xs) } }
  ("ByteArray", o) => { for (@xs <<- $prim(o)) { ret!(xs) } }
  ("List", o) => { for (@xs <<- $prim(o)) { ret!(xs) } }
  «iterable|(_, _) => { new r in { $new("List", "withAll:")!(("Class", "List"), Nil, x, ctx, *r) | for (@(_, o) <- r) { for (@xs <<- $prim(o)) { ret!(xs) } } } }»
  _ => { $rt("argumentError")!(x, ctx, *ret) }
}`,
  },
  // Sort a Rholang list with a two-argument closure that answers whether they are in order. Stable.
  sort: {
    params: ['@xs', '@blk', '@ctx', 'ret'],
    body: `match xs { [] => { ret!(xs) } [_] => { ret!(xs) } _ => { new a, b in {
  $rt("sort")!(xs.slice(0, xs.length() / 2), blk, ctx, *a) |
  for (@l <- a) { $rt("sort")!(xs.slice(xs.length() / 2, xs.length()), blk, ctx, *b) | for (@r <- b) { $rt("merge")!(l, r, [], blk, ctx, *ret) } }
} } }`,
  },
  merge: {
    params: ['@l', '@r', '@acc', '@blk', '@ctx', 'ret'],
    body: `match (l, r) {
  ([], _) => { ret!(acc ++ r) }
  (_, []) => { ret!(acc ++ l) }
  ([x ...xs], [y ...ys]) => { new c in { $send("value:value:")!(blk, x, y, false, ctx, *c) |
    for (@first <- c) { if (first == true) { $rt("merge")!(xs, r, acc ++ [x], blk, ctx, *ret) } else { $rt("merge")!(l, ys, acc ++ [y], blk, ctx, *ret) } }
  } }
}`,
  },

  // Overwrite elements start to stop of the array or byte array o.
  replaceIn: {
    params: ['@o', '@kind', '@start', '@stop', '@source', '@from', '@self', '@ctx', 'ret'],
    body: `new r in { $rt("elements")!(source, ctx, *r) | for (@ys <- r) { for (@xs <- $prim(o)) {
  if (start < 1 or start > stop + 1 or stop > xs.length() or from < 1 or from + stop - start > ys.length()) { $prim(o)!(xs) | $rt("argumentError")!(start, ctx, *ret) }
  else { $prim(o)!(xs.slice(0, start - 1) ++ ys.slice(from - 1, from + stop - start) ++ xs.slice(stop, xs.length())) | ret!(self) }
} } }`,
  },

  // ---------------------------------------------------------- maps and sets
  //
  // $prim(o) of a Map or Set is ({hash key: [sequence number]}, {sequence number: (key, value)}, next).
  // Rholang keeps the second map in key order, which is the order of insertion.

  // The key a map files \`k\` under. Plain values are their own keys; objects go by their \`hash\`.
  hashKey: {
    params: ['@k', '@ctx', 'ret'],
    body: `match k {
  ("Fraction", _) => { ret!((true, k)) }
  ("Class", _) => { ret!((true, k)) }
  (_, _) => { new r in { $send("hash")!(k, false, ctx, *r) | for (@h <- r) { ret!((false, ("hash", h))) } } }
  _ => { ret!((true, k)) }
}`,
  },
  // Which of the entries numbered \`ns\` has key \`k\`: its number, or Nil.
  inBucket: {
    params: ['@ns', '@es', '@k', '@ctx', 'ret'],
    body: `match ns {
  [n ...rest] => { match es.get(n) { (x, _) => { new r in { $send("=")!(k, x, false, ctx, *r) | for (@same <- r) {
    if (same == true) { ret!(n) } else { $rt("inBucket")!(rest, es, k, ctx, *ret) }
  } } } } }
  _ => { ret!(Nil) }
}`,
  },
  // Look \`k\` up: (hash key, its entry number or Nil).
  hashedFind: {
    params: ['@o', '@k', '@ctx', 'ret'],
    body: `new r in { $rt("hashKey")!(k, ctx, *r) | for (@(exact, hk) <- r) { for (@ix, @es, _ <<- $prim(o)) { match (exact, ix.get(hk)) {
  (_, Nil) => { ret!((hk, Nil)) }
  (true, [n]) => { ret!((hk, n)) }
  (_, ns) => { new q in { $rt("inBucket")!(ns, es, k, ctx, *q) | for (@n <- q) { ret!((hk, n)) } } }
} } } }`,
  },
  // Answers [value] or [].
  hashedGet: {
    params: ['@o', '@k', '@ctx', 'ret'],
    body: `new r in { $rt("hashedFind")!(o, k, ctx, *r) | for (@(_, n) <- r) { match n {
  Nil => { ret!([]) }
  _ => { for (_, @es, _ <<- $prim(o)) { match es.get(n) { (_, v) => { ret!([v]) } } } }
} } }`,
  },
  hashedPut: {
    params: ['@o', '@k', '@v', '@ctx', 'ret'],
    body: `new r in { $rt("hashedFind")!(o, k, ctx, *r) | for (@(hk, n) <- r) { for (@ix, @es, @next <- $prim(o)) { match n {
  Nil => { $prim(o)!(ix.set(hk, ix.getOrElse(hk, []) ++ [next]), es.set(next, (k, v)), next + 1) | ret!(v) }
  _ => { match es.get(n) { (x, _) => { $prim(o)!(ix, es.set(n, (x, v)), next) | ret!(v) } } }
} } } }`,
  },
  // Answers [value] that was there, or [].
  hashedRemove: {
    params: ['@o', '@k', '@ctx', 'ret'],
    body: `new r in { $rt("hashedFind")!(o, k, ctx, *r) | for (@(hk, n) <- r) { match n { Nil => { ret!([]) } _ => { for (@ix, @es, @next <- $prim(o)) {
  match (ix.get(hk), es.get(n)) {
    ([_], (_, v)) => { $prim(o)!(ix.delete(hk), es.delete(n), next) | ret!([v]) }
    (ns, (_, v)) => { new q in { $rt("without")!(ns, n, [], *q) | for (@ms <- q) { $prim(o)!(ix.set(hk, ms), es.delete(n), next) | ret!([v]) } } }
  }
} } } } }`,
  },
  without: {
    params: ['@xs', '@x', '@acc', 'ret'],
    body: 'match xs { [y ...rest] => { if (y == x) { ret!(acc ++ rest) } else { $rt("without")!(rest, x, acc ++ [y], *ret) } } _ => { ret!(acc) } }',
  },
  keysOf: {
    params: ['@ps', '@acc', 'ret'],
    body: 'match ps { [(_, (a, _)), (_, (b, _)), (_, (c, _)), (_, (d, _)) ...rest] => { $rt("keysOf")!(rest, acc ++ [a, b, c, d], *ret) } [(_, (k, _)) ...rest] => { $rt("keysOf")!(rest, acc ++ [k], *ret) } _ => { ret!(acc) } }',
  },
  valuesOf: {
    params: ['@ps', '@acc', 'ret'],
    body: 'match ps { [(_, (_, a)), (_, (_, b)), (_, (_, c)), (_, (_, d)) ...rest] => { $rt("valuesOf")!(rest, acc ++ [a, b, c, d], *ret) } [(_, (_, v)) ...rest] => { $rt("valuesOf")!(rest, acc ++ [v], *ret) } _ => { ret!(acc) } }',
  },
  eachPair: {
    params: ['@ps', '@blk', '@self', '@ctx', 'ret'],
    body: `match ps {
  [(_, (k, v)) ...rest] => { new r in { $send("value:value:")!(blk, k, v, false, ctx, *r) | for (_ <- r) { $rt("eachPair")!(rest, blk, self, ctx, *ret) } } }
  _ => { ret!(self) }
}`,
  },

  // --------------------------------------------------------------- strings
  //
  // A Newspeak string is a sequence of bytes, a Rholang string one of characters. For ASCII text the
  // two agree; for other text, byte positions are converted.

  // A string as source code. x is a character that needs an escape, or Nil.
  quote: {
    params: ['@s', '@i', '@acc', 'ret'],
    body: `if (i == s.length()) { ret!(acc ++ ${QUOTE}) } else { match s.slice(i, i + 1) { c => {
  $rt("quote")!(s, i + 1, acc ++ {${ESCAPES}}.getOrElse(c, c), *ret)
} } }`,
  },
  // The number of characters in the first n bytes of s, or Nil if that would cut one.
  charIndex: {
    params: ['@s', '@n', '@lo', '@hi', 'ret'],
    body: `if (lo > hi) { ret!(Nil) } else { match (lo + hi) / 2 { mid => { match s.slice(0, mid).toUtf8Bytes().length() { m => {
  if (m == n) { ret!(mid) } else { if (m < n) { $rt("charIndex")!(s, n, mid + 1, hi, *ret) } else { $rt("charIndex")!(s, n, lo, mid - 1, *ret) } }
} } } } }`,
  },
  // Bytes a to b of s, from 0, b left out.
  byteSlice: {
    params: ['@s', '@a', '@b', '@ctx', 'ret'],
    body: `if (s.length() == s.toUtf8Bytes().length()) { ret!(s.slice(a, b)) } else { new p, q in {
  $rt("charIndex")!(s, a, 0, s.length(), *p) | $rt("charIndex")!(s, b, 0, s.length(), *q) |
  for (@i <- p; @j <- q) { if (i == Nil or j == Nil) { $rt("raiseNew")!("part of a character cannot be a string on Rholang", ctx, *ret) } else { ret!(s.slice(i, j)) } }
} }`,
  },
  // The string with these bytes. Rholang cannot make a string from numbers, so this goes by table.
  bytesToString: {
    params: ['@bs', '@acc', '@ctx', 'ret'],
    body: `match "${chars(0, 128)}" { t => { match bs {
  [a, b, c, d, e, f, g, h ...rest] /\\ _ => {
    if (a < 128 and b < 128 and c < 128 and d < 128 and e < 128 and f < 128 and g < 128 and h < 128 and a != 34 and b != 34 and c != 34 and d != 34 and e != 34 and f != 34 and g != 34 and h != 34) {
      $rt("bytesToString")!(rest, acc ++ ${['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(ascii).join(' ++ ')}, ctx, *ret)
    } else { $rt("oneChar")!(bs, acc, ctx, *ret) }
  }
  [] => { ret!(acc) }
  [Int ..._] => { $rt("oneChar")!(bs, acc, ctx, *ret) }
  _ => { $rt("argumentError")!(Nil, ctx, *ret) }
} } }`,
  },
  oneChar: {
    params: ['@bs', '@acc', '@ctx', 'ret'],
    body: `match bs { [a ...rest] => {
  if (a == 34) { $rt("bytesToString")!(rest, acc ++ ${QUOTE}, ctx, *ret) } else {
  if (a >= 0 and a < 128) { match "${chars(0, 128)}" { t => { $rt("bytesToString")!(rest, acc ++ ${ascii('a')}, ctx, *ret) } } } else {
  match bs {
    [_, b ...more] => { if (a >= 192 and a < 224 and b >= 128 and b < 192) { new r in { $rt("charMore")!((a - 192) * 64 + b - 128, ctx, *r) | for (@c <- r) { $rt("bytesToString")!(more, acc ++ c, ctx, *ret) } } }
    else { match more { [c ...most] => { if (a >= 224 and a < 240 and b >= 128 and c >= 128) { new r in { $rt("charMore")!((a - 224) * 4096 + (b - 128) * 64 + c - 128, ctx, *r) | for (@d <- r) { $rt("bytesToString")!(most, acc ++ d, ctx, *ret) } } }
      else { $rt("badBytes")!(ctx, *ret) } } _ => { $rt("badBytes")!(ctx, *ret) } } } }
    _ => { $rt("badBytes")!(ctx, *ret) }
  } } }
} }`,
  },
  badBytes: { params: ['@ctx', 'ret'], body: '$rt("raiseNew")!("these bytes cannot be made a string on Rholang", ctx, *ret)' },
  charMore: {
    params: ['@n', '@ctx', 'ret'],
    body: `${RANGES.map(([a, b]) => `if (n >= ${a} and n < ${b}) { ret!("${chars(a, b)}".slice(n - ${a}, n - ${a} + 1)) } else { `).join('')}$rt("badBytes")!(ctx, *ret) ${'}'.repeat(RANGES.length)}`,
  },
  // Position of string or byte list \`sub\` in s from byte i (from 1), or 0.
  byteIndexOf: {
    params: ['@s', '@sub', '@i', 'ret'],
    body: `if (s.length() == s.toUtf8Bytes().length()) { ret!(s.indexOf(sub, i - 1) + 1) } else { new p in {
  $rt("charIndex")!(s, i - 1, 0, s.length(), *p) | for (@c <- p) { match s.indexOf(sub, c) { j => { if (j < 0) { ret!(0) } else { ret!(s.slice(0, j).toUtf8Bytes().length() + 1) } } } }
} }`,
  },
  listIndexOf: {
    params: ['@xs', '@sub', '@i', 'ret'],
    body: `if (i + sub.length() > xs.length() + 1) { ret!(0) } else { if (xs.slice(i - 1, i - 1 + sub.length()) == sub) { ret!(i) } else { $rt("listIndexOf")!(xs, sub, i + 1, *ret) } }`,
  },
  byteLastIndexOf: {
    params: ['@bs', '@sub', '@i', 'ret'],
    body: `if (i < 1) { ret!(0) } else { if (bs.slice(i - 1, i - 1 + sub.length()) == sub) { ret!(i) } else { $rt("byteLastIndexOf")!(bs, sub, i - 1, *ret) } }`,
  },

  // ----------------------------------------------- eventual sends and turns
  //
  // One turn runs at a time. @(*st, ".q") takes (job, channel to say that it is in the queue), or (Nil, Nil)
  // when a turn has ended. It has one receiver only, because rholo can lose one of several that wait
  // on a channel (rholo#765, see lib/vat.js). A job is one of
  //   (actor, "send", receiver, selector, args, promise)
  //   (actor, "call", closure, argument, Nil, promise)
  //   (actor, "resume", promise state, (return channel, context, frame of the method, its cell), Nil, promise)
  //   (actor, "timer", closure, arguments, Nil, promise)
  //   (actor, "settle", promise state, Nil, Nil, promise)
  // $prim(p) of a promise is one of
  //   ("wait", [reactor]), ("ok", value, actor it lives in), ("bad", exception, actor), ("fwd", promise)
  // A far reference is a promise that is fulfilled with an object of another actor.

  enqueue: { params: ['@job', 'ret'], body: '@(*st, ".q")!(job, *ret)' },
  // A turn has ended.
  end: { params: ['_'], body: 'Nil', turns: '@(*st, ".q")!(Nil, Nil)' },
  // The one receiver of @(*st, ".q"): start the next turn, or advance the clock to the next timer.
  queue: {
    params: ['@busy', '@jobs'],
    body: `for (@job, @ret <- @(*st, ".q")) { match (job, jobs) {
  (Nil, [next ...rest]) => { $rt("queue")!(true, rest) | $rt("turn")!(next) }
  (Nil, _) => { «timer|for (@now, @timers, @seq <- @(*st, ".clock")) { match timers {
    [(due, n, t) ...rest] => { match {true: due, false: now}.get(due > now) { then => { new r in {
      for (@(_, _, actor, blk, args, period) <- $prim(t)) {
        match period {
          Nil => { $prim(t)!(Nil) | r!(rest) }
          _ => { $prim(t)!((then + period, n, actor, blk, args, period)) | $rt("addTimer")!(rest, (then + period, n, t), *r) }
        } |
        for (@more <- r) { @(*st, ".clock")!(then, more, seq) | $rt("queue")!(true, []) | $rt("turn")!((actor, "timer", blk, args, Nil, Nil)) }
      }
    } } } }
    _ => { @(*st, ".clock")!(now, timers, seq) | $rt("queue")!(false, []) }
  } }» «untimed|$rt("queue")!(false, [])» }
  _ => { @ret!(Nil) | if (busy) { $rt("queue")!(true, jobs ++ [job]) } else { $rt("queue")!(true, []) | $rt("turn")!(job) } }
} }`,
  },
  // The first of the sorted timers from `lo` on that is not before (due, n).
  timerIndex: {
    params: ['@timers', '@due', '@n', '@lo', '@hi', 'ret'],
    body: `if (lo >= hi) { ret!(lo) } else { match (lo + hi) / 2 { mid => { match timers.nth(mid) { (d, m, _) => {
  if (d < due or (d == due and m < n)) { $rt("timerIndex")!(timers, due, n, mid + 1, hi, *ret) } else { $rt("timerIndex")!(timers, due, n, lo, mid, *ret) }
} } } } }`,
  },
  addTimer: {
    params: ['@timers', '@t', 'ret'],
    body: 'match t { (due, n, _) => { new r in { $rt("timerIndex")!(timers, due, n, 0, timers.length(), *r) | for (@i <- r) { ret!(timers.slice(0, i) ++ [t] ++ timers.slice(i, timers.length())) } } } }',
  },
  // Run closure blk after `wait` milliseconds of the program's own clock, again and again if asked.
  timer: {
    params: ['@wait', '@blk', '@again', 'ret'],
    body: `new t, r in { for (@actor <<- @(*st, ".actor")) { for (@now, @timers, @seq <- @(*st, ".clock")) { match now + wait { due => {
  if (again) { $prim(*t)!((due, seq, actor, blk, [("Timer", *t)], wait)) } else { $prim(*t)!((due, seq, actor, blk, [], Nil)) } |
  $rt("addTimer")!(timers, (due, seq, *t), *r) |
  for (@more <- r) { @(*st, ".clock")!(now, more, seq + 1) | ret!(("Timer", *t)) }
} } } } }`,
  },
  cancelTimer: {
    params: ['@t', 'ret'],
    body: `for (@key <- $prim(t)) { $prim(t)!(Nil) | match key { Nil => { ret!(Nil) }
  (due, n, _, _, _, _) => { for (@now, @timers, @seq <- @(*st, ".clock")) { new r in { $rt("timerIndex")!(timers, due, n, 0, timers.length(), *r) |
    for (@i <- r) { @(*st, ".clock")!(now, timers.slice(0, i) ++ timers.slice(i + 1, timers.length()), seq) | ret!(Nil) } } } }
} }`,
  },
  // Milliseconds since the program started. Looking at the clock takes one.
  // The clock moves between turns only, so that looking at it tells nobody anything.
  now: { params: ['ret'], body: 'for (@now, _, _ <<- @(*st, ".clock")) { ret!(now) }' },
  turn: {
    params: ['@job'],
    body: `match job { (actor, kind, x, y, z, p) => { for (_ <- @(*st, ".actor")) { @(*st, ".actor")!(actor) | new f, r, d in {
  @(*st, ".f", *f)!("turn", p, (0, Nil)) |
  match kind {
    "send" => { $rt("perform")!(x, y, z, (1, *f), *r) }
    "call" => { $send("cull:")!(x, y, false, (1, *f), *r) }
    "timer" => { $rt("valueWith")!(x, y, (1, *f), *r) }
    «await|"resume" => { match (x, y) { ((how, v, home), (ret, ctx, g, cell)) => { for (_, _, _ <- @(*st, ".f", g)) {
      @(*st, ".f", g)!("async", cell, (1, *f)) | @cell!(*r) |
      if (how == "ok") { new m in { $rt("move")!(v, home, actor, *m) | for (@w <- m) { @ret!(w) } } } else { $send("signal")!(v, false, ctx, Nil) }
    } } } }»
    «outsideSend|"settle" => { match x { ("ok", v, _) => { r!(v) } (_, e, _) => { $rt("failTurn")!(e, p, (0, Nil)) } } }»
  } |
  for (@v <- r) { $rt("settle")!(p, v, actor, *d) | for (_ <- d) { $rt("end")!(Nil) } }
} } } }`,
  },
  failTurn: {
    params: ['@exc', '@p', '@ctx'],
    body: `new r, d in { $rt("unwind")!(ctx, (0, Nil), *r) | for (_ <- r) { for (@actor <<- @(*st, ".actor")) {
  match p { Nil => { new s in { $send("printString")!(exc, false, (0, Nil), *s) | for (@text <- s) { stderr!(["uncaught in a turn", text]) | d!(Nil) } } } _ => { $rt("resolve")!(p, ("bad", exc, actor), *d) } } |
  for (_ <- d) { $rt("end")!(Nil) }
} } }`,
  },
  eventual: {
    params: ['@to', '@sel', '@args', '@ctx', 'ret'],
    body: `new p, d in { for (@actor <<- @(*st, ".actor")) {
  $prim(*p)!(("wait", [])) |
  match to { ("Promise", q) => { $rt("react")!(q, ("send", sel, args, *p, actor), *d) } _ => { $rt("post")!(actor, to, sel, args, *p, *d) } } |
  for (_ <- d) { ret!(("Promise", *p)) }
} }`,
  },
  // Queue a message to an object that lives in \`actor\`, or send it to code outside.
  post: {
    params: ['@actor', '@to', '@sel', '@args', '@p', 'ret'],
    body: '$rt("enqueue")!((actor, "send", to, sel, args, p), *ret)',
    outside: `match to {
  (_, _) => { $rt("enqueue")!((actor, "send", to, sel, args, p), *ret) }
  Int => { $rt("enqueue")!((actor, "send", to, sel, args, p), *ret) }
  BigInt => { $rt("enqueue")!((actor, "send", to, sel, args, p), *ret) }
  String => { $rt("enqueue")!((actor, "send", to, sel, args, p), *ret) }
  Bool => { $rt("enqueue")!((actor, "send", to, sel, args, p), *ret) }
  Nil => { $rt("enqueue")!((actor, "send", to, sel, args, p), *ret) }
  _ => { $rt("outsideSend")!(actor, to, sel, args, p) | ret!(Nil) }
}`,
  },
  // A message to code outside goes by its first keyword, as a call from JavaScript does; `value`,
  // `value:` ... call without a name. The answer comes back in a turn of its own.
  outsideSend: {
    params: ['@actor', '@to', '@sel', '@args', '@p'],
    body: `new xs, back, q in {
  match (sel.slice(0, 5) == "value", sel.indexOf(":")) {
    (true, _) => { $rt("exportAll")!(args, [], *xs) }
    (_, i) => { if (i < 0) { $rt("exportAll")!(args, [sel], *xs) } else { $rt("exportAll")!(args, [sel.slice(0, i)], *xs) } }
  } |
  for (@all <- xs) { match all {
    [] => { @to!(*back) } [a] => { @to!(a, *back) } [a, b] => { @to!(a, b, *back) } [a, b, c] => { @to!(a, b, c, *back) }
    [a, b, c, d] => { @to!(a, b, c, d, *back) } [a, b, c, d, e] => { @to!(a, b, c, d, e, *back) } [a, b, c, d, e, f] => { @to!(a, b, c, d, e, f, *back) }
  } } |
  for (@answer <- back) { match answer {
    {"js2rho:throw": why ..._} => { new r, e in {
      match why { String => { r!(why) } _ => { $send("printString")!(why, false, (0, Nil), *r) } } |
      for (@text <- r) { $new("Exception", "text:")!(Nil, Nil, text, (0, Nil), *e) |
      for (@exc <- e) { $rt("enqueue")!((actor, "settle", ("bad", exc, actor), Nil, Nil, p), *q) } }
    } }
    _ => { new r in { $rt("import")!(answer, *r) | for (@v <- r) { $rt("enqueue")!((actor, "settle", ("ok", v, actor), Nil, Nil, p), *q) } } }
  } }
}`,
  },
  // What becomes of `ref`: call f with its value or g with its exception, in a later turn.
  when: {
    params: ['@ref', '@f', '@g', 'ret'],
    body: `new p, d in { for (@actor <<- @(*st, ".actor")) {
  $prim(*p)!(("wait", [])) |
  match ref { ("Promise", q) => { $rt("react")!(q, ("when", f, g, *p, actor), *d) } _ => { $rt("fire")!(("ok", ref, actor), ("when", f, g, *p, actor), *d) } } |
  for (_ <- d) { ret!(("Promise", *p)) }
} }`,
  },
  // Follow a promise that was resolved with another one: (promise, state).
  root: { params: ['@p', 'ret'], body: 'for (@s <<- $prim(p)) { match s { ("fwd", q) => { $rt("root")!(q, *ret) } _ => { ret!((p, s)) } } }' },
  react: {
    params: ['@p', '@reactor', 'ret'],
    body: `new r in { $rt("root")!(p, *r) | for (@(q, s) <- r) { match s {
  ("wait", rs) => { for (_ <- $prim(q)) { $prim(q)!(("wait", rs ++ [reactor])) | ret!(Nil) } }
  _ => { $rt("fire")!(s, reactor, *ret) }
} } }`,
  },
  // Tell a reactor what became of the promise.
  fire: {
    params: ['@s', '@reactor', 'ret'],
    body: `match (s, reactor) {
  (("ok", v, home), ("send", sel, args, p, actor)) => { new r in { $rt("moveAll")!(args, actor, home, [], *r) | for (@xs <- r) { $rt("post")!(home, v, sel, xs, p, *ret) } } }
  (("bad", _, _), ("send", _, _, p, _)) => { $rt("resolve")!(p, s, *ret) }
  «when|(_, ("when", Nil, _, p, _)) /\\ (("ok", _, _), _) => { $rt("resolve")!(p, s, *ret) }
  (("ok", v, home), ("when", f, _, p, actor)) => { new r in { $rt("move")!(v, home, actor, *r) | for (@x <- r) { $rt("enqueue")!((actor, "call", f, x, Nil, p), *ret) } } }
  (("bad", _, _), ("when", _, Nil, p, _)) => { $rt("resolve")!(p, s, *ret) }
  (("bad", e, _), ("when", _, g, p, actor)) => { $rt("enqueue")!((actor, "call", g, e, Nil, p), *ret) }»
  «await|(_, ("await", data, p, actor)) => { $rt("enqueue")!((actor, "resume", s, data, Nil, p), *ret) }»
  (("ok", v, _), ("answer")) => { $rt("show")!(v) | ret!(Nil) }
  (("bad", e, _), ("answer")) => { $rt("report")!(e) | ret!(Nil) }
  «called|(_, ("reply", back)) => { $rt("reply")!(s, back) | ret!(Nil) }»
}`,
  },
  fireAll: {
    params: ['@rs', '@s', 'ret'],
    body: 'match rs { [x ...rest] => { new r in { $rt("fire")!(s, x, *r) | for (_ <- r) { $rt("fireAll")!(rest, s, *ret) } } } _ => { ret!(Nil) } }',
  },
  resolve: {
    params: ['@p', '@s', 'ret'],
    body: `for (@old <- $prim(p)) { match old {
  ("wait", rs) => { $prim(p)!(s) | $rt("fireAll")!(rs, s, *ret) }
  _ => { $prim(p)!(old) | ret!(Nil) }
} }`,
  },
  // Resolve promise p with value v of \`actor\`, which may be a promise itself.
  settle: {
    params: ['@p', '@v', '@actor', 'ret'],
    body: `match (p, v) {
  (Nil, _) => { ret!(Nil) }
  (_, ("Promise", q)) => { new r in { $rt("root")!(q, *r) | for (@(t, s) <- r) {
    if (t == p) { new e in { $new("Exception", "text:")!(Nil, Nil, "Cyclic resolution", (0, Nil), *e) | for (@exc <- e) { $rt("resolve")!(p, ("bad", exc, actor), *ret) } } }
    else { match s {
      ("wait", rs) => { for (@("wait", mine) <- $prim(p)) { for (_ <- $prim(t)) { $prim(p)!(("fwd", t)) | $prim(t)!(("wait", rs ++ mine)) | ret!(Nil) } } }
      _ => { $rt("resolve")!(p, s, *ret) }
    } }
  } } }
  _ => { $rt("resolve")!(p, ("ok", v, actor), *ret) }
}`,
  },
  // What a value of actor \`from\` looks like in actor \`to\`: data as it is, an object as a far reference.
  // Exceptions of broken promises go as they are, as in Primordial Soup.
  move: {
    params: ['@v', '@from', '@to', 'ret'],
    body: `if (from == to) { ret!(v) } else { match v {
  ("Float", _) => { ret!(v) }
  ("Fraction", _) => { ret!(v) }
  ("Class", _) => { ret!(v) }
  ("PromiseFactories", _) => { ret!(v) }
  ("Promise", p) => { new r in { $rt("root")!(p, *r) | for (@(_, s) <- r) { match s {
    ("ok", w, home) => { if (home == to) { ret!(w) } else { ret!(v) } }
    _ => { ret!(v) }
  } } } }
  (_, _) => { new p in { $prim(*p)!(("ok", v, from)) | ret!(("Promise", *p)) } }
  _ => { ret!(v) }
} }`,
  },
  moveAll: {
    params: ['@xs', '@from', '@to', '@acc', 'ret'],
    body: 'match xs { [x ...rest] => { new r in { $rt("move")!(x, from, to, *r) | for (@y <- r) { $rt("moveAll")!(rest, from, to, acc ++ [y], *ret) } } } _ => { ret!(acc) } }',
  },
  // Give a promise to the caller of the method, and go on with the method when promise x is resolved.
  await: {
    params: ['@x', '@hctx', '@ctx', 'ret'],
    body: `match hctx { (_, f) => { for (_, @cell, @outer <<- @(*st, ".f", f)) { for (@back <- @cell) { for (@actor <<- @(*st, ".actor")) { new p, d in {
  $prim(*p)!(("wait", [])) |
  match ("await", (*ret, ctx, f, cell), *p, actor) { reactor => {
    match x { ("Promise", q) => { $rt("react")!(q, reactor, *d) } _ => { $rt("fire")!(("ok", x, actor), reactor, *d) } }
  } } |
  for (_ <- d) { @back!(("Promise", *p)) }
} } } } } }`,
  },
  // A message that is sent to a promise with an ordinary send.
  promiseSend: {
    params: ['@self', '@m', '@ctx', 'ret'],
    body: `match (self, m) { ((_, p), (_, o)) => { for (@[sel, (_, a) ..._] <<- $slots(o, "Message")) { for (@args <<- $prim(a)) { new r in {
  $rt("root")!(p, *r) | for (@(_, s) <- r) { for (@actor <<- @(*st, ".actor")) { match s {
    ("ok", v, home) => { new m in { $rt("move")!(v, home, actor, *m) | for (@w <- m) { match w {
      ("Promise", _) => { $rt("notNow")!(sel, args, "an eventual", ctx, *ret) }
      _ => { $rt("performAny")!(w, sel, args, ctx, *ret) }
    } } } }
    ("bad", _, _) => { $rt("notNow")!(sel, args, "a broken", ctx, *ret) }
    _ => { $rt("notNow")!(sel, args, "an eventual", ctx, *ret) }
  } } }
} } } } }`,
  },
  notNow: {
    params: ['@sel', '@args', '@what', '@ctx', 'ret'],
    body: 'if (args == [] and sel.slice(0, 8) == "isKindOf") { ret!(false) } else { $rt("raiseNew")!("Cannot immediate-send to " ++ what ++ " ref: " ++ sel, ctx, *ret) }',
  },
  performAny: { params: ['@self', '@sel', '@args', '@ctx', 'ret'], body: '$rt("perform")!(self, sel, args, ctx, *ret)' },

  // --------------------------------------------- the answer of the program

  answer: { params: ['@v'], body: '$rt("show")!(v)', turns: `match v {
  ("Promise", p) => { new d in { $rt("react")!(p, ("answer"), *d) | for (_ <- d) { $rt("end")!(Nil) } } }
  _ => { $rt("show")!(v) | $rt("end")!(Nil) }
}` },
  show: { params: ['@v'], body: 'new r in { $rt("data")!(v, *r) | for (@x <- r) { deployId!(x) } }' },
  // What a value looks like outside.
  data: {
    params: ['@v', 'ret'],
    body: `match v {
  ("Array", o) => { for (@xs <<- $prim(o)) { $rt("dataAll")!(xs, [], *ret) } }
  ("List", o) => { for (@xs <<- $prim(o)) { $rt("dataAll")!(xs, [], *ret) } }
  ("ByteArray", o) => { for (@xs <<- $prim(o)) { ret!(xs) } }
  ("Set", o) => { for (_, @es, _ <<- $prim(o)) { new r in { $rt("keysOf")!(es.toList(), [], *r) | for (@xs <- r) { $rt("dataAll")!(xs, [], *ret) } } } }
  ("Map", o) => { for (_, @es, _ <<- $prim(o)) { $rt("dataMap")!(es.toList(), {}, *ret) } }
  (_, _) => { $send("printString")!(v, false, (0, Nil), *ret) }
  _ => { ret!(v) }
}`,
  },
  dataAll: {
    params: ['@xs', '@acc', 'ret'],
    body: 'match xs { [x ...rest] => { new r in { $rt("data")!(x, *r) | for (@y <- r) { $rt("dataAll")!(rest, acc ++ [y], *ret) } } } _ => { ret!(acc) } }',
  },
  dataMap: {
    params: ['@ps', '@acc', 'ret'],
    body: 'match ps { [(_, (k, v)) ...rest] => { new r in { $rt("data")!(k, *r) | for (@a <- r) { $rt("data")!(v, *r) | for (@b <- r) { $rt("dataMap")!(rest, acc.set(a, b), *ret) } } } } _ => { ret!(acc) } }',
  },

  // --------------------------------------------------------- code outside

  // Hand a value to code outside: data as data, any other object as a name that answers messages.
  export: {
    params: ['@v', 'ret'],
    body: `match v {
  ("Array", o) => { for (@xs <<- $prim(o)) { $rt("exportAll")!(xs, [], *ret) } }
  ("List", o) => { for (@xs <<- $prim(o)) { $rt("exportAll")!(xs, [], *ret) } }
  ("Map", o) => { for (_, @es, _ <<- $prim(o)) { $rt("exportMap")!(es.toList(), {}, *ret) } }
  ("Float", _) => { $rt("data")!(v, *ret) }
  ("Fraction", _) => { $rt("data")!(v, *ret) }
  ("Closure", _) => { new f in { ret!(*f) | contract f(@a ...args) = { $rt("called")!(v, "", [a] ++ args) } } }
  (_, _) => { new p in { ret!(*p) | contract p(@sel ...args) = { $rt("called")!(v, sel, args) } } }
  _ => { ret!(v) }
}`,
  },
  exportAll: {
    params: ['@xs', '@acc', 'ret'],
    body: 'match xs { [x ...rest] => { new r in { $rt("export")!(x, *r) | for (@y <- r) { $rt("exportAll")!(rest, acc ++ [y], *ret) } } } _ => { ret!(acc) } }',
  },
  exportMap: {
    params: ['@ps', '@acc', 'ret'],
    body: 'match ps { [(_, (k, v)) ...rest] => { new r in { $rt("export")!(k, *r) | for (@a <- r) { $rt("export")!(v, *r) | for (@b <- r) { $rt("exportMap")!(rest, acc.set(a, b), *ret) } } } } _ => { ret!(acc) } }',
  },
  // A message from outside to \`self\`: a turn of the main actor. The last argument is the return channel.
  called: {
    params: ['@self', '@sel', '@args'],
    body: `new t, r, p, d in { $rt("exports")!(*t) | match args.slice(args.length() - 1, args.length()) { [back] => {
  $rt("importAll")!(args.slice(0, args.length() - 1), [], *r) | $prim(*p)!(("wait", [("reply", back)])) |
  for (@table <- t; @xs <- r) { match self {
    ("Closure", _) => { $rt("enqueue")!(("main", "timer", self, xs, Nil, *p), *d) }
    _ => { match table.get(sel ++ "/" ++ xs.length().toString()) {
      Nil => { @back!({"js2rho:throw": "no public method " ++ sel ++ " with " ++ xs.length().toString() ++ " arguments"}) }
      s => { $rt("enqueue")!(("main", "send", self, s, xs, *p), *d) }
    } }
  } }
} } }`,
  },
  reply: {
    params: ['@s', '@back'],
    body: `new r in { match s {
  ("ok", v, _) => { $rt("export")!(v, *r) | for (@x <- r) { @back!(x) } }
  (_, e, _) => { $send("printString")!(e, false, (0, Nil), *r) | for (@x <- r) { @back!({"js2rho:throw": x}) } }
} }`,
  },
  import: {
    params: ['@v', 'ret'],
    body: `match v {
  [..._] => { new r, a in { $rt("importAll")!(v, [], *r) | for (@xs <- r) { $prim(*a)!(xs) | ret!(("Array", *a)) } } }
  {..._} => { new d in { $prim(*d)!({}, {}, 1) | $rt("importMap")!(v.toList(), *d, *ret) } }
  _ => { ret!(v) }
}`,
  },
  importAll: {
    params: ['@xs', '@acc', 'ret'],
    body: 'match xs { [x ...rest] => { new r in { $rt("import")!(x, *r) | for (@y <- r) { $rt("importAll")!(rest, acc ++ [y], *ret) } } } _ => { ret!(acc) } }',
  },
  importMap: {
    params: ['@ps', '@o', 'ret'],
    body: `match ps { [(k, v) ...rest] => { new r, q in { $rt("import")!(k, *r) | for (@a <- r) { $rt("import")!(v, *r) | for (@b <- r) {
  $rt("hashedPut")!(o, a, b, (0, Nil), *q) | for (_ <- q) { $rt("importMap")!(rest, o, *ret) }
} } } } _ => { ret!(("Map", o)) } }`,
  },
};
