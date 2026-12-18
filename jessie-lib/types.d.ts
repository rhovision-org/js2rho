/**
 * Rights amplification: a sealer makes boxes, and only the matching unsealer opens them.
 *
 * A box is write-once: its contents are fixed when it is sealed. So unsealing is a pure read,
 * and unseals of different boxes, or of one box, commute. That is what lets a box translate to
 * one channel of its own, `@(*key, *box)`, rather than to a table every caller contends for.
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
