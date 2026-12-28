// The merges confirmed whose end Lo doesn't know yet, kept in the database for a Lo started again.

import { expect, it } from 'vitest';

import type { Progress } from '../contract.ts';
import { PressedStore, type SentPlan } from './pressed.ts';
import { database } from './test/database.ts';
import { HEAD } from './test/facts.ts';

const PLAN: SentPlan = {
  key: '11111111-2222-3333-4444-555555555555',
  id: 'tab-1',
  owner: 'rozed-dev',
  repo: 'e2e',
  number: 138,
  login: 'rozed-bot',
  kind: 'merge',
  method: 'SQUASH',
  base: 'main',
  head: HEAD,
  title: '',
  message: '',
  named: null,
  together: null,
};

it('keeps one merge a pull request, the last confirmed, from its press on', () => {
  const store = new PressedStore(database());
  store.keep(PLAN);
  const none = {
    approved: undefined,
    unsent: false,
    uuid: undefined,
    refusal: undefined,
    together: undefined,
  };
  expect(store.list()).toEqual([{ ...none, plan: PLAN }]);
  const together: Progress = {
    kind: 'stack',
    layers: [{ number: 137, title: 'Below', state: 'merged' }],
    above: [],
    takenAt: null,
    landed: [137],
  };
  store.taken(PLAN.key, 'uuid-1');
  store.progress(PLAN.key, together);
  expect(store.list()).toEqual([{ ...none, plan: PLAN, uuid: 'uuid-1', together }]);

  const next: SentPlan = {
    ...PLAN,
    key: '66666666-2222-3333-4444-555555555555',
    owner: 'Rozed-Dev',
    login: 'mira-chen',
    kind: 'autoMergeOff',
  };
  store.keep(next);
  // What's heard late of the one before changes nothing of it.
  store.unsent(PLAN.key);
  store.drop(PLAN.key);
  expect(store.list()).toEqual([{ ...none, plan: next }]);
  store.unsent(next.key);
  expect(store.list()).toEqual([{ ...none, plan: next, unsent: true }]);
});

it('keeps when one was pressed whose approval was taken, before the rest goes and after', () => {
  const store = new PressedStore(database());
  // Nothing's kept of one forgotten meanwhile, as with its account.
  store.approved(PLAN, 1_000);
  expect(store.list()).toEqual([]);
  store.keep(PLAN);
  store.unsent(PLAN.key);
  store.approved(PLAN, 1_000);
  expect(store.list()).toMatchObject([{ plan: PLAN, approved: 1_000, unsent: true }]);
  store.keep(PLAN, 2_000);
  expect(store.list()).toMatchObject([{ plan: PLAN, approved: 2_000, unsent: false }]);
});

it('keeps why one didn’t go', () => {
  const store = new PressedStore(database());
  store.keep(PLAN);
  const refusal = {
    kind: 'canMergeNow',
    text: '#138 can merge now.',
    rules: [],
    until: null,
    newer: null,
  };
  store.refused(PLAN.key, refusal);
  expect(store.list()).toMatchObject([{ refusal }]);
});

it('leaves one it can’t read for the Lo that kept it', () => {
  const opened = database();
  const store = new PressedStore(opened);
  store.keep(PLAN);
  for (const plan of ['{', JSON.stringify({ ...PLAN, kind: 'later' })]) {
    opened.prepare('UPDATE merge_pressed SET plan = ?').run(plan);
    expect(store.list()).toEqual([]);
    expect(opened.prepare('SELECT count(*) AS rows FROM merge_pressed').get()).toEqual({ rows: 1 });
  }
});
