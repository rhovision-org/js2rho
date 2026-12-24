// Error constructors compile to data: the constructor's name and the message.
const check = (n) => {
  if (n < 0) throw RangeError(`${n} is negative`);
  return n;
};

export default async function main() {
  try {
    check(-1);
    return 'no throw';
  } catch (err) {
    return [err, TypeError('t'), Error('e')];
  }
}
