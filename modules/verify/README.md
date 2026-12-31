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
- `--setup`: optional. Commands that [prepare the environment](#prepare-the-environment) once, for all checks.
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

## Prepare the environment

Each check starts from a fresh copy, so one that downloads its tools or packages does that every time. `--setup` does it
once:

```sh
... --setup 'npm ci' --checks $'npm ci && npm test\nnpm ci && npm run lint'
```

- It runs with `sh -e` before the checks and as the same user, on the source without the patch. If a command fails, the
  call fails.
- Only what it writes outside the project is kept, such as a download or a cache in the home folder. The project is a
  fresh copy for each check again: there is no `node_modules` from the setup, but npm finds the packages in its cache.
- Dagger keeps the result as long as the environment, the source and the commands stay the same. So the first call for a
  version of the source pays for it, and the calls for each patch after that don't. For an Android app whose check
  downloads Gradle and the SDK, the first call took 90 seconds and the next 20. Without a setup each took 140.
- A variable that it exports is gone afterwards. A check sets its own.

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
- With `--setup` a check no longer starts from nothing. A tool that keeps results, such as Gradle with its build cache,
  can answer from what the setup left, for files it takes to be the same. And what a setup downloaded stays as it was,
  also if there is something newer.
- A check that prints gigabytes can exhaust the memory of the job.
