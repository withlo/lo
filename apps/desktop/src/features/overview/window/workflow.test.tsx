// @vitest-environment jsdom
// The note over a merged pull request's terms that didn't join the glossary, where the repo's
// overview workflow is why: only for an account that can push, with the command that writes the
// workflow. `says.test.ts` has its words.

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import type { RepoWorkflow } from '../contract.ts';
import { definitionsOf } from './definitions.ts';
import { useOverviewTerms } from './Glossary.tsx';
import { workflowWords } from './says.ts';
import { CHECKER_VERSION, INSTALL_REPO_COMMAND } from './skill.ts';
import { storeStates, type RepoTerms } from './terms.ts';

const REPO = { owner: 'rozed-dev', name: 'e2e' };

vi.mock(import('../../tab/window/shared.ts'), async (original) => ({
  ...(await original()),
  usePull: () => undefined,
}));

/** What main says of the repo's workflow. */
let workflow: RepoWorkflow = { kind: 'none' };
const bridge = installBridge({ 'overview.workflow': () => workflow });

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});
beforeEach(() => {
  bridge.calls.length = 0;
});

/** The repo's definitions, with no terms in them, as read at `checkedAt`. */
function readAt(checkedAt: number): RepoTerms {
  return {
    kind: 'read',
    repository: REPO,
    terms: { format: 1, terms: new Map(), names: new Map(), waiting: new Map() },
    saved: false,
    checkedAt,
    problem: null,
    readable: true,
    merged: 80,
  };
}

/** The Glossary section's note where `late` terms of #80 didn't join, as read at `checkedAt`. */
function Note({ late, checkedAt }: { late: number; checkedAt: number }) {
  const subject = { kind: 'pull', number: 80, state: 'merged' } as const;
  const none = definitionsOf([], [], readAt(checkedAt), subject);
  return <>{useOverviewTerms('t1', 'rozed-dev/e2e', { ...none, late })?.note}</>;
}

/**
 * That note, for an account that can `push` or can't, and a way to draw it as the definitions are
 * read at `checkedAt`, once main has answered.
 */
async function noted(late: number, push: boolean) {
  storeStates.set('t1', {
    id: 't1',
    repository: REPO,
    found: { kind: 'none' },
    saved: false,
    checkedAt: 1,
    problem: null,
    readable: true,
    push,
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  onTestFinished(() => act(() => root.unmount()));
  const draw = (checkedAt: number) =>
    act(async () => {
      root.render(<Note late={late} checkedAt={checkedAt} />);
      await new Promise((done) => setTimeout(done, 0));
    });
  await draw(1);
  return { host, draw };
}

it('says what’s wrong with the workflow, with the command to copy, until it’s put right', async () => {
  workflow = { kind: 'installed', version: '0.0.1' };
  const { host, draw } = await noted(2, true);
  expect(bridge.calls).toEqual([['overview.workflow', { id: 't1' }]]);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    workflowWords(workflow, CHECKER_VERSION)!.title,
  );
  expect(host.querySelector('code')?.textContent).toBe(INSTALL_REPO_COMMAND);
  expect(INSTALL_REPO_COMMAND).toBe(`npx @withlo/overview@${CHECKER_VERSION} install --repo`);
  workflow = { kind: 'installed', version: CHECKER_VERSION };
  await draw(2);
  expect(bridge.calls).toHaveLength(2);
  expect(host.textContent).toBe('');
});

it('asks nothing for who can’t push, or with every term joined', async () => {
  workflow = { kind: 'none' };
  expect((await noted(2, false)).host.textContent).toBe('');
  expect((await noted(0, true)).host.textContent).toBe('');
  expect(bridge.calls).toEqual([]);
});
