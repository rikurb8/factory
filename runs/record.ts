// Calls a module, and keeps what went in and what came out, so that runs/replay.ts can do it again. climb and evals call
// modules through this too. docs/record-and-replay.md says what a run looks like on disk.
import {execFileSync, spawn} from 'node:child_process';
import {closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

type Kind = 'file' | 'folder' | 'source' | 'key' | 'text';
/** What each flag of a module takes. A test compares it with the parameters in main.dang. */
export const flagKinds: Record<string, Record<string, Kind>> = {
  align: {task: 'file', source: 'source', session: 'folder', environment: 'text', model: 'text', 'api-key': 'key', 'api-key-name': 'text', minutes: 'text', 'max-cost': 'text'},
  implement: {task: 'file', source: 'source', patch: 'file', session: 'folder', environment: 'text', checks: 'text', model: 'text', 'api-key': 'key', 'api-key-name': 'text', minutes: 'text', 'max-cost': 'text'},
  verify: {source: 'source', patch: 'file', environment: 'text', checks: 'text', tests: 'text'},
  review: {diff: 'file', discussion: 'file', brief: 'file', models: 'text', 'api-key': 'key', 'api-key-name': 'text'},
  judge: {rubric: 'file', a: 'file', b: 'file', models: 'text', 'api-key': 'key', 'api-key-name': 'text'},
  gate: {facts: 'file', rules: 'file', review: 'file', proof: 'file'},
};

export type Flags = Record<string, string | undefined>;
/** A folder that holds `modules/`, and the commit it is from, for people. */
export type Factory = {root: string; commit?: string};
/** run.json. `replays`: the step that a replay runs again. */
export type Run = {started: string; by: 'call' | 'climb' | 'evals' | 'replay'; replays?: string};
/**
 * step.json. The files and folders it got are in `in/`, named after their flags. `source` and `factory.tree` are trees in
 * files.git. `missing`: flags that were given and could not be saved. Without `ended` the call was killed.
 */
export type Step = {
  module: string; flags: Record<string, string>; source?: string; factory: {tree?: string; commit?: string}; missing?: string[];
  started: string; ended?: string; exitCode?: number | null;
};

const checkout = join(import.meta.dirname, '..');
export const runsFolder = () => resolve(process.env.FACTORY_RUNS || join(homedir(), '.local/state/factory/runs'));
const writeJson = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
/** An address that Dagger fetches itself, such as a git repository. */
const isAddress = (value: string) => value.includes('://');

/** Keeping a record must never cost a result, so what goes wrong with it is only said. */
export function attempt<T>(what: string, action: () => T): T | undefined {
  try {
    return action();
  } catch (error) {
    console.error(`Warning: ${what} was not recorded: ${(error as Error).message}`);
  }
}

/** Runs git without your settings, or those of a git command that started this. */
const git = (args: string[], cwd: string, env: Record<string, string> = {}, input = '') => execFileSync('git', args, {
  cwd, input, encoding: 'utf8', maxBuffer: 1024 ** 3, stdio: ['pipe', 'pipe', 'pipe'],
  env: {...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...env},
});

/** The git repository that holds each file once. Nothing points at its trees, so it must never collect garbage. */
function filesRepository() {
  const files = join(runsFolder(), 'files.git');
  if (existsSync(files)) return files;
  mkdirSync(runsFolder(), {recursive: true, mode: 0o700});
  // Made next to its place and then moved, so another process never finds half of it.
  const fresh = mkdtempSync(join(runsFolder(), '.files-'));
  git(['init', '--quiet', '--bare'], fresh);
  // git would change line ends, contents and names. And .gitignore has to work as in a module: without your global one, and
  // with capitals that count.
  writeFileSync(join(fresh, 'info/attributes'), '* -text -filter -ident -working-tree-encoding\n');
  for (const [name, value] of [['core.excludesFile', '/dev/null'], ['core.ignoreCase', 'false'], ['core.precomposeUnicode', 'false'], ['gc.auto', '0']]) git(['config', name, value], fresh);
  try {
    renameSync(fresh, files);
  } catch (error) {
    rmSync(fresh, {recursive: true});
    if (!existsSync(files)) throw error;
  }
  return files;
}

/** Gives `use` a git that works on files.git with an empty index of its own, so that several can run at once. */
function withFiles<T>(use: (git: (args: string[], folder: string, input?: string) => string) => T): T {
  const files = filesRepository();
  const temporary = mkdtempSync(join(tmpdir(), 'factory-index-'));
  try {
    return use((args, folder, input) => git(args, folder, {GIT_DIR: files, GIT_WORK_TREE: folder, GIT_INDEX_FILE: join(temporary, 'index')}, input));
  } finally {
    rmSync(temporary, {recursive: true});
  }
}

/** Saves what a module sees of a folder, or only `part` of it: everything but .git and what .gitignore names. */
export const saveTree = (folder: string, part = '.') => withFiles((git) => {
  // `git add` would keep only a link for a repository inside the folder. This lists it as `path/`, so its files can be added.
  // What only a .gitignore above it names is saved too, and a replay leaves it out again.
  const list = (inside: string, part: string): string[] => git(['ls-files', '--others', '--exclude-standard', '-z', '--', part], join(folder, inside))
    .split('\0').filter(Boolean).flatMap((path) => (path.endsWith('/') ? list(join(inside, path), '.') : [join(inside, path)]));
  git(['update-index', '--add', '-z', '--stdin'], folder, list('', part).map((path) => `${path}\0`).join(''));
  return git(['write-tree'], folder).trim();
});

/** Puts a saved tree into an empty folder. */
export const restoreTree = (tree: string, folder: string) => withFiles((git) => {
  git(['read-tree', tree], folder);
  git(['checkout-index', '--all'], folder);
});

/** A saved version of Factory in an empty folder. Dagger loads a module that uses another one only inside a git repository. */
export function restoreFactory(tree: string, folder: string) {
  restoreTree(tree, folder);
  git(['init', '--quiet'], folder);
}

/** The modules of a Factory in a temporary folder. Dagger adds each image it uses to the dagger.lock of a checkout, also one of a private project. */
export function copyFactory({root, commit}: Factory): Factory {
  const copy = mkdtempSync(join(tmpdir(), 'factory-copy-'));
  restoreFactory(saveTree(root, 'modules'), copy);
  return {root: copy, commit};
}

/** Starts a run and gives back its name, which can get a number: two never share a folder. Without a name, the record can't be written. */
export const newRun = (name: string, run: Omit<Run, 'started'>) => attempt('This run', () => {
  mkdirSync(runsFolder(), {recursive: true, mode: 0o700});
  for (let n = 1; ; n++) {
    const unique = n === 1 ? name : `${name}-${n}`;
    const folder = join(runsFolder(), unique);
    try {
      mkdirSync(folder, {mode: 0o700});
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw error;
    }
    writeJson(join(folder, 'run.json'), {started: new Date().toISOString(), ...run});
    writeFileSync(join(folder, 'notes.md'), `# ${unique}\n\n- Was it merged?\n- What did you change first?\n- Which findings were wrong, and what was missed?\n`);
    return unique;
  }
});
/** A name for a run that nobody named: when, and what it is. */
export const nameNow = (what: string) => `${new Date().toISOString().slice(0, 19).replaceAll(':', '')}-${what}`;

/** The steps of a run in the order in which they started: `01-implement`, `02-review`. */
export const stepsOf = (run: string) => readdirSync(join(runsFolder(), run)).filter((name) => /^\d+-/.test(name)).sort((a, b) => parseInt(a) - parseInt(b) || (a < b ? -1 : 1));

/** Saves what a step gets, before it starts. */
function openStep(run: string, module: string, flags: Record<string, string>, factory: Factory) {
  let folder: string;
  for (let n = parseInt(stepsOf(run).at(-1) ?? '0') + 1; ; n++) {
    folder = join(runsFolder(), run, `${String(n).padStart(2, '0')}-${module}`);
    try {
      mkdirSync(folder);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  mkdirSync(join(folder, 'in'));
  const step: Step = {module, flags: {}, factory: {tree: attempt('The version of Factory', () => saveTree(factory.root, 'modules')), commit: factory.commit}, started: ''};
  for (const [flag, value] of Object.entries(flags)) {
    const kind = flagKinds[module]?.[flag];
    if (kind === undefined || kind === 'text' || kind === 'key' || isAddress(value)) step.flags[flag] = value;
    else {
      const saved = attempt(`--${flag}`, () => {
        if (kind === 'source') step.source = saveTree(value);
        else cpSync(value, join(folder, 'in', flag), {recursive: true});
        return true;
      });
      if (!saved) (step.missing ??= []).push(flag);
    }
  }
  step.started = new Date().toISOString();
  writeJson(join(folder, 'step.json'), step);
  return {folder, step};
}

/** What the agent read, thought and ran, one entry of its session per line. */
function saveConversation(session: string, path: string) {
  // A copy, because opening the database adds files next to it.
  const copy = mkdtempSync(join(tmpdir(), 'factory-session-'));
  try {
    cpSync(session, copy, {recursive: true});
    // Not an import, because Node.js warns about it, and most calls don't need it.
    const {DatabaseSync} = process.getBuiltinModule('node:sqlite');
    const database = new DatabaseSync(join(copy, 'session.sqlite'));
    writeFileSync(path, database.prepare('SELECT record FROM entries ORDER BY id').all().map(({record}) => `${record}\n`).join(''));
    database.close();
  } finally {
    rmSync(copy, {recursive: true});
  }
}

export type Call = {
  module: string;
  flags: Flags;
  /** The run to add a step to. */
  run?: string;
  /** Where the result goes, with the log next to it. Without it they are only in the step. */
  result?: string;
  /** After this time Dagger is stopped. */
  minutes?: number;
  factory?: Factory;
};
/** `step`: its folder in the run, if it was recorded. `why`: how it failed, if it did. */
export type Called = {result: string; step?: string; seconds: number; why?: string};

/** Fails if an option is there twice, because then only the last one would count. */
export function checkOnce(args: string[]) {
  const names = args.filter((arg) => arg.startsWith('--')).map((arg) => arg.split('=')[0]);
  const twice = names.find((name, i) => names.indexOf(name) !== i);
  if (twice) throw new Error(`${twice} is there twice. A list has commas: --models one,two`);
}

/** The flags that are there, with whole paths. Fails if a path doesn't exist, or if a key is written out. */
export function checkFlags(module: string, flags: Flags) {
  const given: Record<string, string> = {};
  for (const [flag, value] of Object.entries(flags)) {
    if (value === undefined) continue;
    const kind = flagKinds[module]?.[flag] ?? 'text';
    // Dagger refuses it too, but only after it was written down.
    if (kind === 'key' && !isAddress(value)) throw new Error(`--${flag} must say where the key is, such as env://OPENCODE_API_KEY`);
    const isPath = kind !== 'text' && kind !== 'key' && !isAddress(value);
    if (isPath && !existsSync(value)) throw new Error(`--${flag}: there is no ${value}`);
    given[flag] = isPath ? resolve(value) : value;
  }
  return given;
}

/** Calls a module and records it. It fails only if the flags make no sense or Dagger can't be started. */
export async function record({module, flags, run, result, minutes, factory = thisFactory()}: Call): Promise<Called> {
  const given = checkFlags(module, flags);
  const recorded = run === undefined ? undefined : attempt(`This call of ${module}`, () => openStep(run, module, given, factory));
  const step = recorded?.folder;
  const own = result ?? join(step ?? mkdtempSync(join(tmpdir(), `factory-${module}-`)), 'out');
  const log = result || !step ? `${own}.log` : join(step, 'log');

  const started = Date.now();
  // A file and not a pipe: Dagger can leave a Docker credential helper behind that keeps a pipe open, and then the child
  // never ends.
  const output = openSync(log, 'w');
  const exitCode = await new Promise<number | null>((done, reject) => {
    spawn('dagger', ['api', 'call', '-m', `./modules/${module}`, 'run', ...Object.entries(given).flatMap(([flag, value]) => [`--${flag}`, value]), '-o', own, '--progress=report'],
      {cwd: factory.root, timeout: minutes && minutes * 60_000, stdio: ['ignore', output, output]}).on('error', reject).on('exit', done);
  }).finally(() => closeSync(output));
  const seconds = Math.round((Date.now() - started) / 1000);

  if (recorded && step) {
    attempt('How the call ended', () => writeJson(join(step, 'step.json'), {...recorded.step, ended: new Date().toISOString(), exitCode}));
    if (result) attempt('The log', () => cpSync(log, join(step, 'log')));
    if (result && existsSync(result)) attempt('The result', () => cpSync(result, join(step, 'out'), {recursive: true}));
    if (existsSync(join(own, 'session/session.sqlite'))) attempt('The conversation', () => saveConversation(join(own, 'session'), join(step, 'conversation.jsonl')));
  }
  return {
    result: own, step, seconds,
    ...(exitCode !== 0 && {why: `${module} ${exitCode === null ? 'was stopped' : 'failed'}, see ${log}\n${readFileSync(log, 'utf8').trim().slice(-2_000)}`}),
  };
}

/** Calls a module, records it, and gives back the folder with its result. A call that failed is an error. */
export async function call(options: Call & {result: string}): Promise<string> {
  const {result, why} = await record(options);
  if (why) throw new Error(why);
  return result;
}

/** This checkout, with the changes that aren't committed. */
export const thisFactory = (): Factory => {
  let commit: string | undefined;
  try {
    commit = git(['describe', '--always', '--dirty', '--exclude=*', '--abbrev=40'], checkout).trim();
  } catch {} // it is only for people
  return {root: checkout, commit};
};
