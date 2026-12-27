// Measures Lo itself against its budgets, on the built app and a made GitHub that answers after a
// fixed delay: opening pull requests it knows and doesn't, moving around in them, ten tabs at once,
// starting, and waiting for something new.
//
//   pnpm nx run perf:app                                  everything, five times each
//   pnpm nx run perf:app -- --runs 2 --only opening.small  one part, twice
//   pnpm nx run perf:app -- --before <report.json>         beside an earlier run's numbers
//   pnpm nx run perf:app -- --latency github               with GitHub's own times, not 300 ms

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { serveGitHub } from '@lo/testing/github';
import { z } from 'zod';

import { type Readings, table } from './budgets.ts';
import { asGitHub, tripOf } from './latency.ts';
import { prepare, VIEWER } from './pulls.ts';
import { busy, opening, reading, type Run, tabs, waiting } from './scenarios.ts';

const parts: Record<string, (run: Run) => Promise<void>> = {
  'opening.small': (run) => opening(run, 'small'),
  'opening.large': (run) => opening(run, 'large'),
  'reading.small': (run) => reading(run, 'small'),
  'reading.large': (run) => reading(run, 'large'),
  tabs,
  busy,
  waiting,
};

const { values } = parseArgs({
  args: process.argv.slice(2).filter((each) => each !== '--'),
  options: {
    runs: { type: 'string', default: '5' },
    latency: { type: 'string', default: '300' },
    only: { type: 'string', multiple: true, default: [] },
    before: { type: 'string' },
    out: { type: 'string' },
  },
});

const Report = z.object({
  latency: z.number(),
  readings: z.record(z.string(), z.array(z.number())),
});

const latency = tripOf(values.latency);
if (!(latency >= 0))
  throw new Error(`${values.latency} isn't a number of milliseconds, or github.`);
const chosen = values.only.length > 0 ? values.only : Object.keys(parts);
const unknown = chosen.filter((each) => !(each in parts));
if (unknown.length > 0) {
  throw new Error(`The bench has no ${unknown.join(', ')}: only ${Object.keys(parts).join(', ')}.`);
}

const bench = await prepare();
const github = await serveGitHub(
  { viewer: VIEWER, ...bench },
  values.latency === 'github' ? asGitHub(bench.large.owner) : () => latency,
);
const readings: Readings = {};
const pictures: Record<string, string> = {};
const loads: string[] = [];
const run: Run = {
  bench,
  github,
  latency,
  runs: Number(values.runs),
  readings,
  pictures,
  log: (line) => console.log(line),
};

const out = resolve(
  values.out ??
    join(
      import.meta.dirname,
      'results',
      new Date().toISOString().replaceAll(':', '-').slice(0, 19),
    ),
);
mkdirSync(out, { recursive: true });
const before = values.before
  ? Report.parse(JSON.parse(readFileSync(values.before, 'utf8')))
  : undefined;
if (before && before.latency !== latency) {
  throw new Error(`${values.before} was read at ${before.latency} ms, not ${latency}.`);
}
const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();

/** Writes the report of what's been read so far, and gives its table. */
function write(): string {
  const read = table(latency, readings, before?.readings);
  const lines = [
    '# Lo, measured',
    '',
    `Commit ${commit}, with a GitHub that answers ${values.latency === 'github' ? 'as slowly as it does' : `in ${latency} ms`} and ${values.runs} runs of each part.`,
    `The machine's load as each part began: ${loads.join(', ')}.`,
    '',
    read,
  ];
  for (const [name, picture] of Object.entries(pictures)) {
    lines.push(`## ${name}`, '', '```', picture, '```', '');
  }
  writeFileSync(join(out, 'report.md'), lines.join('\n'));
  const json = JSON.stringify({ commit, latency, loads, readings }, null, 2);
  writeFileSync(join(out, 'report.json'), `${json}\n`);
  return read;
}

try {
  for (const name of chosen) {
    const load = loadavg()[0]!.toFixed(1);
    loads.push(`${name} ${load}`);
    console.log(`${name}, with the machine's load at ${load}`);
    await parts[name]!(run);
    write();
  }
} finally {
  await github.close();
}
console.log(`\n${write()}\nReport: ${join(out, 'report.md')}`);
