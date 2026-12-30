// The site shows docs/ and the README of each module. Links to pages that don't exist fail the build.
import {existsSync} from 'node:fs';
import {join, relative} from 'node:path';
import {defineConfig} from 'vitepress';
import {repository, siteLink} from '../links.ts';

const root = join(import.meta.dirname, '../..');

export default defineConfig({
  title: 'Factory',
  description: 'Building blocks that take a change from an issue to a merge with coding agents.',
  base: '/factory/',
  cleanUrls: true,
  srcDir: '..',
  srcExclude: ['*.md', '.*/**', 'climb/**', 'evals/**', 'github/**', 'runs/**', 'site/**'],
  rewrites: {'docs/:page.md': ':page.md', 'modules/:name/README.md': 'modules/:name.md'},
  // The pages are outside this folder, and would look for vue next to themselves.
  vite: {resolve: {alias: [{find: /^vue(?=$|\/)/, replacement: join(root, 'site/node_modules/vue')}]}},
  markdown: {
    html: false,
    config(md) {
      md.core.ruler.push('repository-links', ({tokens, env}) => {
        const file = relative(root, env.realPath ?? env.path); // the search index gives only `path`
        for (const token of tokens.flatMap(({children}) => children ?? [])) {
          const href = token.type === 'link_open' ? token.attrGet('href') : null;
          if (!href) continue;
          const link = siteLink(file, href);
          const onGitHub = link.startsWith(`${repository}/blob/main/`) && link !== href;
          if (onGitHub && !existsSync(join(root, decodeURI(link.slice(`${repository}/blob/main/`.length).split('#')[0])))) {
            throw new Error(`${file} links to ${href}, which doesn't exist`);
          }
          token.attrSet('href', link);
        }
      });
    },
  },
  themeConfig: {
    sidebar: [
      {text: 'Start', items: [
        {text: 'What Factory is', link: '/'},
        {text: 'Your first change', link: '/first-change'},
        {text: 'How it fits together', link: '/how-it-works'},
        {text: 'Trust and access', link: '/trust'},
      ]},
      {text: 'Modules', items: [
        {text: 'Align', link: '/modules/align'},
        {text: 'Implement', link: '/modules/implement'},
        {text: 'Verify', link: '/modules/verify'},
        {text: 'Review', link: '/modules/review'},
        {text: 'Gate', link: '/modules/gate'},
        {text: 'Judge', link: '/modules/judge'},
      ]},
      {text: 'Put together', items: [
        {text: 'On pull requests', link: '/pull-requests'},
        {text: 'Climb', link: '/climb'},
      ]},
      {text: 'This project', items: [
        {text: 'Development', link: '/development'},
        {text: 'Plan', link: '/plan'},
        {text: 'Record and replay', link: '/record-and-replay'},
      ]},
    ],
    outline: [2, 3],
    search: {provider: 'local'},
    socialLinks: [{icon: 'github', link: repository}],
    editLink: {pattern: `${repository}/edit/main/:path`, text: 'Edit this page on GitHub'},
  },
});
