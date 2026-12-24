export const makeCounter = () => {
  let n = 0;
  return harden({
    next() {
      n += 1;
      return n;
    },
  });
};
