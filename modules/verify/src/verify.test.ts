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

test('a check that passes only with the change shows that a test covers it', () => {
  const without = (exitCode: number) => ({passed: exitCode === 0, exitCode, output: `expected 2, got ${exitCode}`});
  const proven = verify([check(0), {...check(0), withoutChange: without(1)}]);
  assert.equal(proven.failsWithoutChange, true);
  assert.match(toMarkdown(proven), /1 of these fail[^]*expected 2, got 1/);

  const unproven = verify([{...check(0), withoutChange: without(0)}]);
  assert.equal(unproven.passed, true);
  assert.equal(unproven.failsWithoutChange, false);
  assert.match(toMarkdown(unproven), /no test shows what the change does/);

  // It fails either way, so it says nothing about the change.
  assert.equal(verify([{...check(1), withoutChange: without(1)}]).failsWithoutChange, false);
});

test('says nothing about the time without the change if the checks did not run there', () => {
  const result = verify([check(0)]);
  assert.ok(!('failsWithoutChange' in result));
  assert.doesNotMatch(toMarkdown(result), /without the change/i);
});

test('reads what happened without the change', () => {
  const input = mkdtempSync(join(tmpdir(), 'verify-'));
  mkdirSync(join(input, '0', 'withoutChange'), {recursive: true});
  for (const [name, text] of [['command', 'c'], ['exitCode', '0'], ['output', 'new'], ['withoutChange/exitCode', '1'], ['withoutChange/output', 'old']]) writeFileSync(join(input, '0', name), text);
  assert.deepEqual(readChecks(input), [{command: 'c', passed: true, exitCode: 0, output: 'new', withoutChange: {passed: false, exitCode: 1, output: 'old'}}]);
});

test('output can not break out of its code block', () => {
  assert.ok(fence('a\n```\n# b').startsWith('````text\n'));
});

test('the markdown fits in a GitHub comment', () => {
  for (const length of [1, 20, 1_000]) {
    const output = 'x'.repeat(100_000);
    const failed = Array.from({length}, () => check(1, output, 'y'.repeat(5_000)));
    const proving = Array.from({length}, () => ({...check(0), withoutChange: {passed: false, exitCode: 1, output}}));
    const markdown = toMarkdown(verify([...failed, ...proving]));
    assert.ok(markdown.length < 65_536, `${length} checks: ${markdown.length}`);
  }
});

test('fence delimiters count toward the markdown limit', () => {
  const markdown = toMarkdown(verify(Array.from({length: 2}, () => check(1, '`'.repeat(15_000)))));
  assert.ok(markdown.length < 65_536, `${markdown.length} characters`);
});
