# Factory

Shared building blocks that take a change from an issue to a merge with coding agents. The work runs in
[Dagger](https://dagger.io) modules, so GitHub Actions, a laptop and other tools all run the same thing.

| Module | In | Out | It answers |
| --- | --- | --- | --- |
| [`implement`](modules/implement/README.md) | a task, the project | a patch, a report, a session | Can an agent make this change? |
| [`verify`](modules/verify/README.md) | the project, a patch, commands | what passed, the output | Does it work? |
| [`review`](modules/review/README.md) | a diff, the discussion | findings, a proposal | Is it good? |
| [`gate`](modules/gate/README.md) | facts, a review, the project's rules | a verdict, the reasons | May it be merged? |
| [`judge`](modules/judge/README.md) | two versions, a rubric | the better one, the reasons | Which is better? |

Each works alone, and they fit together: `change.patch` of `implement` is what `verify` and `review` read, and the findings
of `review` are a task for `implement`. `gate` weighs what the others found. None of them knows about GitHub, approves or merges. What comes next is in
[docs/plan.md](docs/plan.md).

[`climb`](docs/climb.md) is a script that runs them in rounds towards a goal: a number that should get better, or a rubric
that `judge` goes by.

## Try it

With Dagger 1.0 and Docker running, in a Node.js project:

```sh
F=github.com/rikurb8/factory/modules
echo 'Describe a small change here' > /tmp/task.md

dagger api call -m $F/implement run --task /tmp/task.md --source . --environment node:26-bookworm \
  --checks 'npm ci && npm test' --api-key env://OPENCODE_API_KEY -o /tmp/change

dagger api call -m $F/verify run --source . --patch /tmp/change/change.patch --environment node:26-bookworm \
  --checks 'npm ci && npm test' -o /tmp/proof

dagger api call -m $F/review run --diff /tmp/change/change.patch --api-key env://OPENCODE_API_KEY -o /tmp/review
```

Read `/tmp/change/report.md`, `/tmp/proof/verify.md` and `/tmp/review/review.md`, and take the change with
`git apply /tmp/change/change.patch`.

## Development

```sh
npm ci --ignore-scripts --prefix modules/implement/src   # once
node --test 'modules/*/src/*.test.ts' '*/*.test.ts'      # fast
dagger check                                             # what CI runs
node evals/run.ts                                        # real models, a few cents; name cases to run only those
```
