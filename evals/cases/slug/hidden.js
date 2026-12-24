// The agent never sees this test, so it can't fit its change to it.
import assert from 'node:assert/strict';
import {slug} from './slug.js';
assert.equal(slug('a b c'), 'a-b-c');
assert.equal(slug('  Hello \t\n World '), 'hello-world');
assert.equal(slug('one'), 'one');
