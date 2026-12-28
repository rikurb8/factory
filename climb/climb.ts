// Improves a project towards a goal, round by round: an agent changes it, the change is measured on a clean copy, and it
// is kept only if it is better than the best so far. This file decides; run.ts calls the modules.
import {readdirSync} from 'node:fs';
import {join, posix} from 'node:path';
import {readRubric} from '../modules/judge/src/judge.ts';

/** The measure prints a number on its last line. `margin`: how much better a change must be to count. */
export type ByNumber = {number: 'higher' | 'lower'; margin: number; runs: number; target?: number};
/** Judges compare what the measure prints with the best so far, by this text. */
export type ByRubric = {rubric: string};
/**
 * - `checks`: commands that must pass, whatever the measure says.
 * - `show`: the command whose output is the measure.
 * - `protect`: files and folders a change can't touch, such as the measure itself.
 */
export type Goal = {task: string; checks: string[]; show: string; protect: string[]; better: ByNumber | ByRubric};
/** `misses`: this many rounds in a row without a gain end the climb. `maxCost` is in dollars, for all rounds. */
export type Limits = {rounds: number; maxCost: number; misses: number};

/** What an agent did in one round. `patch`: all kept changes and its own, or `null` if it added none. */
export type Attempt = {status: string; summary: string; cost: number; patch: string | null};
export type Shown = {passed: boolean; output: string};
/** `failed`: the checks that did not pass. `shown`: each run of the measure. */
export type Proof = {failed: string[]; shown: Shown[]};
/** What the judge module found. `winner` is `b` only if every judge chose it, whichever version it saw first. */
export type Judgement = {complete: boolean; winner: 'a' | 'b' | 'none'; votes: {choice: 'a' | 'b' | 'none'; why: string}[]};
export type Steps = {
  implement(job: {round: number; task: string; patch: string | null; maxCost: number}): Promise<Attempt>;
  /** Runs the checks and the measure, on the source alone or with a patch. */
  measure(job: {round: number; patch: string | null}): Promise<Proof>;
  /** Asks which is better by the rubric: `a` or `b`. `check`: ask judges that took no part in the rounds. */
  judge(job: {round: number; a: string; b: string; check: boolean}): Promise<Judgement>;
};

export type Round = {round: number; kept: boolean; why: string; score?: number; summary: string; cost: number};
/**
 * - `reached`: the measure is at the target.
 * - `improved`: better than at the start, and `patch` holds the change.
 * - `not confirmed`: the judges of the rounds found `patch` better, and the judges that checked it at the end did not.
 * - `no gain`: nothing was kept.
 *
 * `baseline` and `best` are there if the measure is a number, and `check` says what the judges at the end found.
 */
export type Result = {
  status: 'reached' | 'improved' | 'not confirmed' | 'no gain';
  ended: string; baseline?: number; best?: number; check?: string; patch: string | null; rounds: Round[]; cost: number;
};

// What one round may spend: the default of the implement module.
const maxRoundCost = 2;
const maxSummary = 600;
const maxHistory = 8;

/**
 * The models a climb uses if nothing else is said, as pi names them, with commas between several. `model` makes the changes,
 * `judges` judge the rounds, and `checkJudges` the result.
 */
export const models = {
  model: 'opencode-go/deepseek-v4.1-flash',
  judges: 'opencode-go/deepseek-v4.1-flash,opencode-go/minimax-m3.1-flash',
  checkJudges: 'opencode-go/glm-5.4,opencode-go/deepseek-v4-pro',
};

function fail(message: string): never {
  throw new Error(message);
}

/** Fails if a model that takes part in the rounds would also check the result, because it could have learned what pleases it. */
export function checkJudges({model, judges, checkJudges}: typeof models) {
  // pi takes a thinking level after the name, and with another one it is still the same model.
  const names = (list: string) => list.split(',').map((name) => name.trim().replace(/:(off|minimal|low|medium|high|xhigh|max)$/, ''));
  const both = names(checkJudges).filter((name) => names(`${model},${judges}`).includes(name));
  if (both.length) fail(`${both.join(', ')} can't check the result, because it takes part in the rounds: choose other --check-judges`);
}

