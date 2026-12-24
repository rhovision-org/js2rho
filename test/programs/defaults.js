// Default parameters: one contract per number of arguments, filling in the rest.
const greet = (name, greeting = 'hello', mark = greeting === 'hello' ? '!' : '?') => `${greeting} ${name}${mark}`;

export default async function main() {
  const a = await greet('rho');
  const b = await greet('rho', 'bye');
  const c = await greet('rho', 'yo', '.');
  return [a, b, c];
}
