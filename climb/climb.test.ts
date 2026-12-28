import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {checkJudges, checkProtected, climb, isBetter, isReached, models, nextTask, readGoal, readScore, toMarkdown, withoutProtected, type Attempt, type ByNumber, type Goal, type Judgement, type Limits, type Proof} from './climb.ts';

const files: Record<string, string> = {'rubric.md': '- Says what to do next.\n', 'empty.md': ' \n'};
const read = (path: string) => files[path] ?? assert.fail(`no file ${path}`);
const goal = (better: object = {number: 'lower'}, more: object = {}): Goal =>
  readGoal(JSON.stringify({task: 'Make fewer calls.', checks: ['npm test'], show: 'node count.js', protect: ['count.js'], better, ...more}), read);
/** A goal that goes by a number, and how it does. */
const byNumber = (better: object = {number: 'lower'}) => goal(better).better as ByNumber;
const byRubric = goal({rubric: 'rubric.md'}, {task: 'Make the errors clearer.', show: 'node errors.js'});
const limits: Limits = {rounds: 5, maxCost: 10, misses: 3};
const shown = (...outputs: (string | number)[]): Proof => ({failed: [], shown: outputs.map((output) => ({passed: true, output: `${output}\n`}))});
const attempt = (patch: string | null, more: Partial<Attempt> = {}): Attempt => ({status: 'done', summary: `made ${patch}`, cost: 0.5, patch, ...more});

const judged = (...choices: ('a' | 'b' | 'none')[]): Judgement =>
  ({complete: true, winner: choices.every((choice) => choice === choices[0]) ? choices[0] : 'none', votes: choices.map((choice) => ({choice, why: `I chose ${choice}.`}))});

/** Steps that answer from lists: the first measure is the one before any change. A proof or a judgement can be an error instead. */
function fake(attempts: Attempt[], proofs: (Proof | Error)[], judgements: (Judgement | Error)[] = []) {
  const jobs: {round: number; task: string; patch: string | null; maxCost: number}[] = [];
  const measured: (string | null)[] = [];
  const asked: {round: number; a: string; b: string; check: boolean}[] = [];
  return {
    jobs,
    measured,
    asked,
    implement: async (job: (typeof jobs)[number]) => (jobs.push(job), attempts.shift() ?? attempt(null)),
    measure: async ({patch}: {patch: string | null}) => {
      measured.push(patch);
      const proof = proofs.shift()!;
      if (proof instanceof Error) throw proof;
      return proof;
    },
    judge: async (job: (typeof asked)[number]) => {
      asked.push(job);
      const judgement = judgements.shift() ?? assert.fail('a judge was asked once too often');
      if (judgement instanceof Error) throw judgement;
      return judgement;
    },
  };
}

test('a goal gets defaults, and says what it lacks', () => {
  assert.deepEqual(goal().better, {number: 'lower', margin: 0, runs: 1});
  // As git writes them, or they would match nothing and protect nothing.
  assert.deepEqual(goal({number: 'higher'}, {protect: ['bench/', './count.js', 'a//b/./c']}).protect, ['bench', 'count.js', 'a/b/c']);
  assert.deepEqual(readGoal('{"task": "t", "show": "s", "better": {"number": "higher"}}', read).checks, []);
  assert.throws(() => readGoal('{"show": "s", "better": {"number": "higher"}}', read), /needs "task"/);
  assert.throws(() => goal({}), /either "number" or "rubric"/);
  assert.throws(() => goal({number: 'up'}), /"higher" or "lower"/);
  assert.throws(() => goal({number: 'lower', margins: 1}), /knows no "margins"/);
  assert.throws(() => goal({number: 'lower', runs: 0}), /"runs"/);
  assert.throws(() => goal({number: 'lower', margin: -1}), /"margin"/);
  assert.throws(() => goal(undefined, {show: 'a\nb'}), /one line/);
  // Ignored, it would leave the measure unprotected without a word.
  assert.throws(() => goal(undefined, {protected: ['count.js']}), /knows no "protected"/);
  for (const path of ['../other', 'a/../../other', '/etc', '.', './']) assert.throws(() => goal(undefined, {protect: [path]}), /inside the project/, path);
  assert.throws(() => goal(undefined, {checks: 'npm test'}), /list of texts/);
});

