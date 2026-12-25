// @ts-check
/**
 * @file The Rholang that js2rho links into a program that calls array methods taking a
 * callback, such as `xs.map(f)`, which Rholang lists lack.
 */

/** The prelude's contract. */
export const ARRAYS = 'js2rhoArrays';

/**
 * Array methods the prelude implements, with the number of arguments each passes its callback:
 * `(element, index)` for most, `(accumulator, element)` for `reduce`, `(a, b)` for `sort`.
 * `includes` and `indexOf` take a value, not a callback.
 */
export const ARRAY_METHODS = Object.freeze({
  map: 2,
  forEach: 2,
  filter: 2,
  every: 2,
  some: 2,
  find: 2,
  findIndex: 2,
  reduce: 2,
  sort: 2,
  includes: 0,
  indexOf: 0,
});

/**
 * `contract js2rhoArrays(@method, @xs, …, ret)`, with `js2rhoThrow` the program's throw mark.
 *
 * Callbacks run one at a time, left to right, as in JS; a throw from one is passed on and ends
 * the method. `every`, `some`, `find` and `findIndex` stop at the first element that decides
 * them. A callback's answer counts as true only if it is `true`. `sort` answers a new list,
 * sorted by insertion, rather than sorting in place: Rholang lists don't change.
 */
export const ARRAYS_RHO = `\
contract js2rhoArrays(@"map", @xs, @f, ret) = {
  new loop in {
    contract loop(@rest, @i, @acc) = {
      match rest {
        [] => { ret!(acc) }
        [x ...more] => {
          new r in {
            @f!(x, i, *r) |
            for (@v <- r) {
              match v {
                (=*js2rhoThrow, _) => { ret!(v) }
                _ => { loop!(more, i + 1, acc ++ [v]) }
              }
            }
          }
        }
      }
    } |
    loop!(xs, 0, [])
  }
} |
contract js2rhoArrays(@"forEach", @xs, @f, ret) = {
  new r in {
    js2rhoArrays!("map", xs, f, *r) |
    for (@v <- r) {
      match v {
        (=*js2rhoThrow, _) => { ret!(v) }
        _ => { ret!(Nil) }
      }
    }
  }
} |
contract js2rhoArrays(@"filter", @xs, @f, ret) = {
  new loop in {
    contract loop(@rest, @i, @acc) = {
      match rest {
        [] => { ret!(acc) }
        [x ...more] => {
          new r in {
            @f!(x, i, *r) |
            for (@v <- r) {
              match v {
                (=*js2rhoThrow, _) => { ret!(v) }
                true => { loop!(more, i + 1, acc ++ [x]) }
                _ => { loop!(more, i + 1, acc) }
              }
            }
          }
        }
      }
    } |
    loop!(xs, 0, [])
  }
} |
contract js2rhoArrays(@"findIndex", @xs, @f, ret) = {
  new loop in {
    contract loop(@rest, @i) = {
      match rest {
        [] => { ret!(-1) }
        [x ...more] => {
          new r in {
            @f!(x, i, *r) |
            for (@v <- r) {
              match v {
                (=*js2rhoThrow, _) => { ret!(v) }
                true => { ret!(i) }
                _ => { loop!(more, i + 1) }
              }
            }
          }
        }
      }
    } |
    loop!(xs, 0)
  }
} |
contract js2rhoArrays(@"find", @xs, @f, ret) = {
  new r in {
    js2rhoArrays!("findIndex", xs, f, *r) |
    for (@i <- r) {
      match i {
        (=*js2rhoThrow, _) => { ret!(i) }
        _ => { if (i == -1) { ret!(Nil) } else { ret!(xs.nth(i)) } }
      }
    }
  }
} |
contract js2rhoArrays(@"some", @xs, @f, ret) = {
  new r in {
    js2rhoArrays!("findIndex", xs, f, *r) |
    for (@i <- r) {
      match i {
        (=*js2rhoThrow, _) => { ret!(i) }
        _ => { ret!(i != -1) }
      }
    }
  }
} |
contract js2rhoArrays(@"every", @xs, @f, ret) = {
  new not, r in {
    contract not(@x, @i, k) = {
      new r2 in {
        @f!(x, i, *r2) |
        for (@v <- r2) {
          match v {
            (=*js2rhoThrow, _) => { k!(v) }
            true => { k!(false) }
            _ => { k!(true) }
          }
        }
      }
    } |
    js2rhoArrays!("findIndex", xs, *not, *r) |
    for (@i <- r) {
      match i {
        (=*js2rhoThrow, _) => { ret!(i) }
        _ => { ret!(i == -1) }
      }
    }
  }
} |
contract js2rhoArrays(@"reduce", @xs, @f, @init, ret) = {
  new loop in {
    contract loop(@rest, @acc) = {
      match rest {
        [] => { ret!(acc) }
        [x ...more] => {
          new r in {
            @f!(acc, x, *r) |
            for (@v <- r) {
              match v {
                (=*js2rhoThrow, _) => { ret!(v) }
                _ => { loop!(more, v) }
              }
            }
          }
        }
      }
    } |
    loop!(xs, init)
  }
} |
contract js2rhoArrays(@"sort", @xs, @f, ret) = {
  new insert, loop in {
    // x put into the sorted list ys, before the first element it compares below
    contract insert(@x, @ys, k) = {
      match ys {
        [] => { k!([x]) }
        [y ...more] => {
          new r in {
            @f!(x, y, *r) |
            for (@c <- r) {
              match c {
                (=*js2rhoThrow, _) => { k!(c) }
                _ => {
                  if (c < 0) { k!([x] ++ ys) } else {
                    new r2 in {
                      insert!(x, more, *r2) |
                      for (@zs <- r2) {
                        match zs {
                          (=*js2rhoThrow, _) => { k!(zs) }
                          _ => { k!([y] ++ zs) }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    } |
    contract loop(@rest, @sorted) = {
      match rest {
        [] => { ret!(sorted) }
        [x ...more] => {
          new r in {
            insert!(x, sorted, *r) |
            for (@s <- r) {
              match s {
                (=*js2rhoThrow, _) => { ret!(s) }
                _ => { loop!(more, s) }
              }
            }
          }
        }
      }
    } |
    loop!(xs, [])
  }
} |
contract js2rhoArrays(@"indexOf", @xs, @x, ret) = {
  new loop in {
    contract loop(@rest, @i) = {
      match rest {
        [] => { ret!(-1) }
        [y ...more] => { if (y == x) { ret!(i) } else { loop!(more, i + 1) } }
      }
    } |
    loop!(xs, 0)
  }
} |
contract js2rhoArrays(@"includes", @xs, @x, ret) = {
  new r in {
    js2rhoArrays!("indexOf", xs, x, *r) |
    for (@i <- r) { ret!(i != -1) }
  }
}
`;
