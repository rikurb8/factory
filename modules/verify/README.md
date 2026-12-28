# Verify

Runs a project's checks in a clean container and reports what passed. It uses no model. The exit codes come from Dagger,
so the code under test can't write its own result.

```sh
dagger api call -m github.com/rikurb8/factory/modules/verify run \
  --source . --patch change.patch --environment node:26-bookworm \
  --checks $'npm ci && npm test\nnpm ci && npm run lint' -o /tmp/proof
```

- `--checks`: one command per line. Each runs with `sh` on its own fresh copy, so none can influence another. Put anything
  longer in a script in the project.
- `--patch`: optional. If it does not apply, the call fails.
- `--environment`: an image with the tools the checks need.

## Why

The agent that made a change can say that the tests pass. It shares a container with its own checks, so that is a claim.
Verify runs them where the agent has never been, on nothing but the source and the patch. That makes the result proof you
can build on, for a change by an agent or by a person.

## Result

`verify.json` holds `passed` and `checks`, each with `command`, `passed`, `exitCode` and the last 20,000 characters of
`output`. `verify.md` says the same for people and fits in a GitHub comment.

A failed check does not fail the call, so scripts have to read `passed`. No checks at all is an error.

## Limits

- It proves that the commands passed, not that they test the right thing. A patch can change the tests, or what `npm test`
  does. Add a check from outside the patch where that matters, and review changes to tests.
- The checks run code from the patch. They can use the network, but get no secrets and can't call the Dagger API, so
  `dagger check` does not work as a check.
- There is no time limit. Set one on the job that calls it.
- Files that `.gitignore` names and `.git` are left out, as in a fresh checkout without history.
- A check that prints gigabytes can exhaust the memory of the job.
