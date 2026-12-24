import { Nat } from '@endo/nat';

// A throw travels back to the caller, through intermediate calls, to the nearest try/catch.
const checkAge = (age) => {
  if (age < 0) {
    throw 'age must not be negative';
  }
  return age;
};

const describe = async (age) => {
  const a = await checkAge(age); // a throw here skips the rest of describe
  return `age ${a}`;
};

const safely = async (age) => {
  try {
    const d = await describe(age);
    return d;
  } catch (err) {
    return `caught: ${err}`;
  }
};

const makeAccount = (balance) =>
  harden({
    withdraw(amount) {
      balance = Nat(balance - amount); // fails, and leaves balance as it was, if it would go negative
      return balance;
    },
    balance() {
      return balance;
    },
  });

export default async function main() {
  const ok = await safely(30);
  const bad = await safely(-1);
  const acct = await makeAccount(10);
  let overdraft = 'none';
  try {
    await acct.withdraw(25);
  } catch (e) {
    overdraft = e;
  }
  const left = await acct.balance();
  return { ok, bad, overdraft, left };
}
