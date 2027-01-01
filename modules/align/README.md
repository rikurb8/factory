# Align

An agent finds out what a task means, and writes it down before anything is built. You correct the brief, and
[`implement`](../implement/README.md) takes it as its task.

With Dagger 1.0 and Docker running:

```sh
dagger api call -m github.com/rikurb8/factory/modules/align run \
  --task task.md --source . --environment node:26-bookworm \
  --api-key env://OPENCODE_API_KEY -o /tmp/brief
```

- `--environment`: an image with the project's tools, so the agent can run and try things.
- `--setup`: optional. Commands that prepare the environment before the agent starts,
  [as for `implement`](../implement/README.md).
- `--minutes` and `--max-cost`: when to stop the agent, 15 minutes and $1 by default.
- `--model` and `--api-key-name`: another [pi](https://github.com/earendil-works/pi) model, and the variable pi reads its
  provider's key from.

## Why

An agent that doesn't understand a task often doesn't notice. It delivers a tidy patch with passing tests for something
you didn't mean, and you find out when you review it. A wrong sentence in a brief is cheaper to find, and to correct.

- **It says the goal in its own words**, so you can see if it understood.
- **It checks what the task claims.** If you ask to change a cache that doesn't exist, you hear that first.
- **It looks up or tries out what the code can answer**, and asks you only what is yours to decide or to know.
- **It recommends an answer** to each question, so you have to write only where you disagree.

A small, clear task doesn't need this. Give it to `implement`.

## Result

- `brief.md`: for you, and the task for `implement`.
- `brief.json`: `status`, `summary`, `brief`, `asked` (your own words) and `cost`, the session's total in dollars.
- `session/`: the conversation, to go on with.

The brief has a goal, a change and a proof, which is how to see that it works. If there is something to say, it also has
what the agent found, a design, what it assumed, what is not part of it, and what should be a change of its own later.

| `status` | What happened | What to do |
| --- | --- | --- |
| `ready` | The agent has no questions | Read the brief. It can still be wrong. |
| `questions` | It has some, and the brief goes by the answers it recommends | Answer where you disagree |
| `stopped` | Out of time or money, or the model failed; `summary` says which | Run it again with the session |

All of these end the call well, so scripts have to read `status`. The call fails only if the agent could not start.

In `brief.json` a question has `recommended: null` if only a person can know the answer. Nothing should be built before
it is there.

## Answer it

For something small, change `brief.md` itself and give it to `implement`.

If your answer changes more than a line, let the agent work it in. Write what you think in a file, in your own words:

```sh
echo 'Return null. The till shows "ask the staff" when it gets that.' > /tmp/answer.md

dagger api call -m github.com/rikurb8/factory/modules/align run \
  --task /tmp/answer.md --source . --session /tmp/brief/session --environment node:26-bookworm \
  --api-key env://OPENCODE_API_KEY -o /tmp/brief2
```

Then build it:

```sh
dagger api call -m github.com/rikurb8/factory/modules/implement run \
  --task /tmp/brief2/brief.md --source . --environment node:26-bookworm \
  --checks 'npm ci && npm test' --api-key env://OPENCODE_API_KEY -o /tmp/change
```

`implement` doesn't get the session of `align`: the brief has to be enough.

## What the agent can reach

The same as [the agent of `implement`](../implement/README.md#what-the-agent-can-reach): it runs in the same container.
What it does to the files is thrown away, and only the brief and the session come out. The session holds what the agent
read: treat it like the source.

## Limits

- It is what one model understood. `ready` means that it has no questions, not that it is right.
- It can miss the question that matters, or put it under *Assumed*. Read that part first.
- The brief is one change. For a larger task it takes the first part that is useful alone, and names the others.
- A brief over 500 words goes back to the agent to be shortened, up to three times. If it is still too long after that, or
  the time or money is gone, you get it as it is, and `brief.md` says so.
- It can name a wrong result as proof. Check the examples in the brief.
- `brief.md` is cut off after 60,000 characters, so that it fits in a GitHub comment. `brief.json` has all of it.
