// @vitest-environment jsdom
// What the window keeps of the auto-merge watch's word on each pull request, with main answered by a
// stand-in bridge: the last one, until the reader dismisses it, which main hears, or main says it's
// over.

import { beforeEach, expect, it } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import type { Watched } from '../contract.ts';
import { dismissWatched, heardWatched, watchedOver } from './shipping.ts';
import { pullKey, shipping } from './store.ts';

const HEAD = 'a'.repeat(40);
const KEY = '00000000-0000-4000-8000-000000000001';

const bridge = installBridge({ 'merge.dismissWatched': () => undefined });

/** What's kept, by its pull request. */
const kept = () => [...shipping.getState().watched.keys()];

function watched(number: number): Watched {
  return {
    key: KEY,
    owner: 'rozed-dev',
    repo: 'e2e',
    number,
    login: 'rozed-bot',
    kind: 'cantWatch',
    approved: HEAD,
    head: HEAD,
    why: null,
    cause: { kind: 'sso', org: 'rozed-dev' },
  };
}

beforeEach(() => {
  bridge.calls.length = 0;
  shipping.setState({ watched: new Map() });
});

it('forgets what the watch said once the reader dismisses it, and tells main, once', () => {
  heardWatched(watched(138));
  heardWatched(watched(139));
  dismissWatched(pullKey('rozed-dev', 'e2e', 138));
  dismissWatched(pullKey('rozed-dev', 'e2e', 138));
  expect(kept()).toEqual([pullKey('rozed-dev', 'e2e', 139)]);
  expect(bridge.calls).toEqual([['merge.dismissWatched', { key: KEY }]]);
});

it('forgets it once main says it’s over, with nothing to tell main', () => {
  heardWatched(watched(138));
  heardWatched(watched(139));
  watchedOver({ owner: 'Rozed-Dev', repo: 'E2E', number: 138 });
  expect(kept()).toEqual([pullKey('rozed-dev', 'e2e', 139)]);
  expect(bridge.calls).toEqual([]);
});
