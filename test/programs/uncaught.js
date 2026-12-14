// A throw nobody catches reaches the top: it is reported on stderr and answers the deploy.
const fail = () => {
  throw 'something went wrong';
};

export default async function main() {
  console.log('before');
  await fail();
  console.log('never printed');
  return 'never returned';
}
