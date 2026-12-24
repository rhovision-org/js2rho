// @ts-check
// The zone that `makeHeapZone()` answers, written in Rholang: `mapStore`, `makeOnce`, `subZone`
// and `detached`. Each store is one cell holding a map. As every object does, these answer calls
// in the vat on `@{[*js2rho_vat, value]}`, and messages, which take a turn first, on their name. (`exoClass` and the like
// are compiled where they are written; see lib/js2rho.js.)

import { raw } from './rho.js';
import { TURN, NEXT, ANSWER, OURS, local, thrown, thrownPattern } from './vat.js';
import { enrolled, shape } from './ours.js';

/** The contract that makes zones. */
export const ZONE = 'js2rho_makeHeapZone';

const error = (/** @type {string} */ m) => thrown(`{"name": "Error", "message": ${m}}`);

const value = (/** @type {string} */ o) => `{bundle+{*${o}}}`;

/** Messages to `o`, for each method and its number of arguments. @param {string} o @param {Record<string, number>} methods */
const messages = (o, methods) => Object.entries(methods).map(([m, n]) => {
  const xs = ['a', 'b'].slice(0, n);
  return `
  contract ${o}(${[`@"${m}"`, ...xs.map((x) => `@${x}`), 'ret'].join(', ')}) = {
    new go, r in { ${NEXT}!(*go) | for (_ <- go) {
      ${local(value(o))}!(${[`"${m}"`, ...xs, '*r'].join(', ')}) | for (@v <- r) { ${TURN}!(Nil) | ${ANSWER}!(v, *ret) }
    } }
  } |`;
}).join('');
const QUERIES = { has: 1, get: 1, keys: 0, values: 0, entries: 0, getSize: 0 };
const STORE = { ...QUERIES, init: 2, set: 2, delete: 1, readOnly: 0 };
/** What a store of a zone answers to. */
export const STORE_METHODS = Object.keys(STORE);
const ZONE_METHODS = { makeOnce: 2, mapStore: 1, weakMapStore: 1, subZone: 1, detached: 0 };
const DETACHED = { mapStore: 1, weakMapStore: 1 };

const queries = (/** @type {string} */ self) => `
  contract ${local(value(self))}(@"has", @k, ret) = { for (@m <<- cell) { ret!(m.contains(k)) } } |
  contract ${local(value(self))}(@"get", @k, ret) = {
    for (@m <<- cell) {
      if (m.contains(k)) { ret!(m.get(k)) } else { ret!(${error('"no such key in " ++ label')}) }
    }
  } |
  contract ${local(value(self))}(@"keys", ret) = { for (@m <<- cell) { ret!(m.keys().toList()) } } |
  contract ${local(value(self))}(@"values", ret) = { for (@m <<- cell) { entries!(m.toList(), [], "values", *ret) } } |
  contract ${local(value(self))}(@"entries", ret) = { for (@m <<- cell) { entries!(m.toList(), [], "entries", *ret) } } |
  contract ${local(value(self))}(@"getSize", ret) = { for (@m <<- cell) { ret!(m.size()) } }`;

export const zoneRuntime = () => raw(`// zones and their stores
new makeStore, makeZone, entries in {
  contract entries(@todo, @done, @what, ret) = {
    match todo {
      [(k, v) ...rest] => {
        match what {
          "values" => { entries!(rest, done ++ [v], what, *ret) }
          _ => { entries!(rest, done ++ [[k, v]], what, *ret) }
        }
      }
      _ => { ret!(done) }
    }
  } |
  contract makeStore(@label, ret) = {
    new cell, store, view in {
      cell!({}) |${queries('store')} |${queries('view')} |${messages('view', QUERIES)}${messages('store', STORE)}
  contract ${local(value('store'))}(@"init", @k, @v, ret) = {
    for (@m <- cell) {
      if (m.contains(k)) { cell!(m) | ret!(${error('"key already in " ++ label')}) }
      else { cell!(m.set(k, v)) | ret!(Nil) }
    }
  } |
  contract ${local(value('store'))}(@"set", @k, @v, ret) = {
    for (@m <- cell) {
      if (m.contains(k)) { cell!(m.set(k, v)) | ret!(Nil) }
      else { cell!(m) | ret!(${error('"no such key in " ++ label')}) }
    }
  } |
  contract ${local(value('store'))}(@"delete", @k, ret) = {
    for (@m <- cell) {
      if (m.contains(k)) { cell!(m.delete(k)) | ret!(Nil) }
      else { cell!(m) | ret!(${error('"no such key in " ++ label')}) }
    }
  } |
  contract ${local(value('store'))}(@"readOnly", ret) = { ret!(bundle+{*view}) } |
      ${enrolled([[value('store'), STORE], [value('view'), QUERIES]], 'ret!(bundle+{*store})')}
    }
  } |
  contract makeZone(ret) = {
    new zone, detached, once, stores, zones in {
      once!({}) | stores!({}) | zones!({}) |${messages('zone', ZONE_METHODS)}${messages('detached', DETACHED)}
      contract ${local(value('zone'))}(@"makeOnce", @key, @make, ret) = {
        for (@m <<- once) {
          if (m.contains(key)) { ret!(m.get(key)) }
          else {
            // make may use the zone, so the cell is not held while it runs
            new r in {
              for (@ours <<- ${OURS}) {
                if (ours.getOrElse(make, Set()).contains(${shape(null, 0)})) { ${local('make')}!(*r) }
                else { r!(${thrown('{"name": "TypeError", "message": "makeOnce needs a function of this vat"}')}) }
              } |
              for (@v <- r) {
                match v {
                  ${thrownPattern('_')} => { ret!(v) }
                  _ => {
                    for (@m2 <- once) {
                      if (m2.contains(key)) { once!(m2) | ret!(m2.get(key)) }
                      else { once!(m2.set(key, v)) | ret!(v) }
                    }
                  }
                }
              }
            }
          }
        }
      } |
      contract ${local(value('zone'))}(@"mapStore", @label, ret) = {
        for (@m <- stores) {
          if (m.contains(label)) { stores!(m) | ret!(m.get(label)) }
          else {
            new r in {
              makeStore!(label, *r) | for (@s <- r) { stores!(m.set(label, s)) | ret!(s) }
            }
          }
        }
      } |
      contract ${local(value('zone'))}(@"weakMapStore", @label, ret) = { ${local(value('zone'))}!("mapStore", label, *ret) } |
      contract ${local(value('zone'))}(@"subZone", @label, ret) = {
        for (@m <- zones) {
          if (m.contains(label)) { zones!(m) | ret!(m.get(label)) }
          else { new r in { makeZone!(*r) | for (@z <- r) { zones!(m.set(label, z)) | ret!(z) } } }
        }
      } |
      contract ${local(value('zone'))}(@"detached", ret) = { ret!(bundle+{*detached}) } |
      contract ${local(value('detached'))}(@"mapStore", @label, ret) = { makeStore!(label, *ret) } |
      contract ${local(value('detached'))}(@"weakMapStore", @label, ret) = { makeStore!(label, *ret) } |
      ${enrolled([[value('zone'), ZONE_METHODS], [value('detached'), DETACHED]], 'ret!(bundle+{*zone})')}
    }
  } |
  contract ${ZONE}(ret) = { makeZone!(*ret) }
}`);
