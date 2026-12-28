// Runs an agent in the container that main.dang prepares: `node main.ts <config.json>`. It starts as root, reads the model
// key, and then gives up root for good. The agent's commands run as the same powerless user, but Linux doesn't let them
// look into a process that was root, so they can't get at the key. What the agent is for is the `program` in the config.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {builtinModels} from '@earendil-works/pi-ai/providers/all';
import type {Program} from './agent.ts';

const user = 1000;
const config: {program: string; model: string; minutes: number; maxCost: string; keyName: string; options: Record<string, unknown>} = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const key = readFileSync('/factory/key', 'utf8').trim();
const task = readFileSync('/factory/task', 'utf8');
if (!task.trim()) throw new Error('the task is empty');

const models = builtinModels({authContext: {env: async (name) => (name === config.keyName ? key : undefined), fileExists: async () => false}});
const slash = config.model.indexOf('/');
const model = {provider: config.model.slice(0, slash), modelId: config.model.slice(slash + 1)};
if (!models.getModel(model.provider, model.modelId)) throw new Error(`unknown model: ${config.model}`);
if (!(await models.getAuth(model.provider))) throw new Error(`${config.keyName} is not the key that ${model.provider} needs`);

process.setgroups!([]);
process.setgid!(user);
process.setuid!(user);
process.env.HOME = '/factory/home';

// With Dagger 1.0 a `Float` is a number if it is the default, and a string if someone gave it: `2` or `"2"`.
const maxCost = Number(JSON.parse(config.maxCost));
if (!(maxCost > 0)) throw new Error(`not an amount of dollars: ${config.maxCost}`);

const run: Program = (await import(config.program)).default;
const files = await run({task, model, work: '/work', session: '/out/session', milliseconds: config.minutes * 60_000, maxCost, options: config.options}, models);
mkdirSync('/out', {recursive: true});
for (const [name, content] of Object.entries(files)) writeFileSync(join('/out', name), content);
// Commands the agent left in the background would keep the container open.
process.exit(0);
