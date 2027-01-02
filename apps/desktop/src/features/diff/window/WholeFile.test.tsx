// @vitest-environment jsdom
// What the bar over a file shown whole says the file is to the pull request: nothing of one that
// isn't there, as after a push that renames it.

import { holdRegistry } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, onTestFinished, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import { fileKey } from '../../tree/contract.ts';
import type { DiffState, FileVersions, Version } from '../contract.ts';
import type { Snapshot } from './loader.ts';
import type * as Tabs from './tabs.ts';
import { type Content, opened, reads } from './whole.ts';
import { WholeFile } from './WholeFile.tsx';

const HEAD = 'a'.repeat(40);
const PATH = { text: 'src/pool.ts' };
const TAB: PullTab = { id: 't1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 };

/** The files the diff on screen has. */
const diff = vi.hoisted(() => ({ files: [] as FileVersions[] }));

vi.mock('./tabs.ts', async (original) => {
  const state: DiffState = {
    id: 't1',
    at: 'a'.repeat(40),
    comparison: null,
    compareFrom: null,
    since: null,
    waiting: null,
    from: 'local',
    start: null,
    get files() {
      return diff.files;
    },
    partial: false,
    uncompared: false,
    problem: null,
  };
  const snapshot: Snapshot = {
    state,
    ready: undefined,
    held: undefined,
    progress: { done: 0, of: 0 },
    whitespace: true,
  };
  return {
    ...(await original<typeof Tabs>()),
    loaderOf: () => ({
      snapshot: () => snapshot,
      files: () => diff.files,
      subscribe: () => () => undefined,
    }),
  };
});

vi.mock('./page.ts', () => ({ usePage: () => undefined }));

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  holdRegistry(createRegistry([], 'mac'));
});

const CHANGED: FileVersions = {
  path: PATH,
  previous: null,
  change: 'modified',
  additions: 1,
  deletions: 1,
  old: null,
  new: null,
  start: 'shown',
  generated: null,
  large: null,
  submodule: null,
  reach: 0,
  conflicted: false,
  since: null,
};

/** What the bar over `src/pool.ts` says between its commit and its buttons, `content` read of it. */
function tagOver(content: Content, files: FileVersions[], version: Version = 'new') {
  diff.files = files;
  const key = fileKey(PATH);
  const ask = { at: undefined, focus: false, count: 0 };
  opened.set(TAB.id, { id: '1', key, path: PATH, version, marked: undefined, ask });
  reads.set(TAB.id, { key, version, at: HEAD, from: null, large: false, content });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  act(() => root.render(<WholeFile tab={TAB} shown />));
  return ['Before changes', 'Unchanged', 'Changed'].find((tag) => host.textContent.includes(tag));
}

it('says nothing of a file that isn’t there', () => {
  const missing = { kind: 'refused', why: 'missing' } as const;
  expect(tagOver(missing, [])).toBeUndefined();
  expect(tagOver(missing, [CHANGED])).toBeUndefined();
  expect(tagOver({ kind: 'refused', why: 'notInBase' }, [CHANGED], 'old')).toBeUndefined();
});

it('says whether the pull request changes one that is, or that it’s from before', () => {
  const text = { kind: 'text', lines: ['export {}'], tokens: undefined } as const;
  expect(tagOver(text, [])).toBe('Unchanged');
  expect(tagOver(text, [CHANGED])).toBe('Changed');
  expect(tagOver(text, [CHANGED], 'old')).toBe('Before changes');
  // Not shown for another reason, it's there.
  expect(tagOver({ kind: 'refused', why: 'submodule' }, [CHANGED])).toBe('Changed');
});
