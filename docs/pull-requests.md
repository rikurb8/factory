# On pull requests

Two workflows use the modules on GitHub: one reviews a PR, the other says if it may be merged. Each posts a comment.
Neither approves or merges.

## Why workflows

Modules know nothing about GitHub. The workflows read the PR, call the module and post the result, in two jobs: the one
that reads the change can't write to GitHub, and the one that writes only posts the finished text.

## Set it up

1. **Add the key.** In the settings of your repository, under *Secrets and variables* → *Actions*, add
   `OPENCODE_API_KEY`.
2. **Add the review workflow** to `.github/workflows/review.yml`. Copy it from
   [Review](../modules/review/README.md#on-pull-requests).
3. **Let people start it by hand.** The gate counts only reviews that were started by hand on the default branch, because
   a PR could have changed a workflow that it started itself. Use this for `on`, `if` and `pr`:

   ```yaml
   on:
     pull_request:
       types: [opened, ready_for_review]
     workflow_dispatch:
       inputs:
         pr:
           type: number
           required: true
   # in the job:
   if: ${{ github.event_name == 'workflow_dispatch' || !github.event.pull_request.draft }}
   with:
     pr: ${{ inputs.pr || github.event.pull_request.number }}
   ```

4. **Write your rules** in `.github/gate-rules.json` on the default branch. Start strict:

   ```json
   {
     "requiredChecks": ["test"],
     "lowRisk": ["docs/"],
     "autoMerge": false
   }
   ```

   `requiredChecks` holds the names of the jobs that test your project. `gh pr view <pr> --json statusCheckRollup` shows
   them as `name`. [Gate](../modules/gate/README.md) explains every
   rule.
5. **Add the gate workflow** to `.github/workflows/gate.yml`. Copy it from
   [Gate](../modules/gate/README.md#on-pull-requests).

In both workflows, replace `<commit>` with the full id of a
[commit of Factory](https://github.com/rikurb8/factory/commits/main).

## Use it

```sh
gh workflow run review.yml -f pr=12   # posts a review
gh workflow run gate.yml -f pr=12     # when the review and the checks are done, posts a verdict
```

After a new commit, run both again: a review and an approval count only for the commit they saw.

## If the verdict surprises you

| The comment says | Why |
| --- | --- |
| `no review` | No review of this diff counts. It ran on `pull_request` and not by hand, is older than 7 days, or is of an earlier commit. |
| `missing: <check>` | The check didn't run, was skipped, or has another name on the PR |
| `no proof that a test fails without the change` | The change is in a `needsTest` place, and the workflow doesn't run verify yet |
| `needs a person` although you approved | Your approval is for an earlier commit, or you have no write access |
| `needs a person` on your own PR | GitHub doesn't let you approve it, so someone else has to. The verdict is advice: you can still merge. |
| `failed: No changes requested by a person` | Someone with write access asked for changes. They have to approve, or the request has to be dismissed. |

PRs from forks get no secrets, so the review on `pull_request` fails for them. A run by hand works.
