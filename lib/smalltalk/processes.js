// @ts-check
// Smalltalk processes: the part of the runtime that only programs with processes, or with names
// from outside, hold. docs/smalltalk.md describes it for users.
//
// One process runs at a time, as in Pharo, and as in the turns of lib/vat.js. It gives up its turn
// when it waits, yields, ends, or makes a process with a higher priority ready. So the code between
// two of those points needs no lock.
//
// - `@(*st, "active")` holds the running process.
// - `@(*st, "sched")` holds (ready processes by priority, timers by due time, the clock in
//   milliseconds, unfinished foreground processes, calls to outside not yet answered). Only the
//   running process touches it, or `dispatch` when none runs.
// - `@(*st, "inbox")` gets what happens outside: a call to an exported object, an answer to a call.
//   `dispatch` takes from it when no process is ready. It is the only receiver there, because rholo
//   can lose one of several receivers on a channel (rholo#765, see lib/vat.js).
//
// The clock is not real: a block has no time inside. When every process waits, the clock moves to
// the next timer. It stands still when no foreground process (the main program, or a call from
// outside) is left, so background services end, and while a call to outside is not yet answered.
//
// A stopped process keeps in `resumer` the channel that its next step listens on.

/** Messages with more arguments than this are sent outside without the `sendOut` helper. */
export const MAX_OUTSIDE = 4;

/** The first instance variables of Process, in the order of kernel/Process.st. */
const FIELDS = ['state', 'prio', 'k', 'v', 'pctx', 'list', 'woke', 'fore', 'joiners', 'handlers'];

/** Read fields of the process with payload `o`. @param {string} o @param {string[]} names @param {string} then */
const read = (o, names, then) => {
  const last = Math.max(...names.map((n) => FIELDS.indexOf(n)));
  const pat = FIELDS.slice(0, last + 1).map((f) => (names.includes(f) ? f : '_'));
  return `for (@[${pat.join(', ')} ..._], _ <<- $state(${o})) { ${then} }`;
};

/** Change fields of the process with payload `o`. @param {string} o @param {Record<string, string>} to @param {string} then */
const change = (o, to, then) =>
  `for (@[${FIELDS.map((f) => `${f}0`).join(', ')} ...more], @elems <- $state(${o})) {
  $state(${o})!([${FIELDS.map((f) => to[f] || `${f}0`).join(', ')}] ++ more, elems) | ${then}
}`;

const SCHED = '@(*st, "sched")';
const ACTIVE = '@(*st, "active")';
const INBOX = '@(*st, "inbox")';
const END = '*$rt("end")';

