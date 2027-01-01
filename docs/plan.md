# Plan

First build modules that are good on their own. How they are hooked together (labels, approvals, when what runs) comes
later and may differ per project.

## What every module does

- It has one job, few options and good defaults.
- It takes and returns files. It knows nothing about GitHub, pull requests or who called it.
- It runs the same on a laptop and in CI.
- It returns JSON for scripts and Markdown for people, and says clearly if something is missing or failed.
- Models and untrusted code get no more access than they need, and the README says what that is.
- Its logic has fast tests. What a model does has a case in `evals/`.
- Its README has an example, the result and the limits.

## Now

`align`, `implement`, `verify`, `review`, `gate` and `judge` exist. Each has worked on small cases, and `implement` fixed a review
of this repository. Before we hook them together, use them by hand on
real changes in a real project, and write down:

- which findings of `review` were useful, wrong or missing
- how often a patch of `implement` was merged, and what had to be changed first
- which questions of `align` were worth asking, what its brief got wrong, and what you noticed only in the patch
- what was awkward to pass in or read out

[`climb`](climb.md) hooks three of them together on a laptop: rounds towards a number or a rubric. It stays a script until
it has reached real goals. Write down for it too:

- which goals it reached, and after how many rounds and dollars
- where an agent fitted its change to the measure, or `judge` chose the worse version

Call them with [`runs/call.ts`](record-and-replay.md) for this. It keeps each call, with a place for your notes, so you can
run a step again when you have a better prompt. Read about 30 of these runs before you build anything on top of them.

Turn what goes wrong into cases in `evals/`.

## Later

- **Fix:** no module of its own. It is `implement` with a review as the task and the earlier session.
- **Answers in an issue** instead of files, as part of hooking up. `align` could then post its brief there too. What a
  GitHub bot writes doesn't count for `review.yml`, so a person has to accept it in some way.
- **Proof on pull requests:** a workflow that runs `verify` with `tests` on a PR, so that `gate.yml` can pass its result on.
  It has to be as hard to forge as a review is now.
- **Hooking up:** `gate.yml` posts a verdict on a PR when a person starts it. Open: what starts a run, how many rounds of
  fixing, where sessions are kept. Pushes with the default `GITHUB_TOKEN` don't start other workflows, so this needs a
  GitHub App or explicit starts.
- **A limit on network access** for `implement` and `align`, before it runs without a person watching.

## Towards merging automatically

The goal is that changes merge without a person when a revert can undo them. Each project gets there in steps:

1. **A person approves everything.** `gate` records in `couldMergeAlone` what it would have merged.
2. **Low-risk changes merge alone.** The project turns on `autoMerge` once the record shows that people approved those
   changes as they were, and none was reverted.
3. **Bad merges revert themselves.** A job watches the checks on the main branch after a merge, and reverts it if they
   break. Build this before step 2 is used widely, because it is what makes a wrong merge cheap.
4. **More counts as low risk,** place by place, as the record allows.

What a revert doesn't undo, such as a data migration or a published package, always needs a person.

## Decisions

- **pi-durable only for agents,** in `implement` and `align`. An agent's run is long and worth continuing. `review` is one question to each model
  and `verify` has no model, so starting again is simpler.
- **`align` is there for what `implement` doesn't notice.** An agent that is `blocked` says so. One that misunderstood the
  task delivers a good patch for something else, and that shows only in review. The habits come from
  [pstack](https://github.com/cursor/plugins/tree/main/pstack): say the goal in your own words, look up or try out what
  the code can answer, and ask a person only what is theirs to decide.
- **`align` runs in `implement`'s container**, through its function `agent`, so the code that keeps the key from an agent
  exists once. `implement` starts without the session of `align`: a brief has to make sense without it, to you too.
- **The brief for `review` is optional, and its mismatches are ordinary findings.** So `gate` and `implement` need nothing new.
  It is untrusted data like the diff, whoever wrote it, and the risk is still judged from the diff alone.
- **On a PR, a person picks the brief by its link.** It is in an issue, because that says what was wanted before there was
  code. A PR's description is often written by the agent that made the change, and a file in the PR can be changed with it.
  `review.yml` doesn't look for a brief itself: then a comment by someone else could decide what counts as right.
- **`verify` runs the checks again** though `implement` ran them. The agent shares a container with its own checks, so its
  report is a claim. `verify` is the proof.
- **A test counts if it fails without the change.** `needsTest` asked for a changed test file, and any would do. Two runs of
  `verify` are enough, without one on the source alone: if a check fails with only the tests of a patch and passes with all
  of it, the rest of the patch made the difference, also if the check failed before.
- **`setup` runs on the source without the patch, and keeps only what is outside the project.** So Dagger can keep its
  result for every patch on that source, a patch can't change what it leaves, and a check still gets a fresh copy of the
  files. A cache volume would be faster, but code under test could write into it what a later proof then uses.
- **`checks` is text with one command per line, not a list.** The Dagger CLI splits lists at commas, so a command with a
  comma became two, and the first could pass.
