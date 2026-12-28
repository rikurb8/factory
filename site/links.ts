// Where the Markdown files of this repository are on the site. The files link to each other as GitHub needs it, and
// `siteLink` turns those links into what the site needs, so one text works in both places.
import {posix} from 'node:path';

export const repository = 'https://github.com/rikurb8/factory';

/** The page of a file, without the ending, or `undefined` if the site doesn't show the file. */
export function pageOf(file: string): string | undefined {
  if (file === 'README.md') return 'index'; // on GitHub it does what the start page does on the site
  return /^docs\/([\w-]+)\.md$/.exec(file)?.[1] ?? /^(modules\/[\w-]+)\/README\.md$/.exec(file)?.[1];
}

/** A link in `file`, as the site needs it. A file that is no page is shown on GitHub. */
export function siteLink(file: string, link: string): string {
  if (/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(link)) return link;
  const [path, hash] = link.split('#');
  const target = posix.join(posix.dirname(file), decodeURI(path));
  if (target.startsWith('..')) throw new Error(`${file} links to ${link}, which is outside the repository`);
  const page = pageOf(target);
  const place = page === undefined ? `${repository}/blob/main/${encodeURI(target)}` : page === 'index' ? '/' : `/${page}`;
  return hash === undefined ? place : `${place}#${hash}`;
}
