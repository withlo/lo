// @vitest-environment jsdom
// A review thread: open with its comments, collapsed to one line, pending, outdated, and the
// actions that show only where they apply: a `⋯` of its own on each of your comments.

import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { cleanUp, click, render, rerender, tipOf } from '../test/dom.ts';
import { missingRules } from '../test/classes.ts';
import { exactly } from './formats.ts';
import { LOADING_DELAY_MS } from './Loading.tsx';
import { type Resolving, Thread, type ThreadComment, type ThreadProps } from './Thread.tsx';
import { ringComment, ThreadPopover } from './ThreadPopover.tsx';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  cleanUp();
});

const AT = '2026-11-12T14:05:00Z';

const MIRA: ThreadComment = {
  id: 'c1',
  author: 'mira-chen',
  when: '2 d ago',
  at: AT,
  body: <p>Import order: the linter wants type imports last.</p>,
};
const RAVI: ThreadComment = {
  id: 'c2',
  author: 'ravi-k',
  when: '1 d ago',
  at: AT,
  byAuthor: true,
  body: <p>Fixed in the next push.</p>,
};
const MINE: ThreadComment = {
  id: 'c3',
  author: 'tess-okafor',
  when: 'just now',
  at: AT,
  mine: true,
  body: <p>Thanks, resolving.</p>,
};

const PROPS: ThreadProps = { comments: [MIRA, RAVI], resolved: false, open: true };

/** Mira's thread with one of yours after hers, `mine` of it otherwise. */
function withMine(mine: Partial<ThreadComment>) {
  return <Thread {...PROPS} comments={[MIRA, { ...MINE, ...mine }]} canReply canResolve menu />;
}

/** What `host` draws beside its comments' times, but for the ids it gives what it draws. */
function besideTime(host: HTMLElement): string {
  const copy = document.createElement('div');
  copy.innerHTML = host.innerHTML;
  for (const each of copy.querySelectorAll('[data-gives="time"]')) each.remove();
  for (const each of copy.querySelectorAll('[id]')) each.removeAttribute('id');
  return copy.innerHTML;
}

/** How many steps the row `element` is in has given up. */
function given(element: Element): number {
  const row = element.closest('[data-gave-up]');
  return (row?.getAttribute('data-gave-up') ?? '').split(' ').filter(Boolean).length;
}

/** The buttons whose label starts with `label`. */
function buttons(host: HTMLElement, label: string): HTMLButtonElement[] {
  return [...host.querySelectorAll('button')].filter((each) => each.textContent.startsWith(label));
}

// A thread's head row, the one row drawn with a border under it.
const headRow = (host: HTMLElement) => host.querySelector('.border-b');

