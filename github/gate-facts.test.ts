import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {readFacts, readRules} from '../modules/gate/src/gate.ts';
import {collect, rulesPath, type Get} from './gate-facts.ts';

const commit = 'a'.repeat(40);
const other = 'b'.repeat(40);
const base = 'c'.repeat(40);
const trusted = 'd'.repeat(40);
const name = `review-${base}-${commit}`;
const pull = {head: {sha: commit}, base: {ref: 'main'}, changed_files: 1, additions: 3, deletions: 2};
const run = {event: 'workflow_dispatch', path: '.github/workflows/review.yml', head_sha: trusted};
const artifact = (id: number, changes = {}) => ({id, name, expired: false, created_at: `2026-01-0${id}`, workflow_run: {id: id * 10}, ...changes});
const says = (login: string, state: string, commit_id = commit, type = 'User') => ({user: {login, type}, state, commit_id});

/** A GitHub with one PR. Keys are paths without the query. */
function fake(changes: Record<string, any> = {}): Get {
  const answers: Record<string, any> = {
    '': {default_branch: 'main'},
    '/pulls/1': pull,
    [`/contents/${rulesPath}`]: {content: Buffer.from('{"requiredChecks":["CI"]}').toString('base64')},
    '/pulls/1/files': [{filename: 'a.ts', status: 'modified'}],
    [`/commits/${commit}/check-runs`]: {check_runs: []},
    [`/commits/${commit}/status`]: {statuses: []},
    '/pulls/1/reviews': [],
    '/collaborators/writer/permission': {permission: 'write'},
    '/collaborators/owner/permission': {permission: 'admin'},
    '/collaborators/reader/permission': {permission: 'read'},
    [`/compare/main...${commit}`]: {merge_base_commit: {sha: base}},
    [`/compare/heads%2Fmain...${trusted}`]: {status: 'behind'},
    [`/compare/heads%2Fmain...${other}`]: {status: 'diverged'},
    '/actions/artifacts': {artifacts: []},
    ...changes,
  };
  return async (path) => {
    const [key, query] = path.split('?');
    const answer = answers[key] ?? null;
    const page = Number(new URLSearchParams(query).get('page') ?? 1);
    const cut = (value: any) => (Array.isArray(value) ? value.slice((page - 1) * 100, page * 100) : value);
    if (typeof answer === 'function') return answer();
    if (answer === null || Array.isArray(answer)) return cut(answer);
    return Object.fromEntries(Object.entries(answer).map(([field, value]) => [field, cut(value)]));
  };
}
const read = async (changes = {}, options = {}) => collect(fake(changes), {pr: 1, ...options});

test('the gate understands the facts and the rules', async () => {
  const {facts, rules, review} = await read();
  readFacts(facts);
  readRules(rules);
  assert.deepEqual(facts, {commit, files: [{path: 'a.ts'}], lines: 5, checks: [], reviewedCommit: null, approvedCommit: null, claimedRisk: null});
  assert.equal(review, undefined);
});

test('the rules of this repository are valid, and leave merging to people', () => {
  assert.equal(readRules(JSON.parse(readFileSync(join(import.meta.dirname, '..', rulesPath), 'utf8'))).autoMerge, false);
});

test('files: all pages, and where a moved file came from', async () => {
  const files = [
    ...Array.from({length: 100}, (_, i) => ({filename: `${i}`, status: 'added'})),
    {filename: 'new', status: 'renamed', previous_filename: 'old'},
    {filename: 'gone', status: 'removed'},
  ];
  const {facts} = await read({'/pulls/1': {...pull, changed_files: 102}, '/pulls/1/files': files});
  assert.equal(facts.files.length, 102);
  assert.deepEqual(facts.files.slice(100), [{path: 'new', previousPath: 'old'}, {path: 'gone', removed: true}]);
});

