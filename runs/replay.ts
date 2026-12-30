// Runs a recorded step again, as it was and as it is now: `node runs/replay.ts <run>/<step> [--times 3] [--only-new]
// [--onwards] [flags of the module]`. As it was means with the recorded version of Factory and the recorded flags, and as it is now with
// this checkout and the flags you give. docs/record-and-replay.md says how to use it.
import {createHash} from 'node:crypto';
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {checkFlags, checkOnce, flagKinds, nameNow, newRun, record, restoreFactory, restoreTree, runsFolder, saveFactory, stepsOf, thisFactory, type Factory, type Flags, type Run, type Step} from './record.ts';

type Side = 'as it was' | 'as it is now';
/** One try of a step. `step`: the recorded one. `folder`: the step of the replay that holds this try. */
export type Row = {step: string; side: Side; try: number; cost?: number; seconds?: number; folder?: string; ended: string};

const read = (...path: string[]) => readFileSync(join(...path), 'utf8');
const json = (...path: string[]) => JSON.parse(read(...path));

/** What a result says about itself, in a few words. */
const endings: Record<string, (result: string) => {ended: string; cost?: number}> = {
  align(result) {
    const {status, cost} = json(result, 'brief.json');
    return {ended: status, cost};
  },
  implement(result) {
    const {status, cost} = json(result, 'report.json');
    const lines = read(result, 'change.patch').replace(/^--- .*\n\+\+\+ .*\n/gm, '').split('\n');
    const count = (sign: string) => lines.filter((line) => line.startsWith(sign)).length;
    return {ended: `${status}, +${count('+')} -${count('-')} lines`, cost};
  },
  verify: (result) => ({ended: json(result, 'verify.json').passed ? 'passed' : 'not passed'}),
  review(result) {
    const {complete, proposal, risk, titles} = json(result, 'review.json');
    return {ended: [proposal.action, risk ? `${risk.door}, ${risk.blastRadius}` : 'no risk given', ...(complete ? [] : ['incomplete']), titles.join('; ') || 'no findings'].join(' - ')};
  },
  judge(result) {
    const {complete, winner} = json(result, 'judge.json');
    return {ended: `${winner === 'none' ? 'no winner' : `${winner} is better`}${complete ? '' : ' - incomplete'}`};
  },
  gate: (result) => ({ended: json(result, 'gate.json').verdict}),
};
export function howItEnded(module: string, result: string): {ended: string; cost?: number} {
  try {
    return endings[module](result);
  } catch (error) {
    // It can be of another version of Factory. The tries that are still to come should not be lost for it.
    return {ended: `done, but the result can't be read: ${(error as Error).message}`};
  }
}

/** The table that a replay ends with, in Markdown. The columns line up in a terminal too. */
export function toTable(rows: Row[]) {
  const cells = [
    ['Step', 'Side', 'Try', 'Cost', 'Time', 'Folder', 'How it ended'],
    ...rows.map(({step, side, try: n, cost, seconds, folder, ended}) =>
      [step, side, String(n), cost === undefined ? '' : `$${cost.toFixed(3)}`, seconds === undefined ? '' : `${seconds} s`, folder ?? '', ended.replace(/\s+/g, ' ').replaceAll('|', '\\|')]),
  ];
  const widths = cells[0].map((_, i) => Math.max(...cells.map((row) => row[i].length)));
  const line = (row: string[]) => `| ${row.map((cell, i) => (i === row.length - 1 ? cell : cell.padEnd(widths[i]))).join(' | ')} |`;
  return [line(cells[0]), line(widths.map((width, i) => '-'.repeat(i === widths.length - 1 ? 3 : width))), ...cells.slice(1).map(line)].join('\n') + '\n';
}

/** A recorded step. `links`: the inputs that an earlier step of the replay returned, as `path` in its result. */
type Recorded = {name: string; folder: string; step: Step; links: {flag: string; from: string; path: string}[]};

/** The same for two files, or two folders, that hold the same. */
function contentOf(path: string): string {
  const hash = createHash('sha256');
  const kind = lstatSync(path);
  if (kind.isSymbolicLink()) return hash.update(`link to ${readlinkSync(path)}`).digest('hex'); // it can lead nowhere
  if (!kind.isDirectory()) return hash.update(readFileSync(path)).digest('hex');
  return hash.update(JSON.stringify(readdirSync(path).sort().map((name) => [name, contentOf(join(path, name))]))).digest('hex');
}

