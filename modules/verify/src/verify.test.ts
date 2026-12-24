import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fence, readChecks, toMarkdown, verify, type Check} from './verify.ts';

const check = (exitCode: number, output = '', command = 'npm test'): Check => ({command, exitCode, passed: exitCode === 0, output});

test('one failed check fails the whole, and only its output is shown', () => {
  const result = verify([check(0, 'all good'), check(2, 'expected 1, got 2')]);
  assert.equal(result.passed, false);
  const markdown = toMarkdown(result);
  assert.match(markdown, /1 of 2 failed/);
  assert.match(markdown, /expected 1, got 2/);
  assert.doesNotMatch(markdown, /all good/);
});

test('no checks is an error, not a pass', () => {
  assert.throws(() => verify([]), /no checks/);
});

test('reads checks in the order they were given', () => {
  const input = mkdtempSync(join(tmpdir(), 'verify-'));
  for (let i = 0; i < 11; i++) {
    mkdirSync(join(input, String(i)));
    for (const [name, text] of [['command', `c${i}`], ['exitCode', i === 10 ? '1' : '0'], ['output', '']]) writeFileSync(join(input, String(i), name), text);
  }
  const checks = readChecks(input);
  assert.deepEqual(checks.map(({command}) => command), Array.from({length: 11}, (_, i) => `c${i}`));
  assert.equal(checks[10].passed, false);
});

test('output can not break out of its code block', () => {
  assert.ok(fence('a\n```\n# b').startsWith('````text\n'));
});

test('the markdown fits in a GitHub comment', () => {
  for (const length of [1, 20, 1_000]) {
    const markdown = toMarkdown(verify(Array.from({length}, () => check(1, 'x'.repeat(100_000), 'y'.repeat(5_000)))));
    assert.ok(markdown.length < 65_536, `${length} checks: ${markdown.length}`);
  }
});

test('fence delimiters count toward the markdown limit', () => {
  const markdown = toMarkdown(verify(Array.from({length: 2}, () => check(1, '`'.repeat(15_000)))));
  assert.ok(markdown.length < 65_536, `${markdown.length} characters`);
});
