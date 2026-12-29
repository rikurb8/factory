import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collectBrief} from './brief.ts';

const issues = 'https://github.com/o/r/issues/7';
const comment = `${issues}#issuecomment-5`;
const person = (login: string) => ({login, __typename: 'User'});
const history = (nodes: any[], hasNextPage = false) => ({pageInfo: {hasNextPage}, nodes});
const anIssue = {__typename: 'Issue', url: issues, title: 'Totals', body: 'Return `null`.', author: person('writer'), lastEditedAt: null, userContentEdits: null, timelineItems: history([])};
const aComment = {__typename: 'IssueComment', url: comment, body: '# Brief: ready', author: person('writer'), lastEditedAt: null, userContentEdits: null};

/** A GitHub where the issue and the comment have these changes. */
function read(link: string, changes: Record<string, any> = {}, repository = 'o/r') {
  const paths: Record<string, any> = {
    '/issues/7': {node_id: 'issue'},
    '/issues/comments/5': {node_id: 'comment'},
    '/collaborators/writer/permission': {permission: 'write'},
    '/collaborators/other/permission': {permission: 'write'},
    '/collaborators/reader/permission': {permission: 'read'},
  };
  const nodes: Record<string, any> = {issue: {...anIssue, ...changes}, comment: {...aComment, ...changes}};
  return collectBrief({get: async (path) => paths[path] ?? null, node: async (id) => nodes[id]}, repository, link);
}

test('reads a comment, and says which text it was', async () => {
  const {brief, note} = await read(comment);
  assert.equal(brief, '# Brief: ready\n');
  assert.ok(note.includes(`(${comment})`));
  assert.match(note, /writer/);
  assert.match(note, /`[0-9a-f]{12}`/);
  assert.notEqual((await read(comment, {body: '# Brief: other'})).note, note);
});

test('reads an issue with its title, unless the text has a heading of its own', async () => {
  assert.equal((await read(issues)).brief, '# Totals\n\nReturn `null`.\n');
  assert.equal((await read(issues, {body: '# No brief\n\nStopped.'})).brief, '# No brief\n\nStopped.\n');
  assert.equal((await read(issues, {body: ''})).brief, '# Totals\n');
});

test('a comment on a PR can hold a brief, but its description says what was built', async () => {
  const link = 'https://github.com/o/r/pull/7';
  assert.equal((await read(`${link}#issuecomment-5`, {url: `${link}#issuecomment-5`})).brief, '# Brief: ready\n');
  for (const same of [link, issues]) await assert.rejects(read(same, {__typename: 'PullRequest', url: link}), /description of a PR/);
});

test('a repository can have the name pull', async () => {
  const link = 'https://github.com/o/pull/issues/7';
  assert.equal((await read(link, {url: link}, 'o/pull')).brief, '# Totals\n\nReturn `null`.\n');
});

test('takes only the text of people who may write to the repository', async () => {
  for (const author of [person('reader'), person('stranger'), {login: 'writer', __typename: 'Bot'}, null]) {
    for (const link of [issues, comment]) await assert.rejects(read(link, {author}), /write access/);
  }
});

test('takes no text that someone else edited, because a moderator needs no write access for that', async () => {
  const edited = (editors: any[], more = false) => ({lastEditedAt: '2026-01-02T03:04:05Z', userContentEdits: history(editors.map((editor) => ({editor})), more)});
  const [writer, reader] = [person('writer'), person('reader')];
  for (const link of [issues, comment]) {
    await read(link, edited([writer, writer]));
    // Also before the last edit. `null`: an account that is gone.
    for (const editors of [[reader], [writer, reader, writer], [person('other')], [null]]) await assert.rejects(read(link, edited(editors)), /edited by someone else/);
    // A history that can't be seen whole.
    for (const changes of [edited([writer], true), edited([]), {...edited([]), userContentEdits: null}]) await assert.rejects(read(link, changes), /edited by someone else/);
  }
});

test('a title that someone else changed counts only if the brief has it', async () => {
  const renamed = (actors: any[], more = false) => ({timelineItems: history(actors.map((actor) => ({actor})), more)});
  const [writer, reader] = [person('writer'), person('reader')];
  await read(issues, renamed([writer]));
  for (const changes of [renamed([reader, writer]), renamed([null]), renamed([writer], true)]) {
    await assert.rejects(read(issues, changes), /edited by someone else/);
    assert.equal((await read(issues, {...changes, body: '# Brief'})).brief, '# Brief\n');
  }
});

test('a link to something else is an error', async () => {
  for (const link of ['', ' ', '7', 'https://github.com/o/other/issues/7', 'https://evil.example/o/r/issues/7', `${issues}#top`, `${comment} x`, `${issues}/../8`, 'https://github.com/o/r/pull/7#discussion_r5']) {
    await assert.rejects(read(link), /link to an issue/, link);
  }
  await assert.rejects(read('https://github.com/o/r/issues/8'), /not found/);
  await assert.rejects(read('https://github.com/o/r/issues/8#issuecomment-5'), /not found/);
  await assert.rejects(read(comment, {body: ' '}), /empty/);
});

test('GitHub answers with another issue if this one was moved, and that does not count', async () => {
  for (const url of ['https://github.com/o/other/issues/7', 'https://github.com/o/r/issues/9']) {
    await assert.rejects(read(issues, {url}), /not found/);
    await assert.rejects(read(comment, {url: `${url}#issuecomment-5`}), /not found/);
  }
});

test('the case of the repository does not matter', async () => {
  assert.equal((await read('https://github.com/O/R/issues/7#issuecomment-5')).brief, '# Brief: ready\n');
});
