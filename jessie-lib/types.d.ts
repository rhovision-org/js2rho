/**
 * Rights amplification: a sealer makes boxes, and only the matching unsealer opens them.
 *
 * A box is write-once: its contents are fixed when it is sealed. So unsealing is a pure read,
 * and unseals of different boxes, or of one box, commute. That is what lets each box translate to
 * a channel of its own rather than to a table every caller contends for; `sealer.rho` is the
 * Rholang.
 */
export interface Sealer<C> {
  /**
   * Seal `contents` into a new box that also answers `face`'s methods. The box is frozen.
   * A box with an empty face is a plain bearer token.
   */
  seal<F extends object>(contents: C, face: F): F;
}

export interface Unsealer<C> {
  /** The contents of a box this pair sealed. Throws for anything else. */
  unseal(box: object): C;
  /** Whether `box` was sealed by this pair. */
  isSealed(box: object): boolean;
}

export interface SealerUnsealer<C> {
  sealer: Sealer<C>;
  unsealer: Unsealer<C>;
}

/**
 * What kind of passable a value is, in Endo's terms. js2rho compiles JS numbers to Rholang
 * integers, so in Rholang every integer is `'bigint'`, and `undefined` and `null` are both
 * `'null'`.
 *
 * @see https://github.com/endojs/endo/tree/master/packages/pass-style
 */
export type PassStyle =
  | 'bigint'
  | 'number'
  | 'string'
  | 'boolean'
  | 'null'
  | 'undefined'
  | 'byteArray'
  | 'copyArray'
  | 'copyRecord'
  | 'tagged'
  | 'remotable';
