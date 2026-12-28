// Decides if a change may be merged: `node gate.ts <in> <out>` reads <in>/{facts,rules}.json and, if they are
// there, <in>/review.json and <in>/proof.json, and writes <out>/gate.json and <out>/gate.md. It uses no model and merges
// nothing itself.
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

export const radii = ['none', 'small', 'medium', 'large'];
/** `door`: `two-way` if a revert undoes the change, else `one-way`. `blastRadius`: one of `radii`. The README defines them. */
export type Risk = {door: string; blastRadius: string};

/** What the caller knows about the change. It has to come from the platform (GitHub), never from the change itself. */
export type Facts = {
  /** The full id of the commit that would be merged. */
  commit: string;
  /** `previousPath`: where a moved file came from, so that moving a file out of a guarded folder is seen. */
  files: {path: string; previousPath?: string; removed?: boolean}[];
  /** Lines added and removed. */
  lines: number;
  /** `passed: null` means that the check is still running. */
  checks: {name: string; passed: boolean | null; url?: string}[];
  /** The commit that the review saw. */
  reviewedCommit?: string | null;
  /** The commit that the verify module ran on, with its tests alone and as a whole. */
  provenCommit?: string | null;
  /** The commit that a person approved. */
  approvedCommit?: string | null;
  /** What the author says. The only fact that comes from the change, so it can add a reason for a person but never clear one. */
  claimedRisk?: Risk | null;
};

/** What a project allows. Paths ending in / are folders; others are files. Read them from the main branch, not the change. */
export type Rules = {
  /** Checks that must exist and pass. At least one, or a change without any check could be merged. */
  requiredChecks: string[];
  /** The only places a change may touch without needing a person. */
  lowRisk: string[];
  /** Places inside those where a revert doesn't undo the change, such as database migrations. */
  oneWay: string[];
  /** Places where a change must come with a test that fails without it. */
  needsTest: string[];
  maxLines: number;
  maxFiles: number;
  /** The largest blast radius that needs no person. Never `large`. */
  maxBlastRadius: string;
  /** Merge a change that needs no person without an approval. */
  autoMerge: boolean;
};

/** The parts of review.json from the review module that count here. */
export type Review = {complete: boolean; verdict: string; proposal: {action: string; why: string}; titles: string[]; risk?: Risk};

/** The parts of verify.json from the verify module that count here. */
export type Proof = {passed: boolean; failsWithoutChange?: boolean};

/**
 * - `merge`: go ahead.
 * - `needs a person`: a person has to approve this commit.
 * - `blocked`: a check is not green. An approval doesn't change that.
 */
export type Verdict = 'merge' | 'needs a person' | 'blocked';
export type Decision = {
  commit: string;
  verdict: Verdict;
  approved: boolean;
  /** Whether `autoMerge` merges this change, or would if it were on. Compare it with what people decide before turning it on. */
  couldMergeAlone: boolean;
  /** Why it can't merge alone. */
  reasons: string[];
  blockers: string[];
};

const defaults: Omit<Rules, 'requiredChecks'> = {lowRisk: [], oneWay: [], needsTest: [], maxLines: 200, maxFiles: 10, maxBlastRadius: 'small', autoMerge: false};

type Kind = 'string' | 'number' | 'boolean' | 'strings';
function expect(value: unknown, kind: Kind, name: string) {
  const ok = kind === 'strings' ? Array.isArray(value) && value.every((item) => typeof item === 'string' && item)
    : kind === 'number' ? Number.isInteger(value) && (value as number) >= 0
    : kind === 'string' ? typeof value === 'string' && value !== '' : typeof value === kind;
  if (!ok) throw new Error(`${name} must be ${{string: 'text', number: 'a whole number', boolean: 'true or false', strings: 'a list of text'}[kind]}`);
}

/** Anything unknown or misspelled is an error: a rule that is silently ignored would let changes through. */
export function readRules(input: Record<string, unknown>): Rules {
  const kinds: Record<keyof Rules, Kind> = {
    requiredChecks: 'strings', lowRisk: 'strings', oneWay: 'strings', needsTest: 'strings', maxLines: 'number', maxFiles: 'number', maxBlastRadius: 'string', autoMerge: 'boolean',
  };
  for (const name of Object.keys(input)) if (!(name in kinds)) throw new Error(`unknown rule: ${name}`);
  const rules = {...defaults, ...input} as Rules;
  for (const [name, kind] of Object.entries(kinds)) expect(rules[name as keyof Rules], kind, name);
  if (!rules.requiredChecks.length) throw new Error('requiredChecks must name at least one check');
  if (!radii.slice(0, -1).includes(rules.maxBlastRadius)) throw new Error(`maxBlastRadius must be one of ${radii.slice(0, -1).join(', ')}`);
  return rules;
}

