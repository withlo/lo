// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import { TITLE_LIMIT } from '../../tab/contract.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { Found, FoundPull, Preview, RecentPull } from '../contract.ts';
import { openedLinks } from './actions.ts';
import {
  boxClosed,
  boxStore,
  closeBox,
  currentPreview,
  highlight,
  LOOK_AFTER,
  namesShared,
  openBox,
  openListed,
  openText,
  rowAction,
  searching,
  searchNow,
  submit,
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

/** Pull request `number` of rozed-dev/e2e, as GitHub's search finds it. */
function found(number: number, title = `Change ${number}`): FoundPull {
  const by = { author: 'octocat', login: 'rozed-bot' };
  return { owner: 'rozed-dev', repo: 'e2e', number, title, state: 'open', ...by };
}

/** The same, opened lately. */
function recent(number: number, title?: string): RecentPull {
  return { ...found(number, title), viewed: null, openedAt: number };
}

/** What a search that found `pulls` replies. */
function answer(...pulls: FoundPull[]): Found {
  return { pulls, failed: null };
}

/** What the window's bridge answers, which each test sets: the feature's client keeps one bridge. */
const answers: Record<string, (input: unknown) => unknown> = {};
const bridge = installBridge(answers);

/**
 * Answers with `given` from now on, and unless it says otherwise, with no link on the clipboard; and
 * forgets what was asked before.
 */
function answering(given: Record<string, (input: unknown) => unknown>) {
  for (const channel of Object.keys(answers)) Reflect.deleteProperty(answers, channel);
  const unless = { 'open.clipboard': () => null, 'open.refreshRecent': () => undefined };
  Object.assign(answers, unless, given);
  bridge.calls.length = 0;
}

/** A clipboard main answers for when the test has it: `comes` says the link on it. */
function slowClipboard() {
  const { promise, resolve } = Promise.withResolvers<string | null>();
  return { read: () => promise, comes: resolve };
}

/** What `channel` was asked, in order. */
function asked(channel: string): unknown[] {
  return bridge.calls.filter(([each]) => each === channel).map(([, input]) => input);
}

/** What waits for the window's next frame, by its number. */
const waiting = new Map<number, FrameRequestCallback>();
let frames = 0;

/** Draws the window's next frame. */
function frame(): void {
  const due = [...waiting.values()];
  waiting.clear();
  for (const each of due) each(0);
}

/** Has #80 opened lately, unless a test says others were. */
function lately(...pulls: RecentPull[]): void {
  recentStore.setState({ rows: pulls, query: '', chosen: undefined });
}

beforeEach(() => {
  front.tab = undefined;
  lately(recent(80));
  vi.stubGlobal('requestAnimationFrame', (each: FrameRequestCallback) => {
    waiting.set(++frames, each);
    return frames;
  });
  vi.stubGlobal('cancelAnimationFrame', (each: number) => waiting.delete(each));
});

afterEach(() => {
  closeBox();
  boxClosed();
  openedLinks.clear();
  waiting.clear();
  vi.unstubAllGlobals();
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

/** Changes the text to `text` as an input's own event of `inputType` says it was. */
function changeTo(text: string, inputType: string, data: string | null = null): void {
  typeText(text, new InputEvent('input', { inputType, data }));
}

/** Changes the text to `text` as an input method or a dead key does, once it has composed `data`. */
function compose(text: string, data: string): void {
  typeText(text, new CompositionEvent('compositionend', { data }));
}

/** The numbers of the pull requests GitHub's search has found. */
function numbers(): number[] {
  return boxStore.getState().found.map(({ number }) => number);
}

/** The rows listed. */
function rows(): Row[] {
  return boxStore.getState().groups.flatMap(({ items }) => items);
}

/** The rows' ids, without the repository they're all of. */
function ids(): string[] {
  return rows().map(({ id }) => id.replace('rozed-dev/e2e', ''));
}

/** Does what `⏎` does on the row `id`, or on the first. */
function enter(id?: string): void {
  const row = id === undefined ? rows()[0] : rows().find((each) => each.id.endsWith(id));
  if (!row) throw new Error(`No row ${id ?? 'at all'}.`);
  openListed(row);
}

describe('the open box as it opens', () => {
  it('lists the pull requests opened lately in its first frame, and what’s typed among them', () => {
    lately(recent(80), recent(3, 'Lexer'));
    answering({ 'open.clipboard': slowClipboard().read });
    openBox();
    expect(ids()).toEqual(['#80', '#3']);
    typeText('lex');
    expect(ids()).toEqual(['#3']);
  });

  it('puts the clipboard’s first when main says it within a frame, and under the others later', async () => {
    const copied = slowClipboard();
    answering({ 'open.clipboard': copied.read });
    openBox();
    frame();
    copied.comes(E2E);
    await settle();
    expect(ids()).toEqual(['#78', '#80']);
    // Known by its name alone, since GitHub isn't asked about it before it opens.
    expect(rows()[0]).toMatchObject({ note: 'clipboard', reading: false, pull: { title: null } });
    expect(asked('open.look')).toEqual([]);

    const late = slowClipboard();
    answering({ 'open.clipboard': late.read });
    openBox();
    frame();
    frame();
    late.comes(E2E);
    await settle();
    expect(ids()).toEqual(['#80', '#78']);
  });

  it('puts it under the others once the reader has moved to another row, or typed', async () => {
    lately(recent(80), recent(3, 'Lexer'));
    const moved = slowClipboard();
    answering({ 'open.clipboard': moved.read });
    openBox();
    highlight('rozed-dev/e2e#80');
    highlight('rozed-dev/e2e#3');
    moved.comes(E2E);
    await settle();
    expect(ids()).toEqual(['#80', '#3', '#78']);

    const typed = slowClipboard();
    answering({ 'open.clipboard': typed.read });
    openBox();
    typeText('lex');
    typed.comes(E2E);
    await settle();
    expect(ids()).toEqual(['#3']);
  });

  it('opens the clipboard’s on ⏎ pressed at once, waiting a frame for it and no longer', async () => {
    const copied = slowClipboard();
    const opens = { 'open.open': () => ({ kind: 'tab', id: 't1' }) };
    answering({ ...opens, 'open.clipboard': copied.read });
    openBox();
    enter();
    expect(asked('open.open')).toEqual([]);
    copied.comes(E2E);
    await settle();
    expect(asked('open.open')).toEqual([{ text: E2E }]);

    const late = slowClipboard();
    answering({ ...opens, 'open.clipboard': late.read });
    openBox();
    enter();
    frame();
    frame();
    await settle();
    const e80 = 'https://github.com/rozed-dev/e2e/pull/80';
    const heading = { title: 'Change 80', state: 'open' };
    expect(asked('open.open')).toEqual([{ text: e80, chose: { login: 'rozed-bot' }, heading }]);
  });

  it('waits for the clipboard’s with no row to open, too', async () => {
    lately();
    const copied = slowClipboard();
    answering({
      'open.clipboard': copied.read,
      'open.open': () => ({ kind: 'tab', id: 't1' }),
    });
    openBox();
    submit();
    copied.comes(E2E);
    await settle();
    expect(asked('open.open')).toEqual([{ text: E2E }]);
  });
});

describe('the open box', () => {
  it('asks nothing of a pull request it knows, and offers none it opened already', async () => {
    answering({
      'open.clipboard': () => E2E,
      'open.open': () => ({ kind: 'tab', id: 't1' }),
    });
    lately(recent(78, 'A title'));
    openBox();
    await settle();
    expect(rows()).toMatchObject([{ note: 'clipboard', pull: { number: 78, title: 'A title' } }]);
    expect(asked('open.look')).toEqual([]);
    await openText(E2E);
    boxClosed();
    openBox();
    await settle();
    expect(boxStore.getState().clipboard).toBeUndefined();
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
    expect(searching(boxStore.getState())).toBe(true);
    await pauseAfter('retry back');
    expect(numbers()).toEqual([5, 6, 7]);
    expect(ids()).toEqual(['#6', '#7']);
    // The answer to what's no longer typed is kept, and says nothing of what is.
    late.comes(answer(found(8)));
    await settle();
    expect(numbers()).toEqual([5, 6, 7, 8]);
    expect(ids()).toEqual(['#6', '#7']);
    expect(searching(boxStore.getState())).toBe(false);
    // Words it has answered for aren't asked for again.
    await pauseAfter('retry');
    expect(ids()).toEqual(['#5', '#6']);
    expect(asked('open.search')).toHaveLength(3);
  });

  it('asks nothing once it’s closed, as for words typed just before', async () => {
    vi.useFakeTimers();
    answering({ 'open.search': () => answer(found(5)) });
    openBox();
    await settle();
    typeText('retry');
    closeBox();
    vi.advanceTimersByTime(LOOK_AFTER * 2);
    await settle();
    expect(asked('open.search')).toEqual([]);
  });

  it('keeps why GitHub’s search failed, and searches again on ⏎', async () => {
    const failed: Found = { pulls: [], failed: { cause: { kind: 'github' }, details: '502' } };
    const replies = [failed, failed, answer(found(5, 'Backoff'))];
    answering({ 'open.search': () => replies.shift() });
    openBox('backoff');
    await settle();
    expect(searchNow(boxStore.getState())).toMatchObject({ failed: failed.failed });
    submit();
    expect(searching(boxStore.getState())).toBe(true);
    await settle();
    // With rows Lo knows, a last one searches again, and stays as what it finds comes under it.
    lately(recent(80, 'Backoff'));
    expect(ids()).toEqual(['#80', 'search']);
    enter('search');
    await settle();
    expect(asked('open.search')).toHaveLength(3);
    expect(searchNow(boxStore.getState())).toMatchObject({ failed: null });
    expect(ids()).toEqual(['#80', 'search', '#5']);
  });

  it('keeps the row of a number whose repository lacks it, on which ⏎ opens nothing', async () => {
    front.tab = { kind: 'pull', id: 't1', owner: 'rozed-dev', repo: 'e2e', number: 1 };
    lately(recent(781));
    const lacks: Preview = { ...restricted, repo: 'e2e', number: 78, why: { kind: 'missing' } };
    answering({ 'open.look': () => lacks, 'open.open': () => ({ kind: 'tab', id: 't1' }) });
    openBox('78');
    expect(ids()).toEqual(['#78', '#781']);
    await settle();
    expect(ids()).toEqual(['#78', '#781']);
    expect(rows().map(rowAction)).toEqual([undefined, 'Open #781']);
    enter();
    await settle();
    expect(asked('open.open')).toEqual([]);
    expect(boxStore.getState().open).toBe(true);
  });

  it('opens a number that’s an issue’s on GitHub', async () => {
    front.tab = { kind: 'pull', id: 't1', owner: 'rozed-dev', repo: 'e2e', number: 1 };
    const issue: Preview = { ...restricted, repo: 'e2e', number: 78, why: { kind: 'issue' } };
    answering({ 'open.look': () => issue, 'open.open': () => ({ kind: 'browser' }) });
    openBox('78');
    await settle();
    expect(rows().map(rowAction)).toEqual(['Open on GitHub']);
    enter();
    await settle();
    expect(asked('open.open')).toEqual([{ text: 'https://github.com/rozed-dev/e2e/issues/78' }]);
    expect(boxStore.getState().open).toBe(false);
  });

  it('only says why on ⏎ just as main says it can’t open one, with what helps in rows under it', async () => {
    const hidden: Preview = {
      ...restricted,
      repo: 'e2e',
      number: 78,
      why: { kind: 'hidden', signedIn: true },
    };
    lately(recent(781));
    answering({
      'open.look': () => hidden,
      'open.open': () => ({ kind: 'tab', id: 't1' }),
      'tab.openExternal': () => undefined,
    });
    front.tab = { kind: 'pull', id: 't1', owner: 'rozed-dev', repo: 'e2e', number: 1 };
    openBox('78');
    expect(rows().map(rowAction)).toEqual(['Open #78', 'Open #781']);
    await settle();
    expect(ids()).toEqual(['#78', '#781', 'way:addAccount', 'way:link']);
    enter();
    await settle();
    expect(boxStore.getState()).toMatchObject({
      open: true,
      error: { title: 'Can’t open rozed-dev/e2e#78' },
    });
    expect(asked('open.open')).toEqual([]);
    expect(asked('tab.openExternal')).toEqual([]);
    enter('way:link');
    await settle();
    expect(asked('tab.openExternal')).toEqual([{ url: E2E }]);
  });

  it('knows the names it has repositories of more than one owner by', () => {
    answering({});
    lately(recent(80), { ...recent(3), repo: 'fd' });
    openBox();
    expect([...namesShared(boxStore.getState())]).toEqual([]);
    lately(recent(80), { ...recent(3), owner: 'octocat', repo: 'E2E' });
    expect([...namesShared(boxStore.getState())]).toEqual(['e2e']);
  });

  it('opens a row’s pull request, as the account it names, and has main remember one chosen', async () => {
    answering({ 'open.open': () => ({ kind: 'tab', id: 't1' }) });
    const unnamed = { ...found(78), login: null };
    const row: Row = { kind: 'pull', id: 'rozed-dev/e2e#78', pull: unnamed, reading: false };
    const as: Row = { kind: 'as', id: 'as:b', pull: found(78), login: 'b', remember: 'repo' };
    expect([row, as].map(rowAction)).toEqual(['Open #78', 'Open as b']);
    openBox();
    await settle();
    openListed(row);
    // A second press as it opens opens nothing more.
    openListed(as);
    await settle();
    // Its tab shows what the row said of it, until GitHub says.
    const heading = { title: 'Change 78', state: 'open' };
    expect(asked('open.open')).toEqual([{ text: E2E, heading }]);
    expect(boxStore.getState().open).toBe(false);
    openBox();
    await settle();
    openListed({ ...row, pull: { ...row.pull, login: 'a' } });
    await settle();
    expect(asked('open.open').at(-1)).toEqual({ text: E2E, chose: { login: 'a' }, heading });
    openBox();
    await settle();
    openListed(as);
    await settle();
    expect(asked('open.open').at(-1)).toEqual({
      text: E2E,
      chose: { login: 'b', remember: 'repo' },
      heading,
    });
  });

  it('hands on what main said of a link, and nothing before it has, or without both a title and a state', async () => {
    const looks = Promise.withResolvers<Preview>();
    answering({
      'open.look': () => looks.promise,
      'open.open': () => ({ kind: 'refused', why: 'cameBack' }),
    });
    openBox(E2E);
    await settle();
    submit();
    await settle();
    expect(asked('open.open')).toEqual([{ text: E2E }]);
    looks.resolve(pull);
    await settle();
    enter();
    await settle();
    expect(asked('open.open').at(-1)).toMatchObject({
      heading: { title: 'A title', state: 'open' },
    });
    const row = { kind: 'pull', id: 'rozed-dev/e2e#78', reading: false } as const;
    openListed({ ...row, pull: { ...found(78), state: null } });
    await settle();
    openListed({ ...row, pull: found(78, 'x'.repeat(TITLE_LIMIT + 1)) });
    await settle();
    const alone = { text: E2E, chose: { login: 'rozed-bot' } };
    expect(asked('open.open').slice(-2)).toEqual([alone, alone]);
  });

  it('opens GitHub’s page for asking an organization to approve Lo from its row, and nothing else', async () => {
    answering({ 'open.look': () => restricted, 'tab.openExternal': () => undefined });
    openBox('https://github.com/rozed-dev/restricted/pull/3');
    await settle();
    expect(rows().map(rowAction)).toEqual([undefined, 'Request approval on GitHub']);
    enter('way:link');
    await settle();
    expect(asked('tab.openExternal')).toEqual([
      { url: 'https://github.com/settings/connections/applications/x' },
    ]);
    expect(asked('open.open')).toEqual([]);
  });

  it('looks a link up again from its row when its account’s sign-in couldn’t be read', async () => {
    const unreadable: Preview = {
      kind: 'blocked',
      owner: 'rozed-dev',
      repo: 'e2e',
      number: 78,
      why: {
        kind: 'refused',
        cause: { kind: 'unreadable', login: 'rozed-bot' },
        links: [],
        openAnyway: false,
      },
    };
    const looks: Preview[] = [unreadable, pull];
    answering({ 'open.look': () => looks.shift() });
    openBox(E2E);
    await settle();
    expect(currentPreview()).toEqual(unreadable);
    enter('way:retry');
    expect(rows()).toMatchObject([{ id: 'rozed-dev/e2e#78', reading: true }]);
    await settle();
    expect(asked('open.look')).toEqual([{ text: E2E }, { text: E2E }]);
    expect(currentPreview()).toEqual(pull);
    expect(ids()).toEqual(['#78']);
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

describe('text pasted in the open box', () => {
  it('is searched for on GitHub only when the reader has it searched', async () => {
    vi.useFakeTimers();
    answering({ 'open.search': () => answer(found(5, 'Retry on 502')) });
    lately(recent(80, 'Retry'));
    openBox();
    await settle();
    changeTo('retry', 'insertFromPaste');
    vi.advanceTimersByTime(LOOK_AFTER);
    await settle();
    expect(asked('open.search')).toEqual([]);
    expect(searching(boxStore.getState())).toBe(false);
    // It filters what Lo knows, with a last row to have it searched.
    expect(ids()).toEqual(['#80', 'search']);
    expect(rows().map(rowAction)).toEqual(['Open #80', 'Search GitHub']);
    enter('search');
    await settle();
    expect(asked('open.search')).toEqual([{ text: 'retry' }]);
    expect(ids()).toEqual(['#80', 'search', '#5']);
  });

  it('counts as pasted while any of it is left, or could be back', async () => {
    vi.useFakeTimers();
    answering({ 'open.search': () => answer() });
    openBox();
    await settle();
    const pause = async (): Promise<unknown[]> => {
      vi.advanceTimersByTime(LOOK_AFTER);
      await settle();
      return asked('open.search');
    };
    changeTo('hunter2', 'insertFromPaste');
    changeTo('hunter2 s', 'insertText', 's');
    changeTo('hunter2', 'deleteContentBackward');
    expect(await pause()).toEqual([]);
    changeTo('hunter', 'historyUndo');
    expect(await pause()).toEqual([]);
    changeTo('dropped words', 'insertFromDrop');
    expect(await pause()).toEqual([]);
    // Emptied, or typed over, there's nothing left of it.
    changeTo('', 'deleteContentBackward');
    changeTo('ret', 'insertText', 'ret');
    expect(await pause()).toEqual([{ text: 'ret' }]);
    changeTo('hunter2', 'insertFromPaste');
    changeTo('r', 'insertText', 'r');
    changeTo('re', 'insertText', 'e');
    expect(await pause()).toEqual([{ text: 'ret' }, { text: 're' }]);
  });

  it('isn’t what an input method or a dead key composed, but for what was pasted before', async () => {
    vi.useFakeTimers();
    answering({ 'open.search': () => answer() });
    openBox();
    await settle();
    const pause = async (): Promise<unknown[]> => {
      vi.advanceTimersByTime(LOOK_AFTER);
      await settle();
      return asked('open.search');
    };
    changeTo('r', 'insertText', 'r');
    compose('ré', 'é');
    expect(await pause()).toEqual([{ text: 'ré' }]);
    changeTo('hunter2', 'insertFromPaste');
    compose('hunter2é', 'é');
    expect(await pause()).toHaveLength(1);
    // Composed over all of it, there's nothing left of what was pasted.
    compose('再試行', '再試行');
    expect(await pause()).toEqual([{ text: 'ré' }, { text: '再試行' }]);
  });

  it('is asked about where it names a pull request, but for a number alone before ⏎', async () => {
    vi.useFakeTimers();
    front.tab = { kind: 'pull', id: 't1', owner: 'rozed-dev', repo: 'e2e', number: 80 };
    answering({ 'open.look': () => pull, 'open.open': () => ({ kind: 'tab', id: 't2' }) });
    openBox();
    await settle();
    changeTo('482913', 'insertFromPaste');
    vi.advanceTimersByTime(LOOK_AFTER);
    await settle();
    expect(asked('open.look')).toEqual([]);
    expect(rows()).toMatchObject([{ note: 'unasked', reading: false }]);
    expect(rows().map(rowAction)).toEqual(['Open #482913']);
    changeTo('e2e#78', 'insertFromPaste');
    vi.advanceTimersByTime(LOOK_AFTER);
    await settle();
    expect(asked('open.look')).toEqual([{ text: E2E }]);
    changeTo('#482913', 'insertFromPaste');
    enter();
    await settle();
    const text = 'https://github.com/rozed-dev/e2e/pull/482913';
    expect(asked('open.open')).toEqual([{ text }]);
  });

  it('never goes to GitHub’s search with an address in it, typed or pasted', async () => {
    vi.useFakeTimers();
    answering({
      'open.search': () => answer(),
      'open.look': () => ({ kind: 'invalid', why: 'link' }),
    });
    openBox();
    await settle();
    for (const text of ['see git@github.com:acme/x.git', 'docs.google.com/document/d/1x']) {
      await pauseAfter(text);
      changeTo(text, 'insertFromPaste');
      vi.advanceTimersByTime(LOOK_AFTER);
      await settle();
      expect(ids()).toEqual([]);
    }
    expect(asked('open.search')).toEqual([]);
  });
});
