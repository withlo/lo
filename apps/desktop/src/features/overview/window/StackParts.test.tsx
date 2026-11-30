// @vitest-environment jsdom
// What the overview draws of a stack: the notice's room on a layer's own overview, there before the
// stack is known, so nothing moves as the notice comes; and Layers: in the list's place while there's
// none, what asks to sign in, what holds it, and what failed, with focus left somewhere as that goes.

import { holdRegistry } from '@lo/ui/commands';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type { Row, StackView } from '../../stacks/contract.ts';
import type { PullView } from '../../tab/contract.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { OverviewState } from '../contract.ts';
import { layersSaid, stackStates } from './stack.ts';
import { setStackParts } from './stacked.ts';
import { Layers, StackNotice } from './StackParts.tsx';

/** Who the tab acts as, as the stand-in tab feature says, and the stack it follows the overview of. */
const stands = vi.hoisted(() => ({ nobody: false, followed: 9 as number | undefined }));

vi.mock(import('../../tab/window/shared.ts'), async (original) => ({
  ...(await original()),
  usePull: (id): PullView => ({
    id,
    loading: false,
    acting: stands.nobody ? { kind: 'anonymous' } : { kind: 'account', login: 'rozed-bot' },
    header: null,
    connection: { kind: 'live' },
    problem: null,
    shown: null,
    newer: null,
  }),
}));
vi.mock(import('./stack.ts'), async (original) => ({
  ...(await original()),
  followedStack: () => stands.followed,
}));

const ROW: Row = {
  number: 83,
  title: 'Rate limit GraphQL queries by cost',
  author: 'rozed-bot',
  authorType: 'User',
  head: 'stack/b',
  state: 'merged',
  endedAt: 1,
  current: true,
  branch: false,
  on: null,
  path: [83],
  from: 83,
  review: null,
  checks: null,
  queue: null,
  needsRebase: false,
  overview: true,
  viewed: null,
  threads: null,
};

const STACK: StackView = {
  kind: 'stack',
  root: 'main',
  start: null,
  githubStack: true,
  rows: [{ ...ROW, number: 82, current: false }, ROW],
  notes: [],
  offered: true,
  callout: null,
};

/** The stack's overview, read. */
const READ: OverviewState = {
  id: 't',
  ref: 'refs/lo/stack/9',
  watching: true,
  found: 'commit',
  overview: {
    id: 'c'.repeat(40),
    source: 'base',
    repository: { owner: 'rozed-dev', name: 'e2e' },
    byline: null,
    entries: [],
    truncated: false,
    read: true,
  },
  newer: null,
  saved: false,
  problem: null,
  code: 'ready',
};

let tabs = 0;
let view: StackView | undefined;
let changed: () => void = () => undefined;
const looked: unknown[] = [];

/** A tab's view of its own, whose stack is `view`. */
function tabOf(): PullTab {
  tabs += 1;
  return { kind: 'pull', id: `parts${tabs}`, owner: 'rozed-dev', repo: 'e2e', number: 83 };
}

/** The stacks say the view's stack is `now`. */
function says(now: StackView | undefined): void {
  act(() => {
    view = now;
    changed();
  });
}

/** The room the notice has in `host`, and what's in it. */
function roomIn(host: HTMLElement) {
  const room = host.querySelector('.h-24');
  return room && { within: room.parentElement?.className, says: room.textContent };
}

function draw(node: ReactNode): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  act(() => root.render(node));
  return host;
}

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  installBridge({ 'overview.layerLines': () => [] });
  holdRegistry(createRegistry([], 'mac'));
});

beforeEach(() => {
  stands.nobody = false;
  stands.followed = 9;
  view = undefined;
  looked.length = 0;
  onTestFinished(
    setStackParts({
      viewOf: () => view,
      onViews: (listener) => {
        changed = listener;
        return () => undefined;
      },
      ask: () => undefined,
      look: (id, again) => looked.push([id, again]),
      showLayer: () => undefined,
      showAt: () => undefined,
    }),
  );
});

