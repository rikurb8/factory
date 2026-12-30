# Review

Two models review a diff without tools. The result is `review.json` for scripts and `review.md` for people. It is advice:
nothing here approves or merges.

With Dagger 1.0 and Docker running:

```sh
git diff main > /tmp/diff
dagger api call -m github.com/rikurb8/factory/modules/review run \
  --diff /tmp/diff --api-key env://OPENCODE_API_KEY -o /tmp/review
```

`--brief <file>` says what the change is for: `brief.md` of [`align`](../align/README.md), or the task in your own words.
Then the review also says where the change does something else, leaves something out, or does more than was asked.
If the file is empty or `align` was stopped before it had a brief, the call fails.

`--discussion <file>` adds what was said about the change, and `--models` picks other
[pi](https://github.com/earendil-works/pi) models. With another provider, name the variable pi reads its key from in
`--api-key-name`. If one model fails, `complete` is `false` in `review.json`; if all fail, so does the call.

## Why

Checks find what someone thought of testing. A review finds the rest: a hole in the security, a case nobody handled, a
change that does more than it says. With a brief, it also finds good code that does the wrong thing.

- **Two models**, because they miss different things. The most cautious answer counts.
- **No tools**, because a diff is untrusted text. Without tools it can't make a model read or run anything.
- **A risk next to the findings**, because a correct change can still be one that a revert doesn't undo.

## Result

`review.json`:

| Field | Meaning |
| --- | --- |
| `complete` | Every model answered and saw the whole diff and brief. If `false`, a person should look. |
| `verdict` | `correct` or `needs attention` |
| `proposal` | `action` (`merge`, `request changes` or `close`) and `why`: the most cautious one of the models |
| `risk` | `door` (`two-way` or `one-way`) and `blastRadius` (`none`, `small`, `medium` or `large`): the most cautious answers of the models. Missing if one of them gave none. |
| `titles` | The findings, numbered from 1 in `text`, each with a priority from `[P0]` to `[P3]` |
| `text` | The full reviews |

The [gate](../gate/README.md#risk) says what the words for risk mean. The models judge it from the diff, not from what the
author or the brief says.

`review.md` says the same for people and fits in a GitHub comment.

`prompt.md` is what the models were asked, and `replies/` has each answer as the model gave it, also one that couldn't be
read. If no answer could be, the call fails, and the log has them.

## Limits

- The models see the diff, the discussion and the brief, not the rest of the project.
- Only the first 200,000 characters of a diff are reviewed. Then `complete` is `false`.
  The same goes for a brief over 80,000, or one that `align` had to cut off.
- A review goes by the brief it gets. If the brief is wrong, a change that follows it can look right.
- It can report something as missing that the project already does, because the models can't see it. A brief that says so
  plainly helps.
- Without a brief it can't know what you wanted, and doesn't say so.
- Two models can report the same problem twice.
- Text in a diff or a brief can still try to talk a model into a good review. It can't do more than that, because the models have no
  tools. Don't merge on a review alone.

## On pull requests

Add the `OPENCODE_API_KEY` secret to the project and this workflow:

```yaml
name: Review
on:
  pull_request:
    types: [opened, ready_for_review]
jobs:
  review:
    if: ${{ !github.event.pull_request.draft }}
    permissions:
      contents: read
      issues: read
      pull-requests: write
    uses: rikurb8/factory/.github/workflows/review.yml@<commit>
    with:
      pr: ${{ github.event.pull_request.number }}
    secrets:
      OPENCODE_API_KEY: ${{ secrets.OPENCODE_API_KEY }}
```

The commit pins the workflow and the module together. PRs from forks get no secrets, so they are not reviewed.

To compare a PR with what you wanted, start the workflow by hand with a link to the brief:
[On pull requests](../../docs/pull-requests.md#compare-it-with-what-you-wanted).
