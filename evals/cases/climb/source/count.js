// Prints how often total() asks for a price, for a basket of 100 items of 10 kinds.
import {total} from './prices.js';
let asked = 0;
const items = Array.from({length: 100}, (_, i) => `item-${i % 10}`);
const sum = await total(items, async (item) => (asked++, Number(item.slice(5)) + 1));
if (sum !== 550) throw new Error(`the total is ${sum}, not 550`);
console.log(asked);