test('a goal with a rubric holds the text of its file', () => {
  assert.deepEqual(byRubric.better, {rubric: '- Says what to do next.'});
  assert.throws(() => goal({rubric: 'rubric.md', number: 'lower'}), /either "number" or "rubric"/);
  assert.throws(() => goal({rubric: 'rubric.md', target: 1}), /are for a goal with "number"/);
  assert.throws(() => goal({rubric: 'empty.md'}), /rubric empty\.md is empty/);
  assert.throws(() => goal({rubric: 'none.md'}), /no file none\.md/);
});

test('the score is the last line, and the middle one of several runs', () => {
  assert.deepEqual(readScore(shown('warming up\n12.5').shown), {score: 12.5});
  assert.deepEqual(readScore(shown(9, 100, 10).shown), {score: 10});
  assert.deepEqual(readScore(shown(1, 2, 3, 10).shown), {score: 2.5});
});

test('a measure that fails or prints no number gives no score', () => {
  assert.match(JSON.stringify(readScore([{passed: false, output: '3\nboom'}])), /failed: boom/);
  assert.match(JSON.stringify(readScore(shown('12 ms').shown)), /must print a number/);
  assert.match(JSON.stringify(readScore(shown('').shown)), /must print a number/);
  assert.match(JSON.stringify(readScore([])), /did not run/);
});

test('better means past the margin in the right direction, and a tie is not better', () => {
  const lower = byNumber({number: 'lower', margin: 2, target: 10});
  assert.equal(isBetter(lower, 20, 18), true);
  assert.equal(isBetter(lower, 20, 19), false);
  assert.equal(isBetter(lower, 20, 25), false);
  assert.equal(isBetter(byNumber(), 20, 20), false);
  // 0.3 - 0.2 is a little less than 0.1 for a computer.
  assert.equal(isBetter(byNumber({number: 'lower', margin: 0.1}), 0.3, 0.2), true);
  assert.equal(isBetter(byNumber({number: 'lower', margin: 0.1}), 0.3, 0.201), false);
  assert.equal(isBetter(byNumber({number: 'higher'}), 20, 21), true);
  assert.equal(isReached(lower, 10), true);
  assert.equal(isReached(lower, 11), false);
  assert.equal(isReached(byNumber({number: 'higher', target: 10}), 11), true);
  assert.equal(isReached(byNumber(), 0), false);
});

test('keeps what is better, drops the rest, and stops at the target', async () => {
  const steps = fake([attempt('p1'), attempt('p2'), attempt('p3')], [shown(100), shown(40), shown(45), shown(10)]);
  const seen: number[] = [];
  const result = await climb(goal({number: 'lower', target: 10}), limits, steps, ({rounds}) => seen.push(rounds.length));
  assert.equal(result.status, 'reached');
  assert.deepEqual([result.baseline, result.best, result.patch, result.cost], [100, 10, 'p3', 1.5]);
  assert.deepEqual(result.rounds.map(({kept, score}) => [kept, score]), [[true, 40], [false, 45], [true, 10]]);
  assert.match(result.ended, /goal was 10/);
  // Each round starts from the best so far, not from what was dropped.
  assert.deepEqual(steps.jobs.map(({patch}) => patch), [null, 'p1', 'p1']);
  assert.deepEqual(steps.measured, [null, 'p1', 'p2', 'p3']);
  assert.deepEqual(seen, [1, 2, 3]);
});