/**
 * The step, and each later one that used its result, or a result of that. A step used what has the same content as one of its
 * inputs. `unsure`: where a step that is no part of this returned the same, so that it could be the one that was used.
 */
function onwardsFrom(first: Recorded, run: string) {
  const chain = [first];
  const unsure: string[] = [];
  /** Which of them returned a content last. */
  const returned = new Map<string, {from: string; path: string}>();
  /** The same for the other steps. */
  const elsewhere = new Map<string, string>();
  for (const name of stepsOf(run)) {
    const folder = join(runsFolder(), run, name);
    if (!existsSync(join(folder, 'step.json'))) continue;
    const links = readdirSync(join(folder, 'in')).flatMap((flag) => {
      const content = contentOf(join(folder, 'in', flag));
      const source = returned.get(content);
      if (!source) return [];
      if (elsewhere.has(content)) unsure.push(`${name} may have used ${elsewhere.get(content)} and not ${source.from}: they returned the same.`);
      return [{flag, ...source}];
    });
    if (links.length) chain.push({name, folder, step: json(folder, 'step.json'), links});
    const out = join(folder, 'out');
    if (existsSync(out)) for (const path of readdirSync(out, {recursive: true, encoding: 'utf8'})) {
      const content = contentOf(join(out, path));
      if (links.length || name === first.name) returned.set(content, {from: name, path});
      else elsewhere.set(content, name);
    }
  }
  return {chain, unsure};
}

export type Options = {times: number; onlyNew?: boolean; onwards?: boolean; flags?: Flags; factory?: Factory; say?: (text: string) => void};

