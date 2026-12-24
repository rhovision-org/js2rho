// @ts-check
// Turns. A compiled program is a vat, and runs as JavaScript does: one turn at a time.
//
// The turn is one message on TURN, and a request for it is a channel sent on NEXT. Whoever has the
// turn runs until it sends it back:
// - A message from outside, or an `E(x).m()` from inside, waits for a turn, makes the call, and
//   gives the turn back when the method returns.
// - A call without `E` belongs to the caller's turn. It goes to a channel that only this vat can
//   make, so nobody can get in without a turn.
// - `await` gives the turn back, and asks for a new one when the answer has come.
//
// A promise is data that holds a name, {"js2rho:promise": *p}. Once it has an outcome, p answers
// with it whoever asks.
//
// A call without `E` to anything else, such as another vat's object, throws a TypeError, as in
// JavaScript. Nobody listens for it on such a channel, so the call would keep the turn forever, and
// Rholang can't ask whether anyone listens. So the vat keeps a map of its own functions and
// objects on OURS, and a call to a value that may be something else looks there first (lib/ours.js).
//
// One process, the event loop, hands out the turns. Many processes each waiting for TURN would be
// simpler, but rholo (at the revision in tools/rhocheck) can lose a waiting receiver: when one of
// several `for`s waiting on the same channel gets a message, the others may never be woken. So
// nothing here has two receivers waiting on one channel.
// That is rhovision-org/rholo#765. rholo#767 fixes it, but only for blocks after an activation
// height that is not set yet (JOIN_CLEANUP_INTRODUCED_IN). Look at this again when it is.

import { raw } from './rho.js';

export const VAT = 'js2rho_vat';
export const TURN = 'js2rho_turn';
export const NEXT = 'js2rho_next';
/** `settle!(v, *ret)` sends v on ret, or if v is a promise, its outcome once there is one. */
export const SETTLE = 'js2rho_settle';
/** `promise!(*r, *p)` makes p a promise for what comes on r. */
export const PROMISE = 'js2rho_promise';

/** A map from this vat's functions and objects to the calls they take. Only the code that has the turn adds to it. */
export const OURS = 'js2rho_ours';

/** Where the object or function `v` listens for calls from inside the vat. @param {string} v */
export const local = (v) => `@{[*${VAT}, ${v}]}`;

/** @param {string} p a name */
export const promise = (p) => `{"js2rho:promise": *${p}}`;

export const vatRuntime = () => raw(`new loop in {
  contract loop(_) = {
    for (@go <- ${NEXT}) { for (_ <- ${TURN}) { @go!(Nil) | loop!(Nil) } }
  }
  |
  loop!(Nil)
}
|
contract ${SETTLE}(@v, ret) = {
  match v {
    {"js2rho:promise": p} => { @p!(*ret) }
    _ => { ret!(v) }
  }
}
|
contract ${PROMISE}(r, p) = {
  for (@v <- r) { contract p(ret) = { ${SETTLE}!(v, *ret) } }
}`);
