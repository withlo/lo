// @vitest-environment jsdom
// What a tab comes back with after a restart, as main keeps it: the revisions its timeline's pushes
// were split by, so its rows are as tall from the first as they stay; the file its tree marks,
// though it opens on a view that shows none, with the folders closed and opened by hand; and which
// threads its panel lists.

import { expect, onTestFinished, test } from 'vitest';

import type { Result } from '../ipc/contract.ts';
import { filters, setFilter } from './comments/window/panel.ts';
import type { ViewPlace } from './tab/contract.ts';
import { keepPlaces, savePlaces, takePlaces } from './tab/window/places.ts';
import type { PullTab } from './tab/window/shared.ts';
import { tabsStore } from './tab/window/store.ts';
import type { TimelineView } from './timeline/contract.ts';
import { rowsIn, takeRevisions } from './timeline/window/store.ts';
import type { TreeState } from './tree/contract.ts';
import { model } from './tree/window/model.ts';
import { followFile } from './tree/window/shared.ts';
import {
  choices,
  folders as treeFolders,
  onScreen,
  place,
  setOpen,
  shown,
  showState,
  states,
} from './tree/window/store.ts';

const AT = '2026-11-06T12:00:00Z';
const COMMITS = ['a', 'b', 'c'].map((letter) => letter.repeat(40));

function tab(id: string): PullTab {
  return { kind: 'pull', id, owner: 'rozed-dev', repo: 'e2e', number: 94 };
}

/** View `id`'s timeline: three commits. */
function timeline(id: string): TimelineView {
  return {
    id,
    status: 'ready',
    timeline: {
      description: { author: { login: 'mona', type: 'User' }, body: '', createdAt: AT },
      items: COMMITS.map((oid) => ({
        cursor: oid,
        item: { kind: 'commit', commit: { oid, headline: 'Change', committedAt: AT } },
      })),
      leftOut: 0,
      count: COMMITS.length,
      shownUpdatedAt: AT,
      readInFullAt: AT,
    },
    cause: null,
    details: null,
    retryAt: null,
    stalled: false,
  };
}

/** Main's side of what's kept, and what it has of the view that asked last. */
function keptPlaces(): ViewPlace {
  const kept: ViewPlace = {};
  keepPlaces((_, part, at) => {
    if (at === null) delete kept[part];
    else kept[part] = at;
  });
  return kept;
}

test('the first rows of a timeline are split as they were, and the tree marks the file it did', () => {
  const kept = keptPlaces();
  takePlaces([tab('v1')], {});
  const revisions = COMMITS.map((head, at) => ({
    head,
    number: at + 1,
    pushedAt: { kind: 'unknown' as const },
    forced: false,
    pusher: 'mona',
    subject: 'Change',
    rebased: false,
    available: true,
  }));
  takeRevisions({ id: 'v1', settled: true, revisions });
  followFile('v1', 'src/a.ts');
  savePlaces();
  // As a window that has nothing of the view yet has it from main.
  takePlaces([tab('v2')], { v2: kept });
  expect(rowsIn(timeline('v3')).map(({ kind }) => kind)).toEqual(['description', 'push']);
  expect(rowsIn(timeline('v2')).map(({ kind }) => kind)).toEqual([
    'description',
    'push',
    'push',
    'push',
  ]);
  expect(onScreen.get('v2')).toBe('src/a.ts');
});