/** `path`: the step to run again, `<run>/<step>` or its whole path. `flags` are for this step on the new side. */
export async function replay(path: string, {times, onlyNew = false, onwards = false, flags = {}, factory = thisFactory(), say = console.log}: Options) {
  const folder = resolve(runsFolder(), path);
  const [source, name] = [basename(dirname(folder)), basename(folder)];
  if (folder !== join(runsFolder(), source, name) || !existsSync(join(folder, 'step.json'))) throw new Error(`there is no step ${path} in ${runsFolder()}`);
  const first: Recorded = {name, folder, step: json(folder, 'step.json'), links: []};
  if (onwards && (json(runsFolder(), source, 'run.json') as Run).by !== 'call') throw new Error('--onwards works only in runs of runs/call.ts: in the others a script decided between the steps');
  const {chain, unsure} = onwards ? onwardsFrom(first, source) : {chain: [first], unsure: []};
  for (const {name, step} of chain) {
    if (step.missing) throw new Error(`${name} can't run again: --${step.missing.join(' and --')} could not be recorded`);
    if (!step.factory.tree && !onlyNew) throw new Error(`the version of Factory of ${name} could not be recorded, so only --only-new works`);
  }
  const given = checkFlags(first.step.module, flags);

  const temporary = mkdtempSync(join(tmpdir(), 'factory-replay-'));
  /** Puts each tree into a folder once. */
  const restored = (tree: string, restore: typeof restoreTree) => {
    const to = join(temporary, tree);
    if (!existsSync(to)) {
      mkdirSync(to);
      restore(tree, to);
    }
    return to;
  };
  try {
    // A copy, so that you can go on editing. It also puts both sides in the same place.
    const now = {tree: saveFactory(factory), commit: factory.commit};
    const sides: Side[] = onlyNew ? ['as it is now'] : ['as it was', 'as it is now'];
    const versionOf = (side: Side, {step}: Recorded) => (side === 'as it was' ? {tree: step.factory.tree!, commit: step.factory.commit} : now);
    const flagsOf = (side: Side, {name, folder, step}: Recorded): Record<string, string> => ({
      ...step.flags,
      ...Object.fromEntries(readdirSync(join(folder, 'in')).map((flag) => [flag, join(folder, 'in', flag)])),
      ...(step.source && {source: restored(step.source, restoreTree)}),
      ...(side === 'as it is now' && name === first.name && given),
    });

    const calls = sides.flatMap((side) => chain.map((recorded) => {
      const version = restored(versionOf(side, recorded).tree, restoreFactory);
      // What an agent may spend is in the module if no flag says it. The other modules have no such limit.
      const inModule = read(version, 'modules', recorded.step.module, 'main.dang').match(/^ +maxCost: Float! = ([\d.]+)/m)?.[1];
      return Number(flagsOf(side, recorded)['max-cost'] ?? inModule ?? 0);
    }));
    const count = calls.length * times;
    const most = calls.reduce((sum, cost) => sum + cost, 0) * times;
    say(`${count} ${count === 1 ? 'call' : 'calls'} of ${chain.map(({name}) => name).join(', ')}. ${most ? `The agents stop after about $${most.toFixed(2)} in all.` : 'None of them runs an agent.'}`);
    const run = newRun(nameNow(`replay-${source}-${name}`), {by: 'replay', replays: `${source}/${name}`});
    if (!run) throw new Error('a replay needs a place for its results');
    const out = join(runsFolder(), run);
    say(`Replay: ${out}`);

    const same = !onlyNew && !Object.keys(given).length && chain.every(({step}) => step.factory.tree === now.tree);
    const notes = [...(same ? ['Both sides are the same: the modules did not change, and you gave no flags.'] : []), ...unsure];
    for (const note of notes) say(note);
    const about = sides.map((side) => {
      const versions = new Map((side === 'as it was' ? chain.map((recorded) => versionOf(side, recorded)) : [now]).map((version) => [version.tree, version]));
      return `- ${side}: ${[...versions.values()].map(({tree, commit}) => `modules in \`${tree}\`, commit ${commit ?? 'unknown'}`).join('; ')}${side === 'as it was' ? '' : Object.entries(given).map(([flag, value]) => `, \`--${flag} ${value}\``).join('')}`;
    }).join('\n');

    const rows: Row[] = [];
    const add = (row: Row) => {
      const place = ({step, side}: Row) => chain.findIndex(({name}) => name === step) * sides.length + sides.indexOf(side);
      rows.push(row);
      rows.sort((a, b) => place(a) - place(b) || a.try - b.try);
      writeFileSync(join(out, 'replay.json'), JSON.stringify({replays: `${source}/${name}`, now: {...now, flags: given}, rows}, null, 2) + '\n');
      writeFileSync(join(out, 'replay.md'), `# Replay of ${source}/${name}\n\n${about}\n\n${notes.map((note) => `${note}\n\n`).join('')}${toTable(rows)}`);
    };
    // Both sides at once, so that a slow hour of the provider is the same for both. With more at once it refuses requests.
    for (let n = 1; n <= times; n++) {
      await Promise.all(sides.map(async (side) => {
        /** What each step of this try returned. */
        const results = new Map<string, string>();
        for (const recorded of chain) {
          const {name, step: {module}, links} = recorded;
          const linked = links.map(({flag, from, path}) => ({flag, from, path, result: results.has(from) ? join(results.get(from)!, path) : ''}));
          const lost = linked.find(({result}) => !existsSync(result));
          if (lost) {
            add({step: name, side, try: n, ended: `left out, because ${lost.from} gave no ${lost.path}`});
            continue;
          }
          const {tree, commit} = versionOf(side, recorded);
          const {result, step, seconds, why} = await record({
            module, run, factory: {root: restored(tree, restoreFactory), commit, tree},
            flags: {...flagsOf(side, recorded), ...Object.fromEntries(linked.map(({flag, result}) => [flag, result]))},
          });
          if (!why) results.set(name, result);
          add({step: name, side, try: n, seconds, folder: step && basename(step), ...(why ? {ended: 'failed, see log'} : howItEnded(module, result))});
          say(`${name} ${side}, try ${n}: ${why ? 'failed' : 'done'} after ${seconds} s`);
        }
      }));
    }
    return {out, rows};
  } finally {
    rmSync(temporary, {recursive: true});
  }
}

if (import.meta.main) {
  const [path, ...args] = process.argv.slice(2);
  if (!path || path.startsWith('-')) throw new Error('usage: node runs/replay.ts <run>/<step> [--times 3] [--only-new] [--onwards] [flags of the module]');
  checkOnce(args);
  const module = basename(path).replace(/^\d+-/, '');
  const {values: {times, 'only-new': onlyNew, onwards, ...flags}} = parseArgs({args, options: {
    times: {type: 'string', default: '3'}, 'only-new': {type: 'boolean'}, onwards: {type: 'boolean'},
    ...Object.fromEntries(Object.keys(flagKinds[module] ?? {}).map((flag) => [flag, {type: 'string' as const}])),
  }});
  if (!/^[1-9]\d*$/.test(times)) throw new Error('--times must be a whole number above 0');
  const {rows} = await replay(path, {times: Number(times), onlyNew, onwards, flags: flags as Flags});
  console.log(`\n${toTable(rows)}`);
}
