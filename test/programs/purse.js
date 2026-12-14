// A mint and purses in the style of "E in a Walnut": a WeakMap keeps each purse's
// private decrement function where only the mint's code can reach it.
const makeMint = () => {
  const decrs = new WeakMap();
  const mint = (balance) => {
    const purse = harden({
      getBalance() {
        return balance;
      },
      makePurse() {
        return mint(0);
      },
      async deposit(amount, src) {
        const decr = decrs.get(src);
        await decr(amount);
        balance += amount;
        return balance;
      },
    });
    const decr = (amount) => {
      if (amount > balance) {
        throw 'insufficient funds';
      }
      balance -= amount;
    };
    decrs.set(purse, decr);
    return purse;
  };
  return mint;
};

export default async function main() {
  const mint = makeMint();
  const alice = await mint(100);
  const bob = await alice.makePurse();
  await bob.deposit(30, alice);
  const a = await alice.getBalance();
  const b = await bob.getBalance();
  console.log({ alice: a, bob: b });
  return [a, b];
}
