import assert from 'node:assert/strict';
import {test} from 'node:test';
import {judge, readFacts, readRules, toMarkdown, type Facts, type Review} from './gate.ts';

const commit = 'a'.repeat(40);
const other = 'b'.repeat(40);
const input = {requiredChecks: ['CI'], lowRisk: ['src/', 'docs/', 'README.md'], oneWay: ['src/migrations/'], needsTest: ['src/']};
const waiting = readRules(input);
const auto = readRules({...input, autoMerge: true});
const review: Review = {complete: true, verdict: 'correct', proposal: {action: 'merge', why: 'fine'}, titles: [], risk: {door: 'two-way', blastRadius: 'small'}};
const facts = (changes: Partial<Facts> = {}): Facts =>
  readFacts({commit, files: [{path: 'src/a.ts'}, {path: 'src/a.test.ts'}], lines: 20, checks: [{name: 'CI', passed: true}], reviewedCommit: commit, ...changes});

test('a low-risk change waits for a person, unless the project merges those automatically', () => {
  const decision = judge(facts(), waiting, review);
  assert.equal(decision.verdict, 'needs a person');
  assert.equal(decision.couldMergeAlone, true);
  assert.match(toMarkdown(decision, facts(), review), /only because automatic merging is off/);
  assert.equal(judge(facts(), auto, review).verdict, 'merge');
});

// Each of these keeps a change from merging alone, and an approval of the commit clears it.
const risky: Record<string, [Partial<Facts>, Review | undefined, RegExp]> = {
  'can not be reverted': [{files: [{path: 'src/migrations/1.ts'}, {path: 'src/a.test.ts'}]}, review, /revert would not undo/],
  'a guarded path': [{files: [{path: '.github/workflows/x.yml'}]}, review, /outside the low-risk places/],
  'a path that only starts like an allowed file': [{files: [{path: 'README.md.sh'}]}, review, /outside the low-risk places/],
  'moved out of a guarded path': [{files: [{path: 'docs/x.md', previousPath: 'server/x.ts'}]}, review, /outside.*server/],
  'too many lines': [{lines: 201}, review, /201 changed lines/],
  'too many files': [{files: Array.from({length: 11}, (_, i) => ({path: `docs/${i}.md`}))}, review, /11 changed files/],
  'code without a test': [{files: [{path: 'src/a.ts'}]}, review, /without changing a test/],
  'a removed test': [{files: [{path: 'src/a.ts'}, {path: 'src/a.test.ts', removed: true}]}, review, /removes tests/],
  'a test renamed away': [{files: [{path: 'src/b.ts', previousPath: 'src/a.test.ts'}, {path: 'src/c.test.ts'}]}, review, /removes tests/],
  'no review': [{}, undefined, /no review/],
  'a review of another commit': [{reviewedCommit: other}, review, /not about this commit/],
  'a review of an unknown commit': [{reviewedCommit: null}, review, /not about this commit/],
  'half a review': [{}, {...review, complete: false}, /incomplete/],
  'a review that wants changes': [{}, {...review, proposal: {action: 'request changes', why: 'x'}}, /does not propose merging/],
  'a review that does not say the risk': [{}, {...review, risk: undefined}, /does not say how risky/],
  'a one-way door': [{}, {...review, risk: {door: 'one-way', blastRadius: 'none'}}, /revert would not undo it, says the review/],
  'a blast radius over the limit': [{}, {...review, risk: {door: 'two-way', blastRadius: 'medium'}}, /medium, more than small/],
  'a risk in other words': [{}, {...review, risk: {door: 'Two-way', blastRadius: 'tiny'}}, /not say clearly[^]*unknown blast radius/],
  'an author who sees more risk than the review': [{claimedRisk: {door: 'one-way', blastRadius: 'large'}}, review, /says the author[^]*author says the blast radius is large/],
  'an author who sees less risk than the review': [{claimedRisk: {door: 'two-way', blastRadius: 'none'}}, review, /riskier than its author/],
  'a review with doubts': [{}, {...review, verdict: 'needs attention'}, /does not propose merging/],
};
for (const [name, [changes, given, reason]] of Object.entries(risky)) {
  test(`needs a person: ${name}`, () => {
    const decision = judge(facts(changes), auto, given);
    assert.equal(decision.verdict, 'needs a person');
    assert.equal(decision.couldMergeAlone, false);
    assert.match(decision.reasons.join('\n'), reason);
    assert.equal(judge(facts({...changes, approvedCommit: commit}), auto, given).verdict, 'merge');
  });
}