/** View `id`'s tree, whole, with a change to each of `changed`. */
function tree(id: string, files: readonly string[], changed: readonly string[]): TreeState {
  return {
    id,
    at: 'a'.repeat(40),
    listing: { kind: 'whole', entries: files.map((text) => ({ path: { text }, kind: 'file' })) },
    from: 'local',
    changes: changed.map((text) => ({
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
  };
}

test('a tree keeps the folders that aren’t as they’d start, its filter and where it’s scrolled', () => {
  const kept = keptPlaces();
  takePlaces([tab('v4')], {});
  const files = ['docs/a.md', 'gen/api/a.ts', 'src/a.ts', 'src/b/a.ts'];
  const state = tree('v4', files, ['gen/api/a.ts', 'src/a.ts']);
  showState(state);
  shown.set('v4', model(state, new Map(), new Map(), choices.get('v4')));
  onTestFinished(() => void shown.delete('v4'));
  setOpen('v4', 'gen/api', false);
  setOpen('v4', 'docs', true);
  setOpen('v4', 'gone', true);
  // As they'd start: open with a change, closed without one, though each was turned by hand.
  setOpen('v4', 'src', true);
  setOpen('v4', 'src/b', false);
  choices.update('v4', (now) => ({ ...now, changedOnly: true }));
  place.set('v4', { row: 'src', past: 7, reveals: 3 });
  savePlaces();
  takePlaces([tab('v4'), tab('v5')], { v5: { ...kept } });
  expect(choices.get('v5')).toEqual({
    changedOnly: true,
    opened: new Set(['docs']),
    closed: new Set(['gen/api']),
  });
  expect(place.get('v5')).toEqual({ row: 'src', past: 7 });
  // Nothing by hand, nothing kept.
  choices.set('v4', { changedOnly: false, opened: new Set(['src']), closed: new Set(['docs']) });
  place.set('v4', undefined);
  savePlaces();
  expect(kept.folders).toBeUndefined();
  expect(kept.treeRow).toBeUndefined();
});

test('while what changed isn’t known, as offline, a tree keeps every folder closed by hand, and its top as a place', () => {
  const kept = keptPlaces();
  takePlaces([tab('v8')], {});
  showState({ ...tree('v8', ['docs/a.md', 'src/a.ts'], []), changes: null, changesFrom: null });
  setOpen('v8', 'src', false);
  choices.update('v8', (now) => ({ ...now, changedOnly: true }));
  place.set('v8', { row: undefined, past: 0, reveals: undefined });
  savePlaces();
  takePlaces([tab('v9')], { v9: kept });
  expect(choices.get('v9')).toMatchObject({ changedOnly: true, closed: new Set(['src']) });
  expect(place.get('v9')).toEqual({ past: 0 });
});

test('the threads panel’s filter is each view’s own, and kept but for the first', () => {
  const kept = keptPlaces();
  takePlaces([tab('v11'), tab('v12')], {});
  setFilter('v11', 'yours');
  expect(filters.get('v12').filter).toBe('unresolved');
  savePlaces();
  takePlaces([tab('v11'), tab('v13')], { v13: { ...kept } });
  expect(filters.get('v13').filter).toBe('yours');
  setFilter('v11', 'unresolved');
  savePlaces();
  expect(kept.threads).toBeUndefined();
});

test('a tab closed while the folders of its tree are on their way keeps nothing of it', async () => {
  const { promise: sent, resolve: send } = Promise.withResolvers<Result<unknown>>();
  Reflect.set(window, 'lo', { invoke: () => sent, subscribe: () => () => undefined });
  onTestFinished(() => void Reflect.deleteProperty(window, 'lo'));
  tabsStore.setState({ tabs: [tab('v10')], active: 'v10' });
  showState({ ...tree('v10', [], ['src/a.ts']), listing: { kind: 'folders', root: [] } });
  tabsStore.setState({ tabs: [], active: undefined });
  send({ ok: true, value: [{ path: { text: 'src' }, entries: [] }] });
  // The answer is taken, or not, as soon as it's read.
  await new Promise((read) => {
    setTimeout(read);
  });
  expect(states.get('v10')).toBeUndefined();
  expect(treeFolders.get('v10').at).toBeNull();
});

test('a tree with more folders turned by hand than main takes keeps the outermost', () => {
  const kept = keptPlaces();
  takePlaces([tab('v6')], {});
  const files = Array.from({ length: 900 }, (_, at) => `folder-${at}/inside/of/it/a.ts`);
  showState(tree('v6', files, files));
  const folders = files.flatMap((_, at) => [`folder-${at}`, `folder-${at}/inside/of/it`]);
  for (const folder of folders) setOpen('v6', folder, false);
  savePlaces();
  takePlaces([tab('v7')], { v7: kept });
  const { closed } = choices.get('v7');
  expect(closed.size).toBeGreaterThan(300);
  expect([...closed].filter((key) => key.includes('/'))).toEqual([]);
});
