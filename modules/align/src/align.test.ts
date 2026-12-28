import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bash, call, say, setupAgent} from '../../implement/src/faux.ts';
import {align, toMarkdown, type Brief, type Report} from './align.ts';

const brief: Brief = {
  goal: 'A check that hangs must not block a run.', change: 'A time limit in verify.ts.', found: [], design: '', proof: ['`sleep 99` ends'],
  assumed: [], excluded: [], later: [], questions: [],
};
const question = {question: 'Failed check or failed call?', matters: 'Scripts read verify.json.', recommended: 'A failed check.'};
const finish = (changes: Partial<Brief> = {}) => call('finish', {...brief, ...changes});

function setup(...args: Parameters<typeof setupAgent>) {
  const {models, ...agent} = setupAgent(...args);
  return {...agent, run: (changes: Partial<typeof agent.job> = {}) => align({...agent.job, ...changes}, models)};
}

test('is ready when the agent has no questions', async () => {
  const {run} = setup([bash('ls'), finish()]);
  assert.deepEqual(await run(), {status: 'ready', summary: brief.goal, brief, asked: ['Write ok'], cost: 0});
});

test('a question makes it wait for a person', async () => {
  const {run} = setup([finish({questions: [question]})]);
  assert.equal((await run()).status, 'questions');
});

test('a brief without a part of it goes back to the agent', async () => {
  const {run, faux} = setup([call('finish', {goal: 'Only this'}), finish()]);
  assert.equal((await run()).status, 'ready');
  assert.equal(faux.state.callCount, 2);
});

test('a long brief is sent back, and counts if it stays long', async () => {
  const long = 'word '.repeat(600);
  const {run, prompts, script, faux} = setup([finish({design: long}), finish()]);
  assert.deepEqual((await run()).brief, brief);
  assert.match(prompts[1], /617 words[\s\S]*Leave out/);

  script(Array.from({length: 5}, () => finish({design: long})));
  const calls = faux.state.callCount;
  assert.equal((await run({task: 'Again'})).brief?.design, long);
  assert.equal(faux.state.callCount - calls, 4);
});

test('an answer goes on with the conversation, and the new brief replaces the old one', async () => {
  const {run, script} = setup([finish({questions: [question]})]);
  await run();
  let seen = '';
  script([(context) => { seen = JSON.stringify(context.messages); return finish({change: 'Fails the call.'}); }]);
  const report = await run({task: 'A failed call.'});
  assert.match(seen, /Write ok[\s\S]*Failed check or failed call[\s\S]*A failed call\./);
  assert.equal(report.status, 'ready');
  assert.equal(report.brief?.change, 'Fails the call.');
  assert.deepEqual(report.asked, ['Write ok', 'A failed call.']);
});

test('the same answer to another question counts as a new one', async () => {
  const {run, script, faux} = setup([finish({questions: [question]})]);
  await run();
  script([finish({questions: [{...question, question: 'And for the whole run?'}]}), finish()]);
  assert.equal((await run({task: 'Yes'})).status, 'questions');
  const report = await run({task: 'Yes'});
  assert.equal(report.status, 'ready');
  assert.deepEqual(report.asked, ['Write ok', 'Yes', 'Yes']);
  assert.equal(faux.state.callCount, 3);
});

test('a brief without a goal, a change or a proof goes back to the agent', async () => {
  for (const empty of [{goal: ''}, {change: ''}, {proof: []}]) {
    const {run, faux} = setup([finish(empty), finish()]);
    assert.deepEqual((await run()).brief, brief);
    assert.equal(faux.state.callCount, 2);
  }
});

test('a brief that was still too long when the money ran out is not lost', async () => {
  const {run} = setup([finish({design: 'word '.repeat(600)}), finish()], 5);
  const report = await run();
  assert.equal(report.status, 'ready');
  assert.match(toMarkdown(report), /^# Brief: ready\n\n\*\*This has 617 words/);
});

test('a draft is not lost when the agent stops without finishing, and a yes to it counts', async () => {
  const long = 'word '.repeat(600);
  const {run, script} = setup([finish({design: long, questions: [question]}), say('Hm.'), bash('sleep 60')]);
  assert.equal((await run({task: 'Yes', milliseconds: 1_500})).status, 'questions');
  script([finish()]);
  const report = await run({task: 'Yes'});
  assert.equal(report.status, 'ready');
  assert.deepEqual(report.asked, ['Yes', 'Yes']);
});

test('without a brief it says so, and the same task goes on', async () => {
  const {run, script} = setup([say('', {stopReason: 'error', errorMessage: 'invalid api key'})]);
  const report = await run();
  assert.equal(report.status, 'stopped');
  assert.match(toMarkdown(report), /^# No brief\n[\s\S]*Don't build[\s\S]*invalid api key/);
  script([finish()]);
  assert.deepEqual((await run()).asked, ['Write ok']);
});

const report = (changes: Partial<Brief> = {}, asked = ['Give checks a limit']): Report => ({status: changes.questions ? 'questions' : 'ready', summary: brief.goal, brief: {...brief, ...changes}, asked, cost: 0});

test('the markdown leaves out what is empty and ends with the words of the person', () => {
  const text = toMarkdown(report({}, ['Give checks a limit\n# now', 'Per check.']));
  assert.deepEqual(text.match(/^#+ .*/gm), ['# Brief: ready', '## Goal', '## Change', '## Proof', '## What was asked for']);
  assert.match(toMarkdown(report({}, ['a\r# b\r\nc'])), /> a\n> # b\n> c\n$/);
  assert.match(text, /The task:\n\n> Give checks a limit\n> # now\n\nSaid later:\n\n> Per check\.\n$/);
});

test('the markdown says which answers count and which are missing', () => {
  const text = toMarkdown(report({questions: [question, {...question, recommended: null}]}));
  assert.match(text, /^# Brief: 2 questions/);
  assert.match(text, /Answer: A failed check\. \*\(recommended/);
  assert.match(text, /Answer: \*\*missing\*\*/);
});

test('the markdown fits in a GitHub comment', () => {
  const text = toMarkdown(report({}, ['x'.repeat(100_000)]));
  assert.ok(text.length < 65_536);
  assert.match(text, /cut off/);
});
