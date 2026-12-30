# Record and replay

> **Status:** the plan for the first useful version. Nothing here is built yet. When it is, this page becomes its guide.

Keep what went into each call of a module and what came out, so that you can change a prompt or a model and run an old
step again, next to how it was.

## Why

The results of a run are in a temporary folder, or wherever `-o` put them, without the inputs or the version of Factory
that made them. So when a review misses something, you can't try a better prompt on that same change. [Evals](development.md#check-a-change)
have only the cases that someone wrote down.

## The first useful version

It is done when this works:

```sh
# One change, recorded as the run "slug"
node runs/call.ts implement --run slug --task task.md --source ../shop --environment node:26-bookworm --api-key env://OPENCODE_API_KEY --out /tmp/change
node runs/call.ts review --run slug --diff /tmp/change/change.patch --api-key env://OPENCODE_API_KEY

# You change the prompt of review in this checkout, and compare it with how it was
node runs/replay.ts slug/02-review --times 3

# Or another model, and then every later step that used the result
node runs/replay.ts slug/01-implement --model opencode-go/glm-5.4 --onwards
```

### Record

- **`runs/call.ts <module>` calls a module and records it.** It takes the flags of the module, and two of its own: `--run`,
  the run to add the step to, and `--out`, a folder that also gets the result. Without `--run` it starts a new run.
- **`climb` and `evals` record too.** Both have their own copy of the function that calls Dagger. One shared function
  replaces them. What they write to their result folders stays the same.
- **Modules know nothing about runs.** They take files and return files, as before.
- **The inputs are written before the call,** so a run that is killed leaves them. A failed call is a step too.
- **A record that can't be written gives a warning.** It never costs a result that was paid for.

### What is kept

In `~/.local/state/factory/runs`, or the folder in `FACTORY_RUNS`. Only you can read it.

```text
files.git/            the source folders and the versions of Factory, each file once
slug/
  run.json            when, who made it (call, climb, evals or replay), and the step it replays
  notes.md            yours: was it merged, what did you change first, which findings were wrong
  01-implement/
    step.json         module, flags, version of Factory, start, end, exit code
    in/               the files it got
    out/              what the module returned, with session/
    conversation.jsonl  what the agent read, thought and ran, one entry per line
    log               what Dagger printed
  02-review/
    ...
```

They are plain files, so you and an agent can search them with `grep`.

- **`source`** is saved as a git tree in `files.git`: what the module sees, so without `.git` and what `.gitignore` names,
  but with changes that aren't committed.
- **The version of Factory** is a tree of `modules/` saved in the same way, and the commit for people to read. A commit
  alone would miss the prompt you are just trying out.
- **The key** is never kept, only a reference like `env://OPENCODE_API_KEY`. Anything that is not such a reference is left
  out, and a replay asks for it.
- **`review` and `judge` return more than now:** `prompt.md`, and `replies/` with each answer as the model gave it. An answer
  that can't be read is the one you want to see, so if the call fails because of it, the log has to hold it.

### Replay

`runs/replay.ts <run>/<step>` calls the module again with the recorded inputs: `--times` times (3 by default) **as it was**,
with the recorded version of Factory and flags, and as often **as it is now**, with this checkout and the flags you give.

- **The old side runs again too.** Its recorded result is one try, maybe a lucky one, and the provider may have changed the
  model since. `--only-new` skips it, for when you just want another result.
- **It is a new run.** The recorded one never changes.
- **`--onwards`** also runs each later step that used the result, or a result of that. A step used a result if one of its
  inputs has the same content as a file or folder that an earlier step of the run returned. If a call fails, the steps after
  it are left out, and the comparison says so. It works for runs made with `call.ts`: in a climb the script decides between
  the steps, so there you replay single steps.
- **Before it starts** it prints how many calls it will make, and the most that agents may spend.
- **It ends with a table,** also in `replay.md` and `replay.json`: a row for each try, with the side, how the module ended,
  its cost where the module gives one, the time, and the folder. It names no winner. Read the results.

