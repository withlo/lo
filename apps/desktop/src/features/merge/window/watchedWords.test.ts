// What the auto-merge watch says of a push after your approval, in one line, and its one button.

import { expect, it } from 'vitest';

import { explain } from '../../../window/explain.ts';
import type { RevisionRow } from '../../revisions/contract.ts';
import type { Watched } from '../contract.ts';
import { watchedWords } from './watchedWords.ts';

const HEAD = 'a'.repeat(40);
const NEWER = 'b'.repeat(40);

/** r2 is `HEAD`, r3 `NEWER`. */
const label = (head: string) => ({ [HEAD]: 'r2', [NEWER]: 'r3' })[head];

it('names who pushed which revision after the approval it watched, in one line and one button', () => {
  const revisions: RevisionRow[] = [
    {
      head: NEWER,
      number: 3,
      pushedAt: { kind: 'exact', at: 1_800_000_000_000 },
      forced: false,
      pusher: 'mira-chen',
      rebased: false,
      available: true,
    },
  ];
  const watched: Watched = {
    key: '00000000-0000-4000-8000-000000000002',
    owner: 'rozed-dev',
    repo: 'e2e',
    number: 138,
    login: 'tess-okafor',
    kind: 'turnedOff',
    approved: HEAD,
    head: NEWER,
    why: null,
    cause: null,
  };
  expect(watchedWords(watched, undefined, revisions, label)).toEqual({
    tone: 'warn',
    title: 'mira-chen pushed r3 after your approval · Auto-merge is off',
    detail: undefined,
    action: 'show',
  });
  // GitHub's own reason isn't in the words.
  expect(
    watchedWords(
      { ...watched, kind: 'notTurnedOff', why: 'Not allowed.' },
      undefined,
      revisions,
      label,
    ),
  ).toEqual({
    tone: 'danger',
    title: 'Couldn’t turn off auto-merge',
    detail: 'mira-chen pushed r3 after your approval.',
    action: 'turnOff',
  });
  expect(watchedWords({ ...watched, kind: 'cantTell' }, undefined, undefined, label)).toEqual({
    tone: 'warn',
    title: 'Someone pushed r3 after your approval · Auto-merge is on',
    detail: undefined,
    action: 'turnOff',
  });
  const hidden = { kind: 'hidden', login: 'tess-okafor' } as const;
  expect(
    watchedWords(
      { ...watched, kind: 'cantWatch', head: HEAD, cause: hidden },
      undefined,
      undefined,
      label,
    ),
  ).toEqual({
    tone: 'warn',
    title: 'Can’t watch auto-merge',
    detail: explain(hidden),
    action: 'panel',
  });
  expect(
    watchedWords({ ...watched, kind: 'cantWatch' }, undefined, undefined, label).detail,
  ).toBeUndefined();
  // In the past, with nothing left to turn off, once it merged or closed.
  expect(
    (['turnedOff', 'notTurnedOff', 'cantTell'] as const).map((kind) => {
      const said = watchedWords({ ...watched, kind }, 'merged', revisions, label);
      return [said.title, said.detail, said.action];
    }),
  ).toEqual([
    ['mira-chen pushed r3 after your approval · Auto-merge was off', undefined, 'show'],
    [
      'Couldn’t turn off auto-merge before it merged',
      'mira-chen pushed r3 after your approval.',
      'show',
    ],
    ['mira-chen pushed r3 after your approval · Auto-merge was on', undefined, 'show'],
  ]);
  expect(watchedWords({ ...watched, kind: 'notTurnedOff' }, 'closed', revisions, label).title).toBe(
    'Couldn’t turn off auto-merge before it closed',
  );
  // A revision Lo has no label for is its commit's short ID.
  expect(
    watchedWords({ ...watched, head: 'c'.repeat(40) }, undefined, undefined, label).title,
  ).toBe('Someone pushed ccccccc after your approval · Auto-merge is off');
});
