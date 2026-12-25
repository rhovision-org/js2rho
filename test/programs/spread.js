// Array spread compiles to list concatenation.
export default async function main() {
  const xs = [2, 3];
  const ys = [];
  return [[...xs], [1, ...xs, 4], [...xs, ...ys, ...xs], [...ys]];
}
