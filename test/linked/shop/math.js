import { makeCounter } from './counter.js';

const twice = (x) => x * 2;
// one counter for the whole program: this module runs once however many modules import it
const counted = makeCounter();

export { twice as double, counted };
