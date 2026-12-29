import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collectBrief} from './brief.ts';
import type {Get} from './gate-facts.ts';

const issues = 'https://github.com/o/r/issues/7';
const comment = `${issues}#issuecomment-5`;
const person = (login: string) => ({login, type: 'User'});
const at = '2026-01-02T03:04:05Z';

function fake(changes: Record<string, any> = {}): Get {
  const answers: Record<string, any> = {
    '/issues/7': {title: 'Totals', body: 'Return `null`.', user: person('writer'), updated_at: at},
    '/issues/comments/5': {body: '# Brief: ready', user: person('writer'), updated_at: at, issue_url: 'https://api.github.com/repos/o/r/issues/7'},
    '/collaborators/writer/permission': {permission: 'write'},
    '/collaborators/reader/permission': {permission: 'read'},
    ...changes,
  };
  return async (path) => answers[path] ?? null;
}
const read = (link: string, changes = {}) => collectBrief(fake(changes), 'o/r', link);

test('without a link there is no brief, and the note says what that means', async () => {
  const {brief, note} = await read('  ');
  assert.equal(brief, undefined);
  assert.match(note, /not compared with a brief/i);
});

test('reads a comment, and says which text it was', async () => {
  const {brief, note} = await read(comment);
  assert.equal(brief, '# Brief: ready\n');
  assert.ok(note.includes(`(${comment})`));
  assert.match(note, /writer/);
  assert.match(note, /`[0-9a-f]{12}`/);
  const edited = await read(comment, {'/issues/comments/5': {body: '# Brief: other', user: person('writer'), issue_url: 'x/issues/7'}});
  assert.notEqual(edited.note, note);
});

test('reads an issue with its title, unless the text has a heading of its own', async () => {
  assert.equal((await read(issues)).brief, '# Totals\n\nReturn `null`.\n');
  const issue = {title: 'Totals', user: person('writer')};
  assert.equal((await read(issues, {'/issues/7': {...issue, body: '# No brief\r\n\r\nStopped.'}})).brief, '# No brief\n\nStopped.\n');
  assert.equal((await read(issues, {'/issues/7': {...issue, body: null}})).brief, '# Totals\n');
});

test('a comment on a PR can hold a brief, but its description says what was built', async () => {
  const link = 'https://github.com/o/r/pull/7';
  assert.equal((await read(`${link}#issuecomment-5`)).brief, '# Brief: ready\n');
  await assert.rejects(read(link), /description of a PR/);
  await assert.rejects(read(issues, {'/issues/7': {title: 'x', body: 'y', user: person('writer'), pull_request: {}}}), /description of a PR/);
});

test('takes only the text of people who may write to the repository', async () => {
  for (const user of [person('reader'), person('stranger'), {login: 'writer', type: 'Bot'}, null]) {
    await assert.rejects(read(issues, {'/issues/7': {title: 'x', body: 'y', user}}), /write access/);
    await assert.rejects(read(comment, {'/issues/comments/5': {body: 'y', user, issue_url: 'x/issues/7'}}), /write access/);
  }
});

test('a link to something else is an error, and never a review without a brief', async () => {
  for (const link of ['7', 'https://github.com/o/other/issues/7', 'https://evil.example/o/r/issues/7', `${issues}#top`, `${comment} x`, `${issues}/../8`, 'https://github.com/o/r/pull/7#discussion_r5']) {
    await assert.rejects(read(link), /link to an issue/, link);
  }
  await assert.rejects(read('https://github.com/o/r/issues/8'), /not found/);
  await assert.rejects(read('https://github.com/o/r/issues/8#issuecomment-5'), /not found/);
  await assert.rejects(read(comment, {'/issues/comments/5': {body: ' ', user: person('writer'), issue_url: 'x/issues/7'}}), /empty/);
});

test('the case of the repository does not matter', async () => {
  assert.equal((await read('https://github.com/O/R/issues/7#issuecomment-5')).brief, '# Brief: ready\n');
});
