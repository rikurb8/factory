// For tests: a model that gives scripted replies. Other modules use it too, because they run an agent with agent.ts.
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createModels, type MutableModels, type Provider} from '@earendil-works/pi-ai/models';
import {fauxAssistantMessage, fauxProvider, fauxToolCall, type FauxResponseStep} from '@earendil-works/pi-ai/providers/faux';
import type {AgentJob} from './agent.ts';

export const call = (tool: string, args: Record<string, unknown>) => fauxAssistantMessage(fauxToolCall(tool, args), {stopReason: 'toolUse'});
export const bash = (command: string) => call('bash', {command});
export const say = fauxAssistantMessage;

/** The fake provider answers for free. This makes every answer cost the same. */
const charge = (provider: Provider, dollars: number): Provider => ({
  ...provider,
  streamSimple(...args) {
    const stream = provider.streamSimple(...args);
    const push = stream.push.bind(stream);
    stream.push = (event) => {
      if (event.type === 'done') event.message.usage.cost.total = dollars;
      push(event);
    };
    return stream;
  },
});

/** A project folder and a model that gives the scripted replies. `prompts` holds the last user message of each request. */
export function setupAgent(replies: FauxResponseStep[], price = 0) {
  const faux = fauxProvider();
  const prompts: string[] = [];
  const script = (steps: FauxResponseStep[]) => faux.setResponses(steps.map((step): FauxResponseStep => (context, options, state, model) => {
    prompts.push(JSON.stringify(context.messages.filter(({role}) => role === 'user').at(-1)?.content));
    return typeof step === 'function' ? step(context, options, state, model) : step;
  }));
  script(replies);
  const models: MutableModels = createModels();
  models.setProvider(charge(faux.provider, price));
  const {provider, id: modelId} = faux.getModel();
  const job: AgentJob = {
    task: 'Write ok', model: {provider, modelId},
    work: mkdtempSync(join(tmpdir(), 'work-')), session: mkdtempSync(join(tmpdir(), 'session-')), milliseconds: 20_000, maxCost: 1,
  };
  return {job, models, prompts, script, faux};
}
