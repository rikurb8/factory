// Climbs towards a goal with the implement, verify and judge modules:
// `node climb/run.ts <goal.json> --source <folder> --environment <image>`. docs/climb.md says what a goal is, what the
// other options are and what the result holds. It needs Dagger, and the key of the models' provider.
import {spawn} from 'node:child_process';
import {closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {checkJudges, checkProtected, climb, models, readGoal, toMarkdown, withoutProtected, type Result, type Steps} from './climb.ts';

const usage = 'usage: node climb/run.ts <goal.json> --source <folder> --environment <image> [--out <folder>] [--rounds 5] [--max-cost 10] [--misses 3] [--minutes 30] [--model <pi model>] [--judges <pi model>,...] [--check-judges <pi model>,...] [--api-key env://OPENCODE_API_KEY] [--api-key-name <variable>]';
const {values: options, positionals} = parseArgs({allowPositionals: true, options: {
  source: {type: 'string', default: '.'},
  environment: {type: 'string'},
  out: {type: 'string'},
  rounds: {type: 'string', default: '5'},
  'max-cost': {type: 'string', default: '10'},
  misses: {type: 'string', default: '3'},
  minutes: {type: 'string', default: '30'},
  model: {type: 'string', default: models.model},
  judges: {type: 'string', default: models.judges},
  'check-judges': {type: 'string', default: models.checkJudges},
  'api-key': {type: 'string', default: 'env://OPENCODE_API_KEY'},
  'api-key-name': {type: 'string'},
}});
if (positionals.length !== 1 || !options.environment) throw new Error(usage);
const amount = (name: 'rounds' | 'max-cost' | 'misses' | 'minutes', whole = true) => {
  const value = Number(options[name]);
  if (!(value > 0) || (whole && !Number.isInteger(value))) throw new Error(`--${name} must be a ${whole ? 'whole ' : ''}number above 0`);
  return value;
};
const limits = {rounds: amount('rounds'), maxCost: amount('max-cost', false), misses: amount('misses')};
const minutes = amount('minutes');

const goal = readGoal(readFileSync(positionals[0], 'utf8'), (path) => readFileSync(resolve(dirname(positionals[0]), path), 'utf8'));
const source = resolve(options.source);
checkProtected(goal.protect, source);
if ('rubric' in goal.better) checkJudges({model: options.model, judges: options.judges, checkJudges: options['check-judges']});
const out = options.out ? resolve(options.out) : mkdtempSync(join(tmpdir(), 'factory-climb-'));
const root = join(import.meta.dirname, '..');

/** Calls a module, and gives back the folder with its result. What Dagger prints goes to a file next to it. */
async function call(module: string, args: Record<string, string | undefined>, result: string) {
  const flags = Object.entries(args).flatMap(([key, value]) => (value === undefined ? [] : [`--${key}`, value]));
  // A file and not a pipe: Dagger can leave a Docker credential helper behind that keeps a pipe open, and then the
  // child never ends. evals/run.ts does the same.
  const log = openSync(`${result}.log`, 'w');
  const code = await new Promise<number | null>((done, reject) => {
    spawn('dagger', ['api', 'call', '-m', `./modules/${module}`, 'run', ...flags, '-o', result, '--progress=report'],
      {cwd: root, timeout: (minutes + 20) * 60_000, stdio: ['ignore', log, log]}).on('error', reject).on('exit', done);
  }).finally(() => closeSync(log));
  if (code !== 0) throw new Error(`${module} ${code === null ? 'was stopped' : 'failed'}, see ${result}.log\n${readFileSync(`${result}.log`, 'utf8').trim().slice(-2_000)}`);
  return result;
}
const json = (folder: string, name: string) => JSON.parse(readFileSync(join(folder, name), 'utf8'));
// A patch can hold text that is not UTF-8. latin1 gives every byte back as it was.
const readPatch = (path: string) => readFileSync(path, 'latin1');
const folderOf = (name: string | number) => {
  const folder = join(out, typeof name === 'string' ? name : name ? `round-${name}` : 'start');
  mkdirSync(folder, {recursive: true});
  return folder;
};

const steps: Steps = {
  async implement({round, task, patch, maxCost}) {
    const folder = folderOf(round);
    writeFileSync(join(folder, 'task.md'), task);
    const change = await call('implement', {
      task: join(folder, 'task.md'), source, patch: patch ?? undefined, environment: options.environment,
      checks: goal.checks.join('\n') || undefined, minutes: String(minutes), 'max-cost': String(maxCost),
      model: options.model, 'api-key': options['api-key'], 'api-key-name': options['api-key-name'],
    }, join(folder, 'change'));
    const {status, summary, cost} = json(change, 'report.json');
    const counted = withoutProtected(readPatch(join(change, 'change.patch')), goal.protect);
    const candidate = join(folder, 'candidate.patch');
    const changed = counted.trim() !== '' && counted !== (patch ? readPatch(patch) : '');
    if (changed) writeFileSync(candidate, counted, 'latin1');
    return {status, summary, cost, patch: changed ? candidate : null};
  },

  async measure({round, patch}) {
    // Dagger runs two equal commands on equal files only once, so each run of the measure gets a number of its own.
    const shows = Array.from({length: 'runs' in goal.better ? goal.better.runs : 1}, (_, i) => (i ? `: ${i + 1}; ${goal.show}` : goal.show));
    const proof = await call('verify', {source, patch: patch ?? undefined, environment: options.environment, checks: [...goal.checks, ...shows].join('\n')}, join(folderOf(round), 'proof'));
    const checks: {command: string; passed: boolean; output: string}[] = json(proof, 'verify.json').checks;
    return {
      failed: checks.slice(0, goal.checks.length).filter(({passed}) => !passed).map(({command}) => command),
      shown: checks.slice(goal.checks.length).map(({passed, output}) => ({passed, output})),
    };
  },

  async judge({round, a, b, check}) {
    if (!('rubric' in goal.better)) throw new Error('only a goal with a rubric has judges');
    const folder = folderOf(check ? 'check' : round);
    const versions = {rubric: goal.better.rubric, a, b};
    for (const [name, text] of Object.entries(versions)) writeFileSync(join(folder, name), text);
    const judged = await call('judge', {
      rubric: join(folder, 'rubric'), a: join(folder, 'a'), b: join(folder, 'b'), models: check ? options['check-judges'] : options.judges,
      'api-key': options['api-key'], 'api-key-name': options['api-key-name'],
    }, join(folder, 'judge'));
    return json(judged, 'judge.json');
  },
};

function save(result: Result) {
  writeFileSync(join(out, 'best.patch'), result.patch ? readPatch(result.patch) : '', 'latin1');
  writeFileSync(join(out, 'climb.json'), JSON.stringify({...result, patch: result.patch && 'best.patch'}, null, 2) + '\n');
  writeFileSync(join(out, 'climb.md'), toMarkdown(result));
}

console.log(`Result: ${out}`);
const result = await climb(goal, limits, steps, (soFar) => {
  save(soFar);
  const {round, kept, why, cost} = soFar.rounds.at(-1)!;
  console.log(`round ${round}: ${kept ? 'kept' : 'dropped'}. ${why} ($${cost.toFixed(2)})`);
});
save(result);
console.log(`${result.status}, for $${result.cost.toFixed(2)}. ${result.best === undefined ? result.check ?? '' : `${result.baseline} at the start, ${result.best} now.`} ${result.ended}`);
