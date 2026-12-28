// Which overview workflow a repository has: the installer's, by the version of the checker it runs,
// told from the file the installer writes; and that it's read once for each repository.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { RepoRef } from '@lo/github';
import { expect, it } from 'vitest';

import type { Acting } from '../../tab/contract.ts';
import { FakeGithub } from './test/support.ts';
import { workflowIn, Workflows } from './workflow.ts';

const REPO = new RepoRef('rozed-dev', 'e2e');
const ACTING: Acting = { kind: 'account', login: 'rozed-bot' };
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

it('is read once for each repository, and again only where it couldn’t be', async () => {
  const github = new FakeGithub();
  const said: string[] = [];
  const workflows = new Workflows({
    github: (_acting, request) => request(github.client),
    log: (line) => said.push(line),
  });
  github.answer.set(PATH, () => Response.json({ message: 'Server Error' }, { status: 500 }));
  expect(await workflows.of(ACTING, REPO)).toEqual({ kind: 'unknown' });
  expect(said).toEqual([expect.stringMatching(/^reading rozed-dev\/e2e's overview workflow: /)]);
  github.answer.set(PATH, () => fileOf(written('0.1.17')));
  const asked = github.asked.length;
  const installed = { kind: 'installed', version: '0.1.17' };
  const both = [workflows.of(ACTING, REPO), workflows.of(ACTING, new RepoRef('Rozed-Dev', 'e2e'))];
  expect(await Promise.all(both)).toEqual([installed, installed]);
  expect(await workflows.of(ACTING, REPO)).toEqual(installed);
  expect(github.asked).toHaveLength(asked + 1);
});