const isCommit = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(value);

export function readFacts(input: any): Facts {
  // A short id can be forged, so it can't say which commit was approved.
  if (!isCommit(input.commit)) throw new Error('commit must be a full commit id');
  for (const name of ['reviewedCommit', 'provenCommit', 'approvedCommit']) if (input[name] != null && !isCommit(input[name])) throw new Error(`${name} must be a full commit id`);
  expect(input.lines, 'number', 'lines');
  if (!Array.isArray(input.files) || !input.files.length) throw new Error('files must list what changed');
  for (const {path, previousPath, removed} of input.files) {
    expect(path, 'string', 'path');
    if (previousPath !== undefined) expect(previousPath, 'string', 'previousPath');
    if (removed !== undefined) expect(removed, 'boolean', 'removed');
  }
  if (!Array.isArray(input.checks)) throw new Error('checks must be a list');
  for (const {name, passed} of input.checks) {
    expect(name, 'string', 'the name of a check');
    if (passed !== null) expect(passed, 'boolean', `passed of ${name}`);
  }
  if (input.claimedRisk != null) for (const name of ['door', 'blastRadius']) expect(input.claimedRisk[name], 'string', `${name} of claimedRisk`);
  return input;
}

const within = (path: string, places: string[]) => places.some((place) => (place.endsWith('/') ? path.startsWith(place) : path === place));
const isTest = (path: string) => /(^|\/)(tests?|__tests__|e2e)\/|[._](test|spec)\.\w+$|(^|\/)test_[^/]+\.py$/.test(path);
/** Names come from the change, so they must not be able to write Markdown. */
const code = (text: string) => `\`${text.replace(/[`\r\n]/g, '?').slice(0, 200)}\``;
const names = (paths: string[]) => paths.slice(0, 10).map(code).join(', ') + (paths.length > 10 ? ` and ${paths.length - 10} more` : '');

/** Why a risk needs a person. Anything but a clear answer does. */
function weigh({door, blastRadius}: Risk, max: string, who: string) {
  const reasons: string[] = [];
  if (door === 'one-way') reasons.push(`a revert would not undo it, says the ${who}`);
  else if (door !== 'two-way') reasons.push(`the ${who} does not say clearly if a revert undoes it: ${code(door)}`);
  if (!radii.includes(blastRadius)) reasons.push(`the ${who} gives an unknown blast radius: ${code(blastRadius)}`);
  else if (radii.indexOf(blastRadius) > radii.indexOf(max)) reasons.push(`the ${who} says the blast radius is ${blastRadius}, more than ${max}`);
  return reasons;
}

/** Why the tests of a change don't count, if so. Only a run without the change can tell a test of it from any other test. */
function doubtTests({commit, files, provenCommit}: Facts, proof?: Proof) {
  if (!files.some(({path, removed}) => !removed && isTest(path))) return 'changes code without changing a test';
  if (!proof) return 'no proof that a test fails without the change';
  if (provenCommit !== commit) return 'the proof is not about this commit';
  if (proof.passed !== true) return 'the proof has a failed check';
  if (typeof proof.failsWithoutChange !== 'boolean') return 'the proof does not say if a test fails without the change';
  return proof.failsWithoutChange ? undefined : 'no test fails without the change';
}