/** Fails if a protected path is not in the source. It would protect nothing, and nobody would notice. */
export function checkProtected(protect: string[], source: string) {
  // By the names in each folder and not by opening the path: git cares about case, and a disk may not.
  const has = (folder: string, name: string) => readdirSync(folder, {withFileTypes: true}).some((entry) => entry.name === name);
  for (const path of protect) {
    const names = path.split('/');
    const there = names.every((name, i) => {
      try {
        return has(join(source, ...names.slice(0, i)), name);
      } catch {
        return false; // a file where the path has a folder
      }
    });
    if (!there) fail(`"protect" of the goal names ${path}, which is not in the source`);
  }
}

const fields = ['task', 'checks', 'show', 'protect', 'better'];

/** Reads a goal file, and says what is wrong with it. `read` gives the text of a file that the goal names. */
export function readGoal(json: string, read: (path: string) => string): Goal {
  const goal = JSON.parse(json);
  const unknown = Object.keys(goal).find((name) => !fields.includes(name));
  if (unknown) fail(`the goal knows no "${unknown}"`);
  const text = (name: string) => (typeof goal[name] === 'string' && goal[name].trim() ? goal[name] as string : fail(`the goal needs "${name}", a text`));
  const list = (name: string): string[] => {
    const value = goal[name] ?? [];
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item.trim())) fail(`"${name}" of the goal must be a list of texts`);
    return value;
  };
  const task = text('task');
  const show = text('show');
  const checks = list('checks');
  // The verify module takes one command per line.
  if ([show, ...checks].some((command) => command.includes('\n'))) fail('a command of the goal must be one line: put anything longer in a script');
  const protect = list('protect').map((path) => posix.normalize(path).replace(/\/+$/, '')); // as git writes them in a patch
  if (protect.some((path) => !path || path === '.' || path.startsWith('/') || path.split('/').includes('..'))) fail('"protect" of the goal takes paths inside the project');
  return {task, checks, show, protect, better: readBetter(goal.better ?? {}, read)};
}

function readBetter({number, margin, runs, target, rubric, ...others}: Record<string, unknown>, read: (path: string) => string): ByNumber | ByRubric {
  if (Object.keys(others).length) fail(`"better" of the goal knows no "${Object.keys(others)[0]}"`);
  if ((number === undefined) === (rubric === undefined)) fail('the goal needs "better" with either "number" or "rubric"');
  if (rubric !== undefined) {
    if (typeof rubric !== 'string' || !rubric.trim()) fail('"rubric" of the goal must name a file');
    if (margin !== undefined || runs !== undefined || target !== undefined) fail('"margin", "runs" and "target" are for a goal with "number"');
    return {rubric: readRubric(read(rubric as string).trim() || fail(`the rubric ${rubric} is empty`))};
  }
  if (number !== 'higher' && number !== 'lower') fail('"number" of the goal must be "higher" or "lower"');
  if (margin !== undefined && !(typeof margin === 'number' && margin >= 0)) fail('"margin" of the goal must be a number, 0 or more');
  if (runs !== undefined && !(Number.isInteger(runs) && (runs as number) >= 1 && (runs as number) <= 25)) fail('"runs" of the goal must be a whole number from 1 to 25');
  if (target !== undefined && !Number.isFinite(target)) fail('"target" of the goal must be a number');
  return {number: number as 'higher' | 'lower', margin: (margin ?? 0) as number, runs: (runs ?? 1) as number, ...(target !== undefined && {target: target as number})};
}

/** The middle one of the numbers that the runs of the measure printed last, or what is wrong with them. */
export function readScore(shown: Shown[]): {score: number} | {problem: string} {
  const scores: number[] = [];
  for (const {passed, output} of shown) {
    const last = output.trim().split('\n').at(-1)!.trim();
    if (!passed) return {problem: `The measure failed: ${last.slice(0, 300)}`};
    if (!last || !Number.isFinite(Number(last))) return {problem: `The measure must print a number on its last line, and printed: ${last.slice(0, 300)}`};
    scores.push(Number(last));
  }
  if (!scores.length) return {problem: 'The measure did not run.'};
  scores.sort((a, b) => a - b);
  const middle = scores.length >> 1;
  return {score: scores.length % 2 ? scores[middle] : (scores[middle - 1] + scores[middle]) / 2};
}