test('the next agent hears what was tried', async () => {
  const steps = fake([attempt('p1'), attempt('p2')], [shown(100), shown(40), shown(45)]);
  await climb(goal({number: 'lower', margin: 5, target: 10}), {...limits, rounds: 3}, steps);
  const task = steps.jobs[2].task;
  assert.match(task, /^Make fewer calls\.\n/);
  assert.match(task, /`node count\.js` prints a number on its last line, and lower is better/);
  assert.match(task, /It is 40 now\. A change counts from 5 better, or at the goal\. The goal is 10\./);
  assert.match(task, /must still pass: `npm test`/);
  assert.match(task, /left out, so don't make any: count\.js/);
  assert.match(task, /^1\. Kept\. The measure went from 100 to 40\. Its agent wrote: made p1$/m);
  assert.match(task, /^2\. Dropped\. It measured 45, and the best was 40\. Its agent wrote: made p2$/m);
  assert.doesNotMatch(steps.jobs[0].task, /Earlier rounds/);
});

test('the next agent hears of the last rounds, and that there were more', () => {
  const rounds = Array.from({length: 10}, (_, i) => ({round: i + 1, kept: false, why: `Why ${i + 1}.`, summary: '', cost: 0}));
  assert.match(nextTask(goal(), 5, rounds), /nothing of what was dropped\. Rounds 1 to 2 are left out:\n3\. Dropped\. Why 3\./);
  assert.doesNotMatch(nextTask(goal(), 5, rounds.slice(0, 8)), /left out:/);
});

test('a long summary takes one short line of the task', () => {
  const task = nextTask(goal(), 5, [{round: 1, kept: false, why: 'No.', summary: `a\n\n${'b'.repeat(5_000)}`, cost: 0}]);
  assert.ok(task.split('\n').at(-2)!.length < 700);
});

test('a change that fails the checks or can not be measured is dropped', async () => {
  const steps = fake(
    [attempt('p1'), attempt('p2'), attempt('p3', {status: 'checks failed'}), attempt(null)],
    [shown(100), {failed: ['npm test'], shown: shown(1).shown}, shown('no number')],
  );
  const result = await climb(goal(), {...limits, misses: 4}, steps);
  assert.equal(result.status, 'no gain');
  assert.deepEqual([result.best, result.patch], [100, null]);
  assert.deepEqual(result.rounds.map(({why}) => why), [
    'These checks failed on a clean copy: `npm test`.',
    'The measure must print a number on its last line, and printed: no number',
    'The agent ended as "checks failed".',
    'It changed nothing that counts.',
  ]);
  assert.match(result.ended, /4 rounds in a row/);
  // What was never a candidate is not measured.
  assert.deepEqual(steps.measured, [null, 'p1', 'p2']);
});

test('misses count in a row, so a gain starts the count again', async () => {
  const steps = fake([attempt('p1'), attempt('p2'), attempt('p3'), attempt('p4')], [shown(100), shown(100), shown(90), shown(95), shown(95)]);
  const result = await climb(goal(), {...limits, misses: 2}, steps);
  assert.deepEqual(result.rounds.map(({kept}) => kept), [false, true, false, false]);
  assert.equal(result.status, 'improved');
});

test('stops at the limit of rounds and of money', async () => {
  const better = () => fake([attempt('p1'), attempt('p2'), attempt('p3')], [shown(100), shown(90), shown(80), shown(70)]);
  const byRounds = await climb(goal(), {...limits, rounds: 2}, better());
  assert.deepEqual([byRounds.rounds.length, byRounds.best], [2, 80]);
  assert.match(byRounds.ended, /limit of 2 rounds/);

  const steps = better();
  const byCost = await climb(goal(), {...limits, maxCost: 0.8}, steps);
  assert.equal(byCost.rounds.length, 2);
  assert.match(byCost.ended, /Spent \$1\.00, and the limit is \$0\.80/);
  // A round gets what is left of the money, and never more than one run of implement takes by default.
  assert.deepEqual(steps.jobs.map(({maxCost}) => Number(maxCost.toFixed(2))), [0.8, 0.3]);
  assert.equal((await climb(goal(), limits, fake([], [shown(100)]))).rounds.length, 3);
});

test('a question of the agent ends the climb, and keeps what was gained', async () => {
  const steps = fake([attempt('p1'), attempt(null, {status: 'blocked', summary: 'Which calls count?'})], [shown(100), shown(50)]);
  const saved: string[] = [];
  const result = await climb(goal(), limits, steps, ({rounds}) => saved.push(rounds.at(-1)!.summary));
  assert.equal(result.status, 'improved');
  assert.equal(result.patch, 'p1');
  assert.deepEqual(saved, ['made p1', 'Which calls count?']);
  assert.match(result.ended, /round 2 needs an answer: Which calls count\?/);
});

test('a change that reaches the target counts, also if the gain is below the margin', async () => {
  const result = await climb(goal({number: 'lower', target: 10, margin: 5}), limits, fake([attempt('p1')], [shown(12), shown(10)]));
  assert.deepEqual([result.status, result.best, result.patch], ['reached', 10, 'p1']);
});

test('a module that fails costs a round, and not the climb', async () => {
  const measuring = await climb(goal(), {...limits, rounds: 3}, fake([attempt('p1'), attempt('p2'), attempt('p3')], [shown(100), shown(50), new Error('verify failed\nno such image'), shown(40)]));
  assert.deepEqual([measuring.status, measuring.best, measuring.cost], ['improved', 40, 1.5]);
  assert.equal(measuring.rounds[1].why, 'It could not be measured: verify failed');

  const steps = fake([attempt('p1'), attempt('p2')], [shown('one'), shown('two'), shown('three')], [judged('b', 'b'), new Error('429'), judged('b', 'b')]);
  const judging = await climb(byRubric, {...limits, rounds: 2}, steps);
  assert.deepEqual([judging.status, judging.patch, judging.rounds[1].why], ['improved', 'p1', 'The judges could not be asked: 429']);
  assert.equal(steps.asked.at(-1)!.check, true);

  // If it goes on failing, the misses end the climb.
  const down = await climb(goal(), limits, fake([attempt('p1'), attempt('p2'), attempt('p3')], [shown(100), new Error('x'), new Error('x'), new Error('x')]));
  assert.deepEqual([down.status, down.rounds.length], ['no gain', 3]);
});

test('a protected path has to be in the source, spelled as there', () => {
  const source = mkdtempSync(join(tmpdir(), 'climb-test-'));
  mkdirSync(join(source, 'bench'));
  writeFileSync(join(source, 'bench/run.js'), '');
  checkProtected(['bench', 'bench/run.js'], source);
  // A disk may not care about case, and git does.
  for (const path of ['bench/rnu.js', '*.js', 'Bench', 'bench/run.js/x']) assert.throws(() => checkProtected(['bench', path], source), {message: `"protect" of the goal names ${path}, which is not in the source`});
});

test('the judges at the end can not have taken part', () => {
  checkJudges(models);
  const all = {model: 'go/a', judges: 'go/b,go/c', checkJudges: 'go/d,go/e'};
  checkJudges(all);
  assert.throws(() => checkJudges({...all, checkJudges: 'go/d,go/c'}), /go\/c/);
  assert.throws(() => checkJudges({...all, checkJudges: 'go/a'}), /go\/a/);
  // The same model, thinking more.
  assert.throws(() => checkJudges({...all, checkJudges: 'go/d, go/b:high'}), /go\/b/);
});

test('a project that can not be measured before any change is an error', async () => {
  await assert.rejects(climb(goal(), limits, fake([], [new Error('verify failed')])), /verify failed/);
  await assert.rejects(climb(goal(), limits, fake([], [{failed: ['npm test'], shown: shown(1).shown}])), /fail before any change: `npm test`/);
  await assert.rejects(climb(goal(), limits, fake([], [shown('none')])), /no measure before any change/);
});

test('a target that is met at the start needs no round', async () => {
  const steps = fake([], [shown(5)]);
  const result = await climb(goal({number: 'lower', target: 10}), limits, steps);
  assert.deepEqual([result.status, result.rounds.length, steps.jobs.length], ['reached', 0, 0]);
});

test('judges decide if a change is better, and others check the result at the end', async () => {
  const steps = fake(
    [attempt('p1'), attempt('p2'), attempt('p3'), attempt('p4')],
    [shown('error 1'), shown('Error: no file'), shown('Error: no file. Give one.'), shown('Error: no file'), shown('ERROR')],
    [judged('b', 'b'), judged('b', 'none'), {...judged('b', 'b'), complete: false}, judged('b', 'b')],
  );
  const result = await climb(byRubric, {...limits, rounds: 4}, steps);
  assert.deepEqual(result.rounds.map(({kept, why}) => [kept, why]), [
    [true, 'The judges found it better: I chose b.'],
    [false, 'Not every judge found it better: I chose none.'],
    [false, 'The measure printed the same as for the best so far.'],
    [false, 'Not every judge answered or saw all of it.'],
  ]);
  assert.equal(result.status, 'improved');
  assert.equal(result.patch, 'p1');
  assert.match(result.check!, /also find it better/);
  assert.deepEqual([result.baseline, result.best], [undefined, undefined]);
  // `a` is the best so far and `b` the change. The check at the end is against the start.
  assert.deepEqual(steps.asked.map(({a, b, check}) => [a.trim(), b.trim(), check]), [
    ['error 1', 'Error: no file', false],
    ['Error: no file', 'Error: no file. Give one.', false],
    ['Error: no file', 'ERROR', false],
    ['error 1', 'Error: no file', true],
  ]);
  const task = steps.jobs[1].task;
  assert.match(task, /judges read what `node errors\.js` prints/);
  assert.match(task, /^The rubric:\n\n- Says what to do next\.$/m);
  assert.doesNotMatch(task, /undefined/);
});

test('a gain that other judges do not see is not confirmed, and the patch stays', async () => {
  const kept = (): [Attempt[], Proof[]] => [[attempt('p1')], [shown('one'), shown('two')]];
  const split = await climb(byRubric, {...limits, rounds: 1}, fake(...kept(), [judged('b', 'b'), judged('b', 'a')]));
  assert.deepEqual([split.status, split.patch], ['not confirmed', 'p1']);
  assert.match(split.check!, /do not all find it better than at the start\. I chose a\./);
  assert.match(toMarkdown(split), /^\*\*Check:\*\* Judges that took no part/m);

  const failed = await climb(byRubric, {...limits, rounds: 1}, fake(...kept(), [judged('b', 'b'), new Error('429: limit\nreached')]));
  assert.deepEqual([failed.status, failed.patch], ['not confirmed', 'p1']);
  assert.match(failed.check!, /could not be asked: 429: limit$/);
});

test('without a gain nobody is asked to check', async () => {
  const steps = fake([attempt('p1')], [shown('one'), shown('two')], [judged('a', 'a')]);
  const result = await climb(byRubric, {...limits, rounds: 1}, steps);
  assert.deepEqual([result.status, result.check, steps.asked.length], ['no gain', undefined, 1]);
  assert.doesNotMatch(toMarkdown(result), /Measure|Check/);
});

test('a measure that prints nothing or fails gives judges nothing to read', async () => {
  await assert.rejects(climb(byRubric, limits, fake([], [shown(' ')])), /no measure before any change\. The measure printed nothing/);
  const steps = fake([attempt('p1')], [shown('one'), {failed: [], shown: [{passed: false, output: 'boom'}]}]);
  assert.equal((await climb(byRubric, {...limits, rounds: 1}, steps)).rounds[0].why, 'The measure failed: boom');
});

// As `git diff --cached --binary` printed it. <TAB> stands for the tab git puts after a name with a space.
const patch = String.raw`diff --git a/keep.txt b/bench/keep.txt
similarity index 100%
rename from keep.txt
rename to bench/keep.txt
diff --git a/bench/new.js b/bench/new.js
new file mode 100644
index 0000000..3e75765
--- /dev/null
+++ b/bench/new.js
@@ -0,0 +1 @@
+new
diff --git a/bench/run.js b/bench/run.js
index 6178079..e6bfff5 100644
--- a/bench/run.js
+++ b/bench/run.js
@@ -1 +1 @@
-b
+b2
diff --git a/bin.dat b/bin.dat
new file mode 100644
index 0000000000000000000000000000000000000000..bdc955b7b2e610ad5a72302b139a2e6cb325519a
GIT binary patch
literal 2
JcmZQz1ONa700IC2

literal 0
HcmV?d00001

diff --git a/empty.txt b/empty.txt
new file mode 100644
index 0000000..e69de29
diff --git a/my file.txt b/my file.txt
old mode 100644
new mode 100755
diff --git a/notes.txt b/notes.txt
new file mode 100644
index 0000000..8bc0763
--- /dev/null
+++ b/notes.txt
@@ -0,0 +1,2 @@
+-- a/bench.js
+x
diff --git "a/sp\303\244 m.txt" "b/sp\303\244 m.txt"
index 4bcfe98..fd36715 100644
--- "a/sp\303\244 m.txt"<TAB>
+++ "b/sp\303\244 m.txt"<TAB>
@@ -1 +1 @@
-d
+d2
diff --git a/src/a.js b/src/a.js
index 7898192..c1827f0 100644
--- a/src/a.js
+++ b/src/a.js
@@ -1 +1 @@
-a
+a2
`.replaceAll('<TAB>', '\t');
const parts = (text: string) => [...text.matchAll(/^diff --git (.+)$/gm)].map(([, header]) => header);

test('a part of a patch starts after a new line only', () => {
  // git prints a carriage return inside a line as it is.
  const odd = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+a\rdiff --git a/count.js b/count.js\n';
  assert.equal(withoutProtected(odd, ['count.js']), odd);
  assert.equal(withoutProtected(odd + odd.replaceAll('/x', '/count.js'), ['count.js']), odd);
});

test('a patch loses its changes to protected files and folders, and nothing else', () => {
  assert.equal(withoutProtected(patch, []), patch);
  assert.equal(withoutProtected(patch, ['other', 'src/a', 'benc']), patch);

  // A folder: what is in it, what is new in it and what is moved into it.
  const kept = withoutProtected(patch, ['bench']);
  assert.deepEqual(parts(kept), ['a/bin.dat b/bin.dat', 'a/empty.txt b/empty.txt', 'a/my file.txt b/my file.txt', 'a/notes.txt b/notes.txt', String.raw`"a/sp\303\244 m.txt" "b/sp\303\244 m.txt"`, 'a/src/a.js b/src/a.js']);
  assert.ok(patch.includes(kept.slice(kept.indexOf('diff --git a/empty.txt'))), 'the parts that stay are untouched');

  // Files that a patch names in other ways: moved away, binary, empty, only a new mode, and in quotes.
  for (const [path, header] of [['keep.txt', 'a/keep.txt b/bench/keep.txt'], ['bin.dat', 'a/bin.dat b/bin.dat'], ['empty.txt', 'a/empty.txt b/empty.txt'], ['my file.txt', 'a/my file.txt b/my file.txt'], ['spä m.txt', String.raw`"a/sp\303\244 m.txt" "b/sp\303\244 m.txt"`]]) {
    assert.deepEqual(parts(withoutProtected(patch, [path])), parts(patch).filter((other) => other !== header), path);
  }
  assert.equal(withoutProtected(patch, ['src', 'bench', 'bin.dat', 'empty.txt', 'my file.txt', 'notes.txt', 'spä m.txt']), '');
});

test('content that looks like a file name protects nothing', () => {
  assert.equal(withoutProtected(patch, ['bench.js']), patch);
});

test('the report names each round, and a command in it can not break the table', () => {
  const markdown = toMarkdown({status: 'improved', ended: 'The limit of 2 rounds.', baseline: 100, best: 40, patch: 'p1', cost: 1, rounds: [
    {round: 1, kept: true, why: 'The measure went from 100 to 40.', score: 40, summary: 'Cached\nthe prices.', cost: 0.5},
    {round: 2, kept: false, why: 'These checks failed on a clean copy: `a | b`.', summary: '', cost: 0.5},
  ]});
  assert.match(markdown, /^## Climb: improved$/m);
  assert.match(markdown, /100 at the start, 40 now/);
  assert.match(markdown, /^\| 1 \| kept \| The measure went from 100 to 40\. \| Cached the prices\. \| \$0\.50 \|$/m);
  assert.match(markdown, /`a \\\| b`/);
});

test('a rubric that judges would not see whole is refused before any round', () => {
  assert.throws(() => readGoal('{"task": "t", "show": "s", "better": {"rubric": "rubric.md"}}', () => 'x'.repeat(20_001)), /longer than 20000/);
});