describe('Thread', () => {
  it('shows an unresolved thread open: its state, its comments and the slots for their text', () => {
    const host = render(<Thread {...PROPS} />);
    const thread = host.querySelector('[role="group"]');
    expect(thread?.getAttribute('aria-label')).toBe('Unresolved thread by mira-chen');
    expect(thread?.textContent).toContain('Unresolved');
    expect(thread?.textContent).toContain('2 comments');
    expect(host.querySelector('[data-comment="c1"] p')?.textContent).toBe(
      'Import order: the linter wants type imports last.',
    );
    expect(host.querySelector('[data-comment="c2"]')?.textContent).toContain('Author');
    // Nothing on someone else's comments, and nothing to resolve or reply with unless allowed.
    expect(host.querySelectorAll('[data-comment] button')).toHaveLength(0);
    expect(buttons(host, 'Resolve')).toHaveLength(0);
    expect(host.textContent).not.toContain('Reply…');
  });

  it('says when each comment was written, exactly, in a tooltip, and which a bot wrote', () => {
    const host = render(<Thread {...PROPS} comments={[{ ...MIRA, bot: true }, RAVI]} />);
    const [mira, ravi] = [...host.querySelectorAll('[data-comment]')];
    const time = mira!.querySelector('time')!;
    expect([time.textContent, time.dateTime]).toEqual([MIRA.when, AT]);
    expect(tipOf(time)).toBe(exactly(Date.parse(AT)));
    expect(mira!.textContent).toContain('mira-chenBot');
    expect(ravi!.textContent).not.toContain('Bot');
  });

  it('draws without a comment a box under it is editing, and still counts it', () => {
    const host = render(
      <Thread {...PROPS} comments={[MIRA, RAVI, MINE]} editing={new Set(['c3'])} canReply />,
    );
    expect(host.querySelector('[data-comment="c3"]')).toBeNull();
    expect(host.querySelector('[data-comment="c2"]')).not.toBeNull();
    expect(host.textContent).toContain('3 comments');
  });

  it('collapses a resolved thread to one line, and opens it from there', () => {
    const onToggle = vi.fn<() => void>();
    const host = render(
      <Thread
        {...PROPS}
        resolved
        open={false}
        excerpt="Import order: the linter wants type imports last."
        onToggle={onToggle}
      />,
    );
    const line = host.querySelector('button');
    for (const part of [
      'Resolved',
      'mira-chen',
      'Import order: the linter wants type imports last.',
      '1 reply',
    ]) {
      expect(line?.textContent).toContain(part);
    }
    expect(line?.getAttribute('aria-expanded')).toBe('false');
    // Only the line, and the mouse's own way to open it: none of the comments are drawn.
    expect(host.querySelectorAll('button:not([aria-hidden])')).toHaveLength(1);
    expect(host.querySelector('[data-comment]')).toBeNull();
    click(line!);
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it('says a resolved thread that is open is resolved, and offers to unresolve it', () => {
    const onResolve = vi.fn<() => void>();
    const host = render(
      <Thread {...PROPS} resolved canResolve keys={{ resolve: ['x'] }} onResolve={onResolve} />,
    );
    expect(host.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(
      'Resolved thread by mira-chen',
    );
    const [unresolve] = buttons(host, 'Unresolve');
    // Its key's chip, and what it says while GitHub hasn't answered.
    expect(unresolve?.textContent).toBe('UnresolvexUnresolve');
    expect(unresolve?.getAttribute('aria-busy')).toBeNull();
    click(unresolve!);
    expect(onResolve).toHaveBeenCalledOnce();
    expect(buttons(host, 'Resolve')).toHaveLength(0);
  });

  it('shows what was asked for at once, and a spinner on its control once the answer takes a moment', () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const onResolve = vi.fn<() => void>();
    const asked = (resolved: boolean, resolving?: Resolving, open = true) => (
      <Thread {...PROPS} {...{ resolved, resolving, open, onResolve }} canResolve />
    );
    const host = render(asked(true, { since: Date.now() }));
    const spins = () => host.querySelector('.spinner') !== null;
    expect(host.textContent).toContain('Resolved');
    expect(spins()).toBe(false);
    act(() => void vi.advanceTimersByTime(LOADING_DELAY_MS));
    expect(spins()).toBe(true);
    const [unresolve] = buttons(host, 'Unresolve');
    expect(unresolve?.getAttribute('aria-busy')).toBe('true');
    click(unresolve!);
    expect(onResolve).not.toHaveBeenCalled();
    // Collapsed, its line has it.
    rerender(host, asked(true, { since: Date.now() }, false));
    act(() => void vi.advanceTimersByTime(LOADING_DELAY_MS));
    expect(spins()).toBe(true);
    rerender(host, asked(true));
    expect(spins()).toBe(false);
    // The next one asked is a wait of its own.
    rerender(host, asked(false, { since: Date.now() }));
    expect(spins()).toBe(false);
    act(() => void vi.advanceTimersByTime(LOADING_DELAY_MS));
    expect(spins()).toBe(true);
    // Its answer lost, it says what Lo does about it, open or not.
    const looked = { since: Date.now(), checking: true };
    rerender(host, asked(true, looked));
    const [looking] = buttons(host, 'Unresolve');
    expect(looking?.textContent).toContain('Checking…');
    expect(looking?.getAttribute('aria-label')).toBe('Checking…');
    rerender(host, asked(true, looked, false));
    expect(host.textContent).toContain('Checking…');
  });

  it('marks the open card as the scope its repeated controls’ key chips show in', () => {
    const host = render(<Thread {...PROPS} focused canResolve keys={{ resolve: ['x'] }} />);
    const card = host.querySelector('[data-key-scope]');
    expect(card?.hasAttribute('data-focused')).toBe(true);
    expect(card?.querySelector('.key-focus kbd')?.textContent).toBe('x');
  });

  it('draws a comment on its way as it will be, a spinner in its time’s room once that takes a moment', () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const host = render(withMine({ id: 'sent:1', going: { since: Date.now() } }));
    const time = () => host.querySelector('[data-comment^="sent:"] [data-gives="time"]');
    // Nothing yet, in the room its time will take.
    expect(time()?.querySelector('.invisible')?.textContent).toBe('just now');
    expect(host.querySelector('.spinner')).toBeNull();
    act(() => void vi.advanceTimersByTime(LOADING_DELAY_MS));
    expect(time()?.querySelector('.spinner')).not.toBeNull();
    expect(time()?.querySelector('.sr-only')?.textContent).toBe('Sending…');
    // It waits for a file, which it says.
    rerender(host, withMine({ id: 'sent:1', going: { since: 0, uploading: true } }));
    expect(time()?.textContent).toBe('Uploading…');
    // Its answer lost, it says what Lo does about it.
    rerender(host, withMine({ id: 'sent:1', going: { since: Date.now(), checking: true } }));
    expect(time()?.textContent).toBe('Checking…');
    expect(host.querySelector('.spinner')).toBeNull();
    // Nothing else of it is another's: its thread's head, its text and its `⋯`.
    expect(besideTime(host)).toBe(besideTime(render(withMine({ id: 'sent:1' }))));
  });

  it('says no state of a thread whose only comment is being looked for, unless it’s pending', () => {
    const only = (going: ThreadComment['going'], pending = false) => (
      <Thread {...PROPS} comments={[{ ...MINE, going, pending }]} />
    );
    const looked = { since: 0, checking: true };
    const host = render(only(looked));
    expect(host.textContent).not.toContain('Unresolved');
    expect(host.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(
      `Thread by ${MINE.author}`,
    );
    rerender(host, only(looked, true));
    expect(host.textContent).toContain('Pending');
    rerender(host, only(undefined));
    expect(host.textContent).toContain('Unresolved');
  });

  it('keeps a comment’s elements as GitHub names it, and shows its time', () => {
    const host = render(withMine({ id: 'sent:1', was: 'sent:1', going: { since: 0 } }));
    const drawn = host.querySelector('[data-comment="sent:1"]');
    rerender(host, withMine({ was: 'sent:1' }));
    expect(host.querySelector('[data-comment="c3"]')).toBe(drawn);
    expect(drawn?.querySelector('[data-gives="time"]')?.textContent).toBe('just now');
  });

  it('draws a thread in your pending review by its Pending tag alone', () => {
    const pending: ThreadComment = { ...MINE, id: 'p1', pending: true };
    const host = render(<Thread {...PROPS} comments={[pending]} canResolve />);
    const thread = host.querySelector('[role="group"]');
    expect(thread?.getAttribute('aria-label')).toBe('Pending thread by tess-okafor');
    expect(thread?.textContent).toContain('Pending');
    expect(thread?.textContent).toContain('1 comment');
    expect(thread?.textContent).not.toContain('Unresolved');
    // There's nothing on GitHub to resolve yet.
    expect(buttons(host, 'Resolve')).toHaveLength(0);
    // No stripe or gradient marks it: the tag says it.
    expect(host.innerHTML).not.toMatch(/border-(?:l|s)-|gradient/);
  });

  it('tags a pending reply in a thread GitHub already has, and counts it', () => {
    const reply: ThreadComment = { ...MINE, id: 'p1', pending: true };
    const host = render(<Thread {...PROPS} comments={[MIRA, reply]} />);
    expect(host.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe(
      'Unresolved thread by mira-chen',
    );
    expect(host.textContent).toContain('2 comments, 1 pending');
    expect(host.querySelector('[data-comment="p1"]')?.textContent).toContain('Pending');
    expect(host.querySelector('[data-comment="c1"]')?.textContent).not.toContain('Pending');
  });

  it('tags an outdated thread, and any other tag it is given', () => {
    const host = render(
      <Thread {...PROPS} outdated tags={[{ label: 'On a newer push', tone: 'warning' }]} />,
    );
    const head = host.querySelector('[role="group"] > div');
    expect(head?.textContent).toContain('Out of date');
    expect(head?.textContent).toContain('On a newer push');
  });

  it('gives each of your comments a `⋯` of its own, which opens the menu of a right-click on it', () => {
    const older: ThreadComment = { ...MINE, id: 'm1', when: '3 d ago', at: AT };
    const newest: ThreadComment = { ...MINE, id: 'm2' };
    const comments = [MIRA, older, RAVI, newest];
    // Where the thread has no menu, there's none.
    expect(
      render(<Thread {...PROPS} comments={comments} />).querySelectorAll('[data-comment] button'),
    ).toHaveLength(0);
    cleanUp();
    const host = render(<Thread {...PROPS} comments={comments} menu />);
    const mores = [...host.querySelectorAll<HTMLButtonElement>('[data-comment] button')];
    // Named for its comment, in your comments, and no one else's: no Edit or Delete drawn.
    expect(mores.map((each) => each.getAttribute('aria-label'))).toEqual([
      'More actions for comment from 3 d ago',
      'More actions for comment from just now',
    ]);
    expect(
      mores.map((each) => each.closest('[data-comment]')?.getAttribute('data-comment')),
    ).toEqual(['m1', 'm2']);
    expect(buttons(host, 'Edit')).toHaveLength(0);
    expect(buttons(host, 'Delete')).toHaveLength(0);
    // Only your comments are where it shows, under the pointer or with focus in them.
    expect(
      [...host.querySelectorAll('[data-comment][data-shy-scope]')].map((each) =>
        each.getAttribute('data-comment'),
      ),
    ).toEqual(['m1', 'm2']);
    // A click opens the menu a right-click on that comment opens.
    const asked: (string | null | undefined)[] = [];
    host.addEventListener('contextmenu', (event) => {
      if (event.target instanceof Element) {
        asked.push(event.target.closest('[data-comment]')?.getAttribute('data-comment'));
      }
    });
    click(mores[0]!);
    expect(asked).toEqual(['m1']);
  });

  it('shows the `⋯` of your newest comment on a card the keyboard is on, which its keys act on', () => {
    const older: ThreadComment = { ...MINE, id: 'm1', when: '3 d ago', at: AT };
    const newest: ThreadComment = { ...MINE, id: 'm2' };
    const comments = [older, RAVI, newest];
    expect(keyboardOn(render(<Thread {...PROPS} comments={comments} menu />))).toEqual([]);
    cleanUp();
    expect(keyboardOn(render(<Thread {...PROPS} comments={comments} menu focused />))).toEqual([
      'm2',
    ]);
    cleanUp();
    // In a popover, the ring says which: it's focus on a comment.
    expect(
      keyboardOn(render(<Thread {...PROPS} comments={comments} menu focused variant="popover" />)),
    ).toEqual([]);
  });

  it('offers a reply where it can be made, and shows an open reply box in its place', () => {
    const onReply = vi.fn<() => void>();
    const host = render(<Thread {...PROPS} canReply keys={{ reply: ['r'] }} onReply={onReply} />);
    const [reply] = buttons(host, 'Reply');
    // Its key's chip shows only on the card the keyboard is on; elsewhere it's in the tooltip.
    expect(reply?.textContent).toBe('Replyr');
    click(reply!);
    expect(onReply).toHaveBeenCalledOnce();

    const open = render(
      <Thread {...PROPS} canReply reply={<div data-testid="box">the reply box</div>} />,
    );
    expect(open.querySelector('[data-testid="box"]')?.textContent).toBe('the reply box');
    expect(buttons(open, 'Reply')).toHaveLength(0);
  });

  it('has a "More actions" button where a right-click opens a menu, which opens that menu', () => {
    expect(
      render(<Thread {...PROPS} />).querySelector('button[aria-label="More actions"]'),
    ).toBeNull();
    const host = render(<Thread {...PROPS} menu />);
    const asked: MouseEvent[] = [];
    host.addEventListener('contextmenu', (event) => asked.push(event));
    click(host.querySelector('button[aria-label="More actions"]')!);
    expect(asked).toHaveLength(1);
  });

  it('shows its head’s `⋯` only on the card it’s in, open or collapsed, as each card has one', () => {
    for (const open of [true, false]) {
      const host = render(<Thread {...PROPS} open={open} menu />);
      const more = host.querySelector('button[aria-label="More actions"]')!;
      // Shy, with the card as its scope: under the pointer, with focus in it, the keyboard on it.
      expect(more.closest('.shy')).not.toBeNull();
      expect(more.closest('[data-shy-scope]')).toBe(host.querySelector('[role="group"]'));
      cleanUp();
    }
    // Without a menu, the card is no scope.
    expect(render(<Thread {...PROPS} />).querySelector('[data-shy-scope]')).toBeNull();
  });

  it('collapses from its head, with the key in the tooltip, and rings the thread the keyboard is on', () => {
    const onToggle = vi.fn<() => void>();
    const host = render(
      <Thread {...PROPS} focused keys={{ toggle: ['z', 'a'] }} onToggle={onToggle} />,
    );
    const collapse = host.querySelector('button[aria-label="Collapse thread"]');
    expect(collapse?.getAttribute('aria-description')).toBe('Keys z then a');
    click(collapse!);
    expect(onToggle).toHaveBeenCalledOnce();
    expect(host.querySelector('[role="group"]')?.hasAttribute('data-focused')).toBe(true);
  });

  it('gives up what a narrow comment head draws, in order, until the name is whole', () => {
    // The name takes 120 px. Each step given up gives it more room: none, the "Author" tag, then
    // its time, which is enough.
    const room = [40, 90, 130];
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('data-fit') ? room[given(this)] : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('data-fit') ? 120 : 0;
      },
    });
    try {
      const host = render(<Thread {...PROPS} comments={[{ ...MINE, byAuthor: true }]} menu />);
      // The comment's head, by its author's name, which it keeps whole.
      const head = host.querySelector('.font-semibold[data-fit]')?.parentElement?.parentElement;
      expect(head?.getAttribute('data-gave-up')).toBe('tag time');
    } finally {
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
    }
  });

  it('keeps an open card’s head on one line: narrow, it gives up its count, then Resolve’s words for its icon, before its lines are cut', () => {
    // Its lines take 120 px. Each step given up gives them more room: none, the key chips, which
    // show only on the card the keyboard is on, the count, then Resolve's words, which is enough.
    const room = [40, 40, 90, 130];
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('data-fit') ? room[given(this)] : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('data-fit') ? 120 : 0;
      },
    });
    try {
      const host = render(<Thread {...PROPS} lines="Lines 10–35" canResolve menu />);
      const head = headRow(host)!;
      expect(head.getAttribute('data-gave-up')).toBe('keys detail labels');
      expect(head.firstElementChild?.textContent).toBe('UnresolvedLines 10–352 comments');
      // As its icon, it keeps its name, and its words are what goes.
      const resolve = head.querySelector('button[data-squares="labels"]');
      expect(resolve?.getAttribute('aria-label')).toBe('Resolve');
      expect(resolve?.querySelector('[data-gives="labels"]')?.textContent).toBe('Resolve');
      expect(resolve?.querySelector('[data-takes="labels"] svg')).not.toBeNull();
    } finally {
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
    }
  });

  it('keeps a one-line thread’s card head, with no lines to say, on one line: as soon as its tags and count don’t fit, it gives them up as one with lines does', () => {
    // Its tags and count take 120 px, held whole as the lines are: given up step by step, they have
    // more room, until Resolve's words go too, which is enough.
    const room = [40, 40, 90, 130];
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('data-fit') ? room[given(this)] : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('data-fit') ? 120 : 0;
      },
    });
    try {
      const heads = [
        render(<Thread {...PROPS} canResolve menu />),
        render(
          <Thread
            {...PROPS}
            comments={[MIRA, { ...RAVI, pending: true }]}
            outdated
            canResolve
            menu
          />,
        ),
      ].map((host) => headRow(host)!);
      expect(heads.map((head) => head.firstElementChild?.textContent)).toEqual([
        'Unresolved2 comments',
        'UnresolvedOut of date2 comments, 1 pending',
      ]);
      for (const head of heads)
        expect(head.getAttribute('data-gave-up')).toBe('keys detail labels');
    } finally {
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
    }
  });

  it('draws nothing for a thread with no comments', () => {
    expect(render(<Thread {...PROPS} comments={[]} />).innerHTML).toBe('');
  });

  it("only uses utilities that Lo's stylesheet has", async () => {
    const host = render(
      <>
        <Thread
          {...PROPS}
          comments={[MIRA, MINE]}
          outdated
          canResolve
          canReply
          focused
          menu
          keys={{ resolve: ['x'], reply: ['r'] }}
        />
        <Thread {...PROPS} resolved open={false} excerpt="Import order" />
        <Thread {...PROPS} comments={[{ ...MINE, going: { since: 0 } }]} />
      </>,
    );
    expect(await missingRules(host)).toEqual([]);
  });
});

