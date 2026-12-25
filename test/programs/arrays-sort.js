// sort answers a new list; includes and indexOf compare with ===; a callback's throw ends the call.
export default async function main() {
  const xs = [3, 1, 2];
  const sorted = await [...xs].sort((a, b) => a - b);
  const has = await xs.includes(2);
  const where = await xs.indexOf(1);
  try {
    await xs.map((x) => {
      if (x === 1) throw Error('one');
      return x;
    });
    return 'no throw';
  } catch (err) {
    return [sorted, has, where, err];
  }
}
