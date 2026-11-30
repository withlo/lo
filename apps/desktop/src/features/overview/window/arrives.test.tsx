// @vitest-environment jsdom
// Terms that come by themselves while an overview is on screen, as those that didn't join the
// definitions do: the term or the row that's focused, clicked or followed stays the one it was.

import { definitionBlocks } from '@lo/artifact';
import { commandsOf, listen } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, onTestFinished, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import { Slots } from '../../../window/slots.tsx';
import { installBridge } from '../../../window/test/bridge.ts';
import type { PullView } from '../../tab/contract.ts';
import tabKeys from '../../tab/keys.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import termKeys from '../../terms/keys.ts';
import { checkOverview, parseOverview } from '../background/index.ts';
import type { OverviewCommit, OverviewState } from '../contract.ts';
import type { StoredTerm, WaitingTerm } from '../jobs.ts';
import keys from '../keys.ts';
import { Checking } from './checking.ts';
import { OverviewView } from './Overview.tsx';
import { checked, publish, states } from './store.ts';
import { terms, type RepoTerms } from './terms.ts';

const TAB: PullTab = { id: 't1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 7 };
const REPO = { owner: 'rozed-dev', name: 'e2e' };
const AT = '2026-11-21T10:00:00Z';

const view: PullView = {
  id: 't1',
  loading: false,
  acting: { kind: 'account', login: 'ravi-k' },
  header: {
    title: 'Leases',
    state: 'merged',
    author: 'ravi-k',
    head: { branch: 'leases', fork: null },
    base: { branch: 'main' },
  },
  connection: { kind: 'live' },
  problem: null,
  shown: null,
  newer: null,
};

vi.mock(import('../../tab/window/shared.ts'), async (original) => ({
  ...(await original()),
  activeTab: () => TAB,
  openedOn: () => 'overview.view',
  usePull: () => view,
  pullOf: () => view,
  showInstead: () => true,
}));
installBridge({
  'overview.currentSkill': () => ({ agents: [] }),
  'overview.retry': () => undefined,
});

const bucket: StoredTerm = {
  key: 'bucket',
  term: 'bucket',
  definition: 'Tokens held.',
  blocks: definitionBlocks('Tokens held.') ?? [],
  aliases: [],
  written: 'human',
  by: { login: 'elle-kzn' },
  from: 'lo',
  at: AT,
  changes: [],
  suggestions: [],
};
const lease: WaitingTerm = {
  key: 'lease',
  term: 'lease',
  definition: 'How long.',
  blocks: definitionBlocks('How long.') ?? [],
  aliases: [],
  written: 'human',
  by: { login: 'elle-kzn' },
  at: AT,
};

/** The definitions, read since `merged` merged, with `late` those that still wait for #7. */
function readSince(merged: number | undefined, ...late: WaitingTerm[]): RepoTerms {
  return {
    kind: 'read',
    repository: REPO,
    terms: {
      format: 1,
      terms: new Map([['bucket', bucket]]),
      names: new Map([['bucket', 'bucket']]),
      waiting: new Map([[7, late]]),
    },
    saved: false,
    checkedAt: 1,
    problem: null,
    readable: true,
    merged,
  };
}

/** As {@link readSince} #7 merged, so `late` didn't join. */
const read = (...late: WaitingTerm[]) => readSince(7, ...late);

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  listen(
    window,
    createRegistry([...commandsOf(tabKeys), ...commandsOf(keys), ...commandsOf(termKeys)], 'mac'),
  );
});

async function until(done: () => boolean): Promise<void> {
  await vi.waitFor(async () => {
    await act(async () => {
      await Promise.resolve();
    });
    expect(done()).toBe(true);
  });
}

