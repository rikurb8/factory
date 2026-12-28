// Sums up finished checks: `node verify.ts <in> <out>` reads <in>/<number>/{command,exitCode,output} and, if
// the checks also ran without the change, <in>/<number>/withoutChange/{exitCode,output}. It writes <out>/verify.json and
// <out>/verify.md. main.dang runs the checks themselves.
import {existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

export type Outcome = {passed: boolean; exitCode: number; output: string};
/** `withoutChange`: the same command on the old source, with only the tests of the change. */
export type Check = Outcome & {command: string; withoutChange?: Outcome};
/**
 * `failsWithoutChange`: a check that passes needs more of the change than its tests, so a test shows what the change does.
 * It is there only if the checks also ran without the change.
 */
export type Verification = {passed: boolean; failsWithoutChange?: boolean; checks: Check[]};

// GitHub refuses comments over 65,536 characters.
const maxMarkdown = 60_000;
const maxOutput = 20_000;
// The markdown shows the output of this many checks of a kind; the JSON has all of them.
const maxShown = 20;

/** The end of a long output, because that is where tools say what went wrong. */
export const tail = (text: string, max: number) => (text.length > max ? `[start cut off]\n${text.slice(-max)}` : text);

export function readChecks(input: string): Check[] {
  const read = (dir: string, name: string) => readFileSync(join(input, dir, name), 'utf8');
  const outcome = (dir: string): Outcome => {
    const exitCode = Number(read(dir, 'exitCode'));
    return {passed: exitCode === 0, exitCode, output: tail(read(dir, 'output'), maxOutput)};
  };
  return readdirSync(input).sort((a, b) => Number(a) - Number(b)).map((dir) => {
    const without = join(dir, 'withoutChange');
    return {command: read(dir, 'command'), ...outcome(dir), ...(existsSync(join(input, without)) && {withoutChange: outcome(without)})};
  });
}

const needsChange = ({passed, withoutChange}: Check) => passed && withoutChange?.passed === false;

/** Nothing checked is not the same as passed, so it is an error. */
export function verify(checks: Check[]): Verification {
  if (!checks.length) throw new Error('no checks to run');
  return {
    passed: checks.every(({passed}) => passed),
    ...(checks.some(({withoutChange}) => withoutChange) && {failsWithoutChange: checks.some(needsChange)}),
    checks,
  };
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

export function toMarkdown({passed, failsWithoutChange, checks}: Verification) {
  const failed = checks.filter((check) => !check.passed);
  const proving = checks.filter(needsChange);
  /** The outputs of some checks, which share a part of the comment. */
  const details = (title: string, outputs: string[], part: number) => outputs.slice(0, maxShown).map((output, i) =>
    `<details><summary><b>${title} ${i + 1}</b></summary>\n\n${fencedTail(output, Math.floor(part / Math.min(outputs.length, maxShown)))}\n\n</details>`);
  return [
    `## Checks: ${passed ? 'passed' : `${failed.length} of ${checks.length} failed`}`,
    fencedTail(checks.map(({command, exitCode}) => `${exitCode === 0 ? 'pass' : `FAIL (exit ${exitCode})`}  ${command}`).join('\n'), maxMarkdown / 4),
    ...details('Output of failed check', failed.map(({output}) => output), maxMarkdown / 2),
    failsWithoutChange === undefined ? ''
    : failsWithoutChange ? `**Without the change**, with only its tests, ${proving.length} of these fail. Read why: it should be what the change is about.`
    : '**Without the change**, with only its tests, nothing that passes now fails. So no test shows what the change does.',
    ...details('Output without the change', proving.map(({withoutChange}) => withoutChange!.output), maxMarkdown / 5),
  ].filter(Boolean).join('\n\n') + '\n';
}

if (import.meta.main) {
  const [input, output] = process.argv.slice(2);
  const result = verify(readChecks(input));
  mkdirSync(output, {recursive: true});
  writeFileSync(join(output, 'verify.json'), JSON.stringify(result, null, 2) + '\n');
  writeFileSync(join(output, 'verify.md'), toMarkdown(result));
}
