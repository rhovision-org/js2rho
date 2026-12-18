/**
 * Interfaces of ERTP: amounts and their math, and the issuer kit's objects.
 *
 * @see https://docs.agoric.com/reference/ertp-api/
 */

/** The asset kinds `makeIssuerKit` knows by name. */
export type AssetKind = 'nat' | 'set' | 'copyBag';

/** An element of a set or a label in a bag: a primitive, or an object compared by identity. */
export type Key = string | number | bigint | boolean | object;

/** Whether two keys are the same key. */
export type KeyEq = (a: Key, b: Key) => boolean;
/** A total order on keys: negative, zero or positive as `a` sorts before, with or after `b`. */
export type KeyCompare = (a: Key, b: Key) => number;

/** A value marked with what kind of value it is, as a Passable tagged value is. */
export interface Tagged<T extends string, P> {
  readonly tag: T;
  readonly payload: P;
}

export type NatValue = bigint;
/** Distinct keys, by a {@link KeyEq}, in no particular order. */
export type SetValue = readonly Key[];
/**
 * Keys, distinct by a {@link KeyCompare}, each with a positive count, in descending order of
 * key, as Agoric orders a CopyBag's entries.
 */
export type CopyBagValue = Tagged<'copyBag', readonly (readonly [Key, bigint])[]>;

/** Endo's CopyBag functions, over keys a {@link KeyCompare} orders. */
export interface CopyBagTools {
  /** Whether two keys are the same key: they compare equal. */
  keyEq: KeyEq;
  /** Throws unless `value` is a CopyBag: tagged, positive counts, keys distinct and descending. */
  assertCopyBag(value: unknown): asserts value is CopyBagValue;
  isCopyBag(value: unknown): value is CopyBagValue;
  /** A CopyBag of `entries`, sorted; throws if they don't make one. */
  makeCopyBag(entries: Iterable<readonly [Key, bigint]>): CopyBagValue;
  getCopyBagEntries(bag: CopyBagValue): readonly (readonly [Key, bigint])[];
}

/** The value type of each known asset kind. */
export interface AssetValue {
  nat: NatValue;
  set: SetValue;
  copyBag: CopyBagValue;
}

/**
 * Math over one kind of value: a cancellative, conical commutative monoid with `empty` as its
 * identity, ordered by `isGTE` (`x ≥ y` iff `x = y + d` for some `d`), with `subtract x y`
 * that `d`. Every method is pure.
 *
 * `add` throws where the sum can't be represented, such as two sets that share an element;
 * `subtract` throws unless `isGTE(x, y)`.
 *
 * @see https://github.com/Agoric/agoric-sdk/issues/557
 */
export interface AmountMath<V> {
  /** The asset kind, as `issuer.getAssetKind()` reports it. */
  readonly kind: string;
  /** `value` as a `V`, frozen; throws if it isn't one. */
  coerce(value: unknown): V;
  empty(): V;
  isEmpty(x: V): boolean;
  isGTE(x: V, y: V): boolean;
  isEqual(x: V, y: V): boolean;
  add(x: V, y: V): V;
  subtract(x: V, y: V): V;
}

/** A quantity of one brand's asset. */
export interface Amount<V> {
  readonly brand: Brand;
  readonly value: V;
}

/** An {@link AmountMath} over one brand's amounts, which refuses any other brand's. */
export interface BrandedAmountMath<V> extends AmountMath<Amount<V>> {
  readonly brand: Brand;
  /** An amount of this brand; throws if `value` isn't a value of this kind. */
  make(value: unknown): Amount<V>;
  getValue(amount: Amount<V>): V;
}

export interface Brand {
  getAllegedName(): string;
  /** Whether `issuer` is this brand's issuer. A brand and its issuer agree on each other. */
  isMyIssuer(issuer: object): boolean;
}

export interface Issuer<V> {
  getBrand(): Brand;
  getAllegedName(): string;
  getAssetKind(): string;
  makeEmptyPurse(): Purse<V>;
  /** Whether `payment` is one of this issuer's and not yet used up. */
  isLive(payment: object): boolean;
  /** Throws unless `payment` is one of this issuer's and live. */
  getAmountOf(payment: object): Amount<V>;
  /** Use up `payment`, destroying its value; if `optAmount` is given, it must match. */
  burn(payment: object, optAmount?: Amount<V>): Amount<V>;
}

export interface Mint<V> {
  getIssuer(): Issuer<V>;
  mintPayment(amount: Amount<V>): Payment<V>;
}

/** A holding of value in transit. Only its issuer can tell how much it holds. */
export interface Payment<V> {
  getAllegedBrand(): Brand;
}

export interface DepositFacet<V> {
  receive(payment: Payment<V>, optAmount?: Amount<V>): Amount<V>;
}

/** A holding of value at rest. */
export interface Purse<V> {
  getAllegedBrand(): Brand;
  getCurrentAmount(): Amount<V>;
  /**
   * Move all of `payment` into this purse and use it up; if `optAmount` is given, it must
   * match. On failure, both purse and payment are unchanged.
   */
  deposit(payment: Payment<V>, optAmount?: Amount<V>): Amount<V>;
  withdraw(amount: Amount<V>): Payment<V>;
  getDepositFacet(): DepositFacet<V>;
}

/** Options to `makeIssuerKit`, as in Agoric's, with how to compare keys added. */
export interface IssuerOptions {
  /** How a `set` kind tells keys apart; by default, `Object.is`. */
  keyEq?: KeyEq;
  /** How a `copyBag` kind orders and tells keys apart; by default, primitives only. */
  compareKeys?: KeyCompare;
}

export interface IssuerKit<V> {
  brand: Brand;
  issuer: Issuer<V>;
  mint: Mint<V>;
}

/** A payment's private facet, sealed in the payment and opened only by its issuer's code. */
export interface PaymentState<V> {
  isLive(): boolean;
  /** Throws once the payment is used up. */
  getValue(): V;
  /** Mark the payment used up and return its value; throws if it already is. */
  useUp(): V;
}
