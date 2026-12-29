// Reads what a PR is for from an issue or a comment, for the review: `node brief.ts <owner/repo> <link> <out>` writes
// <out>/brief.md, and <out>/note.md with what the review comment says about it. It only reads, and needs GH_TOKEN.
import {createHash} from 'node:crypto';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {github, type Get} from './gate-facts.ts';

/** `node`: reads an issue or a comment by its id, with its text and everyone who changed it in one answer. */
export type Source = {get: Get; node: (id: string) => Promise<any>};

const pattern = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)(?:#issuecomment-(\d+))?$/;
const query = `query($id: ID!) { node(id: $id) {
  __typename
  ... on Comment { body author { login __typename } lastEditedAt userContentEdits(first: 100) { pageInfo { hasNextPage } nodes { editor { login } } } }
  ... on IssueComment { url }
  ... on Issue { url title timelineItems(itemTypes: [RENAMED_TITLE_EVENT], first: 100) { pageInfo { hasNextPage } nodes { ... on RenamedTitleEvent { actor { login } } } } }
} }`;

/**
 * A person picks the brief by its link, and it has to be the text of someone who may write to the repository: a review goes
 * by its brief, so anyone else could decide what counts as right.
 */
export async function collectBrief({get, node}: Source, repository: string, link: string): Promise<{brief: string; note: string}> {
  link = link.trim();
  const [, repo, issue, comment] = pattern.exec(link) ?? [];
  if (repo?.toLowerCase() !== repository.toLowerCase()) throw new Error(`the brief must be a link to an issue of ${repository}, or to a comment on an issue or a PR`);

  const found = await get(comment ? `/issues/comments/${comment}` : `/issues/${issue}`);
  const source = found && await node(found.node_id);
  // It is written with the change or after it, so it says what was built and not what was wanted.
  if (source?.__typename === 'PullRequest') throw new Error('the description of a PR is not a brief: link to an issue or a comment');
  // If an issue was moved, GitHub answers with where it is now, which can be another repository.
  const [, atRepo, atIssue, atComment] = pattern.exec(source?.url ?? '') ?? [];
  if (atRepo?.toLowerCase() !== repository.toLowerCase() || atIssue !== issue || atComment !== comment) throw new Error(`not found: ${link}`);

  const {author} = source;
  const access = author?.__typename === 'User' ? await get(`/collaborators/${encodeURIComponent(author.login)}/permission`) : null;
  if (!['admin', 'write'].includes(access?.permission)) throw new Error('the brief must be written by a person with write access to the repository. Read it, and post it as a comment of your own.');

  const body = source.body.trim();
  const withTitle = !comment && !body.startsWith('# ');
  // Moderators of an organization may edit what others wrote, also without write access. A later edit by the author can leave
  // that in, so every edit counts, and a history that can't be seen whole does too.
  const {lastEditedAt, userContentEdits: edits, timelineItems: renames} = source;
  const byAuthor = (history: any, field: string) => !history.pageInfo.hasNextPage && history.nodes.every((change: any) => change[field]?.login === author.login);
  if ((lastEditedAt && !(edits?.nodes.length && byAuthor(edits, 'editor'))) || (withTitle && !byAuthor(renames, 'actor'))) throw new Error(`the brief of ${author.login} was edited by someone else. Read it, and post it as a comment of your own.`);

  const text = withTitle ? `# ${source.title}\n\n${body}`.trim() : body;
  if (!text) throw new Error('the brief is empty');
  const brief = `${text}\n`;
  const fingerprint = createHash('sha256').update(brief).digest('hex').slice(0, 12);
  return {brief, note: `Compared with [this brief](${link}) by ${author.login}. Fingerprint of its text: \`${fingerprint}\`. If a later review shows another one, the brief was changed in between.\n`};
}

const readNode = (token: string) => async (id: string) => {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {authorization: `Bearer ${token}`},
    body: JSON.stringify({query, variables: {id}}),
    signal: AbortSignal.timeout(30_000),
  });
  const answer = await response.text();
  if (!response.ok) throw new Error(`GitHub answered ${response.status}: ${answer.slice(0, 300)}`);
  const {data, errors} = JSON.parse(answer);
  // Without all of the answer, it could look as if nobody had edited the text.
  if (errors) throw new Error(`GitHub answered: ${JSON.stringify(errors).slice(0, 300)}`);
  return data.node;
};

if (import.meta.main) {
  const [repository, link, out] = process.argv.slice(2);
  const {GH_TOKEN} = process.env;
  if (!repository || !link || !out || !GH_TOKEN) throw new Error('usage: GH_TOKEN=... node brief.ts <owner/repo> <link> <out>');
  const {brief, note} = await collectBrief({get: github(repository, GH_TOKEN), node: readNode(GH_TOKEN)}, repository, link);
  mkdirSync(out, {recursive: true});
  writeFileSync(join(out, 'brief.md'), brief);
  writeFileSync(join(out, 'note.md'), note);
}