| Module | How it ended |
| --- | --- |
| `align`, `implement` | `status`, and for `implement` the size of the patch |
| `verify` | `passed` |
| `review` | the proposal, the risk and the titles of the findings |
| `judge` | the winner |
| `gate` | the verdict |

## How to build it

In this order. Each part is useful without the next.

1. **`review` and `judge` keep prompts and replies.** With tests, and their READMEs name the new files.
2. **The recorder.** `runs/record.ts` has the logic and `runs/call.ts` is the command. Then `climb` and `evals` use it.
3. **Replay of one step,** with the table.
4. **`--onwards`.**

What was tried out for this plan, or is easy to miss:

- **A saved `modules/` runs outside this repository, but only in a git repository.** `align` depends on `../implement`, and
  Dagger refuses that without one. An empty `git init` in the restored folder is enough.
- **Dagger's output goes to a file, never to a pipe.** Dagger can leave a process behind that keeps a pipe open, and then the
  caller hangs. `climb/run.ts` says more.
- **git changes files unless told not to.** For `files.git`, `* -text -filter -ident -working-tree-encoding` in
  `info/attributes` prevents that. Also turn off `core.excludesFile` and `gc.auto`: your global ignores don't apply to the
  module, and nothing points at the trees.
- **`git add` keeps only a link for a repository inside the source,** while the module sees its files. Save the files, or
  stop with a clear message.
- **`session.sqlite` opens with `node:sqlite`,** without pi-durable. The conversation is the column `record` of `entries`, by
  `id`.
- **The recorder has to know which flags are files, folders, sources and keys.** A test compares its list with the
  parameters in each `main.dang`, so that a new one isn't forgotten.
- **Evals run several cases at once.** Each case gets its own run, and saving a source has to work in parallel.
- **New folder, more places:** the checks in `.dagger/modules/factory-dev`, `srcExclude` of the site, and the table in
  [Development](development.md#where-things-are).

Finished means: `dagger check` passes, and the commands at the top have run once for real on `evals/cases/slug`, with a
changed prompt and with `--onwards`. That costs some cents.

## Decisions

- **Folders and not a tracing service.** Telemetry shows what happened, but doesn't hold what a step needs to run again. A
  coding agent that looks for problems also works best with files it can search.
- **On your machine only.** This repository is public, and a session holds what the agent read. So nothing goes into the
  repository or to GitHub.
- **Old and new, side by side,** because one better result can be luck. [Kiro](https://kiro.dev/blog/how-kiro-fixes-itself)
  reruns the unchanged version for every change it tries, for this reason.
- **Whole steps.** A step is files in and files out, so it can start again exactly. The middle of an agent's run can't yet.

## Limits

- **A record is not proof.** The agent's commands run as the user that owns `session/`, so they could change it. `gate` must
  not use it.
- **A record can hold secrets** that were in the source, in a task or in what a command printed.
- **Dagger may keep its own trace.** If you are logged in to Dagger Cloud, each call prints a link to one there.
- **An old task may have its answer online.** An agent has network access, and could find the change that was merged since.
  Look in `conversation.jsonl` before you believe a good result.
- **An image tag can move.** Both sides of a replay use the image as it is now, so the comparison is fair, but it isn't the
  image of the first run.
- **`cost` counts the agents,** as in the modules. Review and judge give none.
- **Nothing is deleted for you.**

## Not now

- **Going on from the middle of an agent's run.** pi-durable can fork a conversation at any entry, but the files don't go
  back with it. That needs a copy of them after each turn, also of what git ignores.
- **Turning a step into a case in `evals/`** with a command. Do it by hand until it is clear what a good case needs. Then keep
  some cases apart that no prompt is tuned on.
- **Recording in GitHub Actions.** It needs a private place first.
- **Scores by models, and agents that improve prompts.** First read about 30 recorded runs yourself.
