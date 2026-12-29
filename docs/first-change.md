# Your first change

You give an agent a small task, check its patch, let two models review it, and then decide. Nothing in your project
changes until the last step.

## What you need

- [Dagger](https://docs.dagger.io) 1.0 and a running Docker.
- A key for [OpenCode](https://opencode.ai) in `OPENCODE_API_KEY`. The default models come from there. For another
  provider, set `--api-key-name` and the model options of each module.
- A project with a command that tests it. The examples use Node.js. For another language, change `--environment` to an
  image with its tools, and `--checks` to its commands.

The agent can read every file that `.gitignore` doesn't name, and send it to the model's provider. Keep secrets out of
those files.

## 1. Say what you want

In the folder of your project:

```sh
F=github.com/rikurb8/factory/modules
echo 'Describe a small change here' > /tmp/task.md
```

Is the task small and clear? Go on with step 2. If it could mean more than one thing, let an agent write down what it
understood before it builds anything:

```sh
dagger api call -m $F/align run --task /tmp/task.md --source . --environment node:26-bookworm \
  --api-key env://OPENCODE_API_KEY -o /tmp/brief
```

Read `/tmp/brief/brief.md`. Write your answers into it, and change what you see differently. Then use it as the task:
`cp /tmp/brief/brief.md /tmp/task.md`. If the agent should work your answers in itself,
[Align](../modules/align/README.md#answer-it) says how. That gives you a new brief to copy.

## 2. Make the change

```sh
dagger api call -m $F/implement run --task /tmp/task.md --source . --environment node:26-bookworm \
  --checks 'npm ci && npm test' --api-key env://OPENCODE_API_KEY -o /tmp/change
```

Read `/tmp/change/report.md`. If the status is `done`, go on. If it is `blocked`, the agent has a question:
[Implement](../modules/implement/README.md#result) says what to do for each status.

By default a run stops after 30 minutes or about $2.

## 3. Check that it works

```sh
dagger api call -m $F/verify run --source . --patch /tmp/change/change.patch --environment node:26-bookworm \
  --checks 'npm ci && npm test' --tests '**/*.test.*' -o /tmp/proof
```

This runs the same checks again on a clean copy, where the agent has never been. `--tests` says which files are
tests, so that it can also tell you if one of them fails without the change. Read `/tmp/proof/verify.md`.

## 4. Get a review

```sh
dagger api call -m $F/review run --diff /tmp/change/change.patch --brief /tmp/task.md \
  --api-key env://OPENCODE_API_KEY -o /tmp/review
```

`/tmp/review/review.md` lists the findings, the most cautious proposal of the two models, and how bad a wrong merge would
be. `--brief` is what you asked for, so that they also notice a good change that does something else.

If a finding is right, give the review back to the agent as its next task. It remembers what it did:

```sh
dagger api call -m $F/implement run --task /tmp/review/review.md --source . --patch /tmp/change/change.patch \
  --session /tmp/change/session --environment node:26-bookworm --checks 'npm ci && npm test' \
  --api-key env://OPENCODE_API_KEY -o /tmp/change2
```

The new patch includes the old one, so verify and review `/tmp/change2/change.patch` next.

## 5. Decide

Read the patch. If you want it:

```sh
git apply /tmp/change/change.patch
```

Then commit it as you always do.

## Next

- [How it fits together](how-it-works.md) explains why there are separate steps.
- [On pull requests](pull-requests.md) does the review on GitHub.
