// Runs an agent until it calls `finish` with something that is good enough. What the agent is for is a `Role`: this file
// knows only the conversation, its limits and how to go on with it. The conversation is a pi-durable one, so a run that
// stops half way continues where it was, and a finished one can be given more to do.
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {BACKGROUND_CONTEXT, withAbortSignal} from '@earendil-works/chord/context';
import type {MutableModels} from '@earendil-works/pi-ai/models';
import {AssistantEntry, createRegistry, defineExtension, defineTool, Harness, section} from '@earendil-works/pi-durable';
import {NodeExecutionEnv} from '@earendil-works/pi-durable/env/node';
import {openNodeSqliteStorage} from '@earendil-works/pi-durable/storage/sqlite/node';
import {CodingTools} from '@earendil-works/pi-durable/tools';

// For the programs of other modules, which can't find this package from their own folder.
export {arr, nullable, obj, oneOf, str} from '@earendil-works/pi-schema';

export type AgentJob = {
  task: string;
  model: {provider: string; modelId: string};
  /** The project's files. The agent works in here. */
  work: string;
  /** Holds the conversation. Give it to a later run to go on with it. */
  session: string;
  milliseconds: number;
  /** Dollars this run may spend, by the prices pi knows. Earlier runs of the session don't count. */
  maxCost: number;
};

/** Runs a command where the agent works. The output is cut at the start if it is long. */
export type Exec = (command: string) => Promise<{passed: boolean; output: string}>;

export type Role<Result, Report> = {
  /** What the agent is, and the rules it works by. It has to say when to call `finish`. */
  preamble: string;
  /** The parameters of `finish`, the tool that ends the agent's work. */
  finish: Parameters<typeof defineTool>[0]['parameters'];
  /**
   * Called with what the agent gave to `finish`, or with nothing if it stopped without. With `repair` that message goes
   * back to the agent, and `report` counts only if it has used up its repairs. With `keep` it also counts if the run is
   * stopped before the repair is done.
   */
  receive(result: Result | undefined, exec: Exec): Promise<{report: Report; repair?: string; keep?: boolean} | undefined>;
};

/**
 * `stopped`: why there is no report. The same task with the same session goes on from here. `asked`: every task of the
 * session, word for word.
 */
export type Ended<Report> = {cost: number; asked: string[]} & ({report: Report} | {stopped: string});

/** What a run of a module gives back: files for /out, by name. `job` is what `main.ts` got, with the module's own options. */
export type Program = (job: AgentJob & {options: Record<string, unknown>}, models: MutableModels) => Promise<Record<string, string>>;

// The agent gets the task once, and then this many chances to repair what was wrong with it.
const maxRepairs = 3;
const maxTurns = 200;
const maxOutput = 10_000;

const tail = (text: string) => (text.length > maxOutput ? `[start cut off]\n${text.slice(-maxOutput)}` : text);

/** The run reached one of its limits. Its message is for the person who reads the report. */
class LimitReached extends Error {}

/** `--max-cost` as main.dang passes it on. With Dagger 1.0 a `Float` that someone gives is a string: `2` or `"2"`. */
export function readDollars(json: string): number {
  const dollars = json ? Number(JSON.parse(json)) : NaN;
  if (!(dollars > 0 && dollars < Infinity)) throw new Error(`not an amount of dollars: ${json}`);
  return dollars;
}

/** Where a run is, saved before each message, so a later run knows which message to go on from. */
type Progress = {asked: string[]; finished: boolean; round: number; message: number; prompt: string};

