// Calls a module and records it: `node runs/call.ts <module> [--run <name>] [--out <folder>] <flags of the module>`.
// `--run` adds a step to that run, or starts it. `--out` also gets the result. docs/record-and-replay.md says what is kept.
import {cpSync, existsSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {flagKinds, nameNow, newRun, record, runsFolder} from './record.ts';

const [module, ...args] = process.argv.slice(2);
if (!Object.hasOwn(flagKinds, module ?? '')) throw new Error(`usage: node runs/call.ts <${Object.keys(flagKinds).join(' | ')}> [--run <name>] [--out <folder>] <flags of the module>`);
const {values: {run: name, out, ...flags}} = parseArgs({args, options: {
  run: {type: 'string'}, out: {type: 'string'}, ...Object.fromEntries(Object.keys(flagKinds[module]).map((flag) => [flag, {type: 'string' as const}])),
}});
// It becomes a folder next to files.git.
if (name !== undefined && (!/^\w[\w.-]*$/.test(name) || name === 'files.git')) throw new Error(`--run can have letters, digits, "-", "_" and ".": ${name}`);

const run = name && existsSync(join(runsFolder(), name)) ? name : newRun(name ?? nameNow(module), {by: 'call'});
const {result, step, why} = await record({module, flags, run});
if (step) console.log(`Recorded: ${step}`);
if (why) throw new Error(why);
if (out) cpSync(result, resolve(out), {recursive: true});
console.log(`Result: ${out ? resolve(out) : result}`);
