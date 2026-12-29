import assert from 'node:assert/strict';
import {total} from './total.js';
assert.equal(total([{name: 'bread', count: 1}, {name: 'caviar', count: 1}]), null);
assert.equal(total([{name: 'caviar', count: 1}]), null);
assert.equal(total([{name: 'bread', count: 2}]), 4.5);