export async function runAgent<Result, Report>(job: AgentJob, role: Role<Result, Report>, models: MutableModels): Promise<Ended<Report>> {
  mkdirSync(job.session, {recursive: true});
  const progressFile = join(job.session, 'progress.json');
  const save = (progress: Progress) => writeFileSync(progressFile, JSON.stringify(progress));
  const saved: Progress | undefined = existsSync(progressFile) ? JSON.parse(readFileSync(progressFile, 'utf8')) : undefined;
  // The same text means "go on" only after a run that was stopped. After a finished one it is said again, such as "yes".
  const goesOn = saved && !saved.finished && saved.asked?.at(-1) === job.task;
  let progress: Progress = goesOn ? saved : {asked: [...(saved?.asked ?? []), job.task], finished: false, round: 0, message: (saved?.message ?? -1) + 1, prompt: job.task};

  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(new LimitReached('Out of time.')), job.milliseconds);
  const context = withAbortSignal(limit.signal, BACKGROUND_CONTEXT);
  const env = new NodeExecutionEnv({cwd: job.work});
  const finish = defineTool({
    name: 'finish',
    description: 'End your work and report on it. Call it alone, as the last thing you do.',
    parameters: role.finish,
    execute: async () => ({output: [{type: 'text', text: 'Received.'}], control: {terminate: true}}),
  });
  const registry = createRegistry();
  registry.install(CodingTools);
  registry.install(defineExtension({
    name: 'factory-agent',
    tools: [finish],
    sections: [section('preamble', () => role.preamble, {tag: false}), section('cwd', ({env}) => env?.cwd)],
  }));
  const harness = await Harness.open(await openNodeSqliteStorage(join(job.session, 'session.sqlite')), {models, registry, env: () => env}, BACKGROUND_CONTEXT);

  const exec: Exec = async (command) => {
    let output = '';
    const result = await env.exec(command, {onOutput: (text) => { output = (output + text).slice(-2 * maxOutput); }}, context);
    limit.signal.throwIfAborted();
    if (!result.ok) output += `\n${result.error.message}`;
    return {passed: result.ok && result.value.exitCode === 0, output: tail(output)};
  };

  const totalCost = async () => Object.values((await harness.usage(BACKGROUND_CONTEXT)).models).reduce((sum, {cost}) => sum + cost.total, 0);
  const earlier = await totalCost();
  // A model reports its price after it answered, so a run can go over by one answer.
  const checkCost = async () => {
    const spent = (await totalCost().catch(() => earlier)) - earlier; // it fails once the harness is closed
    if (spent >= job.maxCost) limit.abort(new LimitReached(`Spent $${spent.toFixed(2)}, and the limit is $${job.maxCost.toFixed(2)}.`));
  };
  const watch = setInterval(checkCost, 250);

  const done = async (report: Report) => {
    save({...progress, finished: true});
    return {report, asked: progress.asked, cost: await totalCost()};
  };
  let kept: {report: Report} | undefined;
  const stopped = async (why: string) => (kept ? done(kept.report) : {stopped: why, asked: progress.asked, cost: await totalCost()});

  try {
    const agent = {model: job.model, cwd: job.work, maxTurns};
    const root = await harness.root(BACKGROUND_CONTEXT, {agent});
    // A session brings the choices of the run before; this run's own count.
    await root.configure(agent, BACKGROUND_CONTEXT);
    // Otherwise a new task waits until the agent is done with the work that was stopped.
    if (!goesOn) await root.abort(context);
    // Not before that: a run that is stopped here has to begin with the new task again.
    save(progress);

    for (;;) {
      // An id the conversation has seen before finds that message again instead of sending it twice.
      const submission = await root.submit({type: 'input', content: progress.prompt, requestId: `message-${progress.message}`}, BACKGROUND_CONTEXT);
      const settled = await submission.wait(context);
      if (settled.status !== 'done' || settled.type !== 'input') {
        // This message will never be answered, so a later run has to send a new one.
        save({...progress, message: progress.message + 1, prompt: 'You were interrupted. Go on with the task, and call `finish` at the end.'});
        const {reason, detail} = settled as {reason?: string; detail?: unknown};
        return await stopped(`The agent could not go on: ${reason}${detail ? ` (${JSON.stringify(detail)})` : ''}`);
      }

      const answer = await root.commit((tx) => tx.entry(AssistantEntry, settled.answer), BACKGROUND_CONTEXT);
      const said = answer?.model?.[0];
      const call = said?.role === 'assistant' ? said.content.find((part) => part.type === 'toolCall' && part.name === finish.name) : undefined;
      const received = await role.receive(call?.type === 'toolCall' ? (call.arguments as Result) : undefined, exec);
      if (received && (!received.repair || progress.round === maxRepairs)) return await done(received.report);
      if (received?.keep) kept = received;
      if (progress.round === maxRepairs) return await stopped('The agent never said that it was finished.');

      const prompt = received?.repair ?? 'You stopped without calling `finish`. Go on if the task is not done, then call it.';
      progress = {...progress, round: progress.round + 1, message: progress.message + 1, prompt};
      save(progress);
      await checkCost();
      limit.signal.throwIfAborted();
    }
  } catch (error) {
    if (!(error instanceof LimitReached)) throw error;
    return await stopped(error.message);
  } finally {
    clearTimeout(timer);
    clearInterval(watch);
    // Stops what is still running and keeps it in the session as unfinished work.
    await harness.close(BACKGROUND_CONTEXT);
  }
}