/** A thread in a popover, pinned where `focused` says. */
function popover(focused: boolean) {
  return (
    <Thread
      {...PROPS}
      variant="popover"
      lines="Lines 10–35"
      focused={focused}
      canResolve
      keys={{ resolve: ['x'] }}
      onResolve={() => {}}
      onClose={() => {}}
      closeKeys={['esc']}
    />
  );
}

/** The comment the ring is on, by its id. */
function ringed(): string | null | undefined {
  return document.activeElement?.getAttribute('data-comment');
}

describe('Thread in a popover', () => {
  it('has no card of its own: a head of one line, its lines and count, over its comments', () => {
    const host = render(popover(false));
    const thread = host.querySelector('[role="group"]')!;
    expect(thread.querySelector('[data-pop-head]')?.textContent).toContain('Lines 10–35');
    expect(thread.querySelector('[data-pop-head]')?.textContent).toContain('2 comments');
    // Its comments are where the ring goes, which `j` and `k` move.
    expect(
      [...thread.querySelectorAll('[data-comment]')].map((each) => each.getAttribute('tabindex')),
    ).toEqual(['-1', '-1']);
    expect(thread.querySelector('[aria-label="Collapse thread"]')).toBeNull();
  });

  it('keeps the room of its Close and key chips in a preview, which pinning shows', () => {
    const preview = render(popover(false));
    const hidden = preview.querySelector('[aria-label="Close thread"]')!;
    expect(hidden.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(hidden.getAttribute('tabindex')).toBe('-1');
    expect(preview.querySelector('[data-key-room]')).not.toBeNull();
    cleanUp();
    const pinned = render(popover(true));
    const close = pinned.querySelector('[aria-label="Close thread"]')!;
    expect(close.closest('[aria-hidden="true"]')).toBeNull();
    expect(close.hasAttribute('tabindex')).toBe(false);
  });

  it('keeps the room of the first’s Close in the threads after it, so their controls line up', () => {
    const host = render(
      <ThreadPopover
        label="Unresolved thread · lines 10–35"
        threads={[
          { id: 'one', card: popover(true) },
          { id: 'two', card: <Thread {...PROPS} variant="popover" lines="Line 35" /> },
        ]}
      />,
    );
    const [, second] = host.querySelectorAll('[data-pop-head]');
    expect(second?.querySelector('[aria-label="Close thread"]')).toBeNull();
    expect(second?.querySelector('[aria-hidden="true"].w-control-h-sm')).not.toBeNull();
  });

  it("only uses utilities that Lo's stylesheet has", async () => {
    const host = render(
      <ThreadPopover
        label="Unresolved thread · lines 10–35"
        threads={[
          { id: 'one', card: popover(true) },
          { id: 'two', card: <Thread {...PROPS} resolved variant="popover" lines="Line 35" /> },
        ]}
      />,
    );
    expect(host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe(
      'Unresolved thread · lines 10–35',
    );
    expect(await missingRules(host)).toEqual([]);
  });

  it('moves the ring from comment to comment, from the popover itself to its first', () => {
    const host = render(
      <ThreadPopover
        label="Unresolved thread · lines 10–35"
        threads={[{ id: 'one', card: popover(true) }]}
      />,
    );
    const shell = host.querySelector<HTMLElement>('[data-thread-pop]')!;
    // A click on its mark puts focus on the popover, with no comment ringed.
    shell.focus();
    expect(ringComment(1)).toBe(true);
    expect(ringed()).toBe('c1');
    expect(ringComment(1)).toBe(true);
    expect(ringed()).toBe('c2');
    // Not past the last.
    expect(ringComment(1)).toBe(false);
    expect(ringComment(-1)).toBe(true);
    expect(ringed()).toBe('c1');
  });
});

/** The comments in `host` the keyboard is on, by their ids. */
function keyboardOn(host: HTMLElement): (string | null)[] {
  return [...host.querySelectorAll('[data-comment][data-focused]')].map((each) =>
    each.getAttribute('data-comment'),
  );
}
