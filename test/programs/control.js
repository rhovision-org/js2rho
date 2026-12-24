// if / else, switch, the conditional operator, and a loop by recursion
const classify = (n) => {
  if (n < 0) {
    return 'negative';
  } else if (n === 0) {
    return 'zero';
  }
  return n % 2 === 0 ? 'even' : 'odd';
};

const sumTo = (n) => (n === 0 ? 0 : n + sumTo(n - 1));

function describe(color) {
  let label = 'other';
  switch (color) {
    case 'red':
      label = 'warm';
      break;
    case 'blue':
      label = 'cool';
      break;
  }
  return `${color} is ${label}`;
}

export default async function main() {
  const kinds = await Promise.all([classify(-5), classify(0), classify(7), classify(10)]);
  const total = await sumTo(10);
  const red = await describe('red');
  const green = await describe('green');
  return { kinds, total, red, green };
}
