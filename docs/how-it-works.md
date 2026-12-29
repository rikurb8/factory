# How it fits together

## The path of a change

![Align can turn a task into a brief, and a person corrects it. The task or the brief goes to implement, which gives a patch. Verify and review read the patch, and review also the brief. Gate weighs what they found and gives a verdict for a person. Findings of review can go back to implement as a new task.](flow.svg)

1. **[Align](../modules/align/README.md)**, if the task leaves room for doubt, writes down what it means. You correct the
   brief, and it becomes the task.
2. **[Implement](../modules/implement/README.md)** gives a task to an agent. Out comes `change.patch`.
3. **[Verify](../modules/verify/README.md)** runs your checks on the patch, and **[review](../modules/review/README.md)**
   lets models read it, with the brief or the task if you give it to them. Neither needs the other, so they can run at the same time.
4. Findings go back to implement as a new task, with the session of the first run.
5. **[Gate](../modules/gate/README.md)** gets the facts about the change, the review, the proof and your rules, and
   gives a verdict.
6. A person approves and merges.

You can use one module without the rest. Review works on a diff that a person wrote, and verify works without a patch.

[Judge](../modules/judge/README.md) isn't on this path. It compares two versions, which is what [climb](climb.md) needs to
decide if a round made things better.

## A claim is not proof

The agent of implement runs your checks too, but it shares a container with them, so its report is only a claim. That is
why verify runs them again in a place the agent can't reach.

| Result | What it's worth |
| --- | --- |
| `brief.json` of align | What an agent understood. You decide if it is what you meant. |
| `report.json` of implement | The agent's claim |
| `verify.json` | Proof that the commands passed. With `--tests`, also that a test fails without the change. Not that the tests are good. |
| `review.json` | Advice from models, which can be wrong |
| `gate.json` | What your rules say about those facts. As true as the facts are. |

## Files in, files out

Modules take files and return files, and know nothing about GitHub or who called them. Each one gives you two versions of
its result:

- **JSON for scripts.** Read the status in it. A failed check or a blocked agent is a normal result, so the call itself
  still succeeds.
- **Markdown for people**, short enough for a GitHub comment.

This is why the same module works on a laptop and in CI. What belongs to GitHub, such as reading a PR or posting a
comment, is in [the workflows](pull-requests.md).

## Who decides

Models propose, and fixed rules and people decide. The gate uses no model, so no text in a change can talk it into a
merge. It has three verdicts:

| Verdict | Meaning |
| --- | --- |
| `merge` | A person approved this commit, or your rules let a change like this merge alone |
| `needs a person` | The checks are green, and someone has to approve |
| `blocked` | A check failed, is missing or still runs. An approval doesn't change that. |

Merging without a person is off until your project turns on `autoMerge`.
[Merging automatically](../modules/gate/README.md#merging-automatically) says when that makes sense.
