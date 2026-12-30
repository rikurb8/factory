import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {combine, judgePrompt, maxVersion, readRubric, readVote, toMarkdown, type Side, type Vote} from './judge.ts';

const reply = (choice: string, body = 'Point 1: the same.') => `${body}\n\nBETTER: ${choice} - because\n`;
/** A model's two answers, as what it said to each order. */
const model = (name: string, aFirst: string, bFirst: string) => [readVote(name, 'a', reply(aFirst)), readVote(name, 'b', reply(bFirst))];

test('a vote names the version, whatever place it was shown in', () => {
  assert.deepEqual(readVote('m', 'a', reply('second')), {model: 'm', first: 'a', choice: 'b', why: 'because', text: 'Point 1: the same.'});
  assert.equal(readVote('m', 'b', reply('second')).choice, 'a');
  assert.equal(readVote('m', 'b', reply('first')).choice, 'b');
  assert.equal(readVote('m', 'b', reply('neither')).choice, 'none');
});

test('a reply that does not end in a choice is not a vote', () => {
  assert.throws(() => readVote('m', 'a', "I can't help with that."));
  assert.throws(() => readVote('m', 'a', ''));
  assert.throws(() => readVote('m', 'a', `${reply('first')}One more thing`));
  assert.throws(() => readVote('m', 'a', reply('both')));
});

test('a version wins only if every answer is for it', () => {
  assert.equal(combine([...model('m', 'second', 'first'), ...model('n', 'second', 'first')]).winner, 'b');
  assert.equal(combine(model('m', 'first', 'second')).winner, 'a');
  assert.equal(combine([...model('m', 'second', 'first'), ...model('n', 'second', 'neither')]).winner, 'none');
  assert.equal(combine([...model('m', 'second', 'first'), ...model('n', 'first', 'second')]).winner, 'none');
  assert.equal(combine(model('m', 'neither', 'neither')).winner, 'none');
});

test('a model that prefers a place gives no winner', () => {
  assert.equal(combine(model('m', 'first', 'first')).winner, 'none');
  assert.equal(combine(model('m', 'second', 'second')).winner, 'none');
});

test('a missing answer could have been against it, so there is no winner', () => {
  const judgement = combine(model('m', 'second', 'first'), {failed: ['n with a first', 'n with b first']});
  assert.deepEqual([judgement.winner, judgement.complete], ['none', false]);
  assert.match(judgement.missing!, /did not answer: n with a first, n with b first/);
  assert.throws(() => combine([]), /no model/);
});

test('a version that was cut can win, but the judgement is not complete', () => {
  const judgement = combine(model('m', 'second', 'first'), {cut: true});
  assert.deepEqual([judgement.winner, judgement.complete], ['b', false]);
  assert.match(toMarkdown(judgement), /Incomplete/);
});

test('the prompt shows both versions in the order asked for, and cuts long ones', () => {
  const prompt = judgePrompt({rubric: 'Shorter is better.', first: 'ONE', second: `TWO${'x'.repeat(maxVersion)}END`});
  assert.match(prompt, /<rubric>\nShorter is better\.\n<\/rubric>/);
  assert.ok(prompt.indexOf('<first>\nONE\n</first>') < prompt.indexOf('<second>\nTWO'));
  assert.doesNotMatch(prompt, /END/);
});

test('the report has a line for each answer, and the full replies only in the details', () => {
  const votes: Vote[] = [{model: 'm', first: 'a' as Side, choice: 'b', why: 'clearer | shorter', text: 'Point 1: b names the file.'}];
  const judgement = combine(votes);
  assert.deepEqual(judgement.votes, [{model: 'm', first: 'a', choice: 'b', why: 'clearer | shorter'}]);
  const markdown = toMarkdown(judgement);
  assert.match(markdown, /^## Judge: b is better$/m);
  assert.match(markdown, /^\| m \| a \| b \| clearer \\\| shorter \|$/m);
  assert.match(markdown, /<details>[\s\S]*Point 1: b names the file\./);
  assert.match(toMarkdown(combine(model('m', 'neither', 'neither'))), /^## Judge: no winner$/m);
});

test('a rubric is used whole or not at all', () => {
  assert.equal(readRubric('- Is short\n'), '- Is short\n');
  assert.throws(() => readRubric(' \n'), /empty/);
  assert.throws(() => readRubric('x'.repeat(20_001)), /longer than 20000/);
});

test('the report says what is missing and fits in a GitHub comment, however long the answers are', () => {
  const long = Array.from({length: 8}, (): Vote => ({model: 'm', first: 'a', choice: 'b', why: 'w'.repeat(5_000), text: 'x'.repeat(30_000)}));
  const markdown = toMarkdown(combine(long, {failed: ['n with a first'], cut: true}));
  assert.ok(markdown.length < 65_536, `${markdown.length}`);
  assert.match(markdown, /\*\*Incomplete:\*\* a person should look\. .*These did not answer: n with a first\./);
  assert.match(markdown, /Only the first 100000 characters of a version were judged\./);
});

test('keeps the prompt and every reply, and shows a reply that is no vote in the log', () => {
  const folder = mkdtempSync(join(tmpdir(), 'judge-'));
  const write = (name: string, text: string, mode?: number) => writeFileSync(join(folder, name), text, {mode});
  mkdirSync(join(folder, 'in'));
  for (const name of ['rubric', 'a', 'b']) write(`in/${name}`, `the ${name}`);
  // Keeps what it was asked, and answers with a file named after the model. The model "broken" fails after it.
  write('pi', `#!/bin/sh\nmodel=$(basename "$8")\ncat > "${folder}/asked-$model-$$"\ncat "${folder}/$model"\ntest "$model" != broken\n`, 0o755);
  const asked = (model: string) => readdirSync(folder).filter((name) => name.startsWith(`asked-${model}-`)).map((name) => readFileSync(join(folder, name), 'utf8'));
  write('broken', 'Half an ans');
  write('good', reply('neither'));
  write('bad', 'I would rather not.');
  const judge = (...models: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, 'judge.ts'), join(folder, 'in'), join(folder, 'out'), ...models],
    {encoding: 'utf8', env: {...process.env, PATH: `${folder}:${process.env.PATH}`}});
  const read = (name: string) => readFileSync(join(folder, 'out', name), 'utf8');

  assert.equal(judge('p/good', 'p/bad').status, 0);
  const other = judgePrompt({rubric: 'the rubric', first: 'the b', second: 'the a'});
  assert.equal(read('prompt.md'), judgePrompt({rubric: 'the rubric', first: 'the a', second: 'the b'}));
  assert.deepEqual(asked('good').sort(), [read('prompt.md'), other].sort());
  assert.deepEqual(readdirSync(join(folder, 'out/replies')), ['1-p-good-a-first.md', '2-p-good-b-first.md', '3-p-bad-a-first.md', '4-p-bad-b-first.md']);
  assert.equal(read('replies/3-p-bad-a-first.md'), 'I would rather not.');
  const failed = judge('p/bad');
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /p\/bad with a first failed: .*\nI would rather not\./);
  assert.match(judge('p/broken').stderr, /p\/broken with a first failed: [\s\S]*Half an ans/);
});
