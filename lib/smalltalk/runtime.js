// @ts-check
// The part of the Smalltalk runtime that is written directly in Rholang.
//
// Each entry is a contract `@(*st, "rt", name)`, included only when something uses it. The macros
// $send, $new, $rt and $state are the ones `<rholang: '...'>` methods use (docs/smalltalk.md).
//
// A context `ctx` is (depth, frame name). The frame is one datum on @(*st, "f", frame):
//   ("on", (exception class, handler block, protected block, return channel), outer context)
//   ("ensure", block, outer context)      also "curtailed"
//   ("handling", context to search for handlers from, outer context)

/** Characters 0 to 591, with a space where `"` is. */
/** @param {number} from @param {number} to */
const chars = (from, to) => Array.from({ length: to - from }, (_, i) => (from + i === 34 ? ' ' : String.fromCharCode(from + i))).join('');
/** Latin, Greek and Cyrillic; punctuation; currency; letter-like signs and arrows; Japanese kana. */
const RANGES = [[128, 0x530], [0x2010, 0x2028], [0x2030, 0x205f], [0x20a0, 0x20c0], [0x2100, 0x2200], [0x3000, 0x3100]];
/** Messages with more arguments than this are sent outside without the `sendOut` helper. */
export const MAX_OUTSIDE = 4;
const QUOTE = '`"`.toString()';

