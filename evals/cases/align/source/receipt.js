import {toCents} from './money.js';
import {prices} from './prices.js';

export const line = ({name, count}) => `${count} x ${name}: ${(toCents(prices[name] * count) / 100).toFixed(2)}`;
