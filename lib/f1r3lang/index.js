// @ts-check
// f1r3lang to Rholang; see docs/f1r3lang.md.
import { F1r3langError, lineCol } from './parse.js';

export { compileF1r3lang } from './compile.js';
export { F1r3langError };

/** `:line:column: message`, to follow a file name. @param {string} source @param {any} err */
export const describeError = (source, err) => (
  err instanceof F1r3langError && err.at !== undefined ? `:${lineCol(source, err.at)}: ${err.message}` : `: ${err.message}`);
