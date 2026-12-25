import { makeCounter } from './counter.js';
import { double, counted } from './math.js';

export default async function main() {
  const c = makeCounter();
  const a = await c.next();
  const b = await c.next();
  const d = await double(21);
  const n = await counted.next();
  return [a, b, d, n];
}
