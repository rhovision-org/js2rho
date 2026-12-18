// Integer literals past i64: rholo's lexer refuses them, so js2rho builds them by arithmetic.
export default async function main() {
  const big = 92233720368547758070n;
  return [big, -big, big - 1n, 9223372036854775807n, -9223372036854775807n, 1n];
}
