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

`implement`, `verify` and `review` exist. Each has worked on small cases, and `implement` fixed a review
of this repository. Before we hook them together, use them by hand on
real changes in a real project, and write down:

- which findings of `review` were useful, wrong or missing
- how often a patch of `implement` was merged, and what had to be changed first
- what was awkward to pass in or read out

Turn what goes wrong into cases in `evals/`.

## Later

- **Fix:** no module of its own. It is `implement` with a review as the task and the earlier session.
- **Plan:** a module that turns a vague issue into a clear task, if `implement` is `blocked` often.
- **Gate:** says if a change is ready for a person. It needs results that name the commit they are about.
- **Hooking up:** what starts a run, how many rounds of fixing, where sessions are kept. Pushes with the default
  `GITHUB_TOKEN` don't start other workflows, so this needs a GitHub App or explicit starts.
- **Limits on spending and network access** for `implement`, before it runs without a person watching.

A person always decides what is merged.

## Decisions

- **pi-durable only in `implement`.** An agent's run is long and worth continuing. `review` is one question to each model
  and `verify` has no model, so starting again is simpler.
- **`verify` runs the checks again** though `implement` ran them. The agent shares a container with its own checks, so its
  report is a claim. `verify` is the proof.
- **`checks` is text with one command per line, not a list.** The Dagger CLI splits lists at commas, so a command with a
  comma became two, and the first could pass.