/** @type {Record<string, { params: string[], body: string }>} */
export const processes = {
  // Start the main program as a process.
  boot: {
    params: ['ret'],
    body: `new r in { $new("Process")!(Nil, *r) | for (@p <- r) { match p { (_, o) => {
  ${change('o', { state: '"running"', prio: '40', pctx: '(0, Nil)', fore: '"main"', joiners: '[]', handlers: '[]' },
    `${SCHED}!(({}, {}, 0, 1, 0)) | ${ACTIVE}!(p) | ret!(Nil)`)}
} } } }`,
  },
  // The list xs without x.
  without: {
    params: ['@xs', '@x', '@acc', 'ret'],
    body: `match xs {
  [y ...ys] => { if (x == y) { ret!(acc ++ ys) } else { $rt("without")!(ys, x, acc ++ [y], *ret) } }
  _ => { ret!(acc) }
}`,
  },
  // Put process p at the end of the queue of its priority.
  enqueue: {
    params: ['@p', 'ret'],
    body: `match p { (_, o) => { ${read('o', ['prio'], `for (@(q, t, now, fg, calls) <- ${SCHED}) {
  ${SCHED}!((q.set(prio, q.getOrElse(prio, []) ++ [p]), t, now, fg, calls)) | ret!(Nil)
}`)} } }`,
  },
  dequeue: {
    params: ['@p', 'ret'],
    body: `match p { (_, o) => { ${read('o', ['prio'], `for (@(q, t, now, fg, calls) <- ${SCHED}) { new r in {
  $rt("without")!(q.getOrElse(prio, []), p, [], *r) |
  for (@ps <- r) {
    match ps { [] => { ${SCHED}!((q.delete(prio), t, now, fg, calls)) } _ => { ${SCHED}!((q.set(prio, ps), t, now, fg, calls)) } } |
    ret!(Nil)
  }
} }`)} } }`,
  },
  // Process p can run. v is [] or [what it goes on with]; woke is the semaphore whose signal it got.
  ready: {
    params: ['@p', '@v', '@woke', 'ret'],
    body: `match p { (_, o) => { for (@[_, prio, k, v0, c, _, _ ...more], @elems <- $state(o)) { match v ++ [v0] { [v1 ..._] => {
  $state(o)!(["ready", prio, k, v1, c, Nil, woke] ++ more, elems) | $rt("enqueue")!(p, *ret)
} } } } }`,
  },
  // Nobody runs: give the turn to the first process of the highest priority.
  dispatch: {
    params: [],
    body: `for (@(q, t, now, fg, calls) <- ${SCHED}) {
  match q.toList() {
    [] => {
      match (t.toList(), fg > 0 and calls == 0) {
        ([(due, entries) ..._], true) => {
          ${SCHED}!((q, t.delete(due), now, fg, calls)) |
          new r in { $rt("fire")!(entries, due, *r) | for (_ <- r) { $rt("dispatch")!() } }
        }
        (_, quiet) => {
          ${SCHED}!((q, t, now, fg, calls)) |
          if (quiet) { $rt("stuck")!() } |
          for (@event <- ${INBOX}) { new r in { $rt("happen")!(event, *r) | for (_ <- r) { $rt("dispatch")!() } } }
        }
      }
    }
    queues => { match queues.nth(queues.length() - 1) { (prio, [p ...others]) => {
      match others { [] => { ${SCHED}!((q.delete(prio), t, now, fg, calls)) } _ => { ${SCHED}!((q.set(prio, others), t, now, fg, calls)) } } |
      for (_ <- ${ACTIVE}) { match p { (_, o) => { ${change('o', { state: '"running"', k: 'Nil', v: 'Nil', list: 'Nil', woke: 'Nil' },
    `${ACTIVE}!(p) | match k0 { Nil => { $rt("begin")!(o) } _ => { @k0!(v0) } }`)} } } }
    } } }
  }
}`,
  },
  // Every process waits, and nothing can wake one.
  stuck: {
    params: [],
    body: `@(*st, "stderr")!(["deadlock", "every process is waiting"]) | @(*st, "deployId")!({"js2rho:throw": "deadlock: every process is waiting"})`,
  },
  // In a program that knows names from outside, a message may still come.
  stuckOutside: { params: [], body: 'Nil' },
  begin: {
    params: ['@o'],
    body: `for (@[${FIELDS.map(() => '_').join(', ')}, block, args ..._], _ <<- $state(o)) { $rt("valueWith")!(block, args, (0, Nil), ${END}) }`,
  },
  // The running process has ended.
  end: {
    params: ['_'],
    body: `for (@p <<- ${ACTIVE}) { match p { (_, o) => { ${change('o', { state: '"terminated"', k: 'Nil', v: 'Nil', pctx: 'Nil', fore: 'Nil', joiners: '[]' },
    `for (@(q, t, now, fg, calls) <- ${SCHED}) {
    match fore0 { Nil => { ${SCHED}!((q, t, now, fg, calls)) } _ => { ${SCHED}!((q, t, now, fg - 1, calls)) } } |
    new r in { $rt("join")!(joiners0, p, *r) | for (_ <- r) { $rt("dispatch")!() } }
  }`)} } } }`,
  },
  join: {
    params: ['@waiting', '@p', 'ret'],
    body: `match waiting {
  [(w, k) ...rest] => { new r in { $rt("arrive")!(w, k, p, *r) | for (_ <- r) { $rt("join")!(rest, p, *ret) } } }
  _ => { ret!(Nil) }
}`,
  },
  // What process p waited for on channel k has come. If p was terminated since, k is no longer its own.
  arrive: {
    params: ['@p', '@key', '@x', 'ret'],
    body: `match p { (_, o) => { ${read('o', ['state', 'k'], `match (k == key, state) {
  (true, "waiting") => { $rt("ready")!(p, [x], Nil, *ret) }
  (true, "suspended") => { ${change('o', { v: 'x', woke: 'Nil' }, 'ret!(Nil)')} }
  _ => { ret!(Nil) }
}`)} } }`,
  },
  // Stop the running process for a while: it goes on when v is sent on k.
  park: {
    params: ['@state', '@k', '@v', '@list', '@ctx', 'ret'],
    body: `for (@p <<- ${ACTIVE}) { match p { (_, o) => { ${change('o', { state: 'state', k: 'k', v: 'v', pctx: 'ctx', list: 'list', woke: 'Nil' }, 'ret!(p)')} } } }`,
  },
  block: {
    params: ['@state', '@k', '@v', '@list', '@ctx'],
    body: `new r in { $rt("park")!(state, k, v, list, ctx, *r) | for (_ <- r) { $rt("dispatch")!() } }`,
  },
  // Let the others that are ready go first.
  giveWay: {
    params: ['@v', '@ctx', 'ret'],
    body: `new r, s in { $rt("park")!("ready", *ret, v, Nil, ctx, *r) | for (@p <- r) { $rt("enqueue")!(p, *s) | for (_ <- s) { $rt("dispatch")!() } } }`,
  },
  // Go on with v, but after any ready process of a higher priority.
  preempt: {
    params: ['@v', '@ctx', 'ret'],
    body: `for (@(q, _, _, _, _) <<- ${SCHED}) { match q.toList() {
  [] => { ret!(v) }
  queues => { match queues.nth(queues.length() - 1) { (top, _) => {
    for (@(_, o) <<- ${ACTIVE}) { ${read('o', ['prio'], 'if (top > prio) { $rt("giveWay")!(v, ctx, *ret) } else { ret!(v) }')} }
  } } }
} }`,
  },
  // Go after the ready processes of the same priority too. When there are none, a millisecond
  // passes, so that a loop that yields until something happens comes to an end.
  yield: {
    params: ['@v', '@ctx', 'ret'],
    body: `for (@(q, _, _, _, _) <<- ${SCHED}) { match q.toList() {
  [] => { $rt("pass")!(*ret, v, ctx) }
  queues => { match queues.nth(queues.length() - 1) { (top, _) => {
    for (@(_, o) <<- ${ACTIVE}) { ${read('o', ['prio'], 'if (top >= prio) { $rt("giveWay")!(v, ctx, *ret) } else { $rt("pass")!(*ret, v, ctx) }')} }
  } } }
} }`,
  },
  pass: {
    params: ['@k', '@v', '@ctx'],
    body: `for (@(q, t, now, fg, calls) <- ${SCHED}) { match t.toList() {
  [(due, entries) ..._] => { if (due <= now + 1) {
    ${SCHED}!((q, t.delete(due), now + 1, fg, calls)) |
    new r in { $rt("fire")!(entries, due, *r) | for (_ <- r) { $rt("giveWay")!(v, ctx, k) } }
  } else { ${SCHED}!((q, t, now + 1, fg, calls)) | @k!(v) } }
  _ => { ${SCHED}!((q, t, now + 1, fg, calls)) | @k!(v) }
} }`,
  },

  // ---- semaphores: the first instance variable counts signals, the indexed part lists who waits

  semWait: {
    params: ['@sem', '@v', '@ctx', 'ret'],
    body: `match sem { (_, o) => { for (@[n ...iv], @ps <- $state(o)) {
  if (n > 0) { $state(o)!([n - 1] ++ iv, ps) | ret!(v) }
  else { for (@p <<- ${ACTIVE}) { $state(o)!([n] ++ iv, ps ++ [p]) | $rt("block")!("waiting", *ret, v, sem, ctx) } }
} } }`,
  },
  // Signal without giving up the turn.
  semSignal: {
    params: ['@sem', 'ret'],
    body: `match sem { (_, o) => { for (@[n ...iv], @ps <- $state(o)) { match ps {
  [p ...rest] => { $state(o)!([n] ++ iv, rest) | $rt("ready")!(p, [], sem, *ret) }
  _ => { $state(o)!([n + 1] ++ iv, ps) | ret!(Nil) }
} } } }`,
  },
  // Take a waiting process off the semaphore's list.
  semLeave: {
    params: ['@list', '@p', 'ret'],
    body: `match list {
  (_, o) => { for (@iv, @ps <- $state(o)) { new r in { $rt("without")!(ps, p, [], *r) | for (@rest <- r) { $state(o)!(iv, rest) | ret!(Nil) } } } }
  _ => { ret!(Nil) }
}`,
  },

  // ---- the clock

  // Add a timer: `entry` is a semaphore to signal, or ("timeout", process, its channel).
  addTimer: {
    params: ['@entry', '@ms', 'ret'],
    body: `for (@(q, t, now, fg, calls) <- ${SCHED}) { match now + ms { due => { ${SCHED}!((q, t.set(due, t.getOrElse(due, []) ++ [entry]), now, fg, calls)) | ret!(due) } } }`,
  },
  removeTimer: {
    params: ['@entry', '@due', 'ret'],
    body: `for (@(q, t, now, fg, calls) <- ${SCHED}) { new r in { $rt("without")!(t.getOrElse(due, []), entry, [], *r) | for (@es <- r) {
  match es { [] => { ${SCHED}!((q, t.delete(due), now, fg, calls)) } _ => { ${SCHED}!((q, t.set(due, es), now, fg, calls)) } } | ret!(Nil)
} } }`,
  },
  setClock: {
    params: ['@due', 'ret'],
    body: `for (@(q, t, now, fg, calls) <- ${SCHED}) { if (due > now) { ${SCHED}!((q, t, due, fg, calls)) } else { ${SCHED}!((q, t, now, fg, calls)) } | ret!(Nil) }`,
  },
  // Timers that are due. One left by a wait that got its signal in time does not move the clock.
  fire: {
    params: ['@entries', '@due', 'ret'],
    body: `match entries {
  [entry ...rest] => { new next, r, s in {
    match entry {
      ("timeout", p, key) => { match p { (_, o) => { ${read('o', ['state', 'k', 'list'], `
        if (state == "waiting" and k == key) {
          $rt("setClock")!(due, *r) | for (_ <- r) { $rt("semLeave")!(list, p, *s) | for (_ <- s) { $rt("ready")!(p, [true], Nil, *next) } }
        } else { next!(Nil) }`)} } } }
      _ => { $rt("setClock")!(due, *r) | for (_ <- r) { $rt("semSignal")!(entry, *next) } }
    } |
    for (_ <- next) { $rt("fire")!(rest, due, *ret) }
  } }
  _ => { ret!(Nil) }
}`,
  },

  // ---- suspend, resume, terminate

  // Take a stopped process p out of whatever queue it is in.
  detach: {
    params: ['@p', 'ret'],
    body: `match p { (_, o) => { ${read('o', ['state', 'list'], `match state {
  "ready" => { $rt("dequeue")!(p, *ret) }
  "waiting" => { $rt("semLeave")!(list, p, *ret) }
  _ => { ret!(Nil) }
}`)} } }`,
  },
  // Suspend another process. One that waited on a semaphore waits there again when it is resumed.
  suspendOther: {
    params: ['@p', 'ret'],
    body: `match p { (_, o) => { new r in { ${read('o', ['state', 'list'], `$rt("detach")!(p, *r) | for (_ <- r) { match (state, list) {
  ("ready", _) => { ${change('o', { state: '"suspended"' }, 'ret!(Nil)')} }
  ("waiting", (_, _)) => { ${change('o', { state: '"suspended"', list: 'Nil', woke: '["again", list]' }, 'ret!(list)')} }
  ("waiting", _) => { ${change('o', { state: '"suspended"', list: 'Nil', woke: '["outside"]' }, 'ret!(Nil)')} }
  _ => { ret!(Nil) }
} }`)} } } }`,
  },
  resume: {
    params: ['@p', 'ret'],
    body: `match p { (_, o) => { ${read('o', ['state', 'woke'], `match (state, woke) {
  ("suspended", ["again", sem]) => { match sem { (_, s) => { for (@[n ...iv], @ps <- $state(s)) {
    if (n > 0) { $state(s)!([n - 1] ++ iv, ps) | $rt("ready")!(p, [], sem, *ret) }
    else { $state(s)!([n] ++ iv, ps ++ [p]) | ${change('o', { state: '"waiting"', list: 'sem', woke: 'Nil' }, 'ret!(Nil)')} }
  } } } }
  ("suspended", ["outside"]) => { ${change('o', { state: '"waiting"', list: '"outside"', woke: 'Nil' }, 'ret!(Nil)')} }
  ("suspended", _) => { $rt("ready")!(p, [], woke, *ret) }
  _ => { ret!(Nil) }
}`)} } }`,
  },
  // Terminate another process, and wait until its ensure: blocks have run, in that process. If it
  // stopped inside an ensure: block, it goes on to the end of the outermost such block first.
  terminateOther: {
    params: ['@p', '@ctx', 'ret'],
    body: `match p { (_, o) => { new d, g, f, e in { ${read('o', ['state', 'pctx', 'woke'], `match (state, pctx) {
  ("terminated", _) => { ret!(p) }
  (_, Nil) => { $rt("detach")!(p, *d) | for (_ <- d) { ${change('o', { state: '"terminated"', list: 'Nil' }, 'ret!(p)')} } }
  _ => {
    $rt("detach")!(p, *d) |
    for (_ <- d) {
      match woke { (_, _) => { $rt("semSignal")!(woke, *g) } _ => { g!(Nil) } } |
      for (_ <- g) { $rt("finishing")!(pctx, Nil, *f) | for (@inEnsure <- f) {
        for (@self <<- ${ACTIVE}) { match self { (_, me) => { for (@[_, mine ..._], _ <<- $state(me)) { new u in {
          ${change('o', { prio: 'mine', joiners: 'joiners0 ++ [(self, *ret)]', woke: 'Nil' }, `
          match inEnsure {
            true => { e!(Nil) }
            _ => { ${change('o', { k: '*u' }, `e!(Nil) | for (_ <- u) { new r in { $rt("unwind")!(pctx, (0, Nil), *r) | for (_ <- r) { $rt("end")!(Nil) } } }`)} }
          } |
          for (_ <- e) { new q in { $rt("ready")!(p, [], Nil, *q) | for (_ <- q) { $rt("block")!("waiting", *ret, p, Nil, ctx) } } }`)}
        } } } } }
      } }
    }
  }
}`)} } } }`,
  },
  // Mark the outermost ensure: block that is running in context `ctx`, so that the process ends after it.
  finishing: {
    params: ['@ctx', '@found', 'ret'],
    body: `match ctx {
  (0, _) => { match found { Nil => { ret!(false) } _ => { for (@_, @data, @outer <- @(*st, "f", found)) { @(*st, "f", found)!("finishing", data, outer) | ret!(true) } } } }
  (_, f) => { for (@kind, _, @outer <<- @(*st, "f", f)) { match kind { "completing" => { $rt("finishing")!(outer, f, *ret) } "finishing" => { ret!(true) } _ => { $rt("finishing")!(outer, found, *ret) } } } }
}`,
  },
  // The running process ends here.
  terminateSelf: {
    params: ['@ctx'],
    body: `new r in { $rt("unwind")!(ctx, (0, Nil), *r) | for (_ <- r) { $rt("end")!(Nil) } }`,
  },

  // ---- the outside

  // Wait for a message on channel r, which others may send. `ack` hears when it is safe to ask for
  // it. `holds` is 1 for a call, which stops the clock until its answer comes.
  outside: {
    params: ['@holds', '@ctx', '@r', 'ret', 'ack'],
    body: `new s in { $rt("park")!("waiting", *ret, Nil, "outside", ctx, *s) | for (@p <- s) { for (@(q, t, now, fg, calls) <- ${SCHED}) {
  ${SCHED}!((q, t, now, fg, calls + holds)) | ack!(Nil) | $rt("dispatch")!() |
  for (@v <- @r) { new x in { $rt("import")!(v, *x) | for (@y <- x) { ${INBOX}!(["answer", p, *ret, y, holds]) } } }
} } }`,
  },
  // Send a message to something outside: `pre` and the exported `xs` are what goes before the return
  // channel. Others may run until the answer comes.
  sendOut: {
    params: ['@o', '@pre', '@xs', '@ctx', 'ret'],
    body: `new a, r, ack in { $rt("exportAll")!(xs, pre, *a) | for (@m <- a) {
  $rt("outside")!(1, ctx, *r, *ret, *ack) | for (_ <- ack) { match m { ${
      Array.from({ length: MAX_OUTSIDE + 2 }, (_, n) => Array.from({ length: n }, (_, i) => `m${i}`)).map((ms) => `[${ms.join(', ')}] => { @o!(${[...ms, '*r'].join(', ')}) }`).join(' ')
    } } }
} }`,
  },
  happen: {
    params: ['@event', 'ret'],
    body: `match event {
  ["answer", p, k, x, holds] => { for (@(q, t, now, fg, calls) <- ${SCHED}) { ${SCHED}!((q, t, now, fg, calls - holds)) | $rt("arrive")!(p, k, x, *ret) } }
  ["call", k, back] => { new r in { $new("Process")!(Nil, *r) | for (@p <- r) { match p { (_, o) => {
    ${change('o', { state: '"ready"', prio: '40', k: 'k', pctx: '(0, Nil)', fore: '["call", back]', joiners: '[]', handlers: '[]' },
    `for (@(q, t, now, fg, calls) <- ${SCHED}) { ${SCHED}!((q, t, now, fg + 1, calls)) | $rt("enqueue")!(p, *ret) }`)}
  } } } } }
}`,
  },
};