/** What the measure printed, for judges to read, or what is wrong with it. */
export function readText(shown: Shown[]): {text: string} | {problem: string} {
  if (!shown.length) return {problem: 'The measure did not run.'};
  const [{passed, output}] = shown;
  if (!passed) return {problem: `The measure failed: ${output.trim().split('\n').at(-1)!.trim().slice(0, 300)}`};
  return output.trim() ? {text: output} : {problem: 'The measure printed nothing.'};
}

const gain = ({number}: ByNumber, from: number, to: number) => (number === 'higher' ? to - from : from - to);
/** A tie is no gain, also without a margin. */
export function isBetter(better: ByNumber, best: number, score: number) {
  // 0.3 - 0.2 is a little less than 0.1.
  const rounding = 1e-9 * Math.max(Math.abs(best), Math.abs(score));
  return gain(better, best, score) > 0 && gain(better, best, score) >= better.margin - rounding;
}
export const isReached = (better: ByNumber, score: number) => better.target !== undefined && gain(better, better.target, score) >= 0;

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, maxSummary);
/** An error of a module says first what failed and where its log is, and then prints the end of that log. */
const reason = (error: Error) => oneLine(error.message.split('\n')[0]);
const code = (commands: string[]) => commands.map((command) => `\`${command}\``).join(', ');

/** What the agent of the next round is told: the goal, where the measure is, and what earlier rounds tried. `best` is the number so far, if the measure is one. */
export function nextTask({task, checks, show, protect, better}: Goal, best: number | undefined, rounds: Round[]) {
  const earlier = rounds.slice(-maxHistory).map(({round, kept, why, summary}) => `${round}. ${kept ? 'Kept' : 'Dropped'}. ${why}${summary.trim() ? ` Its agent wrote: ${oneLine(summary)}` : ''}`);
  const left = rounds.length - earlier.length;
  const measure = 'number' in better
    ? [
      `- The measure: \`${show}\` prints a number on its last line, and ${better.number} is better. You may run it.`,
      `- It is ${best} now.${better.margin ? ` A change counts from ${better.margin} better${better.target === undefined ? '' : ', or at the goal'}.` : ''}${better.target === undefined ? '' : ` The goal is ${better.target}.`}`,
    ]
    : [`- The measure: judges read what \`${show}\` prints, and compare it with the best so far by the rubric below. You may run it.`];
  return [
    task,
    'This is one round of several. Your change is measured on a clean copy, and kept only if it is better than the best so far.',
    [
      ...measure,
      checks.length ? `- These must still pass: ${code(checks)}` : '',
      protect.length ? `- Changes to these are left out, so don't make any: ${protect.join(', ')}` : '',
    ].filter(Boolean).join('\n'),
    'rubric' in better ? `The rubric:\n\n${better.rubric}` : '',
    'Improve the measure as far as you can in this round, in a way a reviewer would accept: no special case for the measure. If you see nothing left to gain, change nothing and say so.',
    earlier.length ? `Earlier rounds. Your files hold what was kept, and nothing of what was dropped.${left > 0 ? ` Rounds 1 to ${left} are left out:` : ''}\n${earlier.join('\n')}` : '',
  ].filter(Boolean).join('\n\n') + '\n';
}

/** Why no further round starts, if so. `best` is the number so far, if the measure is one. */
export function whyStop({better}: Goal, {rounds, maxCost, misses}: Limits, best: number | undefined, done: Round[], cost: number) {
  if ('number' in better && isReached(better, best!)) return `The measure is at ${best}, and the goal was ${better.target}.`;
  if (done.length >= rounds) return `The limit of ${rounds} round${rounds === 1 ? '' : 's'}.`;
  if (cost >= maxCost) return `Spent $${cost.toFixed(2)}, and the limit is $${maxCost.toFixed(2)}.`;
  if (done.length >= misses && done.slice(-misses).every(({kept}) => !kept)) return misses === 1 ? 'A round brought no gain.' : `${misses} rounds in a row brought no gain.`;
  return undefined;
}

/**
 * Runs rounds until the goal is reached or a limit is. `onRound` gets the result so far after each round, so that a
 * climb that is stopped half way leaves what it had. Fails if the project can't be measured before any change.
 */
