// The container libraries that come with js2rho, used from JavaScript. A map's `at` with two
// arguments could mean at:put: or at:ifAbsent:, so those calls name the whole selector.
import { E } from '@endo/far';
import { CTPriorityQueue } from '@rhovision-org/js2rho/smalltalk/Containers-PriorityQueue';
import { CTDeque } from '@rhovision-org/js2rho/smalltalk/Containers-Deque';
import { CTBPlusTree } from '@rhovision-org/js2rho/smalltalk/Containers-BPlusTree';

export default async function main() {
  const queue = await E(CTPriorityQueue).new();
  await E(queue).add(5);
  await E(queue).add(1);
  await E(queue).add(3);
  const deque = await E(CTDeque).new();
  await E(deque).addLast(2);
  await E(deque).addFirst(1);
  const map = await E(CTBPlusTree).new();
  await E(map)['at:put:']('b', 2);
  await E(map)['at:put:']('a', 1);
  await E(map)['at:put:']('b', 3);
  return [
    await E(queue).removeFirst(), await E(queue).size(), await E(queue).isEmpty(),
    await E(deque).asArray(),
    await E(map).at('b'), await E(map).size(), await E(map)['at:ifAbsent:']('z', 'none'),
  ];
}