test('checks: only success passes, a skipped one is left out, and so is the run that asks', async () => {
  const check = (name: string, conclusion: string | null, run = 1) => ({name, status: conclusion ? 'completed' : 'in_progress', conclusion, details_url: `https://github.com/o/r/actions/runs/${run}/job/2`});
  const {facts} = await read({
    [`/commits/${commit}/check-runs`]: {check_runs: [check('ok', 'success'), check('bad', 'failure'), check('cancelled', 'cancelled'), check('runs', null), check('skipped', 'skipped'), check('self', null, 7)]},
    [`/commits/${commit}/status`]: {statuses: [{context: 'old ok', state: 'success'}, {context: 'old error', state: 'error'}, {context: 'old runs', state: 'pending'}]},
  }, {ownRun: '7'});
  assert.deepEqual(facts.checks.map(({name, passed}) => [name, passed]), [
    ['ok', true], ['bad', false], ['cancelled', false], ['runs', null], ['old ok', true], ['old error', false], ['old runs', null],
  ]);
});

test('an approval counts from a person who may write, for this commit, as their last word', async () => {
  const cases: [any[], boolean][] = [
    [[says('writer', 'APPROVED')], true],
    [[says('owner', 'APPROVED'), says('owner', 'COMMENTED')], true],
    [[says('writer', 'CHANGES_REQUESTED'), says('writer', 'APPROVED')], true],
    [[says('writer', 'APPROVED', other)], false],
    [[says('reader', 'APPROVED')], false],
    [[says('stranger', 'APPROVED')], false],
    [[says('writer', 'APPROVED', commit, 'Bot')], false],
    [[says('writer', 'APPROVED'), says('writer', 'DISMISSED')], false],
    [[{...says('writer', 'APPROVED'), user: null}], false],
  ];
  for (const [reviews, approved] of cases) {
    const {facts} = await read({'/pulls/1/reviews': reviews});
    assert.equal(facts.approvedCommit, approved ? commit : null, JSON.stringify(reviews));
    assert.deepEqual(facts.checks, []);
  }
});

test('a request for changes blocks, also next to an approval, but not from someone who may not write', async () => {
  const failed = async (reviews: any[]) => (await read({'/pulls/1/reviews': reviews})).facts.checks.filter(({passed}) => passed === false).length;
  assert.equal(await failed([says('owner', 'APPROVED'), says('writer', 'CHANGES_REQUESTED', other)]), 1);
  assert.equal(await failed([says('reader', 'CHANGES_REQUESTED')]), 0);
});

test('the newest review of this diff counts', async () => {
  const {facts, review} = await read({'/actions/artifacts': {artifacts: [artifact(1), artifact(2)]}, '/actions/runs/10': run, '/actions/runs/20': run});
  assert.equal(review, 2);
  assert.equal(facts.reviewedCommit, commit);
});

test('a review that could be forged, is of another diff or is gone does not count', async () => {
  const cases: [any, any][] = [
    [artifact(1), {...run, path: '.github/workflows/check.yml'}],
    [artifact(1), {...run, event: 'pull_request'}],
    [artifact(1), {...run, head_sha: other}],
    [artifact(1), null],
    [artifact(1, {name: `review-${other}-${commit}`}), run],
    [artifact(1, {expired: true}), run],
  ];
  for (const [given, by] of cases) {
    const {facts, review} = await read({'/actions/artifacts': {artifacts: [given]}, '/actions/runs/10': by});
    assert.equal(review, undefined, JSON.stringify([given, by]));
    assert.equal(facts.reviewedCommit, null);
  }
});

test('reads the risk that the author gives', async () => {
  const claim = async (body: string | null) => (await read({'/pulls/1': {...pull, body}})).facts.claimedRisk;
  assert.deepEqual(await claim('## Merge Danger\r\n\r\n**Door:** two-way\r\n\r\n**Blast Radius:** Small\r\n'), {door: 'two-way', blastRadius: 'small'});
  assert.deepEqual(await claim('**Door:** One-way, it deletes data'), {door: 'one-way', blastRadius: 'not given'});
  assert.equal(await claim('Fixes the door: two-way'), null);
  assert.equal(await claim(null), null);
});

test('what can not be known for sure is an error', async () => {
  await assert.rejects(read({'/pulls/1/files': []}), /0 of 1 changed files/);
  await assert.rejects(read({[`/contents/${rulesPath}`]: null}), /has no .github\/gate-rules.json/);
  await assert.rejects(read({'/pulls/1': null}), /has no \/pulls\/1/);
  let calls = 0;
  await assert.rejects(read({'/pulls/1': () => (calls++ ? {...pull, head: {sha: other}} : pull)}), /changed while it was read/);
});
