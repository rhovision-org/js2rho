// every, some, find and findIndex stop at the element that decides them.
export default async function main() {
  const xs = [3, 1, 2];
  const all = await xs.every((x) => x > 0);
  const any = await xs.some((x) => x > 2);
  const found = await xs.find((x) => x < 3);
  const none = await xs.findIndex((x) => x > 9);
  return [all, any, found, none];
}
