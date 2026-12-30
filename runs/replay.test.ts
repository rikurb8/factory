import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {fakeDagger, temporary} from './faux.ts';
import {newRun, record, type Factory} from './record.ts';
import {howItEnded, replay, toTable, type Options} from './replay.ts';

// Each module answers with what it got and with the prompt of the version that runs. A prompt of "fail" fails.
const runs = fakeDagger(`
  const read = (path) => path && fs.existsSync(path) ? fs.readFileSync(path, 'utf8') : '';
  const prompt = read('modules/' + module + '/prompt');
  console.log(process.cwd());
  if (prompt === 'fail') process.exit(1);
  fs.mkdirSync(out + '/session', {recursive: true});
  const write = (name, value) => fs.writeFileSync(out + '/' + name, typeof value === 'string' ? value : JSON.stringify(value));
  if (module === 'implement') {
    write('report.json', {status: 'done', cost: 0.5});
    write('change.patch', '--- a/x\\n+++ b/x\\n+' + [prompt, read(flags.task), read(flags.source + '/a.js'), read(flags.patch), flags.model].join(' ') + '\\n');
    write('session/notes', prompt);
  }
  if (module === 'verify') write('verify.json', {passed: read(flags.patch).includes('good')});
  if (module === 'review') write('review.json', {complete: true, proposal: {action: 'merge'}, titles: [prompt + ' saw ' + read(flags.diff)]});
`);
/** A checkout of Factory with a prompt for each module. */
function factoryWith(prompts: Record<string, string>): Factory {
  const root = temporary();
  for (const [module, prompt] of Object.entries(prompts)) {
    mkdirSync(join(root, 'modules', module), {recursive: true});
    writeFileSync(join(root, 'modules', module, 'prompt'), prompt);
    writeFileSync(join(root, 'modules', module, 'main.dang'), module === 'implement' ? '    maxCost: Float! = 2.0,\n' : '');
  }
  return {root};
}
const old = factoryWith({implement: 'good', verify: '', review: 'old', gate: ''});
const said: string[] = [];
const again = (path: string, options: Partial<Options> = {}) => {
  said.length = 0;
  return replay(path, {times: 2, factory: old, say: (text) => said.push(text), ...options});
};
const files = temporary();
for (const [name, text] of Object.entries({task: 'the task', other: 'another task', diff: 'the diff'})) writeFileSync(join(files, name), text);
mkdirSync(join(files, 'source'));
writeFileSync(join(files, 'source/a.js'), 'the source');

/** Calls modules one after the other in a run of their own. A flag can name a file of an earlier step. */
async function recorded(steps: [module: string, flags: Record<string, string>][], by: 'call' | 'climb' = 'call') {
  const run = newRun('run', {by})!;
  for (const [module, flags] of steps) {
    const whole = Object.entries(flags).map(([flag, value]) => [flag, /^\d\d-/.test(value) ? join(runs, run, value) : value.startsWith('/') ? join(files, value) : value]);
    assert.equal((await record({module, run, factory: old, flags: Object.fromEntries(whole)})).why, undefined);
  }
  return run;
}

test('runs a step with its recorded version and flags, next to this checkout and other flags', async () => {
  const run = await recorded([['implement', {task: '/task', source: '/source', model: 'one'}]]);
  // What it was recorded from is gone by now.
  writeFileSync(join(files, 'source/a.js'), 'something else');
  const before = readdirSync(join(runs, run), {recursive: true});
  const {out, rows} = await again(`${run}/01-implement`, {factory: factoryWith({implement: 'better'}), flags: {model: 'two', task: join(files, 'other')}});
  writeFileSync(join(files, 'source/a.js'), 'the source');

  assert.deepEqual(rows.map(({side, try: n, ended, cost}) => [side, n, ended, cost]), [
    ['as it was', 1, 'done, +1 -0 lines', 0.5], ['as it was', 2, 'done, +1 -0 lines', 0.5],
    ['as it is now', 1, 'done, +1 -0 lines', 0.5], ['as it is now', 2, 'done, +1 -0 lines', 0.5],
  ]);
  assert.deepEqual(rows.map(({folder}) => readFileSync(join(out, folder!, 'out/change.patch'), 'utf8').split('\n')[2]), [
    '+good the task the source  one', '+good the task the source  one', '+better another task the source  two', '+better another task the source  two',
  ]);
  assert.deepEqual(readdirSync(join(runs, run), {recursive: true}), before);
  assert.equal(said[0], '4 calls of 01-implement. The agents stop after about $8.00 in all.');
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'replay.json'), 'utf8')).rows, JSON.parse(JSON.stringify(rows)));
  assert.match(readFileSync(join(out, 'replay.md'), 'utf8'), /as it is now: .*`--model two`[\s\S]*\| 01-implement +\| as it was +\| 1 /);
  assert.equal(JSON.parse(readFileSync(join(out, 'run.json'), 'utf8')).replays, `${run}/01-implement`);
});

