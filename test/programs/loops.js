// for…of compiles to recursion over the list; continue, break and return work as in JS.
const sumOdd = (xs) => {
  let total = 0;
  for (const x of xs) {
    if (x % 2 === 0) continue;
    if (x > 7) break;
    total += x;
  }
  return total;
};

const findPair = (pairs, key) => {
  for (const [k, v] of pairs) {
    if (k === key) return v;
  }
  return 'none';
};

export default async function main() {
  const a = await sumOdd([1, 2, 3, 4, 5, 9, 11]);
  const b = await findPair([['x', 1], ['y', 2]], 'y');
  const c = await findPair([], 'y');
  return [a, b, c];
}
