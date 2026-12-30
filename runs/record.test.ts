import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {fakeDagger, temporary} from './faux.ts';
import {call, copyFactory, flagKinds, newRun, record, restoreTree, saveFactory, saveTree, stepsOf} from './record.ts';

const root = join(import.meta.dirname, '..');
// It answers with its flags. With `fail` in the diff it says so and fails.
const runs = fakeDagger(`
  console.log('called ' + module);
  if (flags.diff && fs.readFileSync(flags.diff, 'utf8') === 'fail') process.exit(3);
  fs.mkdirSync(out + '/replies', {recursive: true});
  fs.writeFileSync(out + '/review.json', JSON.stringify({...flags, cwd: process.cwd()}));
  if (flags.session) fs.cpSync(flags.session, out + '/session', {recursive: true});
`);
/** Writes files into a new folder, by path. */
const folderWith = (files: Record<string, string>) => {
  const folder = temporary();
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(folder, path, '..'), {recursive: true});
    writeFileSync(join(folder, path), text);
  }
  return folder;
};
const files = (folder: string): string[] => readdirSync(folder, {recursive: true, encoding: 'utf8'}).filter((path) => !statSync(join(folder, path)).isDirectory()).sort();
const restored = (tree: string) => {
  const folder = temporary();
  restoreTree(tree, folder);
  return folder;
};
const text = (...path: string[]) => readFileSync(join(...path), 'utf8');
const json = (...path: string[]) => JSON.parse(text(...path));