test('says before it starts how much agents may spend, and if nothing differs', async () => {
  const run = await recorded([['implement', {task: '/task', source: '/source', 'max-cost': '0.5'}], ['review', {diff: '/diff'}]]);
  await again(`${run}/01-implement`, {times: 1});
  assert.equal(said[0], '2 calls of 01-implement. The agents stop after about $1.00 in all.');
  assert.ok(said.some((text) => /Both sides are the same/.test(text)));
  await again(`${run}/02-review`, {onlyNew: true});
  assert.equal(said[0], '2 calls of 02-review. None of them runs an agent.');
  assert.ok(!said.some((text) => /Both sides/.test(text)));
});

test('a call that fails is a row, and a replay can be replayed', async () => {
  const run = await recorded([['review', {diff: '/diff'}]]);
  const {out, rows} = await again(join(runs, run, '01-review'), {times: 1, factory: factoryWith({review: 'fail'})});
  assert.deepEqual(rows.map(({ended}) => ended), ['merge - no risk given - old saw the diff', 'failed, see log']);
  const failed = await again(`${out.split('/').at(-1)}/${rows[1].folder}`, {onlyNew: true, times: 1});
  assert.equal(failed.rows[0].ended, 'merge - no risk given - old saw the diff');
});

test('refuses what it can not run again', async () => {
  const run = await recorded([['review', {diff: '/diff'}]]);
  await assert.rejects(again('nothing/01-review'), /there is no step/);
  await assert.rejects(again(run), /there is no step/);
  await assert.rejects(again(`${run}/01-review`, {flags: {diff: '/not/there'}}), /--diff: there is no/);
  const file = join(runs, run, '01-review/step.json');
  const step = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({...step, factory: {}}));
  await assert.rejects(again(`${run}/01-review`), /only --only-new works/);
  writeFileSync(file, JSON.stringify({...step, missing: ['diff']}));
  await assert.rejects(again(`${run}/01-review`), /--diff could not be recorded/);
});

test('onwards runs each later step that used the result, or a result of that', async () => {
  const run = await recorded([
    ['implement', {task: '/task', source: '/source'}],
    ['review', {diff: '/diff'}], // of something else
    ['verify', {source: '/source', patch: '01-implement/out/change.patch'}],
    ['implement', {task: '/other', source: '/source', patch: '01-implement/out/change.patch', session: '01-implement/out/session'}],
    ['review', {diff: '04-implement/out/change.patch'}],
  ]);
  const {out, rows} = await again(`${run}/01-implement`, {onwards: true, times: 1, factory: factoryWith({implement: 'worse', verify: '', review: 'new'})});
  assert.equal(said[0], '8 calls of 01-implement, 03-verify, 04-implement, 05-review. The agents stop after about $8.00 in all.');
  assert.deepEqual(rows.map(({step, side, ended}) => [step, side, ended.replace(/ - no risk given.*/s, '')]), [
    ['01-implement', 'as it was', 'done, +1 -0 lines'], ['01-implement', 'as it is now', 'done, +1 -0 lines'],
    ['03-verify', 'as it was', 'passed'], ['03-verify', 'as it is now', 'not passed'],
    ['04-implement', 'as it was', 'done, +3 -0 lines'], ['04-implement', 'as it is now', 'done, +3 -0 lines'],
    ['05-review', 'as it was', 'merge'], ['05-review', 'as it is now', 'merge'],
  ]);
  const read = (row: number, path: string) => readFileSync(join(out, rows[row].folder!, path), 'utf8');
  assert.equal(read(5, 'in/session/notes'), 'worse');
  assert.equal(read(5, 'in/patch'), read(1, 'out/change.patch'));
  assert.equal(read(7, 'in/diff'), read(5, 'out/change.patch'));
  assert.match(rows[7].ended, /new saw .*worse another task/s);
});

