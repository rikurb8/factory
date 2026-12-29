# Factory

Factory is a set of building blocks that take a change from an issue to a merge with coding agents. Each block does one
job in [Dagger](https://dagger.io), so it runs the same on your laptop, in GitHub Actions and in other tools.

![Align can turn a task into a brief, and a person corrects it. The task or the brief goes to implement, which gives a patch. Verify and review read the patch, and review also the brief. Gate weighs what they found and gives a verdict for a person. Findings of review can go back to implement as a new task.](flow.svg)

## Why

An agent can write a change in minutes. Knowing if you can merge it takes longer, and the agent's own word is not enough:
it can misread the task, leave a check failing or miss a problem.

Factory splits that into separate questions, and lets something else answer each one:

| Module | It answers | Who answers |
| --- | --- | --- |
| [Align](../modules/align/README.md) | Is this what you mean? | An agent writes it down, and you correct it |
| [Implement](../modules/implement/README.md) | Can an agent make this change? | An agent with the project's tools |
| [Verify](../modules/verify/README.md) | Does it work? | Your checks, in a clean container |
| [Review](../modules/review/README.md) | Is it good? | Two models that see only the diff, the discussion and the brief |
| [Gate](../modules/gate/README.md) | May it be merged? | Fixed rules that your project writes |
| [Judge](../modules/judge/README.md) | Which of two versions is better? | Models that compare them by your rubric |

[Climb](climb.md) runs implement, verify and judge in rounds, to improve a project towards a goal.

## What it doesn't do

- **It doesn't merge or approve.** The gate gives a verdict, and a person or your own automation acts on it.
- **It doesn't start by itself.** You call a module, or add a workflow that does.
- **It isn't finished.** The modules have worked on small cases. [The plan](plan.md) says what is still open.

## Where to start

- To try it on your laptop: [Your first change](first-change.md).
- To get reviews and verdicts on GitHub: [On pull requests](pull-requests.md).
- To know what an agent can reach before you run one: [Trust and access](trust.md).