export function judge(facts: Facts, rules: Rules, review?: Review, proof?: Proof): Decision {
  const blockers = [
    ...facts.checks.filter(({passed}) => passed === false).map(({name}) => `failed: ${code(name)}`),
    ...facts.checks.filter(({passed}) => passed === null).map(({name}) => `still running: ${code(name)}`),
    ...rules.requiredChecks.filter((required) => !facts.checks.some(({name}) => name === required)).map((name) => `missing: ${code(name)}`),
  ];

  const reasons: string[] = [];
  const paths = facts.files.flatMap(({path, previousPath}) => (previousPath ? [previousPath, path] : [path]));
  const oneWay = paths.filter((path) => within(path, rules.oneWay));
  if (oneWay.length) reasons.push(`a revert would not undo it: ${names(oneWay)}`);
  const outside = paths.filter((path) => !within(path, rules.lowRisk));
  if (outside.length) reasons.push(`outside the low-risk places: ${names(outside)}`);
  if (facts.lines > rules.maxLines) reasons.push(`${facts.lines} changed lines, more than ${rules.maxLines}`);
  if (facts.files.length > rules.maxFiles) reasons.push(`${facts.files.length} changed files, more than ${rules.maxFiles}`);
  const lostTests = facts.files.filter(({path, previousPath, removed}) => (removed && isTest(path)) || (previousPath && isTest(previousPath) && !isTest(path)));
  if (lostTests.length) reasons.push(`removes tests: ${names(lostTests.map(({path, previousPath}) => previousPath ?? path))}`);
  const doubt = paths.some((path) => within(path, rules.needsTest) && !isTest(path)) && doubtTests(facts, proof);
  if (doubt) reasons.push(doubt);
  if (!review) reasons.push('no review');
  else {
    if (facts.reviewedCommit !== facts.commit) reasons.push('the review is not about this commit');
    if (review.complete !== true) reasons.push('the review is incomplete');
    if (review.proposal?.action !== 'merge' || review.verdict !== 'correct') reasons.push('the review does not propose merging without changes');
    if (typeof review.risk?.door !== 'string' || typeof review.risk.blastRadius !== 'string') reasons.push('the review does not say how risky it is');
    else {
      reasons.push(...weigh(review.risk, rules.maxBlastRadius, 'review'));
      const claim = facts.claimedRisk;
      if (claim && ((review.risk.door === 'one-way' && claim.door === 'two-way') || (radii.includes(claim.blastRadius) && radii.indexOf(review.risk.blastRadius) > radii.indexOf(claim.blastRadius)))) {
        reasons.push('the review finds it riskier than its author says');
      }
    }
  }
  if (facts.claimedRisk) reasons.push(...weigh(facts.claimedRisk, rules.maxBlastRadius, 'author'));

  const approved = facts.approvedCommit === facts.commit;
  const couldMergeAlone = !blockers.length && !reasons.length;
  const verdict = blockers.length ? 'blocked' : approved || (rules.autoMerge && couldMergeAlone) ? 'merge' : 'needs a person';
  return {commit: facts.commit, verdict, approved, couldMergeAlone, reasons, blockers};
}

export function toMarkdown(decision: Decision, facts: Facts, review?: Review) {
  const {commit, verdict, approved, couldMergeAlone, reasons, blockers} = decision;
  const list = (title: string, items: string[]) => (items.length ? `**${title}**\n${items.slice(0, 50).map((item) => `- ${item}`).join('\n')}` : '');
  return [
    `## Merge gate: ${verdict}`,
    `**Commit:** ${commit}`,
    verdict === 'merge' ? (approved ? 'A person approved this commit.' : 'Low risk, and merged without an approval, as the rules of this project allow.')
    : verdict === 'needs a person' && couldMergeAlone ? 'Low risk. It waits for an approval only because automatic merging is off.' : '',
    list('Blocked by', blockers),
    list(approved ? 'Would have needed a person because' : 'Needs a person because', reasons),
    review ? `**Review:** ${code(review.proposal.action)}, ${review.titles.length} findings${review.titles.length ? `\n${review.titles.slice(0, 30).map((title, i) => `${i + 1}. ${code(title)}`).join('\n')}` : ''}` : '',
    `**Checks:** ${facts.checks.filter(({passed}) => passed).length} of ${facts.checks.length} passed`,
  ].filter(Boolean).join('\n\n') + '\n';
}

if (import.meta.main) {
  const [input, output] = process.argv.slice(2);
  const read = (name: string) => JSON.parse(readFileSync(join(input, name), 'utf8'));
  const facts = readFacts(read('facts.json'));
  const readIfThere = (name: string) => (existsSync(join(input, name)) ? read(name) : undefined);
  const review: Review | undefined = readIfThere('review.json');
  const decision = judge(facts, readRules(read('rules.json')), review, readIfThere('proof.json'));
  mkdirSync(output, {recursive: true});
  writeFileSync(join(output, 'gate.json'), JSON.stringify(decision, null, 2) + '\n');
  writeFileSync(join(output, 'gate.md'), toMarkdown(decision, facts, review));
}