export async function climb(goal: Goal, limits: Limits, steps: Steps, onRound: (result: Result) => void = () => {}): Promise<Result> {
  const {better} = goal;
  const read = (shown: Shown[]): {score?: number; text?: string; problem?: string} => ('number' in better ? readScore(shown) : readText(shown));
  const first = await steps.measure({round: 0, patch: null});
  if (first.failed.length) fail(`these checks fail before any change: ${code(first.failed)}`);
  const start = read(first.shown);
  if (start.problem) fail(`no measure before any change. ${start.problem}`);

  let best = start;
  let patch: string | null = null;
  let cost = 0;
  const rounds: Round[] = [];
  const result = (ended: string, check?: {confirmed: boolean; found: string}): Result => ({
    status: 'number' in better
      ? (isReached(better, best.score!) ? 'reached' : patch ? 'improved' : 'no gain')
      : (!patch ? 'no gain' : check?.confirmed === false ? 'not confirmed' : 'improved'),
    ended,
    ...('number' in better && {baseline: start.score, best: best.score}),
    ...(check && {check: check.found}),
    patch, rounds, cost,
  });

  /** If a change that passed the checks is better than the best so far, and why. */
  const compare = async (round: number, candidate: typeof best) => {
    if ('number' in better) {
      // The best is not at the target, or no round would have started. So getting there is a gain, whatever the margin.
      return isBetter(better, best.score!, candidate.score!) || isReached(better, candidate.score!)
        ? {kept: true, why: `The measure went from ${best.score} to ${candidate.score}.`}
        : {kept: false, why: `It measured ${candidate.score}, and the best was ${best.score}.`};
    }
    if (candidate.text === best.text) return {kept: false, why: 'The measure printed the same as for the best so far.'};
    const judgement = await steps.judge({round, a: best.text!, b: candidate.text!, check: false}).catch((error: Error) => error);
    if (judgement instanceof Error) return {kept: false, why: `The judges could not be asked: ${reason(judgement)}`};
    const {winner, complete, votes} = judgement;
    if (winner === 'b' && complete) return {kept: true, why: `The judges found it better: ${oneLine(votes[0].why)}`};
    const against = votes.find(({choice}) => choice !== 'b');
    return {kept: false, why: against ? `Not every judge found it better: ${oneLine(against.why)}` : 'Not every judge answered or saw all of it.'};
  };

  const ended = await (async () => {
    for (;;) {
      const stop = whyStop(goal, limits, best.score, rounds, cost);
      if (stop) return stop;
      const round = rounds.length + 1;
      const attempt = await steps.implement({round, task: nextTask(goal, best.score, rounds), patch, maxCost: Math.min(maxRoundCost, limits.maxCost - cost)});
      cost += attempt.cost;
      const entry = (kept: boolean, why: string, score?: number): Round => ({round, kept, why, ...(score !== undefined && {score}), summary: attempt.summary, cost: attempt.cost});

      if (attempt.status === 'blocked') {
        rounds.push(entry(false, 'The agent asked a question.'));
        onRound(result('Still running.'));
        return `The agent of round ${round} needs an answer: ${attempt.summary}`;
      }
      if (attempt.status !== 'done') rounds.push(entry(false, `The agent ended as "${attempt.status}".`));
      else if (!attempt.patch) rounds.push(entry(false, 'It changed nothing that counts.'));
      else {
        // The rounds before are paid for, so an error costs this one and not the climb. If it stays, the misses end it.
        const proof = await steps.measure({round, patch: attempt.patch}).catch((error: Error) => error);
        const candidate = proof instanceof Error ? {} : read(proof.shown);
        if (proof instanceof Error) rounds.push(entry(false, `It could not be measured: ${reason(proof)}`));
        else if (proof.failed.length) rounds.push(entry(false, `These checks failed on a clean copy: ${code(proof.failed)}.`));
        else if (candidate.problem) rounds.push(entry(false, candidate.problem));
        else {
          const {kept, why} = await compare(round, candidate);
          rounds.push(entry(kept, why, candidate.score));
          if (kept) [best, patch] = [candidate, attempt.patch];
        }
      }
      onRound(result('Still running.'));
    }
  })();

  if ('number' in better || !patch) return result(ended);
  // The agents saw what the judges of the rounds said, and could have learned to please them. These judges said nothing yet.
  const check = await steps.judge({round: rounds.length, a: start.text!, b: best.text!, check: true}).then(
    ({winner, complete, votes}) => (winner === 'b' && complete
      ? {confirmed: true, found: 'Judges that took no part in the rounds also find it better than at the start.'}
      : {confirmed: false, found: `Judges that took no part in the rounds do not all find it better than at the start. ${oneLine(votes.find(({choice}) => choice !== 'b')?.why ?? 'Not every one answered or saw all of it.')}`}),
    // The rounds are paid for, so their result is worth more than this error.
    (error: Error) => ({confirmed: false, found: `The judges that should check the result could not be asked: ${reason(error)}`}),
  );
  return result(ended, check);
}

