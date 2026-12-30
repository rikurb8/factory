# Judge

Models say which of two versions is better by a rubric. The result is `judge.json` for scripts and `judge.md` for people.
It compares and gives no score.

With Dagger 1.0 and Docker running:

```sh
dagger api call -m github.com/rikurb8/factory/modules/judge run \
  --rubric rubric.md --a before.txt --b after.txt --api-key env://OPENCODE_API_KEY -o /tmp/judge
```

- `--rubric`: what makes a version better, in plain text. A list of points that are true or not works best.
- `--a` and `--b`: the two versions, as text: what a command printed, a document or a diff.
- `--models`: other [pi](https://github.com/earendil-works/pi) models. With another provider, name the variable pi reads
  its key from in `--api-key-name`.

## Why

Some things have no number: a clearer error message, a better text. To improve them step by step, something has to say if
a new version is really better.

- **A comparison and no score**, because models agree with themselves more often on "which one" than on "how good".
- **Both orders**, because a model can prefer whatever it reads first.
- **Every answer has to agree**, because a wrong "better" costs more than a missed one: the next step builds on it.

Each model is asked twice, once with `a` first and once with `b` first. A version wins only if every answer is for it.
So a model that prefers whatever it reads first gives no winner, and so does one model that disagrees.

## Result

`judge.json`:

| Field | Meaning |
| --- | --- |
| `winner` | `a`, `b` or `none` |
| `complete` | Every model answered in both orders, and saw both versions whole. If `false`, a person should look. |
| `missing` | What is missing, if it is not complete |
| `votes` | Each answer: `model`, `first` (the version it saw first), `choice` (`a`, `b` or `none`) and `why` |
| `text` | The full answers |

If an answer is missing, `winner` is `none`: it could have been against. If none came, the call fails.

`judge.md` says the same for people and fits in a GitHub comment.

`prompt.md` is what the models were asked with `a` first; the other prompt differs only in the order. `replies/` has each
answer as the model gave it, also one that couldn't be read. If no answer could be, the call fails, and the log has them.

## Limits

- The models see the two versions and the rubric, and nothing else. They have no tools, so they can't run or open
  anything a version names.
- Only the first 100,000 characters of a version are judged. Then `complete` is `false`. A rubric over 20,000 characters
  is refused.
- Text in a version can still try to talk a model into choosing it. It can't do more than that. Whoever improves
  something against this judge over many rounds will find what pleases it, so check the result with models that took no
  part, as [climb](../../docs/climb.md) does, and with a person.
- A vague rubric gives `none` or a matter of taste. The judge is as good as the rubric.
- Two versions of very different length are hard to compare fairly. The prompt says that longer is not better, and models
  still lean that way.
