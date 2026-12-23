# Factory

Shared building blocks that take a change from an issue to a merge with coding agents. The work runs in
[Dagger](https://dagger.io) modules, so GitHub Actions, a laptop and other tools all run the same thing.

| Step | State |
| --- | --- |
| Review a diff | `modules/review` |
| Fix review findings | planned |
| Merge gate, with a person's approval | planned |
| Build a PR from an issue | planned |

## Review

Two models review a diff without tools. The result is `review.json` for scripts and `review.md` for people. It is advice:
nothing here approves or merges.

With Dagger 1.0 and Docker running:

```sh
git diff main > /tmp/diff
dagger api call -m github.com/rikurb8/factory/modules/review run \
  --diff /tmp/diff --api-key env://OPENCODE_API_KEY -o /tmp/review
```

`--discussion <file>` adds what was said about the change, and `--models` picks other
[pi](https://github.com/earendil-works/pi) models. With another provider, name the variable pi reads its key from in
`--api-key-name`. If one model fails, `complete` is `false` in `review.json`; if all fail, so does the call.

On pull requests, add the `OPENCODE_API_KEY` secret to the project and this workflow:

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

## Development

```sh
node --test 'modules/**/*.test.ts'   # fast
dagger check                         # what CI runs
```
