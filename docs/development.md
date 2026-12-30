# Development

How to work on Factory itself.

## Where things are

| Folder | What is in it |
| --- | --- |
| `modules/` | The modules other projects use. `main.dang` connects containers, and `src/` holds the logic and its tests. |
| `climb/` | The script that runs modules in rounds |
| `runs/` | [Records](record-and-replay.md) each call of a module, also for `climb` and `evals`, and replays it |
| `github/` | Reads from GitHub what the modules need: the facts for the gate, the brief for the review |
| `.github/workflows/` | Review and gate on PRs, CI, and the deploy of this site |
| `evals/` | Cases with a known answer, for real models |
| `docs/`, `site/` | These pages, and what turns them into a site |
| `.dagger/modules/factory-dev/` | The checks of this repository. Projects that use a module don't get them. |

Logic is in TypeScript because it can be tested fast. The Dang modules and the workflows only connect it.

## Check a change

With Node.js 22.18 or later:

```sh
npm ci --ignore-scripts --prefix modules/implement/src   # once
node --test 'modules/*/src/*.test.ts' '*/*.test.ts'      # fast
dagger check                                             # what CI runs
node evals/run.ts                                        # real models, a few cents; name cases to run only those
node evals/run.ts --times 5                              # how often each case passes
```

Tests can't tell you if a prompt works. So after changing a prompt, a default model or how pi is called, run the
[evals](../evals/run.ts), with `--times`: a model doesn't answer the same every time, so one pass can be luck. They need
`OPENCODE_API_KEY`, and CI doesn't run them. When something goes wrong with a real change, turn it into a case.

To try a new prompt or model on a change you already had, [replay the step](record-and-replay.md): it runs the old version
and the new one next to each other.

## Add a module

[What every module does](plan.md#what-every-module-does) is the list to follow. Give its README these parts, in this
order: what it does with an example, why it exists, the result, and the limits. Then add it to `dagger.toml`, and to the
sidebar in `site/.vitepress/config.ts`.

## Change these docs

The guides are in `docs/`, and the page of a module is its README, so there is one text for GitHub and the site. Link to
files as you would on GitHub (`../modules/gate/README.md`); the build turns that into a link between pages, and fails if
the target doesn't exist.

```sh
npm ci --ignore-scripts --prefix site   # once
npm run dev --prefix site
```

A push to `main` puts the site online. [AGENTS.md](../AGENTS.md) has the rules for agents that work here.
