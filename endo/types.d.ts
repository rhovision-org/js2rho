/**
 * Workalikes of Endo's passable keys, tagged values and CopyBags, with key comparison a
 * parameter rather than Endo's rank order.
 *
 * @see https://github.com/endojs/endo/tree/master/packages/patterns
 */

/** An element of a set or a label in a bag: a primitive, or an object compared by identity. */
export type Key = string | number | bigint | boolean | object;

/** Whether two keys are the same key. */
export type KeyEq = (a: Key, b: Key) => boolean;
/** A total order on keys: negative, zero or positive as `a` sorts before, with or after `b`. */
export type KeyCompare = (a: Key, b: Key) => number;

/** A value marked with what kind of value it is: Endo's tagged pass style. */
export interface Tagged<T extends string, P> {
  readonly [Symbol.toStringTag]: T;
  readonly payload: P;
}

/**
 * Keys, distinct by a {@link KeyCompare}, each with a positive count, in descending order of
 * key, as Endo orders a CopyBag's entries.
 */
export type CopyBag = Tagged<'copyBag', readonly (readonly [Key, bigint])[]>;

/** Endo's CopyBag functions, over keys a {@link KeyCompare} orders. */
export interface CopyBagTools {
  /** Whether two keys are the same key: they compare equal. */
  keyEq: KeyEq;
  /** Throws unless `value` is a CopyBag: tagged, positive counts, keys distinct and descending. */
  assertCopyBag(value: unknown): asserts value is CopyBag;
  /** Whether a passable `value` is a CopyBag; like `passStyleOf`, throws for a non-passable. */
  isCopyBag(value: unknown): value is CopyBag;
  /** A CopyBag of `entries`, sorted; throws if they don't make one. */
  makeCopyBag(entries: Iterable<readonly [Key, bigint]>): CopyBag;
  getCopyBagEntries(bag: CopyBag): readonly (readonly [Key, bigint])[];
}
