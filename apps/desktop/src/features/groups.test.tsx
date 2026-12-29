// @vitest-environment jsdom
// The threads panel's groups as the file tree comes: a restart draws the threads before Lo knows the
// pull request's files, and they stay where they're drawn first.

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, onTestFinished, test } from 'vitest';

import { createRegistry } from '../window/commands/registry.ts';
import { installBridge } from '../window/test/bridge.ts';
import type { ThreadRow } from './comments/contract.ts';
import { listed } from './comments/window/threads.ts';
import { ThreadsPanel } from './comments/window/ThreadsPanel.tsx';
import { showState } from './tree/window/store.ts';

const TAB = { id: 'view-1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 } as const;
const HEAD = 'a'.repeat(40);

/** An unresolved thread on line 4 of the file at `path`. */
function threadOn(path: string): ThreadRow {
  return {
    id: path,
    path,
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line: 4,
    startLine: null,
    originalLine: 4,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: HEAD,
    writtenOn: HEAD,
    comments: [],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: true,
  };
}

/** Main says view `TAB` changes the files at `paths`. */
function filesAre(paths: readonly string[]): void {
  showState({
    id: TAB.id,
    at: HEAD,
    listing: { kind: 'loading' },
    from: null,
    changes: paths.map((text) => ({
      path: { text },
      change: 'modified',
      previous: null,
      generated: null,
    })),
    changesFrom: 'local',
    partial: false,
    problem: null,
    omitted: 0,
    compared: null,
    start: null,
  });
}

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

test('the threads panel’s groups are in the file tree’s order from the first, and stay as the files come', () => {
  installBridge();
  createRegistry([], 'mac');
  const paths = ['b.ts', 'README.md', 'src/net/retry.ts', 'src/gone.ts', 'src/a.ts'];
  listed.set(TAB.id, {
    id: TAB.id,
    status: 'ready',
    threads: paths.map(threadOn),
    missing: 0,
    compared: null,
    problem: null,
  });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  const drawn = () =>
    [...host.querySelectorAll('[data-key]')].map((row) => row.getAttribute('data-key'));
  act(() => root.render(<ThreadsPanel tab={TAB} />));
  // One of them isn't changed by the pull request any more.
  const inTree = ['src/net/retry.ts', 'src/a.ts', 'src/gone.ts', 'README.md', 'b.ts'];
  expect(drawn()).toEqual(inTree);
  const files = ['b.ts', 'README.md', 'src/z.ts', 'src/net/retry.ts', 'src/a.ts'];
  act(() => filesAre(files));
  expect(drawn()).toEqual(inTree);
  // As two revisions are compared, one of which changed it.
  act(() => filesAre([...files, 'src/gone.ts']));
  expect(drawn()).toEqual(inTree);
});
