// Array methods that take a callback run in the prelude, one callback at a time.
const isOdd = (x) => x % 2 === 1;

export default async function main() {
  const xs = [3, 1, 2];
  const doubled = await xs.map((x) => x * 2);
  const indexed = await xs.map((x, i) => [i, x]);
  const odd = await xs.filter(isOdd);
  const sum = await xs.reduce((acc, x) => acc + x, 0);
  return [doubled, indexed, odd, sum];
}
