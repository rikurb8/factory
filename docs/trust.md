# Trust and access

Text in a task, a diff or a comment can hold instructions meant for the model that reads it. Factory doesn't count on
models to resist them. It limits what they could do if they followed them.

**The main rule: a step that reads untrusted text or runs a model can't write to GitHub.** A separate job posts the result.

## What each step can reach

| Step | Runs | Model key | Network | Writes |
| --- | --- | --- | --- | --- |
| [Align](../modules/align/README.md) | An agent, and the project's code | Yes, out of reach of the agent's commands | Yes | A brief and a session |
| [Implement](../modules/implement/README.md) | An agent, and the project's code | Yes, out of reach of the agent's commands | Yes | A patch, a report and a session |
| [Verify](../modules/verify/README.md) | The project's code with the patch | No | Yes | What passed |
| [Review](../modules/review/README.md) | Models without tools | Yes | For the models | Findings |
| [Judge](../modules/judge/README.md) | Models without tools | Yes | For the models | A choice |
| [Gate](../modules/gate/README.md) | Fixed rules, no model | No | Not used | A verdict |

None of them gets git credentials, a GitHub token or access to the Dagger API.

## What you have to take care of

- **Secrets in files.** Align and implement can read all files that `.gitignore` doesn't name, and send them to the model's
  provider. Review and judge send what you give them. `climb` and `runs/call.ts` also
  [keep a copy](record-and-replay.md#limits) of all of it on your machine.
- **The network.** Nothing limits where the agent, or code that a check runs, can connect. Watch align and
  implement when you run them on text from people you don't know.
- **The brief.** It can hold text from the task and the project, implement does what it says, and review compares the change with it.
  If it is wrong, both are. Read it before you pass it on: that is what it is for.
  [On a PR](pull-requests.md#compare-it-with-what-you-wanted), only text by people with write access counts.
- **The agent's environment.** Its commands run as user 1000. Don't use an image in which that user can become root, for
  example with `sudo` without a password: it could then read the model key.
- **Changes to tests.** Verify proves that the commands passed. A patch can change what they test, so read those changes.
  `--tests` shows if a test needs the change, not if it is a good one.
- **The facts for the gate.** It believes what it gets. Take facts from GitHub and rules from the default branch, never
  from the change. [The gate workflow](pull-requests.md) does.
- **Your account.** GitHub can't tell you from an agent that uses your account. Don't give agents a token that can
  approve.

## A pinned version

A workflow names Factory by commit: `rikurb8/factory/.github/workflows/review.yml@<commit>`. That one commit pins the
workflow and the module together, so a change here reaches your project only when you update it.
The commands in these docs name no commit and use the newest version. For scripts, add one:
`github.com/rikurb8/factory/modules/review@<commit>`.