/** The overview on screen, with `glossary`, the items of its Glossary section. */
async function overviewWith(...glossary: string[]): Promise<HTMLElement> {
  const text = new TextEncoder().encode(
    [
      `---\nformat: 1\npr: 7\ncommit: ${'a'.repeat(40)}\n---\n`,
      '## tl;dr\n\nIt moves.\n',
      '## How it works\n\nA lease is taken on a bucket each time.\n',
      `## Glossary\n\n${glossary.join('\n')}\n`,
    ].join('\n'),
  );
  const commit: OverviewCommit = {
    id: 'c'.repeat(40),
    source: 'base',
    repository: REPO,
    byline: { login: 'ravi-k', name: 'Ravi', at: Date.parse(AT) },
    entries: [{ path: 'artifact.md', kind: 'file', size: text.length, id: 'b'.repeat(40) }],
    truncated: false,
    read: true,
  };
  const state: OverviewState = {
    id: 't1',
    ref: 'refs/lo/pr/7',
    watching: true,
    found: 'commit',
    overview: commit,
    newer: null,
    saved: false,
    problem: null,
    code: 'waiting',
  };
  const checking = new Checking('t1', {
    files: async ({ paths }) =>
      paths.map(() => ({ kind: 'file' as const, size: text.length, bytes: text })),
    code: async () => ({ kind: 'noGit' }),
    parse: async ({ artifact }) => structuredClone(parseOverview(artifact)),
    check: async (input) => structuredClone(await checkOverview(input)),
    publish: (value) => publish('t1', value),
    log: () => {},
  });
  act(() => {
    states.set('t1', state);
    terms.set('t1', read());
  });
  checking.take(state);
  await until(() => checked.get('t1')?.kind === 'checked');
  const host = document.createElement('div');
  host.className = 'lo-app';
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <Slots views={[]}>
        <OverviewView tab={TAB} shown />
      </Slots>,
    ),
  );
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  await until(
    () => host.querySelector('.is-drawing') === null && mentioned(host, 'bucket') !== undefined,
  );
  return host;
}

/** The term `name`, underlined in the text. */
function mentioned(host: HTMLElement, name: string): HTMLElement | undefined {
  return [...host.querySelectorAll<HTMLElement>('.lo-ov__article p .lo-term')].find(
    ({ textContent }) => textContent === name,
  );
}

/** The terms of the Glossary section's rows, in order. */
function rows(host: HTMLElement): HTMLElement[] {
  return [...host.querySelectorAll<HTMLElement>('[data-lo-term-row] .lo-term-row__term')];
}

const rowOf = (host: HTMLElement, name: string) =>
  rows(host).find(({ textContent }) => textContent === name);

/** The term of the row that's focused. */
const focusedRow = () =>
  document.activeElement?.closest('[data-lo-term-row]')?.querySelector('.lo-term-row__term')
    ?.textContent;

it('a click on a term goes to that term, and focus on one stays on it, as another comes before it', async () => {
  const host = await overviewWith('- **Bucket**: tokens.');
  const term = mentioned(host, 'bucket');
  act(() => term?.focus());
  act(() => terms.set('t1', read(lease)));
  expect(mentioned(host, 'lease')).toBeDefined();
  expect(mentioned(host, 'bucket')).toBe(term);
  expect(document.activeElement).toBe(term);
  act(() => term?.click());
  expect(focusedRow()).toBe('Bucket');
});

it('a longer term found where one was never takes its focus', async () => {
  const host = await overviewWith('- **Bucket**: tokens.');
  const term = mentioned(host, 'bucket');
  act(() => term?.focus());
  act(() => terms.set('t1', read({ ...lease, key: 'bucket each time', term: 'bucket each time' })));
  const longer = mentioned(host, 'bucket each time');
  expect(longer).toBeDefined();
  expect(longer).not.toBe(term);
  expect(document.activeElement).not.toBe(longer);
});

it('focus in a row stays there as that row turns late, and as another moves over it', async () => {
  const items = ['- **Alpha**: a.', '- **Bucket**: tokens.', '- **Lease**: held.'];
  for (const name of ['Alpha', 'Lease']) {
    const host = await overviewWith(...items);
    const term = rowOf(host, name);
    act(() => term?.focus());
    expect(rows(host).map(({ textContent }) => textContent)).toEqual(['Alpha', 'Bucket', 'Lease']);
    act(() => terms.set('t1', read(lease)));
    expect(rows(host).map(({ textContent }) => textContent)).toEqual(['Lease', 'Alpha', 'Bucket']);
    expect(rowOf(host, name)).toBe(term);
    expect(document.activeElement).toBe(term);
  }
});

it('a link in a definition stays as its term turns late without another definition of it', async () => {
  const linked = {
    ...lease,
    definition: 'Held on a [bucket](term:bucket).',
    blocks: definitionBlocks('Held on a [bucket](term:bucket).') ?? [],
  };
  const host = await overviewWith('- **Lease**: held.', '- **Bucket**: tokens.');
  act(() => terms.set('t1', readSince(undefined, linked)));
  const link = host.querySelector<HTMLElement>('.lo-term-row__blocks .lo-term');
  expect(link?.textContent).toBe('bucket');
  act(() => link?.focus());
  act(() => terms.set('t1', read(linked)));
  expect(host.querySelector('[data-lo-term-row]')?.textContent).toContain('Not joined yet');
  expect(link?.isConnected).toBe(true);
  expect(document.activeElement).toBe(link);
  act(() => link?.click());
  expect(focusedRow()).toBe('Bucket');
});
