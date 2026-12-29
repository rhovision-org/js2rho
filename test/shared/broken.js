const check = (ok) => {
  if (!ok) throw Error('broken when it is set up');
  return ok;
};
export const x = check(false);
export const y = 1;
