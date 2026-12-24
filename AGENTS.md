# Factory

This repository is public and other projects run it. Commit no secrets and nothing from private projects.

- Logic goes in TypeScript scripts with tests. Dang modules and workflows only connect them.
- `modules/` is for other projects. This repository's own checks go in `.dagger/modules/factory-dev`.
- A step that reads untrusted text or runs a model gets no GitHub write access. A separate job does the writing.
- Only a person approves a merge.
- A module follows the list in docs/plan.md and has a README.
- Run `dagger check` before you commit. After changing a prompt, a default model or how pi is called, also run `node evals/run.ts`.
