import test from 'node:test';
import assert from 'node:assert/strict';
import {line} from './receipt.js';
import {total} from './total.js';
test('adds up', () => assert.equal(total([{name: 'bread', count: 2}]), 4.5));
test('a line of the receipt', () => assert.equal(line({name: 'apple', count: 1}), '1 x apple: 0.34'));
