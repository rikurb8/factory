import {prices} from './prices.js';

export const total = (items) => items.reduce((sum, {name, count}) => sum + prices[name] * count, 0);