describe('the notice on a layer’s own overview', () => {
  it('has its room before its stack is known, which it comes into', () => {
    const tab = tabOf();
    const host = draw(<StackNotice tab={tab} named={9} />);
    const empty = { within: 'pt-8', says: '' };
    expect(roomIn(host)).toEqual(empty);
    says({ kind: 'unknown', layers: 2 });
    act(() => stackStates.set(tab.id, READ));
    expect(roomIn(host)).toEqual(empty);
    says(STACK);
    expect(roomIn(host)).toMatchObject({ within: 'pt-8', says: /Part of a 2-layer stack/ });
    // It keeps it once there's nothing to say.
    stands.followed = undefined;
    says({ kind: 'none', lone: null });
    expect(roomIn(host)).toEqual(empty);
  });

  it('needs none where its overview names no stack, or no stack is read', () => {
    expect(draw(<StackNotice tab={tabOf()} named={undefined} />).childElementCount).toBe(0);
    stands.nobody = true;
    expect(draw(<StackNotice tab={tabOf()} named={9} />).childElementCount).toBe(0);
  });
});

describe('Layers', () => {
  it('asks to sign in, in a tab that acts as nobody, and gives its block focus as it goes', async () => {
    stands.nobody = true;
    view = { kind: 'unknown', layers: null };
    const host = draw(
      <div data-lo-block={2} tabIndex={-1}>
        <Layers tab={tabOf()} />
      </div>,
    );
    expect(host.textContent).toBe('Sign in to see the stack');
    host.querySelector('button')!.focus();
    stands.nobody = false;
    says(STACK);
    await Promise.resolve();
    expect(host.querySelectorAll('[role="listitem"]')).toHaveLength(2);
    expect(document.activeElement).toBe(host.firstElementChild);
  });

  it('holds the place of the layers while they’re read, then lists them', () => {
    const tab = tabOf();
    view = { kind: 'unknown', layers: 2 };
    const host = draw(<Layers tab={tab} />);
    expect(host.textContent).toBe('Checking stack…');
    expect(host.querySelectorAll('.stack-layer')).toHaveLength(2);
    says(STACK);
    expect(host.querySelectorAll('[role="listitem"]')).toHaveLength(2);
    // Each holds its place until its own overview is read.
    expect(host.querySelectorAll('.min-h-3lh')).toHaveLength(2);
    act(() =>
      layersSaid.set(tab.id, new Map([[82, { stack: 9, tldr: 'Its tl;dr.', line: undefined }]])),
    );
    expect(host.querySelector('[data-key="82"]')?.textContent).toContain('Its tl;dr.');
    expect(host.querySelectorAll('.min-h-3lh')).toHaveLength(2);
  });

  it('gives its block focus as the list goes with focus in it', async () => {
    view = STACK;
    const host = draw(
      <div data-lo-block={2} tabIndex={-1}>
        <Layers tab={tabOf()} />
      </div>,
    );
    host.querySelector<HTMLElement>('[data-key="83"]')?.focus();
    expect(document.activeElement?.getAttribute('data-key')).toBe('83');
    says({ kind: 'unknown', layers: 2 });
    await Promise.resolve();
    expect(document.activeElement).toBe(host.firstElementChild);
  });

  it('says what failed, with Try again, whose block has focus as it goes', async () => {
    const tab = tabOf();
    const lone = { root: null, start: null, layers: 2, row: null };
    const text = 'Couldn’t check merged pull requests';
    view = { kind: 'none', lone: { ...lone, notes: [{ kind: 'mergedFailed', text }] } };
    const host = draw(
      <div data-lo-block={2} tabIndex={-1}>
        <Layers tab={tab} />
      </div>,
    );
    expect(host.textContent).toContain(text);
    const again = host.querySelector('button')!;
    expect(again.textContent).toBe('Try again');
    again.focus();
    act(() => again.click());
    expect(looked).toEqual([[tab.id, true]]);
    says({ kind: 'unknown', layers: 2 });
    await Promise.resolve();
    expect(document.activeElement).toBe(host.firstElementChild);
  });

  it('says why where none can be found', () => {
    const lone = { root: null, start: null, layers: null, row: null };
    view = { kind: 'none', lone: { ...lone, notes: [{ kind: 'lost', merged: true }] } };
    expect(draw(<Layers tab={tabOf()} />).textContent).toMatch(/^The other layers can’t be found/);
  });
});