test('knows the flags of every module, and what each takes', () => {
  assert.deepEqual(Object.keys(flagKinds).sort(), readdirSync(join(root, 'modules')).sort());
  const kinds: Record<string, string> = {'File': 'file', 'Directory': 'folder', 'Secret': 'key'};
  for (const [module, known] of Object.entries(flagKinds)) {
    const parameters = text(root, 'modules', module, 'main.dang').replace(/"""[\s\S]*?"""/g, '').match(/^  run\(([\s\S]*?)^  \)/m)![1];
    const flags = [...parameters.matchAll(/^    (\w+): \[?(\w+)/gm)].map(([, name, type]) =>
      [name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`), name === 'source' ? 'source' : kinds[type] ?? 'text']);
    assert.deepEqual(known, Object.fromEntries(flags), module);
  }
});

test('saves the files that a module sees, and every byte of them', () => {
  const source = folderWith({
    'a.txt': 'one\r\ntwo\n', '.gitattributes': '*.txt text eol=lf\n*.id ident\n*.lfs filter=lfs\n', 'x.id': '$Id$', 'x.lfs': 'big',
    '.gitignore': 'node_modules\nbuild/\n', 'node_modules/x.js': 'x', 'Build/kept.js': 'k', '.git/config': 'secret', 'ümlaut and space.txt': 'u',
  });
  chmodSync(join(source, 'a.txt'), 0o755);
  symlinkSync('a.txt', join(source, 'link'));
  const copy = restored(saveTree(source));
  assert.deepEqual(files(copy), ['.gitattributes', '.gitignore', 'Build/kept.js', 'a.txt', 'link', 'x.id', 'x.lfs', 'ümlaut and space.txt']);
  for (const file of files(copy)) assert.equal(text(copy, file), text(source, file), file);
  assert.ok(statSync(join(copy, 'a.txt')).mode & 0o100);
  assert.equal(saveTree(copy), saveTree(source));
  assert.deepEqual(files(restored(saveTree(temporary()))), []);
});

test('saves the files of a repository inside the source, also of one without commits, by every .gitignore', () => {
  const source = folderWith({'.gitignore': '.env\nsub/build/\n', 'sub/.env': 'secret', 'sub/deep/.env': 'secret', 'sub/build/x': 'x', 'a.txt': 'a', 'sub/b.txt': 'b', 'sub/.gitignore': 'c.txt\n', 'sub/c.txt': 'c', 'sub/deep/er/d.txt': 'd'});
  const git = (folder: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {cwd: join(source, folder)});
  git('.', 'init', '--quiet');
  git('sub', 'init', '--quiet');
  git('sub', 'add', '--all');
  git('sub', 'commit', '--quiet', '--message', 'one');
  git('sub/deep', 'init', '--quiet');
  assert.deepEqual(files(restored(saveTree(source))), ['.gitignore', 'a.txt', 'sub/.gitignore', 'sub/b.txt', 'sub/deep/er/d.txt']);
});

test('several processes can save at once, also the first time', async () => {
  const source = folderWith({'a.txt': 'a'});
  const others = {...process.env, FACTORY_RUNS: join(temporary(), 'runs')};
  const script = `import {saveTree} from ${JSON.stringify(join(import.meta.dirname, 'record.ts'))}; console.log(saveTree(process.argv[1]));`;
  const {spawn} = await import('node:child_process');
  const trees = await Promise.all(Array.from({length: 6}, () => new Promise<string>((done, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, source], {env: others, stdio: ['ignore', 'pipe', 'inherit']});
    let output = '';
    child.stdout.on('data', (part) => { output += part; });
    child.on('error', reject).on('exit', (code) => (code ? reject(new Error(`exit ${code}`)) : done(output.trim())));
  })));
  assert.deepEqual(new Set(trees), new Set([saveTree(source)]));
  assert.deepEqual(readdirSync(others.FACTORY_RUNS), ['files.git']);
});

test('keeps what went in and what came out, and only you can read it', async () => {
  const given = folderWith({'task.md': 'Do it', 'src/a.js': 'a', 'session/progress.json': '{}'});
  const database = new DatabaseSync(join(given, 'session/session.sqlite'));
  database.exec(`PRAGMA journal_mode = wal; CREATE TABLE entries (id INTEGER PRIMARY KEY, record TEXT); INSERT INTO entries VALUES (10, '{"n":2}'), (9, '{"n":1}')`);
  database.close();
  const run = newRun('one', {by: 'call'});
  const {step, result, why} = await record({module: 'align', run, flags: {
    task: join(given, 'task.md'), source: join(given, 'src'), session: join(given, 'session'), environment: 'node:26', model: undefined, 'api-key': 'env://KEY',
  }});
  assert.equal(why, undefined);
  assert.equal(step, join(runs, 'one/01-align'));
  assert.equal(result, join(step!, 'out'));
  assert.deepEqual(files(step!), ['conversation.jsonl', 'in/session/progress.json', 'in/session/session.sqlite', 'in/task', 'log', 'out/review.json', 'out/session/progress.json', 'out/session/session.sqlite', 'step.json']);
  assert.equal(text(step!, 'conversation.jsonl'), '{"n":1}\n{"n":2}\n');
  assert.equal(text(step!, 'log'), 'called align\n');
  const {source, factory, started, ended, ...rest} = json(step!, 'step.json');
  assert.deepEqual(rest, {module: 'align', flags: {environment: 'node:26', 'api-key': 'env://KEY'}, exitCode: 0});
  assert.ok(started <= ended);
  assert.deepEqual(files(restored(source)), ['a.js']);
  const version = files(restored(factory.tree));
  assert.ok(version.includes('modules/align/main.dang') && version.includes('dagger.lock') && version.every((file) => /^modules\/|^dagger\.lock$/.test(file) && !file.includes('node_modules')));
  assert.equal(json(runs, 'one/run.json').by, 'call');
  for (const folder of ['', 'one', 'files.git']) assert.equal(statSync(join(runs, folder)).mode & 0o077, 0, folder);
});

test('a failed call is a step, and its result folder stays as it was without a record', async () => {
  const folder = folderWith({diff: 'fail', fine: 'fine'});
  const run = newRun('two', {by: 'evals'});
  await assert.rejects(call({module: 'review', run, flags: {diff: join(folder, 'diff')}, result: join(folder, 'bad')}), /review failed, see .*bad\.log\ncalled review/);
  assert.equal(json(runs, 'two/01-review/step.json').exitCode, 3);
  assert.equal(await call({module: 'review', run, flags: {diff: join(folder, 'fine')}, result: join(folder, 'good')}), join(folder, 'good'));
  assert.deepEqual(files(folder), ['bad.log', 'diff', 'fine', 'good.log', 'good/review.json']);
  assert.equal(text(runs, 'two/02-review/log'), 'called review\n');
  assert.equal(text(runs, 'two/02-review/out/review.json'), text(folder, 'good/review.json'));
});

test('steps that start together get folders of their own, and 100 comes after 99', async () => {
  const diff = join(folderWith({diff: 'fine'}), 'diff');
  const run = newRun('two', {by: 'call'})!;
  assert.equal(run, 'two-2');
  await Promise.all([1, 2, 3].map(() => record({module: 'review', run, flags: {diff}})));
  assert.deepEqual(stepsOf(run), ['01-review', '02-review', '03-review']);
  mkdirSync(join(runs, run, '99-review'));
  await record({module: 'review', run, flags: {diff}});
  assert.equal(stepsOf(run).at(-1), '100-review');
});

test('a key is never written down, and a wrong path stops before the call', async () => {
  const diff = join(folderWith({diff: 'fine'}), 'diff');
  const run = newRun('three', {by: 'call'})!;
  await assert.rejects(record({module: 'review', run, flags: {diff, 'api-key': 'sk-123'}}), (error: Error) => /must say where the key is/.test(error.message) && !error.message.includes('sk-123'));
  await assert.rejects(record({module: 'review', run, flags: {diff, 'api-key': 'cmd://echo sk-123'}}), /can't be a command/);
  await assert.rejects(record({module: 'review', run, flags: {diff: '/not/there'}}), /--diff: there is no/);
  assert.deepEqual(stepsOf(run), []);
});

test('a copy of Factory is the same version, without what .gitignore names', () => {
  const factory = {root: folderWith({'.gitignore': '*.local\nnode_modules\n', 'dagger.lock': '', 'modules/a/main.dang': 'a', 'modules/a/key.local': 'secret', 'modules/a/node_modules/x': 'x'})};
  const copy = copyFactory(factory);
  assert.equal(saveFactory(copy), saveFactory(factory));
  assert.deepEqual(files(restored(saveFactory(copy))), ['dagger.lock', 'modules/a/main.dang']);
});

test('calls that start a run by the same name share it', () => {
  assert.deepEqual([1, 2].map(() => newRun('shared', {by: 'call'}, {joins: true})), ['shared', 'shared']);
  assert.equal(newRun('shared', {by: 'climb'}), 'shared-2');
});

test('a record that cannot be written costs nothing', async (t) => {
  const warnings = t.mock.method(console, 'error', () => {});
  const folder = folderWith({diff: 'fine', runs: 'a file and not a folder'});
  const before = process.env.FACTORY_RUNS;
  process.env.FACTORY_RUNS = join(folder, 'runs');
  t.after(() => { process.env.FACTORY_RUNS = before; });
  const {result, step} = await record({module: 'review', run: newRun('x', {by: 'call'}), flags: {diff: join(folder, 'diff')}});
  assert.equal(step, undefined);
  assert.ok(existsSync(join(result, 'review.json')));
  assert.match(warnings.mock.calls[0].arguments[0], /^Warning: This run was not recorded: /);
});

test('an input that cannot be saved is named, and the call goes on', async (t) => {
  t.mock.method(console, 'error', () => {});
  const source = folderWith({'a.txt': 'a'});
  chmodSync(join(source, 'a.txt'), 0);
  const {step, why} = await record({module: 'verify', run: newRun('four', {by: 'call'}), flags: {source, checks: 'true'}});
  assert.equal(why, undefined);
  // Root can read it anyway.
  if (process.getuid!()) assert.deepEqual([json(step!, 'step.json').missing, json(step!, 'step.json').source], [['source'], undefined]);
});

test('the command adds steps to a run, and copies the result', () => {
  const folder = folderWith({diff: 'fine'});
  const command = (...args: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, 'call.ts'), ...args], {encoding: 'utf8', cwd: folder});
  for (const n of [1, 2]) {
    const {status, stdout, stderr} = command('review', '--run', 'five', '--diff', 'diff', '--api-key', 'env://KEY', '--out', `out${n}`);
    assert.equal(status, 0, stderr);
    assert.match(stdout, new RegExp(`^Recorded: .*/five/0${n}-review\nResult: .*/out${n}\n$`));
  }
  // Not in this checkout, where Dagger would change dagger.lock. The copy is gone again.
  assert.ok(json(folder, 'out2/review.json').cwd !== root && !existsSync(json(folder, 'out2/review.json').cwd));
  // Also if nothing can be recorded.
  const unrecorded = spawnSync(process.execPath, [join(import.meta.dirname, 'call.ts'), 'review', '--diff', 'diff', '--out', 'out3'], {encoding: 'utf8', cwd: folder, env: {...process.env, FACTORY_RUNS: join(folder, 'diff')}});
  assert.match(unrecorded.stderr, /Warning: This run was not recorded/);
  assert.ok(existsSync(join(folder, 'out3/review.json')) && json(folder, 'out3/review.json').cwd !== root);
  const unnamed = command('review', '--diff', 'diff');
  assert.match(unnamed.stdout, /^Recorded: .*T\d{6}-review\/01-review\n/);
  assert.match(command('review', '--diff', 'diff', '--run', '../x').stderr, /--run can have/);
  assert.match(command('review', '--diff', 'diff', '--models', 'a', '--models=b').stderr, /--models is there twice/);
  assert.match(command('review', '--dif', 'diff').stderr, /Unknown option/);
  const before = readdirSync(runs);
  assert.match(command('review', '--diff', 'typo').stderr, /there is no typo/);
  assert.deepEqual(readdirSync(runs), before);
  assert.match(command('nothing').stderr, /usage/);
});
