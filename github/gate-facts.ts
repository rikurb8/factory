// Collects from GitHub what the gate module needs to judge a PR: `node gate-facts.ts <owner/repo> <pr> <out>` writes
// <out>/{facts,rules}.json and, if a review of this diff counts, the id of its artifact to <out>/review-artifact.
// It only reads, and needs GH_TOKEN.
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import type {Facts} from '../modules/gate/src/gate.ts';

/** Reads a path of the GitHub API, below the repository. `null` if it doesn't exist. */
export type Get = (path: string) => Promise<any>;
export type Options = {pr: number; reviewWorkflow?: string; ownRun?: string};

export const rulesPath = '.github/gate-rules.json';

async function must(get: Get, path: string) {
  const answer = await get(path);
  if (answer === null) throw new Error(`GitHub has no ${path || 'such repository'}`);
  return answer;
}

/** All pages of a list. `key` is where the list is, if the answer is an object. */
async function all(get: Get, path: string, key?: string): Promise<any[]> {
  const items: any[] = [];
  for (let page = 1; ; page++) {
    const answer = await must(get, `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    const list = key ? answer[key] : answer;
    items.push(...list);
    if (list.length < 100) return items;
  }
}

async function readChecks(get: Get, commit: string, ownRun?: string): Promise<Facts['checks']> {
  const runs = await all(get, `/commits/${commit}/check-runs`, 'check_runs');
  const statuses = await all(get, `/commits/${commit}/status`, 'statuses');
  return [
    ...runs
      // The run that asks can't wait for itself.
      .filter(({details_url}) => !ownRun || !details_url?.includes(`/actions/runs/${ownRun}/`))
      // A skipped check proved nothing. Left out, it is missing if the project requires it.
      .filter(({conclusion}) => conclusion !== 'skipped' && conclusion !== 'neutral')
      .map(({name, status, conclusion, html_url}) => ({name, passed: status === 'completed' ? conclusion === 'success' : null, url: html_url})),
    ...statuses.map(({context, state, target_url}) => ({name: context, passed: state === 'pending' ? null : state === 'success', url: target_url})),
  ];
}

/** What the people who may write to the repository think of it: only their last word counts. */
async function readOpinions(get: Get, pr: number, commit: string) {
  const last = new Map<string, any>();
  for (const review of await all(get, `/pulls/${pr}/reviews`)) {
    if (review.user?.type === 'User' && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)) last.set(review.user.login, review);
  }
  let approved = false;
  let changesRequested = false;
  for (const [login, {state, commit_id}] of last) {
    if (state === 'DISMISSED') continue;
    const access = await get(`/collaborators/${encodeURIComponent(login)}/permission`);
    if (!['admin', 'write'].includes(access?.permission)) continue;
    if (state === 'CHANGES_REQUESTED') changesRequested = true;
    else if (commit_id === commit) approved = true;
  }
  return {approved, changesRequested};
}

/**
 * The newest review of exactly this diff. The name of an artifact proves nothing, because any workflow can upload one. So
 * it counts only if the review workflow made it, started by hand, as that workflow is on the default branch.
 */
async function findReview(get: Get, name: string, workflow: string, defaultBranch: string): Promise<number | undefined> {
  const artifacts = (await all(get, `/actions/artifacts?name=${name}`, 'artifacts'))
    .filter((artifact) => artifact.name === name && !artifact.expired && artifact.workflow_run)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const {id, workflow_run} of artifacts) {
    const run = await get(`/actions/runs/${workflow_run.id}`);
    if (run?.event !== 'workflow_dispatch' || run.path?.split('@')[0] !== workflow) continue;
    const comparison = await get(`/compare/${encodeURIComponent(`heads/${defaultBranch}`)}...${run.head_sha}?per_page=1`);
    if (['identical', 'behind'].includes(comparison?.status)) return id;
  }
}

/** The door and the blast radius from the PR's text, as the `pr` skill writes them. `null` if it has neither. */
function readClaim(body: string | null): Facts['claimedRisk'] {
  const find = (name: string) => new RegExp(`^\\*\\*${name}:\\*\\*[ \\t]*([\\w-]+)`, 'im').exec(body ?? '')?.[1].toLowerCase();
  const [door, blastRadius] = [find('Door'), find('Blast Radius')];
  return door || blastRadius ? {door: door ?? 'not given', blastRadius: blastRadius ?? 'not given'} : null;
}

export async function collect(get: Get, {pr, reviewWorkflow = '.github/workflows/review.yml', ownRun}: Options) {
  const {default_branch} = await must(get, '');
  const change = await must(get, `/pulls/${pr}`);
  const commit: string = change.head.sha;

  // Always from the default branch: neither the change nor the branch it goes to may bring its own rules.
  const file = await get(`/contents/${rulesPath}?ref=${encodeURIComponent(`refs/heads/${default_branch}`)}`);
  if (!file) throw new Error(`the default branch has no ${rulesPath}`);
  const rules = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));

  const files = await all(get, `/pulls/${pr}/files`);
  // GitHub lists at most 3000 files, and a file that is not seen can't be judged.
  if (files.length !== change.changed_files) throw new Error(`GitHub lists ${files.length} of ${change.changed_files} changed files`);

  const checks = await readChecks(get, commit, ownRun);
  const {approved, changesRequested} = await readOpinions(get, pr, commit);
  if (changesRequested) checks.push({name: 'No changes requested by a person', passed: false});

  // review.yml names its artifact like this. The two commits say which diff it saw, also if the PR gets another base.
  const {merge_base_commit} = await must(get, `/compare/${encodeURIComponent(change.base.ref)}...${commit}?per_page=1`);
  const review = await findReview(get, `review-${merge_base_commit.sha}-${commit}`, reviewWorkflow, default_branch);

  const now = await must(get, `/pulls/${pr}`);
  if (now.head.sha !== commit || now.base.ref !== change.base.ref) throw new Error('the PR changed while it was read, so run this again');

  const facts: Facts = {
    commit,
    files: files.map(({filename, status, previous_filename}) => ({
      path: filename,
      ...(status === 'renamed' && {previousPath: previous_filename}),
      ...(status === 'removed' && {removed: true}),
    })),
    lines: change.additions + change.deletions,
    checks,
    reviewedCommit: review === undefined ? null : commit,
    approvedCommit: approved ? commit : null,
    claimedRisk: readClaim(change.body),
  };
  return {facts, rules, review};
}

export function github(repository: string, token: string): Get {
  return async (path) => {
    const response = await fetch(`https://api.github.com/repos/${repository}${path}`, {
      headers: {authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28'},
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}: ${(await response.text()).slice(0, 300)}`);
    return response.json();
  };
}

if (import.meta.main) {
  const [repository, pr, out] = process.argv.slice(2);
  const {GH_TOKEN, REVIEW_WORKFLOW, GITHUB_RUN_ID} = process.env;
  if (!repository || !/^\d+$/.test(pr ?? '') || !out || !GH_TOKEN) throw new Error('usage: GH_TOKEN=... node gate-facts.ts <owner/repo> <pr> <out>');
  const {facts, rules, review} = await collect(github(repository, GH_TOKEN), {pr: Number(pr), reviewWorkflow: REVIEW_WORKFLOW || undefined, ownRun: GITHUB_RUN_ID});
  mkdirSync(out, {recursive: true});
  writeFileSync(join(out, 'facts.json'), JSON.stringify(facts, null, 2) + '\n');
  writeFileSync(join(out, 'rules.json'), JSON.stringify(rules, null, 2) + '\n');
  if (review !== undefined) writeFileSync(join(out, 'review-artifact'), String(review));
}
