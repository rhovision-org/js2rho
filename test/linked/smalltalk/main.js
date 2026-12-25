// A Smalltalk class used from JavaScript: its objects are remote, so every call takes E.
import { E } from '@endo/far';
import { Stack } from './stack.st';

export default async function main() {
  const s = await E(Stack).new();
  const other = await E(Stack).new();
  await E(s).push('a');
  await E(s).push([1, 2]);
  await E(other).push(3);
  const top = await E(s).pop();
  // two selectors begin with at: and take two arguments, so give the whole one
  await E(s)['at:put:'](1, 'b');
  const at = await E(s)['at:ifAbsent:'](1, 'none');
  try {
    await E(other).pop();
    await E(other).pop();
    return 'no error';
  } catch (err) {
    return [top, at, await E(s).size(), err];
  }
}
