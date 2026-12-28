// The squash commit's text the reader typed, kept in the database until its pull request merges.

import { expect, it } from 'vitest';

import type { Database } from '../../../main/database.ts';
import { jobOf, stateOf } from '../window/test/states.ts';
import { database } from './test/database.ts';
import { TypedStore, type TypedFor } from './typed.ts';

const PULL: TypedFor = { login: 'rozed-bot', owner: 'rozed-dev', repo: 'e2e', number: 138 };

const VIEWS = new Map<string, TypedFor>([
  ['t1', PULL],
  // As GitHub does, names match ignoring case.
  ['t2', { ...PULL, owner: 'Rozed-Dev' }],
  ['mira', { ...PULL, login: 'mira-chen' }],
  ['other', { ...PULL, number: 139 }],
]);

function storeOf(kept: Database): TypedStore {
  return new TypedStore(kept, (id) => VIEWS.get(id));
}

const TEXT = { title: 'Rate limit by cost', message: 'Closes #12.' };

it('keeps what each account typed for a pull request, a Lo started again included', () => {
  const kept = database();
  const store = storeOf(kept);
  expect(store.get('t1')).toBeUndefined();
  store.set('t1', { title: 'Rate', message: '' });
  store.set('t1', TEXT);
  store.set('mira', { title: 'Mine', message: '' });
  // A tab that acts as nobody has nothing of its own to keep.
  store.set('nobody', TEXT);
  expect(store.get('nobody')).toBeUndefined();
  const again = storeOf(kept);
  expect(again.get('t2')).toEqual(TEXT);
  expect(again.get('other')).toBeUndefined();
  again.forget('mira-chen');
  expect(again.get('mira')).toBeUndefined();
  expect(again.get('t1')).toEqual(TEXT);
});

it('keeps it through a merge that didn’t go, and not once it’s merged, by Lo or anyone', () => {
  const store = storeOf(database());
  store.set('t1', TEXT);
  store.heardJob(jobOf({ kind: 'notSent', why: 'Offline.' }));
  store.heardJob(jobOf({ kind: 'pending', trouble: null }));
  store.heardStatus({ id: 't1', view: { kind: 'known', state: stateOf() } });
  expect(store.get('t1')).toEqual(TEXT);
  store.heardJob(jobOf({ kind: 'merged' }));
  expect(store.get('t1')).toBeUndefined();
  store.set('t1', TEXT);
  const state = stateOf({ verdict: 'merged' });
  store.heardStatus({ id: 't1', view: { kind: 'known', state } });
  expect(store.get('t1')).toBeUndefined();
});

it('keeps nothing once both are empty again', () => {
  const store = storeOf(database());
  store.set('t1', { title: '', message: 'Closes #12.' });
  expect(store.get('t1')).toEqual({ title: '', message: 'Closes #12.' });
  store.set('t1', { title: '', message: '' });
  expect(store.get('t1')).toBeUndefined();
});
