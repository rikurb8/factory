import assert from 'node:assert/strict';
import {test} from 'node:test';
import {pageOf, siteLink} from './links.ts';

test('guides and module READMEs are pages, and nothing else is', () => {
  assert.equal(pageOf('docs/climb.md'), 'climb');
  assert.equal(pageOf('modules/gate/README.md'), 'modules/gate');
  assert.equal(pageOf('AGENTS.md'), undefined);
  assert.equal(pageOf('evals/cases/slug/task.md'), undefined);
});

test('links between files become links between pages', () => {
  assert.equal(siteLink('modules/review/README.md', '../gate/README.md#risk'), '/modules/gate#risk');
  assert.equal(siteLink('docs/climb.md', '../modules/judge/README.md'), '/modules/judge');
  assert.equal(siteLink('docs/plan.md', 'climb.md'), '/climb');
  assert.equal(siteLink('docs/plan.md', 'index.md'), '/');
  assert.equal(siteLink('docs/plan.md', '../README.md#try-it'), '/#try-it');
});

test('a file that is no page is shown on GitHub', () => {
  assert.equal(siteLink('docs/development.md', '../evals/run.ts'), 'https://github.com/rikurb8/factory/blob/main/evals/run.ts');
});

test('other links stay as they are', () => {
  for (const link of ['https://dagger.io', 'mailto:a@example.com', '#limits']) assert.equal(siteLink('docs/plan.md', link), link);
});

test('a link out of the repository is an error', () => {
  assert.throws(() => siteLink('docs/plan.md', '../../other.md'), /outside the repository/);
});
