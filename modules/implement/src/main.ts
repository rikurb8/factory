// Runs implement.ts in the container that main.dang prepares: `node main.ts <config.json>`. It starts as root, reads the
// model key, and then gives up root for good. The agent's commands run as the same powerless user, but Linux doesn't let
// them look into a process that was root, so they can't get at the key.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {builtinModels} from '@earendil-works/pi-ai/providers/all';
import {implement, toMarkdown} from './implement.ts';

const user = 1000;
const config: {model: string; checks: string; minutes: number; maxCost: number; keyName: string} = JSON.parse(readFileSync(process.argv[2], 'utf8'));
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

const report = await implement({task, checks: config.checks.split('\n').filter((line) => line.trim()), model, work: '/work', session: '/out/session', milliseconds: config.minutes * 60_000, maxCost: config.maxCost}, models);
mkdirSync('/out', {recursive: true});
writeFileSync(join('/out', 'report.json'), JSON.stringify(report, null, 2) + '\n');
writeFileSync(join('/out', 'report.md'), toMarkdown(report));
// Commands the agent left in the background would keep the container open.
process.exit(0);
