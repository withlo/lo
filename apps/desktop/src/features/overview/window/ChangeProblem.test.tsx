// @vitest-environment jsdom
// What failed of a change to a term, in its row in a pull request's overview: its Try again is
// dimmed as the term's other commands that write are, by the tab's own chip or the definitions'
// last read.

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, onTestFinished, vi } from 'vitest';

import type { Connection } from '../../tab/contract.ts';
import type { Problem } from '../contract.ts';
import { ChangeProblem } from './Glossary.tsx';
import { OFFLINE } from './says.ts';
import { terms } from './terms.ts';

const REPO = { owner: 'rozed-dev', name: 'e2e' };

const said = vi.hoisted((): { connection: Connection } => ({ connection: { kind: 'live' } }));
vi.mock(import('../../tab/window/shared.ts'), async (original) => ({
  ...(await original()),
  usePull: () => ({
    id: 't1',
    loading: false,
    acting: { kind: 'account', login: 'ravi-k' },
    header: null,
    connection: said.connection,
    problem: null,
    shown: null,
    newer: null,
  }),
}));

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

/** Why Try again is dimmed, if it is, with the tab and its definitions as a test says. */
function refused(): string | null {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  act(() =>
    root.render(
      <ChangeProblem
        tab="t1"
        failure={{
          title: 'Couldn’t dismiss the suggestion',
          reason: undefined,
          details: undefined,
          action: { label: 'Try again', run: () => {} },
          applies: () => true,
        }}
        stored={undefined}
        now={0}
        drop={() => {}}
      />,
    ),
  );
  return host.querySelector('button')?.getAttribute('aria-description') ?? null;
}

it('dims its Try again while the tab’s chip says it’s offline, or the definitions’ last read did', () => {
  const problem: Problem = {
    kind: 'offline',
    cause: { kind: 'offline' },
    message: 'getaddrinfo ENOTFOUND',
    retryAt: 5,
  };
  terms.set('t1', { kind: 'none', repository: REPO, problem: null });
  expect(refused()).toBeNull();
  said.connection = { kind: 'offline', retryAt: 5, cause: { kind: 'offline' }, error: '' };
  expect(refused()).toBe(OFFLINE);
  said.connection = { kind: 'live' };
  terms.set('t1', { kind: 'none', repository: REPO, problem });
  expect(refused()).toBe(OFFLINE);
});
