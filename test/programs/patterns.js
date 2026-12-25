// Destructuring parameters compile to Rholang list patterns; a value that doesn't fit throws.
const first = ([a]) => a;
const sum = ([a, b]) => a + b;
const tail = ([, ...rest]) => rest;

export default async function main() {
  const pairs = [[1, 2], [3, 4]];
  const a = await sum(pairs[0]);
  const f = await first(['x', 'y']);
  const t = await tail([1, 2, 3]);
  try {
    await sum(5);
    return 'no throw';
  } catch (err) {
    return [a, f, t, err];
  }
}
