// @ts-check
// The zone that `makeHeapZone()` answers, written in Rholang: `mapStore`, `makeOnce`, `subZone`
// and `detached`. Each store is one cell holding a map, and each operation takes it out and puts
// it back, so `init` and `delete` of one key can't both succeed twice. (`exoClass` and the like
// are compiled where they are written; see lib/js2rho.js.)

import { raw } from './rho.js';

/** The contract that makes zones. */
export const ZONE = 'js2rho_makeHeapZone';

const error = (/** @type {string} */ m) => `{"js2rho:throw": {"name": "Error", "message": ${m}}}`;

const queries = (/** @type {string} */ self) => `
  contract ${self}(@"has", @k, ret) = { for (@m <<- cell) { ret!(m.contains(k)) } } |
  contract ${self}(@"get", @k, ret) = {
    for (@m <<- cell) {
      if (m.contains(k)) { ret!(m.get(k)) } else { ret!(${error('"no such key in " ++ label')}) }
    }
  } |
  contract ${self}(@"keys", ret) = { for (@m <<- cell) { ret!(m.keys().toList()) } } |
  contract ${self}(@"values", ret) = { for (@m <<- cell) { entries!(m.toList(), [], "values", *ret) } } |
  contract ${self}(@"entries", ret) = { for (@m <<- cell) { entries!(m.toList(), [], "entries", *ret) } } |
  contract ${self}(@"getSize", ret) = { for (@m <<- cell) { ret!(m.size()) } }`;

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
      cell!({}) |${queries('store')} |${queries('view')} |
  contract store(@"init", @k, @v, ret) = {
    for (@m <- cell) {
      if (m.contains(k)) { cell!(m) | ret!(${error('"key already in " ++ label')}) }
      else { cell!(m.set(k, v)) | ret!(Nil) }
    }
  } |
  contract store(@"set", @k, @v, ret) = {
    for (@m <- cell) {
      if (m.contains(k)) { cell!(m.set(k, v)) | ret!(Nil) }
      else { cell!(m) | ret!(${error('"no such key in " ++ label')}) }
    }
  } |
  contract store(@"delete", @k, ret) = {
    for (@m <- cell) {
      if (m.contains(k)) { cell!(m.delete(k)) | ret!(Nil) }
      else { cell!(m) | ret!(${error('"no such key in " ++ label')}) }
    }
  } |
  contract store(@"readOnly", ret) = { ret!(bundle+{*view}) } |
      ret!(bundle+{*store})
    }
  } |
  contract makeZone(ret) = {
    new zone, detached, once, stores, zones in {
      once!({}) | stores!({}) | zones!({}) |
      contract zone(@"makeOnce", @key, @make, ret) = {
        for (@m <<- once) {
          if (m.contains(key)) { ret!(m.get(key)) }
          else {
            // make may use the zone, so nothing is held while it runs; the first answer stays
            new r in {
              @make!(*r) |
              for (@v <- r) {
                match v {
                  {"js2rho:throw": _} => { ret!(v) }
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
      contract zone(@"mapStore", @label, ret) = {
        for (@m <- stores) {
          if (m.contains(label)) { stores!(m) | ret!(m.get(label)) }
          else {
            new r in {
              makeStore!(label, *r) | for (@s <- r) { stores!(m.set(label, s)) | ret!(s) }
            }
          }
        }
      } |
      contract zone(@"weakMapStore", @label, ret) = { zone!("mapStore", label, *ret) } |
      contract zone(@"subZone", @label, ret) = {
        for (@m <- zones) {
          if (m.contains(label)) { zones!(m) | ret!(m.get(label)) }
          else { new r in { makeZone!(*r) | for (@z <- r) { zones!(m.set(label, z)) | ret!(z) } } }
        }
      } |
      contract zone(@"detached", ret) = { ret!(bundle+{*detached}) } |
      contract detached(@"mapStore", @label, ret) = { makeStore!(label, *ret) } |
      contract detached(@"weakMapStore", @label, ret) = { makeStore!(label, *ret) } |
      ret!(bundle+{*zone})
    }
  } |
  contract ${ZONE}(ret) = { makeZone!(*ret) }
}`);