/** What replaces entries of runtime.js in a program with processes. @type {Record<string, { params: string[], body: string }>} */
export const withProcesses = {
  // Run an ensure: block. Its frame says so, for terminateOther.
  runEnsure: {
    params: ['@blk', '@ctx', 'ret'],
    body: `new f, r in { @(*st, "f", *f)!("completing", Nil, ctx) | match ctx { (d, _) => { $send("value")!(blk, (d + 1, *f), *r) } } |
  for (_ <- r) { for (@kind, _, _ <<- @(*st, "f", *f)) { match kind { "finishing" => { $rt("terminateSelf")!(ctx) } _ => { ret!(Nil) } } } } }`,
  },
  unwind: {
    params: ['@from', '@to', 'ret'],
    body: `match (from, to) { ((d, f), (e, _)) => { if (d <= e) { ret!(Nil) } else {
  for (@kind, @data, @outer <<- @(*st, "f", f)) { match kind {
    "on" => { $rt("unwind")!(outer, to, *ret) }
    "handling" => { $rt("unwind")!(outer, to, *ret) }
    "completing" => { $rt("unwind")!(outer, to, *ret) }
    "finishing" => { $rt("terminateSelf")!(outer) }
    _ => { new r in { $rt("runEnsure")!(data, outer, *r) | for (_ <- r) { $rt("unwind")!(outer, to, *ret) } } }
  } }
} } }`,
  },
  // Below its own handlers a process has those that Process>>on:do: gave it. Searching those, the
  // context is (0, the handlers left).
  findHandler: {
    params: ['@exc', '@search', 'ret'],
    body: `match search {
  (0, Nil) => { for (@(_, o) <<- ${ACTIVE}) { ${read('o', ['handlers'], '$rt("findHandler")!(exc, (0, handlers), *ret)')} } }
  (0, [(cls, handler) ...rest]) => { new r in {
    $send("handles:")!(cls, exc, (0, Nil), *r) |
    for (@yes <- r) { match yes { true => { ret!(((cls, handler, Nil, ${END}), (0, rest))) } _ => { $rt("findHandler")!(exc, (0, rest), *ret) } } }
  } }
  (0, _) => { ret!(Nil) }
  (_, f) => { for (@kind, @data, @outer <<- @(*st, "f", f)) { match (kind, data) {
    ("on", (cls, handler, blk, hret)) => { new r in {
      $send("handles:")!(cls, exc, outer, *r) |
      for (@yes <- r) { match yes { true => { ret!((data, outer)) } _ => { $rt("findHandler")!(exc, outer, *ret) } } }
    } }
    ("handling", past) => { $rt("findHandler")!(exc, past, *ret) }
    _ => { $rt("findHandler")!(exc, outer, *ret) }
  } } }
}`,
  },
  // End the process with the exception, and tell who waits for it: the caller from outside, whose
  // return channel is in `fore`, or else the log, and the deploy if this was the main program. The
  // others go on. So the bottom context stays (0, Nil) here, and "root" of runtime.js is not asked.
  uncaught: {
    params: ['@exc', '@ctx'],
    body: `new r in { $send("description")!(exc, (0, []), *r) | for (@text <- r) { for (@(_, o) <<- ${ACTIVE}) { ${read('o', ['fore'], `
  match fore {
    ["call", back] => { @back!({"js2rho:throw": text}) }
    _ => {
      match exc { (c, _) => { @(*st, "stderr")!(["uncaught", c, text]) } } |
      match fore { Nil => { Nil } _ => { @(*st, "deployId")!({"js2rho:throw": text}) } }
    }
  } |
  $rt("terminateSelf")!(ctx)`)} } } }`,
  },
  answer: {
    params: ['@v'],
    body: `new r in { $rt("out")!(v, *r) | for (@x <- r) { @(*st, "deployId")!(x) | $rt("end")!(Nil) } }`,
  },
  elapsed: {
    params: ['ret'],
    body: `for (@(_, _, now, _, _) <<- ${SCHED}) { ret!(now) }`,
  },
  // A message from outside waits for its turn, and is a process of its own.
  proxy: {
    params: ['@self', '@sel', '@args'],
    body: `new t, xs, go in {
  match args.slice(args.length() - 1, args.length()) { [back] => {
    $rt("importAll")!(args.slice(0, args.length() - 1), [], *xs) |
    for (@as <- xs) {
      ${INBOX}!(["call", *go, back]) |
      for (_ <- go) { new r, q in {
        match self {
          ("BlockClosure", (id, n, caps)) => { $rt("valueWith")!(self, as, (0, Nil), *r) }
          _ => { match sel {
            String => { $rt("proxyTable")!(sel, as.length(), *t) | for (@found <- t) { match found {
              Nil => { $rt("dnu")!(self, sel, as, (0, Nil), *r) }
              s => { $rt("perform")!(self, s, as, (0, Nil), *r) }
            } } }
            _ => { r!({"js2rho:throw": "a message must begin with its selector, a string"}) }
          } }
        } |
        for (@v <- r) { $rt("export")!(v, *q) | for (@x <- q) { @back!(x) | $rt("end")!(Nil) } }
      } }
    }
  } }
}`,
  },
};
