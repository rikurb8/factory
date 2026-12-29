# Factory

Shared building blocks that take a change from an issue to a merge with coding agents. The work runs in
[Dagger](https://dagger.io) modules, so GitHub Actions, a laptop and other tools all run the same thing.

| Module | In | Out | It answers |
| --- | --- | --- | --- |
| [`align`](modules/align/README.md) | a task, the project | a brief, questions, a session | Is this what you mean? |
| [`implement`](modules/implement/README.md) | a task, the project | a patch, a report, a session | Can an agent make this change? |
| [`verify`](modules/verify/README.md) | the project, a patch, commands | what passed, the output | Does it work? |
| [`review`](modules/review/README.md) | a diff, the discussion, a brief | findings, a proposal | Is it good? |
| [`gate`](modules/gate/README.md) | facts, a review, the project's rules | a verdict, the reasons | May it be merged? |
| [`judge`](modules/judge/README.md) | two versions, a rubric | the better one, the reasons | Which is better? |

Each works alone, and they fit together: `brief.md` of `align` is a task for `implement` and tells `review` what the change is for, `change.patch` of `implement` is what `verify` and `review` read, and the findings
of `review` are a task for `implement`. `gate` weighs what the others found. None of them knows about GitHub, approves or merges. What comes next is in
[docs/plan.md](docs/plan.md).

[`climb`](docs/climb.md) is a script that runs them in rounds towards a goal: a number that should get better, or a rubric
that `judge` goes by.

## Documentation

**[rikurb8.github.io/factory](https://rikurb8.github.io/factory/)**, or the same pages in [docs/](docs/index.md):

- [Your first change](docs/first-change.md): try it on your laptop
- [How it fits together](docs/how-it-works.md)
- [Trust and access](docs/trust.md): what an agent can reach
- [On pull requests](docs/pull-requests.md): reviews and verdicts on GitHub
- [Development](docs/development.md): work on Factory itself
