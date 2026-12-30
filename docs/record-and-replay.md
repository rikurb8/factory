# Record and replay

Keeps what went into each call of a module and what came out, so that you can change a prompt or a model and run an old
step again, next to how it was. For work on Factory itself, in a checkout of this repository with Dagger 1.0, Docker, git
and Node.js 22.18 or later:

```sh
# One change, recorded as the run "slug"
node runs/call.ts implement --run slug --task task.md --source ../shop --environment node:26-bookworm --api-key env://OPENCODE_API_KEY --out /tmp/change
node runs/call.ts review --run slug --diff /tmp/change/change.patch --api-key env://OPENCODE_API_KEY

# You change the prompt of review in this checkout, and compare it with how it was
node runs/replay.ts slug/02-review --times 3

# Or another model, and then every later step that used the result
node runs/replay.ts slug/01-implement --model opencode-go/glm-5.4 --onwards
```

## Why

A result alone doesn't say what the step got, or which version of Factory made it. So when a review misses something, you
couldn't try a better prompt on that same change. [Evals](development.md#check-a-change) have only the cases that someone
wrote down.

## Record

`runs/call.ts <module>` takes the flags of the module, with commas in a list (`--models one,two`), and two of its own:

- `--run`: the run to add the step to. If there is none with that name, it starts one. Without `--run` the name is the
  time and the module.
- `--out`: a folder that also gets the result.

[Climb](climb.md) and the evals record too. Each climb and each case of the evals is a run of its own.

The inputs are written before the call, so a run that is killed leaves them, and a failed call is a step too. If a record
can't be written, you get a warning and still the result.

## What is kept

Runs are in `~/.local/state/factory/runs`, or the folder in `FACTORY_RUNS`. Only you can read them.

```text
files.git/            the source folders and the versions of Factory, each file once
slug/
  run.json            when, who made it (call, climb, evals or replay), and the step it replays
  notes.md            yours: was it merged, what did you change first, which findings were wrong
  01-implement/
    step.json         module, flags, source, version of Factory, start, end, exit code
    in/               the files it got, named after their flags
    out/              what the module returned, with session/
    conversation.jsonl  what the agent read, thought and ran, one entry per line
    log               what Dagger printed
  02-review/
    ...
```

They are plain files, so you and an agent can search them with `grep`. What a model was asked and what it answered is in
`out/prompt.md` and `out/replies/` for `review` and `judge`. If no answer could be read, the call fails and `log` has them.

`source` and `factory.tree` in `step.json` are trees in `files.git`: the project without what `.gitignore` names but
with changes that weren't committed, and `modules/` with `dagger.lock` as they were. git shows them:

```sh
cd ~/.local/state/factory/runs
git --git-dir=files.git ls-tree -r --name-only <source>
git --git-dir=files.git diff <old factory.tree> <new factory.tree>   # what changed in a prompt
```

A key is never kept, only where it is, such as `env://OPENCODE_API_KEY`. A call with the key itself is refused, and so
is a `cmd://`, because the command can hold it.

## Replay

`runs/replay.ts <run>/<step>` calls the module again with the recorded inputs: **as it was**, with the recorded version of
Factory and flags, and **as it is now**, with this checkout and the flags you give.

| Option | Meaning |
| --- | --- |
| `--times` | How often each side runs, 3 by default |
| `--only-new` | Skips the old side, for when you just want another result |
| `--onwards` | Also runs each later step that used the result, or a result of that. Your flags count only for the first step. |
| Flags of the module | What is different now, such as `--model` |

First it prints how many calls it will make, and the limits of the agents together. An agent can go over its limit by an
answer or a few, as [Implement](../modules/implement/README.md#limits) says. A replay is a new run: the recorded one never
changes. It ends with a table, also in `replay.md` and `replay.json`:

```text
| Step         | Side         | Try | Cost   | Time | Folder       | How it ended |
| ------------ | ------------ | --- | ------ | ---- | ------------ | --- |
| 01-implement | as it was    | 1   | $0.001 | 13 s | 01-implement | done, +4 -1 lines |
| 01-implement | as it is now | 1   | $0.019 | 28 s | 02-implement | done, +6 -1 lines |
| 02-review    | as it was    | 1   |        | 8 s  | 03-review    | merge - two-way, medium - no findings |
| 02-review    | as it is now | 1   |        | 8 s  | 04-review    | merge - two-way, medium - no findings |
```

It names no winner. Read the results in the folders.

**How `--onwards` finds the later steps:** a step used a result if one of its inputs has the same content as a file or
folder that one of these steps returned. So a brief that you corrected before you passed it on doesn't count, and
neither does anything that you gave as `--source`, such as a project to which you applied the patch yourself. If a step
in between returned the same, the replay says that it can't be sure. If a step gave nothing to go on with, the steps
after it are left out, and the table says so. It works for runs of `call.ts`. In a climb the script decides between the
steps, so there you replay single steps.

## Decisions

- **Folders and not a tracing service.** Telemetry shows what happened, but doesn't hold what a step needs to run again. A
  coding agent that looks for problems also works best with files it can search.
- **On your machine only.** This repository is public, and a session holds what the agent read. So nothing goes into the
  repository or to GitHub.
- **Old and new, side by side,** because one better result can be luck. [Kiro](https://kiro.dev/blog/how-kiro-fixes-itself)
  reruns the unchanged version for every change it tries, for this reason.
- **The old side runs again too.** Its recorded result is one try, maybe a lucky one, and the provider may have changed the
  model since.
- **The version is the content of `modules/` and `dagger.lock`, not a commit.** A commit alone would miss the prompt
  you are just trying out.
- **Modules know nothing about runs.** They take files and return files, as before.
- **`call.ts` and replays run a copy of them.** So you can go on editing, and Dagger doesn't write the images of your
  other projects to this repository's `dagger.lock`.
- **Whole steps.** A step is files in and files out, so it can start again exactly. The middle of an agent's run can't yet.

## Limits

- **A record is not proof.** The agent's commands run as the user that owns `session/`, so they could change it. `gate` must
  not use it.
- **A record can hold secrets** that were in the source, in a task or in what a command printed.
- **Dagger may keep its own trace.** If you are logged in to Dagger Cloud, each call prints a link to one there.
- **An old task may have its answer online.** An agent has network access, and could find the change that was merged since.
  Look in `conversation.jsonl` before you believe a good result.
- **An image tag can move.** Images that `dagger.lock` names stay the same. For another one, both sides of a replay use the
  image as it is now, which may not be the one of the first run.
- **The source is kept as git keeps it:** without empty folders, and of the permissions only if a file can be executed.
- **`cost` counts the agents,** as in the modules. Review and judge give none.
- **An address that Dagger fetches itself,** such as a git repository, is kept as an address. What is there can change.
- **Nothing is deleted for you.** A run is a folder that you can delete. `files.git` keeps its files.

## Not now

- **Going on from the middle of an agent's run.** pi-durable can fork a conversation at any entry, but the files don't go
  back with it. That needs a copy of them after each turn, also of what git ignores.
- **Turning a step into a case in `evals/`** with a command. Do it by hand until it is clear what a good case needs. Then keep
  some cases apart that no prompt is tuned on.
- **Recording in GitHub Actions.** It needs a private place first.
- **Scores by models, and agents that improve prompts.** First read about 30 recorded runs yourself.
