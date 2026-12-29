// Reads what a PR is for from an issue or a comment, for the review: `node brief.ts <owner/repo> <link> <out>` writes
// <out>/brief.md, and <out>/note.md with what the review comment says about it. With an empty link it writes only the note.
// It only reads, and needs GH_TOKEN.
import {createHash} from 'node:crypto';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {github, type Get} from './gate-facts.ts';

const pattern = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)(?:#issuecomment-(\d+))?$/;
const none = 'This change was **not compared with a brief**, so the review doesn\'t say if it is what was wanted.\n';

/**
 * A person picks the brief by its link, and it has to be the text of someone who may write to the repository: a review goes
 * by its brief, so anyone else could decide what counts as right.
 */
export async function collectBrief(get: Get, repository: string, link: string): Promise<{brief?: string; note: string}> {
  link = link.trim();
  if (!link) return {note: none};
  const [, repo, issue, comment] = pattern.exec(link) ?? [];
  if (repo?.toLowerCase() !== repository.toLowerCase()) throw new Error(`the brief must be a link to an issue of ${repository}, or to a comment on an issue or a PR`);

  const source = await get(comment ? `/issues/comments/${comment}` : `/issues/${issue}`);
  // If an issue was moved, GitHub answers with where it is now, which can be another repository.
  const [, foundRepo, ...found] = pattern.exec(source?.html_url ?? '') ?? [];
  if (foundRepo?.toLowerCase() !== repository.toLowerCase() || found[0] !== issue || found[1] !== comment) throw new Error(`not found: ${link}`);
  // It is written with the change or after it, so it says what was built and not what was wanted.
  if (!comment && source.html_url.includes('/pull/')) throw new Error('the description of a PR is not a brief: link to an issue or a comment');

  const access = source.user?.type === 'User' ? await get(`/collaborators/${encodeURIComponent(source.user.login)}/permission`) : null;
  if (!['admin', 'write'].includes(access?.permission)) throw new Error('the brief must be written by a person with write access to the repository. Read it, and post it as a comment of your own.');

  // GitHub keeps the line ends of a browser, and the review looks for lines that `align` wrote.
  const body = (source.body ?? '').replaceAll('\r\n', '\n').trim();
  const text = comment || body.startsWith('# ') ? body : `# ${source.title}\n\n${body}`.trim();
  if (!text) throw new Error('the brief is empty');
  const brief = `${text}\n`;
  const fingerprint = createHash('sha256').update(brief).digest('hex').slice(0, 12);
  return {brief, note: `Compared with [this brief](${link}) by ${source.user.login}. Fingerprint of its text: \`${fingerprint}\`. If a later review shows another one, the brief was changed in between.\n`};
}

if (import.meta.main) {
  const [repository, link, out] = process.argv.slice(2);
  const {GH_TOKEN} = process.env;
  if (!repository || link === undefined || !out || !GH_TOKEN) throw new Error('usage: GH_TOKEN=... node brief.ts <owner/repo> <link> <out>');
  const {brief, note} = await collectBrief(github(repository, GH_TOKEN), repository, link);
  mkdirSync(out, {recursive: true});
  if (brief !== undefined) writeFileSync(join(out, 'brief.md'), brief);
  writeFileSync(join(out, 'note.md'), note);
}
