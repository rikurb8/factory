# Climb

Improves a project towards a goal in rounds. In each round an agent makes a change, the change is measured on a clean
copy, and it is kept only if it is better than the best so far. The goal is a number, such as a time or a size, or a
rubric that models judge by. What comes out is a patch, to verify, review and merge like any other change.

It is a script and not a module: it calls [`implement`](../modules/implement/README.md),
[`verify`](../modules/verify/README.md) and [`judge`](../modules/judge/README.md), and decides between them. With Dagger
1.0, Docker and Node.js 22.18 or later, in a checkout of this repository:

```sh
node climb/run.ts ../shop/goal.json --source ../shop --environment node:26-bookworm --out /tmp/climb
```

## Why

One attempt of an agent is often not its best, and an agent that says "faster now" may not have measured it. Climb
measures every attempt in a place the agent can't change, keeps only what is better, and tells the next agent what was
tried. A round that made things worse leaves nothing behind.

## A goal

A number:

```json
{
  "task": "total() in prices.js asks the price service once for every item. Make it ask less often.",
  "checks": ["npm ci && npm test"],
  "show": "node count.js",
  "protect": ["count.js", "prices.test.js"],
  "better": {"number": "lower", "target": 10}
}
```

A rubric:

```json
{
  "task": "Make the error messages of the command line tool clearer.",
  "checks": ["npm ci && npm test"],
  "show": "node print-errors.js",
  "protect": ["print-errors.js"],
  "better": {"rubric": "rubric.md"}
}
```

| Field | Meaning |
| --- | --- |
| `task` | What to improve, for the agent |
| `checks` | Commands that must pass, whatever the measure says. A change that fails one is dropped. |
| `show` | The measure: one command, and what it prints is what counts |
| `protect` | Files and folders that no change may touch: the measure, and tests that must stay as they are. Each has to be there; patterns don't work. |
| `better` | How two results compare: `number` or `rubric` |

Every command is one line and runs on its own fresh copy, so each does its own setup: `npm ci && node bench.js`.

**`number`** is `higher` or `lower`. The measure prints the number on its last line. What it writes to
stderr counts too, so add `2>/dev/null` if a warning can come after the number.

- `margin`: how much better a change must be to count, in the unit of the measure. 0 by default. A tie never counts,
  and a change that reaches the target always does.
- `runs`: how often the measure runs. The middle result counts. 1 by default; use more if the number varies.
- `target`: the climb ends when the measure is there.

**`rubric`** names a text file next to the goal. Judges read what the measure prints for the change and for the best so
far, and the change is kept only if every judge chooses it, whichever of the two it read first. The agent sees the rubric
too. When the rounds are over, judges that took no part compare the result with the start.

## A round

1. `implement` gets the task, where the measure is and what earlier rounds did, and the source with the best patch so far.
   Every round starts a new session, so an agent knows of dropped changes only what that list says. It holds the last 8.
2. Changes to protected files are taken out of its patch. What is left is the candidate.
3. `verify` runs the checks and the measure on a clean copy with the candidate.
4. The candidate becomes the best if the checks pass and the measure is better.

Rounds end at the target, at a question of the agent, or at a limit:

| Option | Default | Meaning |
| --- | --- | --- |
| `--rounds` | 5 | The most rounds |
| `--max-cost` | 10 | Dollars for the agents of all rounds. One round gets at most 2. |
| `--misses` | 3 | Rounds in a row without a gain |
| `--minutes` | 30 | Time for the agent of one round |
| `--model` | `opencode-go/deepseek-v4.1-flash` | The model that makes the changes |
| `--judges` | `opencode-go/deepseek-v4.1-flash`, `opencode-go/minimax-m3.1-flash` | The models that judge the rounds |
| `--check-judges` | `opencode-go/glm-5.4`, `opencode-go/deepseek-v4-pro` | The models that check the result at the end. None of them may be `--model` or one of `--judges`. |
| `--setup` | | Commands that prepare the environment once, as for [`verify`](../modules/verify/README.md#prepare-the-environment) |
| `--api-key`, `--api-key-name` | `env://OPENCODE_API_KEY` | As for the modules |

Without `--out` the result goes to a new temporary folder, and the first line printed says where.

## Result

- `best.patch`: every kept change. Empty if none was. `git apply` takes it.
- `climb.json`: `status`, `ended` (why no further round started), `rounds` and `cost`. For a number also `baseline` and
  `best`, and for a rubric `check`: what the judges at the end found.
- `climb.md`: the same for people.
- `start/`, `round-1/`, …, `check/`: the task, and what each module gave back.

Each call is also [recorded](record-and-replay.md) outside this folder, so you can run a step again with another prompt or
model.

Each of `rounds` has `kept`, `why`, `summary` (what the agent wrote), `cost` and, for a number, `score`.

| `status` | What happened | What to do |
| --- | --- | --- |
| `reached` | The measure is at the target | Verify and review the patch |
| `improved` | Better than at the start, and a limit or a question ended it | The same, or climb on from it |
| `not confirmed` | The judges of the rounds found it better, and those at the end did not | Read both versions in `check/` yourself |
| `no gain` | Nothing was kept | Read `rounds` for why |

All of these end the script well, so scripts have to read `status`. It fails if the checks fail or the measure doesn't
work before any change, and if `implement` can't start. `best.patch` and `climb.json` are written after every round, so
what a climb had when it was stopped is still there.

## What it can reach

The script reads the goal and the source, and writes to its result folder and to the folder of recorded runs. It has no
access to GitHub, and neither have the modules. The task of a round holds what earlier agents wrote and what judges
answered, which is untrusted text, and it goes to an agent that can do no more than `implement` allows.

## Limits

- `best.patch` is a proposal. Nothing here approves or merges it.
- `protect` keeps an agent from changing the measure. It does not keep the code from behaving differently when it is
  measured, or from fitting one benchmark and nothing else. The task forbids that, and only a review finds it.
- Agents learn what pleases the judges, round by round. The check at the end is by other models, and still by models.
- One change is tried per round, from the best so far. A goal that needs a step back first is not reached.
- An agent out of time or money, a model that fails, or a change that can't be measured costs a round.
- A climb that was stopped can't go on. Start a new one on the source with `best.patch` applied.
- `cost` and `--max-cost` count the agents. The judges, four short answers for each comparison, are not counted. A round
  can go over its share as far as `implement` can.
- The runs of a measure can happen at the same time, so they disturb each other if it is a time. Count something instead
  if you can: calls, bytes, steps.
- Judges read the last 20,000 characters of what the measure prints. That is how much `verify` keeps.
- A goal with a rubric has no target. It ends at a limit.