test('onwards counts a result also if a step in between returned the same, and says so', async () => {
  const verify: [string, Record<string, string>] = ['verify', {source: '/source'}];
  const run = await recorded([verify, verify, ['gate', {facts: '/diff', rules: '/diff', proof: '01-verify/out/verify.json'}]]);
  symlinkSync('nowhere', join(runs, run, '02-verify/out/link'));
  await again(`${run}/01-verify`, {onwards: true, times: 1});
  assert.equal(said[0], '4 calls of 01-verify, 03-gate. None of them runs an agent.');
  assert.ok(said.includes('03-gate may have used 02-verify and not 01-verify: they returned the same.'));
});

test('onwards leaves out what a failed step gave nothing to, and is only for runs of the command', async () => {
  const steps: Parameters<typeof recorded>[0] = [['implement', {task: '/task', source: '/source'}], ['implement', {task: '/other', source: '/source', patch: '01-implement/out/change.patch'}], ['review', {diff: '02-implement/out/change.patch'}]];
  const {rows} = await again(`${await recorded(steps)}/01-implement`, {onwards: true, onlyNew: true, times: 1, factory: factoryWith({implement: 'fail', review: 'new'})});
  assert.deepEqual(rows.map(({ended, folder}) => [ended, folder]), [
    ['failed, see log', '01-implement'],
    ['left out, because 01-implement gave no change.patch', undefined],
    ['left out, because 02-implement gave no change.patch', undefined],
  ]);
  await assert.rejects(again(`${await recorded(steps, 'climb')}/01-implement`, {onwards: true}), /only in runs of runs\/call\.ts/);
});

test('says how each module ended', () => {
  const ended = (module: string, name: string, result: object) => {
    const folder = temporary();
    writeFileSync(join(folder, name), JSON.stringify(result));
    writeFileSync(join(folder, 'change.patch'), '--- a/x\n+++ b/x\n@@ -1,2 +1 @@\n-old\n--- a list\n+new\n');
    return howItEnded(module, folder);
  };
  assert.deepEqual(ended('align', 'brief.json', {status: 'questions', cost: 0.1}), {ended: 'questions', cost: 0.1});
  assert.deepEqual(ended('implement', 'report.json', {status: 'stopped', cost: 0.1}), {ended: 'stopped, +1 -2 lines', cost: 0.1});
  assert.equal(ended('verify', 'verify.json', {passed: false}).ended, 'not passed');
  assert.equal(ended('review', 'review.json', {complete: false, proposal: {action: 'close'}, risk: {door: 'one-way', blastRadius: 'large'}, titles: ['[P1] a', '[P2] b']}).ended, 'close - one-way, large - incomplete - [P1] a; [P2] b');
  assert.equal(ended('judge', 'judge.json', {complete: true, winner: 'b'}).ended, 'b is better');
  assert.equal(ended('judge', 'judge.json', {complete: false, winner: 'none'}).ended, 'no winner - incomplete');
  assert.equal(ended('gate', 'gate.json', {verdict: 'merge'}).ended, 'merge');
  assert.match(ended('gate', 'other.json', {}).ended, /can't be read: .*gate\.json/);
});

test('text of a model can not break the table', () => {
  assert.equal(toTable([{step: '01-review', side: 'as it was', try: 1, seconds: 3, folder: '01-review', ended: 'a | b\nc'}]).split('\n')[2],
    '| 01-review | as it was | 1   |      | 3 s  | 01-review | a \\| b c |');
});

test('the command takes the flags of the module of the step', async () => {
  const run = await recorded([['review', {diff: '/diff'}]]);
  const command = (...args: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, 'replay.ts'), ...args], {encoding: 'utf8', cwd: files});
  const {stdout, stderr} = command(`${run}/01-review`, '--times', '1', '--only-new', '--diff', 'other');
  assert.match(stdout, /^1 call of 01-review\.[\s\S]*\| 01-review \| as it is now \| 1 .* saw another task \|/, stderr);
  assert.match(command(`${run}/01-review`, '--model', 'x').stderr, /Unknown option/);
  assert.match(command(`${run}/01-review`, '--times', '0').stderr, /--times/);
});
