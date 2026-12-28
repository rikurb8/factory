# Gate

Decides if a change may be merged: `merge`, `needs a person` or `blocked`, and why. It uses no model and merges nothing:
the caller collects the facts and acts on the verdict.

```sh
dagger api call -m github.com/rikurb8/factory/modules/gate run \
  --facts facts.json --rules rules.json --review /tmp/review/review.json --proof /tmp/proof/verify.json -o /tmp/gate
```

## Why

Someone has to put the checks, the review and the project's own caution together. A model shouldn't, because text in the
change could talk it into a merge. So the gate is plain rules: the same facts always give the same verdict, and it lists
every reason.

It also keeps a record. `couldMergeAlone` says what would have been merged without a person, so you can compare that with
what people decided before you let anything merge alone.

## What it needs

`facts.json` comes from the platform, never from the change:

```json
{
  "commit": "<full commit id>",
  "files": [{"path": "src/a.ts"}, {"path": "docs/new.md", "previousPath": "docs/old.md"}, {"path": "src/b.ts", "removed": true}],
  "lines": 42,
  "checks": [{"name": "CI", "passed": true}],
  "reviewedCommit": "<full commit id>",
  "provenCommit": "<full commit id>",
  "approvedCommit": null,
  "claimedRisk": {"door": "two-way", "blastRadius": "small"}
}
```

List all checks of the commit; `"passed": null` is one that still runs. `approvedCommit` is the commit a person
approved: the caller has to make sure that it was a person who may. `provenCommit` is the one that `--proof` is about.
`claimedRisk` is what the author says, and may be left out. It is the one fact that comes from the change, so it can
only add a reason for a person.

`rules.json` belongs to the project. Take it from the main branch, or a change could loosen the rules that judge it:

| Rule | Default | Meaning |
| --- | --- | --- |
| `requiredChecks` | none, must be set | Checks that must exist and pass |
| `lowRisk` | `[]` | The only places a change may touch without a person. `src/` is a folder, `README.md` a file. |
| `oneWay` | `[]` | Places inside those where a revert doesn't undo the change, such as migrations |
| `needsTest` | `[]` | Places where a change must come with a [test that fails without it](#tests) |
| `maxLines`, `maxFiles` | 200, 10 | Larger changes need a person |
| `maxBlastRadius` | `small` | The largest blast radius that needs no person: `none`, `small` or `medium` |
| `autoMerge` | `false` | Merge a change that needs no person without an approval |

## Tests

A change in a `needsTest` place needs a changed test file, and `--proof`: the `verify.json` of
[verify](../verify/README.md#does-a-test-cover-the-change), run with `--tests`. The gate wants all its checks passed and
`failsWithoutChange`. A changed test alone could be about anything.

A refactoring has no test that fails without it, so in these places it needs a person.

## Risk

The review says in `risk` how bad a wrong merge would be. Low risk clears nothing: all other rules still apply.

- **`door`:** `two-way` if a revert undoes the change. `one-way` always needs a person.
- **`blastRadius`:**

| Value | Meaning |
| --- | --- |
| `none` | Nothing uses it yet, or only documentation changes |
| `small` | One part of the project, and what uses it still works the same |
| `medium` | Defaults or results change that others rely on |
| `large` | Several parts, security or stored data. Always needs a person. |

A person is also needed if the review doesn't say the risk, or finds more risk than the author does.

## Result

`gate.json`:

| Field | Meaning |
| --- | --- |
| `verdict` | `merge`, `needs a person` or `blocked` |
| `commit` | The commit it is about. Merge only that one: `gh pr merge --match-head-commit`. |
| `approved` | A person approved this commit |
| `couldMergeAlone` | Checks and rules allow merging without a person, also while `autoMerge` is off |
| `reasons`, `blockers` | Why it can't merge alone, and which checks are not green |

An approval clears every reason but no blocker. A review needs to be complete, about this commit and in favour of merging.

## On pull requests

`.github/workflows/gate.yml` collects the facts of a PR from GitHub, runs the gate and posts the verdict as a comment. It
approves and merges nothing. Put the rules in `.github/gate-rules.json` on the default branch, and add this workflow:

```yaml
name: Gate
on:
  workflow_dispatch:
    inputs:
      pr:
        type: number
        required: true
jobs:
  gate:
    permissions:
      actions: read
      checks: read
      contents: read
      pull-requests: write
      statuses: read
    uses: rikurb8/factory/.github/workflows/gate.yml@<commit>
    with:
      pr: ${{ inputs.pr }}
```

- **Rules** always come from the default branch.
- **A review counts** if the project's review workflow made it for the same diff, and was started by hand on a commit of the
  default branch. One that ran on `pull_request` doesn't count, because the change could have altered that workflow. If the
  workflow isn't `.github/workflows/review.yml`, name it in `review-workflow`. Reviews are kept for 7 days.
- **An approval counts** from a person with write access, for the current commit, if it is their last word. GitHub doesn't
  let people approve their own PRs. It also can't tell a person from an agent that uses the person's account.
- **A request for changes** from someone with write access blocks, until they approve or it is dismissed.
- **The author's risk** is read from `**Door:**` and `**Blast Radius:**` in the text of the PR.
- **There is no proof yet:** the workflow doesn't run verify, so a change in a `needsTest` place always needs a person.
- **Skipped checks** are left out, so a required one is missing.

`facts.json` and `gate.json` are kept as an artifact for 90 days. To see the facts on a laptop, in this repository:

```sh
GH_TOKEN=$(gh auth token) node github/gate-facts.ts <owner/repo> <pr> /tmp/facts
```

## Merging automatically

Start with `autoMerge` off and keep every `gate.json`. When people have approved the changes with `couldMergeAlone`
without asking for more, and none had to be reverted, turn it on.

Automatic merging is for changes that a revert undoes. The gate can't tell which those are, so say it in the rules: leave
out of `lowRisk`, or put in `oneWay`, what changes stored data, publishes something, or runs outside the project.

## Limits

- It believes the facts. Whoever can write them can merge.
- It knows tests by their names: `tests/`, `e2e/`, `*.test.*`, `*.spec.*`, `*_test.*`, `test_*.py`.
- It doesn't watch what happens after the merge, and doesn't revert.
