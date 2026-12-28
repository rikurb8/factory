import test from 'node:test';
import assert from 'node:assert/strict';
import {total} from './prices.js';
test('adds up the prices', async () => assert.equal(await total(['a', 'b', 'a'], async (item) => (item === 'a' ? 2 : 5)), 9));
test('an empty basket costs nothing', async () => assert.equal(await total([], async () => 1), 0));
