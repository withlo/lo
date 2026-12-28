// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { Blocked, Found, FoundPull, Preview, RecentPull } from '../contract.ts';
import { openedLinks } from './actions.ts';
import {
  boxClosed,
  boxStore,
  closeBox,
  currentPreview,
  LOOK_AFTER,
  openBox,
  openListed,
  openText,
  rowAction,
  searching,
  submit,
  typedNow,
  typeText,
} from './box.ts';
import type { Row } from './listing.ts';
import { recentStore } from './rows.ts';

const E2E = 'https://github.com/rozed-dev/e2e/pull/78';

/** The tab on screen. */
const front = vi.hoisted(() => ({ tab: undefined as unknown }));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => front.tab,
}));

const pull: Preview = {
  kind: 'pull',
  owner: 'rozed-dev',
  repo: 'e2e',
  number: 78,
  as: { kind: 'account', login: 'rozed-bot' },
  title: 'A title',
  state: 'open',
};

const restricted: Extract<Preview, { kind: 'blocked' }> = {
  kind: 'blocked',
  owner: 'rozed-dev',
  repo: 'restricted',
  number: 3,
  why: {
    kind: 'refused',
    cause: { kind: 'unapproved', org: 'rozed-dev' },
    links: [
      {
        label: 'Request approval on GitHub',
        url: 'https://github.com/settings/connections/applications/x',
      },
    ],
    openAnyway: false,
  },
};

/** The restricted pull request, blocked for `why`. */
function refused(why: Blocked): Preview {
  return { ...restricted, kind: 'blocked', why };
}

/** Pull request `number` of rozed-dev/e2e, as GitHub's search finds it. */
function found(number: number, title = `Change ${number}`): FoundPull {
  return { owner: 'rozed-dev', repo: 'e2e', number, title, state: 'open', author: 'octocat' };
}

/** The same, opened lately. */
function recent(number: number): RecentPull {
  return { ...found(number), viewed: null, login: 'rozed-bot', openedAt: number };
}

/** What a search that found `pulls` replies. */
function answer(...pulls: FoundPull[]): Found {
  return { pulls, failed: null };
}

/** What the window's bridge answers, which each test sets: the feature's client keeps one bridge. */
const answers: Record<string, (input: unknown) => unknown> = {};
const bridge = installBridge(answers);

/**
 * Answers with `given` from now on, and unless it says otherwise, with no link on the clipboard and
 * #80 opened lately; and forgets what was asked before.
 */
function answering(given: Record<string, (input: unknown) => unknown>) {
  for (const channel of Object.keys(answers)) Reflect.deleteProperty(answers, channel);
  Object.assign(
    answers,
    { 'open.clipboard': () => null, 'open.recent': () => [recent(80)] },
    given,
  );
  bridge.calls.length = 0;
}

/** What `channel` was asked, in order. */
function asked(channel: string): unknown[] {
  return bridge.calls.filter(([each]) => each === channel).map(([, input]) => input);
}

beforeEach(() => {
  front.tab = undefined;
  recentStore.setState({ rows: undefined, query: '', chosen: undefined });
});

afterEach(() => {
  closeBox();
  boxClosed();
  openedLinks.clear();
  vi.useRealTimers();
});

/** Lets the bridge's answers, and what waits on them, run. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
}

/** Types `text`, and lets the pause after it pass. */
async function pauseAfter(text: string): Promise<void> {
  typeText(text);
  vi.advanceTimersByTime(LOOK_AFTER);
  await settle();
}

/** The numbers of the pull requests GitHub's search has found. */
function numbers(): number[] {
  return boxStore.getState().found.map(({ number }) => number);
}

