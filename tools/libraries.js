// The published Smalltalk libraries that js2rho is tested with, and how to fetch them.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {Record<string, { repo: string, commit: string, paths: string[], vendor?: boolean, skip: Record<string, string> }>} */
export const libraries = JSON.parse(fs.readFileSync(path.join(here, '../test/smalltalk/libraries.json'), 'utf-8'));

/** Fetch a library once, at its commit, and answer its directory. @param {string} name */
export function fetchLibrary(name) {
  const lib = libraries[name];
  if (!lib) throw Error(`no library ${name}; there are ${Object.keys(libraries).join(', ')}`);
  const dir = path.join(process.env.STLIBS || path.join(here, 'stlibs'), name);
  const git = (/** @type {string[]} */ ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf-8' }).trim();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    git('init', '-q');
    git('fetch', '-q', '--depth', '1', lib.repo, lib.commit);
    git('checkout', '-q', 'FETCH_HEAD');
  }
  if (git('rev-parse', 'HEAD') !== lib.commit) throw Error(`${dir} is not at ${lib.commit}`);
  return dir;
}
