# Gate

Decides if a change may be merged: `merge`, `needs a person` or `blocked`, and why. It uses no model and merges nothing:
the caller collects the facts and acts on the verdict.

```sh
dagger api call -m github.com/rikurb8/factory/modules/gate run \
  --facts facts.json --rules rules.json --review /tmp/review/review.json -o /tmp/gate
```

`facts.json` comes from the platform, never from the change:

```json
{
  "commit": "<full commit id>",
  "files": [{"path": "src/a.ts"}, {"path": "docs/new.md", "previousPath": "docs/old.md"}, {"path": "src/b.ts", "removed": true}],
  "lines": 42,
  "checks": [{"name": "CI", "passed": true}],
  "reviewedCommit": "<full commit id>",
  "approvedCommit": null
}
```

List all checks of the commit; `"passed": null` is one that still runs. `approvedCommit` is the commit a person approved:
the caller has to make sure that it was a person who may.

`rules.json` belongs to the project. Take it from the main branch, or a change could loosen the rules that judge it:

| Rule | Default | Meaning |
| --- | --- | --- |
| `requiredChecks` | none, must be set | Checks that must exist and pass |
| `lowRisk` | `[]` | The only places a change may touch without a person. `src/` is a folder, `README.md` a file. |
| `oneWay` | `[]` | Places inside those where a revert doesn't undo the change, such as migrations |
| `needsTest` | `[]` | Places where a change must come with a test |
| `maxLines`, `maxFiles` | 200, 10 | Larger changes need a person |
| `autoMerge` | `false` | Merge a change that needs no person without an approval |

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

## Merging automatically

Start with `autoMerge` off and keep every `gate.json`. When people have approved the changes with `couldMergeAlone`
without asking for more, and none had to be reverted, turn it on.

Automatic merging is for changes that a revert undoes. The gate can't tell which those are, so say it in the rules: leave
out of `lowRisk`, or put in `oneWay`, what changes stored data, publishes something, or runs outside the project.

## Limits

- It believes the facts. Whoever can write them can merge.
- It knows tests by their names: `tests/`, `e2e/`, `*.test.*`, `*.spec.*`, `*_test.*`, `test_*.py`.
- It doesn't watch what happens after the merge, and doesn't revert.
