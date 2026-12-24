import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxAssistantMessage, fauxProvider, fauxToolCall, type FauxResponseStep} from '@earendil-works/pi-ai/providers/faux';
import {implement, isTimeUp, toMarkdown, type Job} from './implement.ts';

const finish = (outcome = 'done', summary = 'Did it.') => fauxAssistantMessage(fauxToolCall('finish', {outcome, summary}), {stopReason: 'toolUse'});
const bash = (command: string) => fauxAssistantMessage(fauxToolCall('bash', {command}), {stopReason: 'toolUse'});

/** A project folder and a model that gives the scripted replies. `prompts` holds the last user message of each request. */
function setup(replies: FauxResponseStep[]) {
  const faux = fauxProvider();
  const prompts: string[] = [];
  const script = (steps: FauxResponseStep[]) => faux.setResponses(steps.map((step): FauxResponseStep => (context, options, state, model) => {
    prompts.push(JSON.stringify(context.messages.filter(({role}) => role === 'user').at(-1)?.content));
    return typeof step === 'function' ? step(context, options, state, model) : step;
  }));
  script(replies);
  const models = createModels();
  models.setProvider(faux.provider);
  const {provider, id: modelId} = faux.getModel();
  const job: Job = {
    task: 'Write ok', checks: ['grep -q ok result'], model: {provider, modelId},
    work: mkdtempSync(join(tmpdir(), 'work-')), session: mkdtempSync(join(tmpdir(), 'session-')), milliseconds: 20_000,
  };
  return {job, prompts, script, faux, run: (changes: Partial<Job> = {}) => implement({...job, ...changes}, models)};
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
  const {run, prompts} = setup([fauxAssistantMessage('I will now write the file.'), bash('echo ok > result'), finish()]);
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

test('an unrelated error after the deadline is not a timeout', async () => {
  const timeUp = AbortSignal.timeout(1);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(isTimeUp(timeUp.reason, timeUp), true);
  assert.equal(isTimeUp(new Error('disk full'), timeUp), false);
  assert.equal(isTimeUp(undefined, new AbortController().signal), false);
});

test('a failed model stops the run, and the session goes on after it', async () => {
  const {run, script, prompts} = setup([fauxAssistantMessage('', {stopReason: 'error', errorMessage: 'invalid api key'})]);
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
