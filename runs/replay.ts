// Runs a recorded step again, as it was and as it is now: `node runs/replay.ts <run>/<step> [--times 3] [--only-new]
// [flags of the module]`. As it was means with the recorded version of Factory and the recorded flags, and as it is now with
// this checkout and the flags you give. docs/record-and-replay.md says how to use it.
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {checkFlags, flagKinds, nameNow, newRun, record, restoreFactory, restoreTree, runsFolder, saveTree, thisFactory, type Factory, type Flags, type Step} from './record.ts';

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
  } catch {
    // Of another version of Factory perhaps. The tries that are still to come should not be lost for it.
    return {ended: 'done, but the result has another form'};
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

export type Options = {times: number; onlyNew?: boolean; flags?: Flags; factory?: Factory; say?: (text: string) => void};

/** `path`: the step to run again, `<run>/<step>` or its whole path. */
export async function replay(path: string, {times, onlyNew = false, flags = {}, factory = thisFactory(), say = console.log}: Options) {
  const folder = resolve(runsFolder(), path);
  const [recordedRun, name] = [dirname(folder), basename(folder)];
  if (dirname(recordedRun) !== runsFolder() || !existsSync(join(folder, 'step.json'))) throw new Error(`there is no step ${path} in ${runsFolder()}`);
  const step: Step = json(folder, 'step.json');
  if (step.missing) throw new Error(`${name} can't run again: --${step.missing.join(' and --')} could not be recorded`);
  if (!step.factory.tree && !onlyNew) throw new Error(`the version of Factory of ${name} could not be recorded, so only --only-new works`);
  const given = checkFlags(step.module, flags);

  const temporary = mkdtempSync(join(tmpdir(), 'factory-replay-'));
  /** Each tree is put into a folder once. */
  const restored = (tree: string, restore: typeof restoreTree) => {
    const to = join(temporary, tree);
    if (!existsSync(to)) {
      mkdirSync(to);
      restore(tree, to);
    }
    return to;
  };
  try {
    // A copy, so that you can go on editing. It also puts both sides in the same place, without this checkout's dagger.lock.
    const now = saveTree(factory.root, 'modules');
    const sides: {side: Side; tree: string; commit?: string; given: Record<string, string>}[] = [
      ...(onlyNew ? [] : [{side: 'as it was' as const, ...step.factory, tree: step.factory.tree!, given: {}}]),
      {side: 'as it is now', tree: now, commit: factory.commit, given},
    ];
    const inputs = Object.fromEntries(readdirSync(join(folder, 'in')).map((flag) => [flag, join(folder, 'in', flag)]));
    const flagsOf = (given: Record<string, string>): Record<string, string> =>
      ({...step.flags, ...inputs, ...(step.source && {source: restored(step.source, restoreTree)}), ...given});

    // What an agent may spend is in the module if no flag says it. The other modules have no such limit.
    const most = sides.reduce((sum, {tree, given}) => sum + Number(flagsOf(given)['max-cost']
      ?? read(restored(tree, restoreFactory), 'modules', step.module, 'main.dang').match(/^ +maxCost: Float! = ([\d.]+)/m)?.[1] ?? 0), 0) * times;
    const calls = times * sides.length;
    say(`${calls} ${calls === 1 ? 'call' : 'calls'}. ${most ? `The agents may spend up to $${most.toFixed(2)}.` : 'None of them runs an agent.'}`);
    const run = newRun(nameNow(`replay-${basename(recordedRun)}-${name}`), {by: 'replay', replays: `${basename(recordedRun)}/${name}`});
    if (!run) throw new Error('a replay needs a place for its results');
    const out = join(runsFolder(), run);
    say(`Replay: ${out}`);

    const same = !onlyNew && step.factory.tree === now && !Object.keys(given).length;
    const about = [
      `# Replay of ${basename(recordedRun)}/${name}`,
      ...sides.map(({side, tree, commit, given}) => `- ${side}: Factory ${commit ?? 'without a commit'}, modules in \`${tree}\`${Object.entries(given).map(([flag, value]) => `, \`--${flag} ${value}\``).join('')}`),
      ...(same ? ['', 'Both sides are the same: the modules did not change, and you gave no flags.'] : []),
    ].join('\n');
    if (same) say('Both sides are the same: the modules did not change, and you gave no flags.');

    const rows: Row[] = [];
    const save = () => {
      const place = ({side}: Row) => sides.findIndex((one) => one.side === side);
      rows.sort((a, b) => place(a) - place(b) || a.try - b.try);
      writeFileSync(join(out, 'replay.json'), JSON.stringify({replays: `${basename(recordedRun)}/${name}`, sides, rows}, null, 2) + '\n');
      writeFileSync(join(out, 'replay.md'), `${about}\n\n${toTable(rows)}`);
    };
    // Both sides at once, so that a slow hour of the provider is the same for both. More at once and it refuses requests.
    for (let n = 1; n <= times; n++) {
      await Promise.all(sides.map(async ({side, tree, commit, given}) => {
        const {result, step: where, seconds, why} = await record({module: step.module, flags: flagsOf(given), run, factory: {root: restored(tree, restoreFactory), commit}});
        rows.push({step: name, side, try: n, seconds, folder: where && basename(where), ...(why ? {ended: 'failed, see log'} : howItEnded(step.module, result))});
        save();
        say(`${side}, try ${n}: ${why ? 'failed' : 'done'} after ${seconds} s`);
      }));
    }
    return {out, rows};
  } finally {
    rmSync(temporary, {recursive: true});
  }
}

if (import.meta.main) {
  const [path, ...args] = process.argv.slice(2);
  if (!path || path.startsWith('-')) throw new Error('usage: node runs/replay.ts <run>/<step> [--times 3] [--only-new] [flags of the module]');
  const module = basename(path).replace(/^\d+-/, '');
  const {values: {times, 'only-new': onlyNew, ...flags}} = parseArgs({args, options: {
    times: {type: 'string', default: '3'}, 'only-new': {type: 'boolean'},
    ...Object.fromEntries(Object.keys(flagKinds[module] ?? {}).map((flag) => [flag, {type: 'string' as const}])),
  }});
  if (!/^[1-9]\d*$/.test(times)) throw new Error('--times must be a whole number above 0');
  const {rows} = await replay(path, {times: Number(times), onlyNew, flags: flags as Flags});
  console.log(`\n${toTable(rows)}`);
}