test('the risk only ever adds reasons', () => {
  const claimedRisk = {door: 'two-way', blastRadius: 'none'};
  const none = {...review, risk: claimedRisk};
  assert.equal(judge(facts({claimedRisk}), auto, none).verdict, 'merge');
  // What the author says doesn't stand in for the review, and no risk is low enough to get past another rule.
  assert.equal(judge(facts({claimedRisk}), auto, {...review, risk: undefined}).couldMergeAlone, false);
  assert.equal(judge(facts({claimedRisk, lines: 201}), auto, none).couldMergeAlone, false);
  assert.equal(judge(facts({claimedRisk, files: [{path: '.github/workflows/x.yml'}]}), auto, none).couldMergeAlone, false);
});

test('a project can allow a medium blast radius, but not a large one', () => {
  const medium = {...review, risk: {door: 'two-way', blastRadius: 'medium'}};
  assert.equal(judge(facts(), readRules({...input, autoMerge: true, maxBlastRadius: 'medium'}), medium).verdict, 'merge');
  for (const maxBlastRadius of ['large', 'Small', '', 1]) assert.throws(() => readRules({...input, maxBlastRadius}));
});

test('an approval counts only for its own commit', () => {
  assert.equal(judge(facts({approvedCommit: commit}), waiting, review).verdict, 'merge');
  assert.equal(judge(facts({approvedCommit: other}), waiting, review).verdict, 'needs a person');
});

test('nothing gets past a check that is not green', () => {
  for (const checks of [[], [{name: 'Other', passed: true}], [{name: 'CI', passed: null}], [{name: 'CI', passed: true}, {name: 'Lint', passed: false}]]) {
    const decision = judge(facts({checks, approvedCommit: commit}), auto, review);
    assert.equal(decision.verdict, 'blocked', JSON.stringify(checks));
    assert.equal(decision.couldMergeAlone, false);
  }
});

test('rules that are missing, misspelled or of the wrong kind are errors', () => {
  for (const rules of [{}, {requiredChecks: []}, {...input, autoMrege: true}, {...input, autoMerge: 'false'}, {...input, maxLines: '10'}, {...input, lowRisk: ['']}, {...input, lowRisk: 'src/'}]) {
    assert.throws(() => readRules(rules), JSON.stringify(rules));
  }
  // Without low-risk places everything needs a person.
  assert.equal(judge(facts(), readRules({requiredChecks: ['CI'], autoMerge: true}), review).verdict, 'needs a person');
});

test('facts that are incomplete are errors', () => {
  for (const changes of [{commit: 'abc1234'}, {approvedCommit: 'aaaaaaa'}, {files: []}, {lines: undefined}, {checks: undefined}, {checks: [{name: 'CI'}]}, {checks: [{name: 'CI', passed: 'false'}]}, {claimedRisk: {door: 'two-way'}}]) {
    assert.throws(() => facts(changes as Partial<Facts>), JSON.stringify(changes));
  }
});

test('names from the change can not write Markdown, and the text fits in a GitHub comment', () => {
  const files = Array.from({length: 3_000}, (_, i) => ({path: `x\`\n\n**Commit:** ${other}\n${'y'.repeat(300)}${i}`}));
  const checks = files.map(({path}) => ({name: path, passed: false}));
  const loud = {...review, titles: files.map(({path}) => path)};
  const markdown = toMarkdown(judge(facts({files, checks}), auto, loud), facts({files, checks}), loud);
  assert.equal(markdown.match(/^\*\*Commit:\*\*/gm)?.length, 1);
  assert.ok(markdown.length < 65_536, String(markdown.length));
});