/** @type {Record<string, { params: string[], body: string, names?: string[] }>} */
export const runtime = {
  // Run the ensure: blocks between context `from` and its ancestor `to`.
  unwind: {
    params: ['@from', '@to', 'ret'],
    body: `match (from, to) {
  ((d, f), (e, _)) => {
    if (d <= e) { ret!(Nil) } else {
      for (@kind, @data, @outer <<- @(*st, "f", f)) {
        match kind {
          "on" => { $rt("unwind")!(outer, to, *ret) }
          "handling" => { $rt("unwind")!(outer, to, *ret) }
          _ => { new r in { $send("value")!(data, outer, *r) | for (_ <- r) { $rt("unwind")!(outer, to, *ret) } } }
        }
      }
    }
  }
}`,
  },
  // \`^ v\` inside a block whose method has the return channel \`hret\`.
  nonLocalReturn: {
    params: ['@v', '@hret', '@hlive', '@hctx', '@ctx'],
    body: `for (@alive <- @hlive) {
  @hlive!(false) |
  match alive {
    true => { new r in { $rt("unwind")!(ctx, hctx, *r) | for (_ <- r) { @hret!(v) } } }
    _ => { $send("cannotReturn:")!(Nil, v, ctx, Nil) }
  }
}`,
  },
  dnu: {
    params: ['@self', '@sel', '@args', '@ctx', 'ret'],
    body: `new a, m in {
  $state(*a)!([], args) | $state(*m)!([("Symbol", sel), ("Array", *a)], Nil) |
  $send("doesNotUnderstand:")!(self, ("Message", *m), ctx, *ret)
}`,
  },
  onDo: {
    params: ['@blk', '@cls', '@handler', '@ctx', 'ret'],
    body: `new f in { @(*st, "f", *f)!("on", (cls, handler, blk, *ret), ctx) | match ctx { (d, _) => { $send("value")!(blk, (d + 1, *f), *ret) } } }`,
  },
  // Answers (matching frame, its outer context), or Nil.
  findHandler: {
    params: ['@exc', '@search', 'ret'],
    body: `match search {
  (0, _) => { ret!(Nil) }
  (_, f) => {
    for (@kind, @data, @outer <<- @(*st, "f", f)) {
      match (kind, data) {
        ("on", (cls, handler, blk, hret)) => {
          new r in {
            $send("handles:")!(cls, exc, outer, *r) |
            for (@yes <- r) { match yes { true => { ret!((data, outer)) } _ => { $rt("findHandler")!(exc, outer, *ret) } } }
          }
        }
        ("handling", past) => { $rt("findHandler")!(exc, past, *ret) }
        _ => { $rt("findHandler")!(exc, outer, *ret) }
      }
    }
  }
}`,
  },
  // Signal \`exc\`: run the innermost matching handler found from context \`search\`.
  // The first three instance variables of an exception are signalReturn, signalContext, handler.
  raise: {
    params: ['@exc', '@search', '@ctx'],
    body: `new h in {
  $rt("findHandler")!(exc, search, *h) |
  for (@found <- h) {
    match (exc, found) {
      ((_, o), ((cls, handler, blk, hret), outer)) => {
        for (@[sret, sctx, _ ...rest], @el <- $state(o)) {
          $state(o)!([sret, sctx, found] ++ rest, el) |
          new f, r in {
            @(*st, "f", *f)!("handling", outer, ctx) |
            match ctx { (d, _) => {
              $send("cull:")!(handler, exc, (d + 1, *f), *r) |
              for (@v <- r) { $rt("excReturn")!(exc, v, (d + 1, *f)) }
            } }
          }
        }
      }
      ((_, o), _) => {
        new r in {
          $send("defaultAction")!(exc, ctx, *r) |
          for (@v <- r) { for (@[sret ..._], _ <<- $state(o)) { @sret!(v) } }
        }
      }
    }
  }
}`,
  },
  excReturn: {
    params: ['@exc', '@v', '@ctx'],
    body: `match exc { (_, o) => {
  for (@[_, _, ((_, _, _, hret), outer) ..._], _ <<- $state(o)) {
    new r in { $rt("unwind")!(ctx, outer, *r) | for (_ <- r) { @hret!(v) } }
  }
} }`,
  },
  // Who gets an error that nobody handles: the bottom context is (0, back), with the return channel
  // of the message from outside that started this, or (0, Nil) for the program itself.
  root: {
    params: ['@ctx', 'ret'],
    body: `match ctx {
  (0, back) => { ret!(back) }
  (_, f) => { for (_, _, @outer <<- @(*st, "f", f)) { $rt("root")!(outer, *ret) } }
}`,
  },
  // Nothing handled the exception: tell whoever is waiting, or report it, and stop.
  uncaught: {
    params: ['@exc', '@ctx'],
    body: `new r, s in {
  $send("description")!(exc, (0, Nil), *r) |
  for (@text <- r) {
    match exc { (c, _) => {
      $rt("root")!(ctx, *s) |
      for (@back <- s) {
        match back {
          Nil => { @(*st, "stderr")!(["uncaught", c, text]) | @(*st, "deployId")!({"js2rho:throw": text}) }
          _ => { @back!({"js2rho:throw": text}) }
        }
      }
    } }
  }
}`,
  },
  // Call blk with each element of a Rholang list, then answer \`self\`.
  each: {
    params: ['@xs', '@blk', '@self', '@ctx', 'ret'],
    body: `match xs {
  [x ...rest] => { new r in { $send("value:")!(blk, x, ctx, *r) | for (_ <- r) { $rt("each")!(rest, blk, self, ctx, *ret) } } }
  _ => { ret!(self) }
}`,
  },
  // A Rholang list of the results of calling blk with each element.
  collect: {
    params: ['@xs', '@blk', '@acc', '@ctx', 'ret'],
    body: `match xs {
  [x ...rest] => { new r in { $send("value:")!(blk, x, ctx, *r) | for (@y <- r) { $rt("collect")!(rest, blk, acc ++ [y], ctx, *ret) } } }
  _ => { ret!(acc) }
}`,
  },
  select: {
    params: ['@xs', '@blk', '@want', '@acc', '@ctx', 'ret'],
    body: `match xs {
  [x ...rest] => { new r in { $send("value:")!(blk, x, ctx, *r) | for (@y <- r) {
    if (y == want) { $rt("select")!(rest, blk, want, acc ++ [x], ctx, *ret) } else { $rt("select")!(rest, blk, want, acc, ctx, *ret) }
  } } }
  _ => { ret!(acc) }
}`,
  },
  // A list of n copies of x.
  fill: {
    params: ['@n', '@x', 'ret'],
    body: `if (n <= 0) { ret!([]) } else { if (n < 9) { ret!([x, x, x, x, x, x, x, x].slice(0, n)) } else {
  new r in { $rt("fill")!(n / 2, x, *r) | for (@h <- r) { if (n % 2 == 0) { ret!(h ++ h) } else { ret!(h ++ h ++ [x]) } } }
} }`,
  },
  // The key a hashed collection files \`k\` under. Numbers, strings, symbols and characters are
  // their own keys; anything else goes by its \`hash\`, and by identity in identity collections.
  hashKey: {
    params: ['@k', '@identity', '@ctx', 'ret'],
    body: `match k {
  ("Symbol", s) => { if (identity == Nil) { ret!((true, s)) } else { ret!((true, k)) } }
  ("Character", _) => { ret!((true, k)) }
  (_, _) => {
    if (identity == Nil) { new r in { $send("hash")!(k, ctx, *r) | for (@h <- r) { ret!((false, ("hash", h))) } } }
    else { ret!((true, k)) }
  }
  _ => { ret!((true, k)) }
}`,
  },
  // Split a bucket of (key, value) pairs at \`k\`: ((found, value), other pairs).
  inBucket: {
    params: ['@bucket', '@k', '@others', '@ctx', 'ret'],
    body: `match bucket {
  [(x, v) ...rest] => { new r in { $send("=")!(x, k, ctx, *r) | for (@same <- r) {
    if (same == true) { ret!(((true, x, v), others ++ rest)) } else { $rt("inBucket")!(rest, k, others ++ [(x, v)], ctx, *ret) }
  } } }
  _ => { ret!(((false, Nil, Nil), others)) }
}`,
  },
  // Look \`k\` up in hashed collection \`self\`: (found, key, value).
  hashedGet: {
    params: ['@self', '@k', '@ctx', 'ret'],
    body: `match self { (_, o) => { for (@[identity ..._], @el <<- $state(o)) { new r in {
  $rt("hashKey")!(k, identity, ctx, *r) |
  for (@(exact, hk) <- r) {
    match (exact, el.get(hk)) {
      (_, Nil) => { ret!((false, Nil, Nil)) }
      (true, [(x, v)]) => { ret!((true, x, v)) }
      (_, bucket) => { new q in { $rt("inBucket")!(bucket, k, [], ctx, *q) | for (@(hit, _) <- q) { ret!(hit) } } }
    }
  }
} } } }`,
  },
  // Store or remove: \`v\` is [] to remove \`k\`, or [value]. Answers what was there: (found, key, value).
  hashedPut: {
    params: ['@self', '@k', '@v', '@ctx', 'ret'],
    body: `match self { (_, o) => { for (@[identity ..._], _ <<- $state(o)) { new r in {
  $rt("hashKey")!(k, identity, ctx, *r) |
  for (@(exact, hk) <- r) { for (@iv, @el <- $state(o)) {
    match (exact, el.getOrElse(hk, [])) {
      (_, []) => {
        match v { [x] => { $state(o)!(iv, el.set(hk, [(k, x)])) } _ => { $state(o)!(iv, el) } } | ret!((false, Nil, Nil))
      }
      (true, [(y, w)]) => {
        match v { [x] => { $state(o)!(iv, el.set(hk, [(y, x)])) } _ => { $state(o)!(iv, el.delete(hk)) } } | ret!((true, y, w))
      }
      (_, bucket) => { $state(o)!(iv, el) | new q in { $rt("inBucket")!(bucket, k, [], ctx, *q) | for (@((found, y, w), others) <- q) {
        for (@iv2, @el2 <- $state(o)) {
          match (v, others) {
            ([x], _) => { if (found) { $state(o)!(iv2, el2.set(hk, others ++ [(y, x)])) } else { $state(o)!(iv2, el2.set(hk, others ++ [(k, x)])) } }
            (_, []) => { $state(o)!(iv2, el2.delete(hk)) }
            _ => { $state(o)!(iv2, el2.set(hk, others)) }
          } | ret!((found, y, w))
        }
      } } }
    }
  } }
} } } }`,
  },
  // The buckets of a hashed collection as one list of (key, value) pairs.
  pairs: {
    params: ['@buckets', '@acc', 'ret'],
    body: `match buckets {
  [(_, a), (_, b), (_, c), (_, d) ...rest] => { $rt("pairs")!(rest, acc ++ a ++ b ++ c ++ d, *ret) }
  [(_, a) ...rest] => { $rt("pairs")!(rest, acc ++ a, *ret) }
  _ => { ret!(acc) }
}`,
  },
  // Call blk with key and value of each pair.
  eachPair: {
    params: ['@ps', '@blk', '@self', '@ctx', 'ret'],
    body: `match ps {
  [(k, v) ...rest] => { new r in { $send("value:value:")!(blk, k, v, ctx, *r) | for (_ <- r) { $rt("eachPair")!(rest, blk, self, ctx, *ret) } } }
  _ => { ret!(self) }
}`,
  },
  keysOf: {
    params: ['@ps', '@acc', 'ret'],
    body: `match ps { [(a, _), (b, _), (c, _), (d, _) ...rest] => { $rt("keysOf")!(rest, acc ++ [a, b, c, d], *ret) } [(k, _) ...rest] => { $rt("keysOf")!(rest, acc ++ [k], *ret) } _ => { ret!(acc) } }`,
  },
  valuesOf: {
    params: ['@ps', '@acc', 'ret'],
    body: `match ps { [(_, a), (_, b), (_, c), (_, d) ...rest] => { $rt("valuesOf")!(rest, acc ++ [a, b, c, d], *ret) } [(_, v) ...rest] => { $rt("valuesOf")!(rest, acc ++ [v], *ret) } _ => { ret!(acc) } }`,
  },
  // Characters of a string as a Rholang list.
  chars: {
    params: ['@cs', '@acc', 'ret'],
    body: `match cs {
  [a, b, c, d, e, f, g, h ...rest] => { $rt("chars")!(rest, acc ++ [("Character", a), ("Character", b), ("Character", c), ("Character", d), ("Character", e), ("Character", f), ("Character", g), ("Character", h)], *ret) }
  [a ...rest] => { $rt("chars")!(rest, acc ++ [("Character", a)], *ret) }
  _ => { ret!(acc) }
}`,
  },
  // The string made of a list of characters, or Nil if something else is in the list.
  joinChars: {
    params: ['@cs', '@acc', 'ret'],
    body: `match cs {
  [("Character", a), ("Character", b), ("Character", c), ("Character", d) ...rest] => { $rt("joinChars")!(rest, acc ++ a ++ b ++ c ++ d, *ret) }
  [("Character", a) ...rest] => { $rt("joinChars")!(rest, acc ++ a, *ret) }
  [] => { ret!(acc) }
  _ => { ret!(Nil) }
}`,
  },
  // The plain string inside a string-like value, or Nil.
  text: {
    params: ['@x', 'ret'],
    body: `match x {
  String => { ret!(x) }
  ("Symbol", s) => { ret!(s) }
  ("Character", s) => { ret!(s) }
  (_, o) => { for (_, @el <<- $state(o)) { match el { String => { ret!(el) } _ => { ret!(Nil) } } } }
  _ => { ret!(Nil) }
}`,
  },
  // What the program's last value looks like outside.
  exportData: {
    params: ['@v', 'ret'],
    body: `match v {
  ("Symbol", s) => { ret!(s) }
  ("Character", s) => { ret!(s) }
  ("Array", o) => { for (_, @el <<- $state(o)) { $rt("exportAll")!(el, [], *ret) } }
  ("OrderedCollection", o) => { for (_, @el <<- $state(o)) { $rt("exportAll")!(el, [], *ret) } }
  ("Dictionary", o) => { for (_, @el <<- $state(o)) { new p, q in {
    $rt("pairs")!(el.toList(), [], *p) | for (@ps <- p) { $rt("exportMap")!(ps, {}, *ret) }
  } } }
  (_, _) => { $send("printString")!(v, (0, Nil), *ret) }
  _ => { ret!(v) }
}`,
  },
  // `out` is `export` in a program that exports objects, and `exportData` in others.
  exportAll: {
    params: ['@xs', '@acc', 'ret'],
    body: `match xs { [x ...rest] => { new r in { $rt("out")!(x, *r) | for (@y <- r) { $rt("exportAll")!(rest, acc ++ [y], *ret) } } } _ => { ret!(acc) } }`,
  },
  exportMap: {
    params: ['@ps', '@acc', 'ret'],
    body: `match ps { [(k, v) ...rest] => { new r, s in { $rt("out")!(k, *r) | $rt("out")!(v, *s) | for (@a <- r; @b <- s) { $rt("exportMap")!(rest, acc.set(a, b), *ret) } } } _ => { ret!(acc) } }`,
  },
  // Hand a value to code outside: data as data, any other object as a name that answers messages.
  export: {
    params: ['@v', 'ret'],
    body: `match v {
  ("Symbol", _) => { $rt("exportData")!(v, *ret) }
  ("Character", _) => { $rt("exportData")!(v, *ret) }
  ("Array", _) => { $rt("exportData")!(v, *ret) }
  ("OrderedCollection", _) => { $rt("exportData")!(v, *ret) }
  ("Dictionary", _) => { $rt("exportData")!(v, *ret) }
  ("Float", _) => { $rt("exportData")!(v, *ret) }
  ("BlockClosure", _) => { new f in { ret!(*f) | contract f(@a ...args) = { $rt("proxy")!(v, "value", [a] ++ args) } } }
  (_, _) => { new p in { ret!(*p) | contract p(@sel ...args) = { $rt("proxy")!(v, sel, args) } } }
  _ => { ret!(v) }
}`,
  },
  // A message from outside to exported object \`self\`; the last argument is the return channel.
  proxy: {
    params: ['@self', '@sel', '@args'],
    body: `new t, xs in {
  match args.slice(args.length() - 1, args.length()) { [back] => {
    $rt("importAll")!(args.slice(0, args.length() - 1), [], *xs) |
    for (@as <- xs) {
      new r, q in {
        match self {
          ("BlockClosure", (id, n, caps)) => { $rt("valueWith")!(self, as, (0, back), *r) }
          _ => { match sel {
            String => {
              $rt("proxyTable")!(sel, as.length(), *t) |
              for (@found <- t) { match found {
                Nil => { $rt("dnu")!(self, sel, as, (0, back), *r) }
                s => { $rt("perform")!(self, s, as, (0, back), *r) }
              } }
            }
            _ => { @back!({"js2rho:throw": "a message must begin with its selector, a string"}) }
          } }
        } |
        for (@v <- r) { $rt("export")!(v, *q) | for (@x <- q) { @back!(x) } }
      }
    }
  } }
}`,
  },
  // Data from outside becomes Smalltalk values. A pair is what objects are made of, so one from
  // outside must not stay as it is: it could name any class, or a block with captured values.
  import: {
    params: ['@v', 'ret'],
    body: `match v {
  (x, y) => { $rt("import")!([x, y], *ret) }
  [..._] => { new r, a in { $rt("importAll")!(v, [], *r) | for (@xs <- r) { $state(*a)!([], xs) | ret!(("Array", *a)) } } }
  {..._} => { new d in { $new("Dictionary")!({}, *d) | for (@dict <- d) { $rt("importMap")!(v.toList(), dict, *ret) } } }
  _ => { ret!(v) }
}`,
  },
  // Send a message to something outside: `pre` and the exported `xs` are what goes before the return channel.
  sendOut: {
    params: ['@o', '@pre', '@xs', 'ret'],
    body: `new a, r in { $rt("exportAll")!(xs, pre, *a) | for (@m <- a) { match m { ${
      Array.from({ length: MAX_OUTSIDE + 2 }, (_, n) => Array.from({ length: n }, (_, i) => `m${i}`)).map((ms) => `[${ms.join(', ')}] => { @o!(${[...ms, '*r'].join(', ')}) }`).join(' ')
    } } | for (@v <- r) { $rt("import")!(v, *ret) } } }`,
  },
  importAll: {
    params: ['@xs', '@acc', 'ret'],
    body: `match xs { [x ...rest] => { new r in { $rt("import")!(x, *r) | for (@y <- r) { $rt("importAll")!(rest, acc ++ [y], *ret) } } } _ => { ret!(acc) } }`,
  },
  importMap: {
    params: ['@ps', '@dict', 'ret'],
    body: `match ps { [(k, v) ...rest] => { new r, s, q in { $rt("import")!(k, *r) | $rt("import")!(v, *s) | for (@a <- r; @b <- s) {
  $rt("hashedPut")!(dict, a, [b], (0, Nil), *q) | for (_ <- q) { $rt("importMap")!(rest, dict, *ret) }
} } } _ => { ret!(dict) } }`,
  },
  // Evaluate a block with a Rholang list of arguments.
  valueWith: {
    params: ['@blk', '@args', '@ctx', 'ret'],
    body: `match (blk, args) {
  ((_, (id, 0, caps)), []) => { @(*st, "b", id)!(caps, ctx, *ret) }
  ((_, (id, 1, caps)), [a]) => { @(*st, "b", id)!(caps, a, ctx, *ret) }
  ((_, (id, 2, caps)), [a, b]) => { @(*st, "b", id)!(caps, a, b, ctx, *ret) }
  ((_, (id, 3, caps)), [a, b, c]) => { @(*st, "b", id)!(caps, a, b, c, ctx, *ret) }
  ((_, (id, 4, caps)), [a, b, c, d]) => { @(*st, "b", id)!(caps, a, b, c, d, ctx, *ret) }
  ((_, (id, 5, caps)), [a, b, c, d, e]) => { @(*st, "b", id)!(caps, a, b, c, d, e, ctx, *ret) }
  _ => { $send("numArgsError:")!(blk, args.length(), ctx, *ret) }
}`,
  },
  answer: {
    params: ['@v'],
    body: `new r in { $rt("out")!(v, *r) | for (@x <- r) { @(*st, "deployId")!(x) } }`,
  },
  // Integer results outside 64 bits are BigInt; bring small ones back so that equal numbers match.
  norm: {
    params: ['@v', 'ret'],
    body: `match v { Int => { ret!(v) } _ => { if (v <= 9223372036854775807 and v >= -9223372036854775807) { ret!(v.toInt()) } else { ret!(v) } } }`,
  },
  // Sort a Rholang list with a two-argument block, or with <= when blk is Nil. Stable.
  sort: {
    params: ['@xs', '@blk', '@ctx', 'ret'],
    body: `match xs {
  [] => { ret!(xs) }
  [_] => { ret!(xs) }
  _ => { new a, b in {
    $rt("sort")!(xs.slice(0, xs.length() / 2), blk, ctx, *a) |
    for (@l <- a) {
      $rt("sort")!(xs.slice(xs.length() / 2, xs.length()), blk, ctx, *b) |
      for (@r <- b) { $rt("merge")!(l, r, [], blk, ctx, *ret) }
    }
  } }
}`,
  },
  merge: {
    params: ['@l', '@r', '@acc', '@blk', '@ctx', 'ret'],
    body: `match (l, r) {
  ([], _) => { ret!(acc ++ r) }
  (_, []) => { ret!(acc ++ l) }
  ([x ...xs], [y ...ys]) => { new c in {
    match blk {
      Nil => { match (x, y) { (Int, Int) => { c!(x <= y) } _ => { $send("<=")!(x, y, ctx, *c) } } }
      _ => { $send("value:value:")!(blk, x, y, ctx, *c) }
    } |
    for (@first <- c) { if (first == true) { $rt("merge")!(xs, r, acc ++ [x], blk, ctx, *ret) } else { $rt("merge")!(l, ys, acc ++ [y], blk, ctx, *ret) } }
  } }
}`,
  },
  // Unicode code point of a one-character string.
  code: {
    params: ['@c', 'ret'],
    body: `match c.toUtf8Bytes() { b => {
  if (b.length() == 1) { ret!(b.nth(0)) } else { if (b.length() == 2) { ret!((b.nth(0) - 192) * 64 + b.nth(1) - 128) }
  else { if (b.length() == 3) { ret!((b.nth(0) - 224) * 4096 + (b.nth(1) - 128) * 64 + b.nth(2) - 128) }
  else { ret!((b.nth(0) - 240) * 262144 + (b.nth(1) - 128) * 4096 + (b.nth(2) - 128) * 64 + b.nth(3) - 128) } } }
} }`,
  },
  // The character with code n. Rholang cannot build a string from numbers, so this is a table.
  char: {
    params: ['@n', '@ctx', 'ret'],
    body: `if (n >= 0 and n < 128) { if (n == 34) { ret!(("Character", ${QUOTE})) } else { ret!(("Character", "${chars(0, 128)}".slice(n, n + 1))) } }
else { $rt("charMore")!(n, ctx, *ret) }`,
  },
  charMore: {
    params: ['@n', '@ctx', 'ret'],
    body: `${RANGES.map(([a, b]) => `if (n >= ${a} and n < ${b}) { ret!(("Character", "${chars(a, b)}".slice(n - ${a}, n - ${a} + 1))) } else { `).join('')}
$send("error:")!(n, "no character with this code can be made on Rholang", ctx, *ret) ${'}'.repeat(RANGES.length)}`,
  },
  // Two steps of Euclid at a time.
  gcd: {
    params: ['@a', '@b', 'ret'],
    body: `if (b == 0) { if (a < 0) { $rt("norm")!(0 - a, *ret) } else { $rt("norm")!(a, *ret) } } else { match a % b { r => {
  if (r == 0) { $rt("gcd")!(b, 0, *ret) } else { $rt("gcd")!(r, b % r, *ret) }
} } }`,
  },
  // 10 to the k as an integer.
  pow10: {
    params: ['@k', 'ret'],
    body: `if (k < 18) { ret!(("1" ++ "000000000000000000".slice(0, k)).toInt()) } else {
  new r in { $rt("pow10")!(k / 2, *r) | for (@x <- r) { match x.toBigInt() { y => { if (k % 2 == 0) { ret!(y * y) } else { ret!(y * y * 10) } } } } }
}`,
  },
  // A float from mantissa and decimal exponent: at most 17 digits, no trailing zeros.
  float: {
    params: ['@m', '@e', 'ret'],
    body: `if (m == 0 or m.toString() == "0") { ret!(("Float", (0, 0))) } else {
  match m.toString().length() { len => {
    if (len > 18) {
      new p, q in { $rt("pow10")!(len - 18, *p) | for (@d <- p) {
        if (m > 0) { $rt("norm")!((m + d / 2) / d, *q) } else { $rt("norm")!((m - d / 2) / d, *q) } |
        for (@r <- q) { $rt("float")!(r, e + len - 18, *ret) }
      } }
    } else { if (len == 18 and m > 0) { $rt("float")!((m + 5) / 10, e + 1, *ret) }
    else { if (m % 100000000 == 0) { $rt("float")!(m / 100000000, e + 8, *ret) }
    else { if (m % 1000 == 0) { $rt("float")!(m / 1000, e + 3, *ret) }
    else { if (m % 10 == 0) { $rt("float")!(m / 10, e + 1, *ret) }
    else { if (e + len > 309) { if (m > 0) { ret!(("Float", ("inf", 0))) } else { ret!(("Float", ("-inf", 0))) } }
    else { if (e + len < -323) { ret!(("Float", (0, 0))) } else { ret!(("Float", (m, e))) } } } } } } }
  } }
}`,
  },
  // Bring two floats to one exponent: (mantissa, mantissa, exponent).
  align: {
    params: ['@a', '@b', 'ret'],
    body: `match (a, b) { ((_, (m, e)), (_, (n, f))) => {
  if (e == f) { ret!((m, n, e)) } else { new p in {
    if (e > f) { $rt("pow10")!(e - f, *p) | for (@d <- p) { ret!((m * d, n, f)) } }
    else { $rt("pow10")!(f - e, *p) | for (@d <- p) { ret!((m, n * d, e)) } }
  } }
} }`,
  },
  // The string s, n times.
  repeat: {
    params: ['@s', '@n', 'ret'],
    body: `if (n <= 0) { ret!("") } else { if (n == 1) { ret!(s) } else {
  new r in { $rt("repeat")!(s, n / 2, *r) | for (@h <- r) { if (n % 2 == 0) { ret!(h ++ h) } else { ret!(h ++ h ++ s) } } }
} }`,
  },
  bytesToList: {
    params: ['@b', '@acc', 'ret'],
    body: `if (acc.length() == b.length()) { ret!(acc) } else { $rt("bytesToList")!(b, acc ++ [b.nth(acc.length())], *ret) }`,
  },
};