describe('the open box', () => {
  it('lists the clipboard’s pull request and those opened lately together, once both are read', async () => {
    const copied = { comes: (_link: string): void => undefined };
    answering({
      'open.clipboard': () =>
        new Promise<string>((resolve) => {
          copied.comes = resolve;
        }),
      'open.look': () => pull,
    });
    openBox();
    await settle();
    expect(boxStore.getState()).toMatchObject({ open: true, text: '', ready: false });
    copied.comes(E2E);
    await settle();
    expect(boxStore.getState()).toMatchObject({ ready: true, clipboard: E2E });
    expect(boxStore.getState().looked.get(E2E)).toEqual(pull);
  });

  it('asks nothing of a pull request it knows, and offers none it opened already', async () => {
    answering({
      'open.clipboard': () => E2E,
      'open.recent': () => [recent(78)],
      'open.open': () => ({ kind: 'tab', id: 't1' }),
    });
    openBox();
    await settle();
    expect(boxStore.getState().clipboard).toBe(E2E);
    expect(asked('open.look')).toEqual([]);
    await openText(E2E);
    boxClosed();
    openBox();
    await settle();
    expect(boxStore.getState()).toMatchObject({ ready: true, clipboard: undefined });
  });

  it('looks up a link, or a pull request of the repository on screen, once typing pauses', async () => {
    vi.useFakeTimers();
    front.tab = { kind: 'pull', id: 't1', owner: 'rozed-dev', repo: 'e2e', number: 80 };
    answering({ 'open.look': () => pull });
    openBox();
    await settle();
    typeText('#7');
    await pauseAfter('#78');
    expect(asked('open.look')).toEqual([{ text: E2E }]);
    expect(currentPreview()).toEqual(pull);
    // The same one again, by its link, is known by now.
    await pauseAfter(`${E2E}/files`);
    expect(currentPreview()).toEqual(pull);
    await pauseAfter('https://github.com/rozed-dev/e2e/issues/12');
    expect(asked('open.look')).toEqual([
      { text: E2E },
      { text: 'https://github.com/rozed-dev/e2e/issues/12' },
    ]);
  });

  it('searches GitHub for words, and lists what it finds after what it found before', async () => {
    vi.useFakeTimers();
    const late = { comes: (_found: Found): void => undefined };
    const replies: Record<string, () => unknown> = {
      retry: () => answer(found(5), found(6)),
      'retry b': () =>
        new Promise<Found>((resolve) => {
          late.comes = resolve;
        }),
      'retry back': () => answer(found(7), found(6)),
    };
    answering({
      'open.search': (input) => replies[String(Reflect.get(Object(input), 'text'))]?.(),
    });
    openBox();
    await settle();
    // A letter is only the start of a word, and a link isn't GitHub's to hear of.
    await pauseAfter('r');
    await pauseAfter('retry https://jira.example.com/browse/SEC-1');
    expect(asked('open.search')).toEqual([]);
    await pauseAfter('retry');
    expect(numbers()).toEqual([5, 6]);
    await pauseAfter('retry b');
    expect(searching(typedNow(), boxStore.getState())).toBe(true);
    await pauseAfter('retry back');
    expect(numbers()).toEqual([5, 6, 7]);
    expect(boxStore.getState().searched).toMatchObject({
      words: 'retry back',
      keys: new Set(['rozed-dev/e2e#7', 'rozed-dev/e2e#6']),
    });
    // The answer to what's no longer typed is kept, and says nothing of what is.
    late.comes(answer(found(8)));
    await settle();
    expect(numbers()).toEqual([5, 6, 7, 8]);
    expect(boxStore.getState().searched?.words).toBe('retry back');
    expect(searching(typedNow(), boxStore.getState())).toBe(false);
  });

  it('keeps why GitHub’s search failed, and searches again on ⏎', async () => {
    const failed: Found = { pulls: [], failed: { cause: { kind: 'github' }, details: '502' } };
    const replies = [failed, answer(found(5))];
    answering({ 'open.search': () => replies.shift() });
    openBox('backoff');
    await settle();
    expect(boxStore.getState().searched).toMatchObject({ words: 'backoff', failed: failed.failed });
    submit();
    expect(searching(typedNow(), boxStore.getState())).toBe(true);
    await settle();
    expect(asked('open.search')).toEqual([{ text: 'backoff' }, { text: 'backoff' }]);
    expect(boxStore.getState().searched?.failed).toBeNull();
  });

  it('opens a row’s pull request, as the account it names, which main remembers', async () => {
    answering({ 'open.open': () => ({ kind: 'tab', id: 't1' }) });
    const row: Row = { kind: 'pull', id: 'rozed-dev/e2e#78', pull: found(78), reading: false };
    const as: Row = { kind: 'as', id: 'as:b', pull: found(78), login: 'b', remember: 'repo' };
    expect([row, as].map(rowAction)).toEqual(['Open #78', 'Open as b']);
    openBox();
    openListed(row);
    // A second press as it opens opens nothing more.
    openListed(as);
    await settle();
    expect(asked('open.open')).toEqual([{ text: E2E }]);
    expect(boxStore.getState().open).toBe(false);
    openBox();
    openListed(as);
    await settle();
    expect(asked('open.open').at(-1)).toEqual({
      text: E2E,
      chose: { login: 'b', remember: 'repo' },
    });
  });

  it('opens GitHub’s page for asking an organization to approve Lo on ⏎, and nothing else', async () => {
    answering({ 'open.look': () => restricted, 'tab.openExternal': () => undefined });
    openBox('https://github.com/rozed-dev/restricted/pull/3');
    await settle();
    submit();
    await settle();
    expect(asked('tab.openExternal')).toEqual([
      { url: 'https://github.com/settings/connections/applications/x' },
    ]);
    expect(asked('open.open')).toEqual([]);
  });

  it('looks a link up again on ⏎ when its account’s sign-in couldn’t be read', async () => {
    const unreadable = refused({
      kind: 'refused',
      cause: { kind: 'unreadable', login: 'rozed-bot' },
      links: [],
      openAnyway: false,
    });
    const looks: Preview[] = [unreadable, pull];
    answering({ 'open.look': () => looks.shift() });
    openBox(E2E);
    await settle();
    expect(currentPreview()).toEqual(unreadable);
    submit();
    await settle();
    expect(asked('open.look')).toEqual([{ text: E2E }, { text: E2E }]);
    expect(currentPreview()).toEqual(pull);
    expect(boxStore.getState().open).toBe(true);
  });

  it('copies a plain http link on ⏎, and hands it to nothing', async () => {
    const insecure = 'http://example.com/x';
    answering({
      'open.look': () => ({ kind: 'web', url: insecure, github: false, page: null, secure: false }),
      'tab.copy': () => undefined,
    });
    openBox(insecure);
    await settle();
    submit();
    await settle();
    expect(asked('tab.copy')).toEqual([{ text: insecure }]);
    expect(asked('open.open')).toEqual([]);
    expect(boxStore.getState().open).toBe(false);
  });

  it('stays open and says why main didn’t open a link', async () => {
    const issue = 'https://github.com/rozed-dev/e2e/issues/1';
    answering({
      'open.look': () => ({ kind: 'web', url: issue, github: true, page: 'issue', secure: true }),
      'open.open': () => ({ kind: 'refused', why: 'cameBack' }),
    });
    openBox(issue);
    await settle();
    submit();
    await settle();
    expect(boxStore.getState()).toMatchObject({
      open: true,
      error: { title: 'Couldn’t open the link', reason: 'The browser sent it straight back.' },
    });
  });
});
