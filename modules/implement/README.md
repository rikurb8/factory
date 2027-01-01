# Implement

An agent changes a project to do a task, and you get a patch. It runs your checks, and repairs what they find up to three
times.

```sh
dagger api call -m github.com/rikurb8/factory/modules/implement run \
  --task task.md --source . --environment node:26-bookworm \
  --checks 'npm ci && npm test' --api-key env://OPENCODE_API_KEY -o /tmp/change
```

- `--checks`: one command per line. They run with the agent's files, one after another.
- `--environment`: an image with the project's tools. It needs no Node.js, and without bash the agent uses `sh`.
- `--setup`: optional. Commands that prepare the environment before the agent starts, such as `npm ci`, so that it and
  the checks don't wait for a download each time. They run as user 1000, before the model key is there, and otherwise
  [as for `verify`](../verify/README.md#prepare-the-environment): once for a version of the source, and only what they
  write outside the project is kept.
- `--minutes`: when to stop the agent, 30 by default.
- `--max-cost`: how many dollars it may spend on the model in this run, 2 by default.
- `--model` and `--api-key-name`: another [pi](https://github.com/earendil-works/pi) model, and the variable pi reads its
  provider's key from.

## Why

An agent needs a place to work, a way to know if it's done, and a limit. This module gives it all three:

- **A container with the project's tools**, so it can run what a developer would, and nothing on your machine changes.
- **Your checks**, so it repairs what it broke before you see the change.
- **Limits on time and money**, so a run that goes wrong ends.

You get a patch and not a commit or a PR, because the decision to take the change belongs to someone else. The
conversation is kept because an agent's run is long and worth continuing.

## Result

- `change.patch`: every change, except to files that `.gitignore` names. `git apply` takes it.
- `report.json`: `status`, `summary`, `checks` (`command`, `passed`, `output`) and `cost`, the session's total in dollars.
- `report.md`: the same for people.
- `session/`: the conversation, to go on with.

| `status` | What happened | What to do |
| --- | --- | --- |
| `done` | The agent says so, and all checks passed | Verify and review the patch |
| `blocked` | The task is unclear; `summary` holds the question | Answer it in a new task with the session. [`align`](../align/README.md) asks before anything is built. |
| `checks failed` | They still failed after three repairs | Look at the patch |
| `stopped` | Out of time or money, or the model failed; `summary` says which | Run it again with the session |

All of these end the call well, so scripts have to read `status`. The call fails only if the agent could not start.

## Go on with a session

The conversation is stored with [pi-durable](https://github.com/earendil-works/pi/tree/main/packages/durable), step by
step. The files are not in it, so give those too. A new task replaces work that was stopped:

```sh
# The same task: the agent goes on where it was stopped.
... run --task task.md --source . --patch /tmp/change/change.patch --session /tmp/change/session ...

# Another task: the agent still knows what it did and why. This fixes the findings of a review.
... run --task /tmp/review/review.md --source . --patch /tmp/change/change.patch --session /tmp/change/session ...
```

The new patch includes the old one. If the source already has the old patch, leave out `--patch`.

A session belongs to the versions in `package-lock.json`: pi-durable is experimental, and a later one may not read it.

## What the agent can reach

- **Its own files and the network.** It runs as user 1000 without root rights. There is no limit on where it connects.
- **Not the model key.** The process that holds it was started by root, so Linux keeps the agent's commands out of it. This
  needs an environment in which user 1000 can't become root: no `sudo` without a password.
- **Not git credentials or the Dagger API.** `.git` is left out, and Dagger's access to itself is off.

Files that `.gitignore` names, such as `node_modules` and usually `.env`, are left out of the source. The agent can read
everything else and send it to the model's provider, so keep secrets out of it. The session holds what the agent read: treat it like the source.

## Give the agent another job

The function `agent` is for modules: it runs a program of yours in this container, with the same limits and the same
protection of the key. [`align`](../align/README.md) is one. Its interface is `Program` in `src/agent.ts`, and it can
change with any commit.

## Limits

- The agent can write to its own report. Use `verify` for proof.
- `--max-cost` goes by the prices pi knows, and a run can go over it by one answer, or a few if they take less than a quarter of a second. It doesn't stop a model without a
  price, or see what a subscription has left. A small bug fix in this repository took 8 minutes and $0.83 with Kimi K3.1
  Pro, the default before DeepSeek V4.1 Flash.
- If the `dagger` command itself is killed, for example by a CI timeout, there is no patch and no session. Set `--minutes`
  well below that: starting up, the setup, the checks and the diff come on top.