/** A path as git writes it in a patch: in quotes, with escapes, if it holds unusual characters. */
function unquote(path: string) {
  if (!path.startsWith('"')) return path;
  const escapes: Record<string, number> = {a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92};
  const bytes: number[] = [];
  // A byte outside ASCII is three octal digits, so a character can be several escapes.
  for (const [plain, escape] of path.slice(1, -1).matchAll(/\\([0-7]{3}|.)|[^\\]+/gs)) {
    if (escape === undefined) bytes.push(...Buffer.from(plain));
    else bytes.push(escape.length === 3 ? parseInt(escape, 8) : escapes[escape] ?? fail(`can't read the path ${path} in the patch`));
  }
  return Buffer.from(bytes).toString('utf8');
}

/** The files one part of a patch is about: two if it moves one. */
function pathsOf(part: string) {
  const lines = part.split('\n');
  const header = lines[0].slice('diff --git '.length);
  // Below the first of these lines is content, which can look like anything.
  const content = lines.findIndex((line) => /^(@@|GIT binary patch|Binary files)/.test(line));
  const paths = lines.slice(1, content < 0 ? undefined : content).flatMap((line) => {
    const named = /^(?:rename|copy) (?:from|to) (.+)$/.exec(line)?.[1];
    if (named) return [unquote(named)];
    const side = /^(?:---|\+\+\+) (.+?)\t?$/.exec(line)?.[1];
    return side && side !== '/dev/null' ? [unquote(side).slice(2)] : [];
  });
  if (paths.length) return paths;
  // Only a mode changed, or the file is empty or binary. Then both sides name the same file: `a/x b/x`.
  if (header.startsWith('"')) return [unquote(header.slice(0, header.indexOf('" "') + 1)).slice(2)];
  const length = (header.length - 5) / 2;
  if (header.slice(2, 2 + length) !== header.slice(5 + length)) fail(`can't read which file this part of the patch is about: ${lines[0]}`);
  return [header.slice(2, 2 + length)];
}

/** A patch without its changes to protected files and folders, so that a change can't touch what measures it. */
export function withoutProtected(patch: string, protect: string[]) {
  if (!protect.length) return patch;
  const isProtected = (path: string) => protect.some((place) => path === place || path.startsWith(`${place}/`));
  // Not `^`, which also matches after a carriage return inside a line.
  const parts = patch.split(/(?<![^\n])(?=diff --git )/);
  return parts.filter((part) => !part.startsWith('diff --git ') || !pathsOf(part).some(isProtected)).join('');
}

const cell = (text: string) => oneLine(text).replaceAll('|', '\\|');
const row = ({round, kept, why, summary, cost}: Round) => `| ${round} | ${kept ? 'kept' : 'dropped'} | ${cell(why)} | ${cell(summary)} | $${cost.toFixed(2)} |`;

export const toMarkdown = ({status, ended, baseline, best, check, rounds, cost}: Result) => [
  `## Climb: ${status}`,
  best === undefined ? '' : `**Measure:** ${baseline === best ? `${best}, as at the start` : `${baseline} at the start, ${best} now`}`,
  check ? `**Check:** ${check}` : '',
  `**Ended:** ${ended}`,
  `**Cost:** $${cost.toFixed(2)}`,
  rounds.length ? `| Round | | Why | What the agent says | Cost |\n| --- | --- | --- | --- | --- |\n${rounds.map(row).join('\n')}` : '',
].filter(Boolean).join('\n\n') + '\n';
