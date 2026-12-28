// @vitest-environment jsdom
// What a tab comes back with after a restart, as main keeps it: the revisions its timeline's pushes
// were split by, so its rows are as tall from the first as they stay; and the file its tree marks,
// though it opens on a view that shows none.

import { expect, test } from 'vitest';

import type { ViewPlace } from './tab/contract.ts';
import { keepPlaces, savePlaces, takePlaces } from './tab/window/places.ts';
import type { PullTab } from './tab/window/shared.ts';
import type { TimelineView } from './timeline/contract.ts';
import { rowsIn, takeRevisions } from './timeline/window/store.ts';
import { followFile } from './tree/window/shared.ts';
import { onScreen } from './tree/window/store.ts';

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

test('the first rows of a timeline are split as they were, and the tree marks the file it did', () => {
  const kept: ViewPlace = {};
  keepPlaces((_, part, place) => {
    if (place !== null) kept[part] = place;
  });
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
