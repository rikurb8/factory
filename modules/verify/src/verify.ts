// Sums up finished checks: `node verify.ts <in> <out>` reads <in>/<number>/{command,exitCode,output} and writes
// <out>/verify.json and <out>/verify.md. main.dang runs the checks themselves.
import {mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

export type Check = {command: string; passed: boolean; exitCode: number; output: string};
export type Verification = {passed: boolean; checks: Check[]};

// GitHub refuses comments over 65,536 characters.
const maxMarkdown = 60_000;
const maxOutput = 20_000;
// The markdown shows the output of this many failed checks; the JSON has all of them.
const maxShown = 20;

/** The end of a long output, because that is where tools say what went wrong. */
export const tail = (text: string, max: number) => (text.length > max ? `[start cut off]\n${text.slice(-max)}` : text);

export function readChecks(input: string): Check[] {
  const read = (dir: string, name: string) => readFileSync(join(input, dir, name), 'utf8');
  return readdirSync(input).sort((a, b) => Number(a) - Number(b)).map((dir) => {
    const exitCode = Number(read(dir, 'exitCode'));
    return {command: read(dir, 'command'), passed: exitCode === 0, exitCode, output: tail(read(dir, 'output'), maxOutput)};
  });
}

/** Nothing checked is not the same as passed, so it is an error. */
export function verify(checks: Check[]): Verification {
  if (!checks.length) throw new Error('no checks to run');
  return {passed: checks.every(({passed}) => passed), checks};
}

/** A code block that its content can't close. */
export function fence(text: string) {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((ticks) => ticks.length));
  const ticks = '`'.repeat(longest + 1);
  return `${ticks}text\n${text}\n${ticks}`;
}

/** A tail whose complete fence, delimiters included, fits in its share of the comment. */
const fencedTail = (text: string, max: number) => {
  // A truncated tail adds 16 characters; the shortest opening/closing delimiters and newlines add 12.
  let limit = Math.max(1, max - 28);
  for (;;) {
    const markdown = fence(tail(text, limit));
    // Long backtick runs make both delimiters longer too. The shares used below leave room even at limit 1.
    if (markdown.length <= max || limit === 1) return markdown;
    limit = Math.max(1, Math.floor(limit / 2));
  }
};

export function toMarkdown({passed, checks}: Verification) {
  const failed = checks.filter((check) => !check.passed);
  const share = Math.floor(maxMarkdown / 2 / Math.max(1, Math.min(failed.length, maxShown)));
  return [
    `## Checks: ${passed ? 'passed' : `${failed.length} of ${checks.length} failed`}`,
    fencedTail(checks.map(({command, exitCode}) => `${exitCode === 0 ? 'pass' : `FAIL (exit ${exitCode})`}  ${command}`).join('\n'), maxMarkdown / 4),
    ...failed.slice(0, maxShown).map(({output}, i) => `<details><summary><b>Output of failed check ${i + 1}</b></summary>\n\n${fencedTail(output, share)}\n\n</details>`),
  ].join('\n\n') + '\n';
}

if (import.meta.main) {
  const [input, output] = process.argv.slice(2);
  const result = verify(readChecks(input));
  mkdirSync(output, {recursive: true});
  writeFileSync(join(output, 'verify.json'), JSON.stringify(result, null, 2) + '\n');
  writeFileSync(join(output, 'verify.md'), toMarkdown(result));
}
