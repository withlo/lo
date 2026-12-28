// Which overview workflow a repository has: the installer's, by the version of the checker it runs,
// told from the file the installer writes; and that it's read each time, once for tabs that ask at
// once.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { RepoRef } from '@lo/github';
import { expect, it } from 'vitest';

import { FakeGithub } from './test/support.ts';
import { workflowIn, workflowOf } from './workflow.ts';

const REPO = new RepoRef('rozed-dev', 'e2e');
const PATH = 'rozed-dev/e2e/contents/.github/workflows/lo-overview.yml';

const installer = createRequire(import.meta.url).resolve('@withlo/overview/install');
/** The installer's file as it's written, which runs the checker's `version`. */
const written = (version: string) =>
  readFileSync(join(dirname(installer), '../workflow/lo-overview.yml'), 'utf8').replaceAll(
    '{version}',
    version,
  );

/** What GitHub answers for a file of `text`. */
function fileOf(text: string): Response {
  const content = Buffer.from(text).toString('base64');
  return Response.json({ type: 'file', encoding: 'base64', size: text.length, content });
}

it('is the installer’s, by the version it runs, or none', () => {
  expect(workflowIn({ kind: 'file', text: written('0.1.17') })).toEqual({
    kind: 'installed',
    version: '0.1.17',
  });
  expect(workflowIn({ kind: 'none' })).toEqual({ kind: 'none' });
});

it('isn’t known where a team wrote it, or it runs no one version', () => {
  const unknown = { kind: 'unknown' };
  expect(workflowIn({ kind: 'other' })).toEqual(unknown);
  for (const text of [
    `name: ours\n${written('0.1.17')}`,
    written('latest'),
    written('0.2.0-rc.1'),
    `${written('0.1.17')}\n# npx @withlo/overview@0.1.18 fold\n`,
    written('0.1.17').replaceAll('@0.1.17', ''),
  ]) {
    expect(workflowIn({ kind: 'file', text })).toEqual(unknown);
  }
});

it('is read each time it’s asked for, once for those that ask at once, and fails where it can’t be', async () => {
  const github = new FakeGithub();
  const ask = (repository = REPO) => workflowOf(repository, (request) => request(github.client));
  github.answer.set(PATH, () => fileOf(written('0.1.17')));
  const old = { kind: 'installed', version: '0.1.17' };
  expect(await Promise.all([ask(), ask(new RepoRef('Rozed-Dev', 'e2e'))])).toEqual([old, old]);
  expect(github.asked).toHaveLength(1);
  github.answer.set(PATH, () => Response.json({ message: 'Server Error' }, { status: 500 }));
  await expect(ask()).rejects.toThrow('Server Error');
  // Put right since.
  github.answer.set(PATH, () => fileOf(written('0.1.20')));
  expect(await ask()).toEqual({ kind: 'installed', version: '0.1.20' });
});
