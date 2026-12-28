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
- `--tests`: optional. Which files are tests, as globs, one per line: `'**/*.test.js'`. Then you also learn if
  [a test covers the change](#does-a-test-cover-the-change).
- `--environment`: an image with the tools the checks need.

## Why

The agent that made a change can say that the tests pass. It shares a container with its own checks, so that is a claim.
Verify runs them where the agent has never been, on nothing but the source and the patch. That makes the result proof you
can build on, for a change by an agent or by a person.

## Does a test cover the change?

A test that also passes without the change says nothing about it. With `--tests`, each check runs a second time, on the
old source with only the test files of the patch:

| With the patch | With only its tests | `failsWithoutChange` |
| --- | --- | --- |
| passes | fails | `true`: the check needs the change |
| passes | passes | `false`: no test shows what the change does |
| fails | either | `false`: the change doesn't work |

It is `true` for the whole if it is for one check. `false` is no failure, and right for a change that keeps the behaviour,
such as a refactoring. So `passed` doesn't depend on it.

Read the output of the failed run, which is in the result. It should fail because of what the change is about. A missing
package or a function that doesn't exist yet also makes it fail, and proves less.

## Result

`verify.json` holds `passed` and `checks`, each with `command`, `passed`, `exitCode` and the last 20,000 characters of
`output`. With `--tests` there is also `failsWithoutChange`, and each check has `withoutChange` with its `passed`,
`exitCode` and `output` from the second run. `verify.md` says the same for people and fits in a GitHub comment.

A failed check does not fail the call, so scripts have to read `passed`. No checks at all is an error.

## Limits

- It proves that the commands passed, not that they test the right thing. A patch can change the tests, or what `npm test`
  does. Add a check from outside the patch where that matters, and review changes to tests.
- `--tests` shows that a test needs the change, not that it tests all of it. A test that fails now and then can look like
  proof. Name everything that tests need, such as fixtures, and nothing else: files you leave out are missing in the
  second run, and code you name is no longer tested.
- The checks run code from the patch. They can use the network, but get no secrets and can't call the Dagger API, so
  `dagger check` does not work as a check.
- There is no time limit. Set one on the job that calls it.
- Files that `.gitignore` names and `.git` are left out, as in a fresh checkout without history.
- A check that prints gigabytes can exhaust the memory of the job.
