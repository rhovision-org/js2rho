const makeCounter = (start) => {
  let count = start;
  return harden({
    incr() {
      count += 1;
      return count;
    },
    read() { return count; },
  });
};

export default async function main() {
  const c = makeCounter(10);
  await c.incr();
  await c.incr();
  const [a, b] = await Promise.all([c.read(), c.read()]);
  return a + b > 20 ? `ok ${a}` : 'too small';
}
