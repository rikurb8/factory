// For tests: a new folder for runs, and a `dagger` that only pretends.
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export const temporary = () => mkdtempSync(join(tmpdir(), 'factory-test-'));

/** `answer` is the body of a CommonJS script. It has `module`, `flags`, `out` and `fs`, and works in the folder of Factory. */
export function fakeDagger(answer: string) {
  const bin = temporary();
  writeFileSync(join(bin, 'dagger'), `#!${process.execPath}
    const fs = require('node:fs');
    const [, , , path, , ...rest] = process.argv.slice(2);
    const end = rest.indexOf('-o');
    const out = rest[end + 1];
    const flags = Object.fromEntries(rest.slice(0, end).flatMap((flag, i, all) => (i % 2 ? [] : [[flag.slice(2), all[i + 1]]])));
    (function (module) {${answer}})(path.split('/').at(-1));
  `, {mode: 0o755});
  process.env.PATH = `${bin}:${process.env.PATH}`;
  process.env.FACTORY_RUNS = join(temporary(), 'runs');
  return process.env.FACTORY_RUNS;
}
