import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {readDollars} from './agent.ts';
import {bash, call, say, setupAgent} from './faux.ts';
import {implement, toMarkdown, type Job} from './implement.ts';

const finish = (outcome = 'done', summary = 'Did it.') => call('finish', {outcome, summary});

function setup(...args: Parameters<typeof setupAgent>) {
  const {models, ...agent} = setupAgent(...args);
  const job: Job = {...agent.job, checks: ['grep -q ok result']};
  return {...agent, job, run: (changes: Partial<Job> = {}) => implement({...job, ...changes}, models)};
}

test('is done when the agent says so and the checks pass', async () => {
  const {job, run} = setup([bash('echo ok > result'), finish()]);
  const report = await run();
  assert.deepEqual({status: report.status, summary: report.summary}, {status: 'done', summary: 'Did it.'});
  assert.equal(report.checks[0].passed, true);
  assert.equal(readFileSync(join(job.work, 'result'), 'utf8'), 'ok\n');
});

test('sends failed checks back to the agent', async () => {
  const {run, prompts} = setup([finish(), bash('echo ok > result'), finish('done', 'Fixed it.')]);
  const report = await run({checks: ['cat result']});
  assert.equal(report.status, 'done');
  assert.equal(report.summary, 'Fixed it.');
  assert.match(prompts[1], /These checks fail[\s\S]*No such file/);
});

test('gives up when the checks keep failing', async () => {
  const {run, faux} = setup([finish(), finish(), finish(), finish(), finish()]);
  const report = await run();
  assert.equal(report.status, 'checks failed');
  assert.equal(report.checks[0].passed, false);
  assert.equal(faux.state.callCount, 4);
});

test('a question for a person ends the run without checks', async () => {
  const {run} = setup([finish('blocked', 'Which file?')]);
  const report = await run();
  assert.equal(report.status, 'blocked');
  assert.equal(report.summary, 'Which file?');
  assert.deepEqual(report.checks, []);
});

test('a question after failed checks does not report those checks', async () => {
  const {run} = setup([finish(), finish('blocked', 'Which file?')]);
  const report = await run();
  assert.equal(report.status, 'blocked');
  assert.deepEqual(report.checks, []);
});

test('keeps only the end of a long check output', async () => {
  const {run} = setup([finish()]);
  const report = await run({checks: ['yes | head -c 300000; echo; echo the end']});
  assert.ok(report.checks[0].output.length < 11_000);
  assert.match(report.checks[0].output, /^\[start cut off\][\s\S]*the end\n$/);
});

test('an agent that just stops is asked to go on', async () => {
  const {run, prompts} = setup([say('I will now write the file.'), bash('echo ok > result'), finish()]);
  assert.equal((await run()).status, 'done');
  assert.match(prompts[1], /without calling `finish`/);
});

test('out of time stops the run, and the session goes on with the same work', async () => {
  const {job, run, script, prompts} = setup([bash('echo started > result; sleep 60')]);
  const started = Date.now();
  const report = await run({milliseconds: 1_500});
  assert.equal(report.status, 'stopped');
  assert.equal(report.summary, 'Out of time.');
  assert.ok(Date.now() - started < 10_000);

  script([bash('echo ok > result'), finish()]);
  assert.equal((await run()).status, 'done');
  // The conversation went on: the task was not sent a second time.
  assert.ok(prompts.every((prompt) => prompt === prompts[0]), prompts.join('\n'));
  assert.equal(readFileSync(join(job.work, 'result'), 'utf8'), 'ok\n');
});

test('an error that is not a limit fails the run', async () => {
  const {run} = setup([finish()]);
  await assert.rejects(run({session: '/dev/null/session'}));
});

test('out of money stops the run, and the next run gets its own budget', async () => {
  const {run, script, faux} = setup([bash('sleep 60'), finish()], 5);
  const started = Date.now();
  const report = await run();
  assert.equal(report.status, 'stopped');
  assert.match(report.summary, /^Spent \$[\d.]+, and the limit is \$1\.00\.$/);
  assert.equal(report.cost, 5);
  assert.equal(faux.state.callCount, 1);
  assert.ok(Date.now() - started < 10_000);

  // The five dollars from before would already be over this limit.
  script([finish('blocked', 'Which file?')]);
  const next = await run({maxCost: 5.5});
  assert.equal(next.status, 'blocked');
  assert.equal(next.cost, 10);
});

test('a repair is not started without money for it', async () => {
  const {run, faux} = setup([finish(), finish(), finish()], 5);
  const report = await run();
  assert.equal(report.status, 'stopped');
  assert.match(report.summary, /^Spent \$5\.00/);
  assert.equal(report.checks[0].passed, false);
  assert.equal(faux.state.callCount, 1);
});

test('a new task replaces work that was stopped half way', async () => {
  const {run, script, prompts} = setup([bash('sleep 60')]);
  await run({milliseconds: 1_000});
  script([bash('echo ok > result'), finish()]);
  assert.equal((await run({task: 'Do this instead'})).status, 'done');
  assert.match(prompts[1], /Do this instead/);
});

test('a new task that had no time to start still replaces the old one', async () => {
  const {run, script, prompts} = setup([bash('sleep 60')]);
  await run({milliseconds: 1_000});
  script([]);
  assert.equal((await run({task: 'Do this instead', milliseconds: 0})).status, 'stopped');
  prompts.length = 0;
  let seen = '';
  script([bash('echo ok > result'), (context) => { seen = JSON.stringify(context.messages); return finish(); }]);
  assert.equal((await run({task: 'Do this instead'})).status, 'done');
  assert.match(seen, /Do this instead/);
  assert.ok(!prompts.some((prompt) => prompt.includes('Write ok')), prompts.join('\n'));
});

test('an amount of dollars arrives as a number or as text', () => {
  assert.deepEqual(['2', '"2"', '0.5'].map(readDollars), [2, 2, 0.5]);
  for (const wrong of ['0', '-1', '"two"', 'null', '', '1e999']) assert.throws(() => readDollars(wrong), /not an amount/);
});

test('a failed model stops the run, and the session goes on after it', async () => {
  const {run, script, prompts} = setup([say('', {stopReason: 'error', errorMessage: 'invalid api key'})]);
  const report = await run();
  assert.equal(report.status, 'stopped');
  assert.match(report.summary, /invalid api key/);
  script([bash('echo ok > result'), finish()]);
  assert.equal((await run()).status, 'done');
  assert.match(prompts.at(-1)!, /interrupted/);
});

test('a session takes a new task and remembers the old one', async () => {
  const {job, run, script} = setup([bash('echo ok > result'), finish()]);
  await run();
  let roles: string[] = [];
  let text = '';
  script([(context) => { roles = context.messages.map(({role}) => role); text = JSON.stringify(context.messages); return finish('done', 'Second.'); }]);
  const report = await run({task: 'Now fix the finding'});
  assert.equal(report.summary, 'Second.');
  assert.equal(roles.filter((role) => role === 'user').length, 2);
  assert.match(text, /Write ok[\s\S]*Now fix the finding/);
  assert.ok(job.session);
});

test('the markdown fits in a GitHub comment', () => {
  const checks = Array.from({length: 100}, () => ({command: 'x'.repeat(1_000), passed: false, output: ''}));
  assert.ok(toMarkdown({status: 'done', summary: 's'.repeat(100_000), checks, cost: 1}).length < 65_536);
});
