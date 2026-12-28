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
import { storeStates } from './terms.ts';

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

/** The Glossary section's note where `late` terms of #80 didn't join as it merged. */
function Note({ late }: { late: number }) {
  const none = definitionsOf(
    [],
    [],
    { kind: 'reading' },
    { kind: 'pull', number: 80, state: 'merged' },
  );
  return <>{useOverviewTerms('t1', 'rozed-dev/e2e', { ...none, late })?.note}</>;
}

/** That note once main has answered, for an account that can `push` or can't. */
async function noted(late: number, push: boolean): Promise<HTMLElement> {
  const host = document.createElement('div');
  const root = createRoot(host);
  onTestFinished(() => act(() => root.unmount()));
  await act(async () => {
    storeStates.set('t1', {
      id: 't1',
      repository: { owner: 'rozed-dev', name: 'e2e' },
      found: { kind: 'none' },
      saved: false,
      checkedAt: 1,
      problem: null,
      readable: true,
      push,
    });
    root.render(<Note late={late} />);
    await new Promise((done) => setTimeout(done, 0));
  });
  return host;
}

it('says what’s wrong with the workflow, with the command to copy', async () => {
  workflow = { kind: 'installed', version: '0.0.1' };
  const host = await noted(2, true);
  expect(bridge.calls).toEqual([['overview.workflow', { id: 't1' }]]);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    workflowWords(workflow, CHECKER_VERSION)!.title,
  );
  expect(host.querySelector('code')?.textContent).toBe(INSTALL_REPO_COMMAND);
  expect(INSTALL_REPO_COMMAND).toBe(`npx @withlo/overview@${CHECKER_VERSION} install --repo`);
});

it('says nothing of a workflow that isn’t why, to who can’t push, or with every term joined', async () => {
  workflow = { kind: 'installed', version: CHECKER_VERSION };
  expect((await noted(2, true)).textContent).toBe('');
  expect(bridge.calls).toHaveLength(1);
  workflow = { kind: 'none' };
  expect((await noted(2, false)).textContent).toBe('');
  expect((await noted(0, true)).textContent).toBe('');
  // Nor does it ask.
  expect(bridge.calls).toHaveLength(1);
});
