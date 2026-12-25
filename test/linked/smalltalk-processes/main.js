// Smalltalk processes used from JavaScript: a call that waits lets the next ones in, and an error
// after a wait goes back to its caller.
import { E } from '@endo/far';
import { Mailbox } from './mailbox.st';

export default async function main() {
  const box = await E(Mailbox).new();
  const first = E(box).take();
  await E(box).put('hello');
  const letter = await first;
  try {
    return await E(box).takeOrFail();
  } catch (err) {
    return [letter, err, await E(box).isClosed()];
  }
}
