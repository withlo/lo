// The merges confirmed whose end Lo doesn't know yet, kept in the database for a Lo started again.

import { expect, it } from 'vitest';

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
  store.going(PLAN.key);
  store.taken(PLAN.key, 'uuid-1');
  expect(store.list()).toEqual([{ plan: PLAN, sent: true, uuid: 'uuid-1', refusal: undefined }]);

  const next: SentPlan = {
    ...PLAN,
    key: '66666666-2222-3333-4444-555555555555',
    owner: 'Rozed-Dev',
    login: 'mira-chen',
    kind: 'autoMergeOff',
  };
  store.keep(next);
  // What's heard late of the one before changes nothing of it.
  store.going(PLAN.key);
  store.drop(PLAN.key);
  expect(store.list()).toEqual([{ plan: next, sent: false, uuid: undefined, refusal: undefined }]);
});

it('keeps why one didn’t go, without what it offered in its place', () => {
  const store = new PressedStore(database());
  store.keep(PLAN);
  const refusal = {
    kind: 'canMergeNow',
    text: '#138 can merge now.',
    rules: [],
    until: null,
    newer: null,
  };
  store.refused(PLAN.key, { ...refusal, offer: { ...PLAN, kind: 'merge' } });
  expect(store.list()).toMatchObject([{ refusal }]);
  expect(store.list()[0]?.refusal).not.toHaveProperty('offer');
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
