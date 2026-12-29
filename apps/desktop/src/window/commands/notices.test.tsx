// @vitest-environment jsdom
import { StatusBar } from '@lo/ui';
import { defineCommands, handlers, listen, NO_TARGET, setScopeSource } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import keys from '../../features/keys/window/index.ts';
import {
  announce,
  fail,
  hearPresses,
  notice,
  notices,
  notify,
  NOTICE_TIME,
  Notices,
  onceRoom,
  RefusedStatus,
  refuse,
  remark,
  withdraw,
} from './notices.tsx';
import { createRegistry, registry, setMiddle } from './registry.ts';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

let root: Root | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  createRegistry(keys.commands, 'mac');
  const page = document.createElement('div');
  document.body.append(page);
  root = createRoot(page);
  act(() => root?.render(<Notices />));
});

afterEach(() => {
  act(() => {
    vi.runAllTimers();
  });
  vi.useRealTimers();
  act(() => root?.unmount());
  document.body.replaceChildren();
});

/** The toasts' live region. */
const status = () => document.querySelector('.toast-floating [role="status"]');
/** What the status bar says, code in it as its text. */
const said = () => document.querySelector('footer')?.textContent;
/** The file a file place is in. */
const fileOf = (at: { kind: string; file?: string }) => (at.kind === 'file' ? at.file : '');
const region = () => document.querySelector<HTMLElement>('.toast-floating');
/** The titles of what's said, the oldest first. */
const titles = () => notices().map((each) => each.title);

/** Lets what waits its turn have it. */
async function settled(): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(0));
}

/** Draws the window with a tab whose status bar says why a press did nothing, or with none. */
function draw(bar: boolean): void {
  act(() =>
    root?.render(
      <>
        {bar && <StatusBar start={<RefusedStatus />} />}
        <Notices />
      </>,
    ),
  );
}

/** The reader presses `key`, and `then` is what that press comes to. */
function press(key: string, then?: () => void): void {
  act(() => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    then?.();
  });
}

/** A toast's parts, as a screen reader hears them in order. */
interface Said {
  readonly title: string | null;
  readonly body: string | null;
  readonly icon: boolean;
}

/** The toasts on screen, oldest first: each one's line, and what's under it. */
function toasts(): Said[] {
  return [...(status()?.querySelectorAll('.toast') ?? [])].map((card) => {
    const line = card.querySelector('div');
    const under = line?.querySelector(':scope > .text-fg-muted');
    const title = [...(line?.childNodes ?? [])]
      .filter((node) => node !== under)
      .map((node) => node.textContent)
      .join('');
    return {
      title: line ? title : null,
      body: under?.textContent ?? null,
      icon: card.querySelector('svg.lo-i[aria-hidden="true"]') !== null,
    };
  });
}

/** The newest toast. */
const toast = () => toasts().at(-1);

describe('notices', () => {
  it('keep a live region that says each note as a toast, and take it away after a few seconds', () => {
    expect(status()?.textContent).toBe('');
    expect(toast()).toBeUndefined();
    act(() => notify('Back', "There's nowhere to go back to."));
    expect(toasts()).toEqual([
      { title: 'Back', body: "There's nowhere to go back to.", icon: true },
    ]);
    act(() => {
      vi.advanceTimersByTime(NOTICE_TIME);
    });
    expect(status()?.textContent).toBe('');
    expect(notice()).toBeUndefined();
  });

  it('stack a second note under the first, each with its own time', () => {
    act(() => announce('Copied path'));
    act(() => {
      vi.advanceTimersByTime(NOTICE_TIME - 1);
      announce('Copied link');
    });
    // Two things done show two toasts: the newer one doesn't take the older one's place.
    expect(toasts().map((each) => each.title)).toEqual(['Copied path', 'Copied link']);
    expect(notice()).toMatchObject({ title: 'Copied link' });
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(toasts().map((each) => each.title)).toEqual(['Copied link']);
    act(() => {
      vi.advanceTimersByTime(NOTICE_TIME - 1);
    });
    expect(status()?.textContent).toBe('');
    expect(notices()).toEqual([]);
  });

  it('show three at most: a fourth sends the oldest away', () => {
    act(() => {
      for (const each of ['One', 'Two', 'Three', 'Four']) announce(each);
    });
    expect(toasts().map((each) => each.title)).toEqual(['Two', 'Three', 'Four']);
  });

  it('have room for one more until there are three: those that wait come one at a time, as each goes', async () => {
    act(() => {
      announce('One');
      announce('Two');
    });
    // Asked for at once, only the first goes by the one place that's free.
    const waits = [
      onceRoom(() => announce('Three')),
      onceRoom(async () => {
        await Promise.resolve();
        throw new Error('It can’t be said.');
      }),
      onceRoom(() => announce('Four')),
    ];
    const ended = Promise.allSettled(waits);
    await settled();
    expect(titles()).toEqual(['One', 'Two', 'Three']);
    act(() => withdraw('Two', ''));
    await settled();
    // One that shows nothing keeps none waiting.
    expect(titles()).toEqual(['One', 'Three', 'Four']);
    expect((await ended).map(({ status: how }) => how)).toEqual([
      'fulfilled',
      'rejected',
      'fulfilled',
    ]);
  });

  it('say a note once, however often it’s asked for while it shows', () => {
    act(() => {
      refuse('Sign in to comment');
      announce('Copied path');
      refuse('Sign in to comment');
    });
    // The one said again is the newest, and isn't there twice.
    expect(notices().map((each) => each.title)).toEqual(['Copied path', 'Sign in to comment']);
    expect(toasts()).toHaveLength(2);
  });

  it('keep a note’s time as the window draws again, and as other notes come and go', () => {
    act(() => announce('Copied path'));
    act(() => {
      vi.advanceTimersByTime(NOTICE_TIME / 2);
    });
    // Drawn again with nothing new to say, then with a note that comes and is taken back: neither
    // gives the first note more time.
    act(() => root?.render(<Notices waiting={<span />} />));
    act(() => notify('Offline', ''));
    act(() => withdraw('Offline', ''));
    act(() => root?.render(<Notices />));
    act(() => {
      vi.advanceTimersByTime(NOTICE_TIME / 2 - 1);
    });
    expect(toasts().map((each) => each.title)).toEqual(['Copied path']);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(notices()).toEqual([]);
  });

  it('start a note’s time over when it’s said again', () => {
    act(() => announce('Copied path'));
    act(() => {
      vi.advanceTimersByTime(NOTICE_TIME - 1);
    });
    act(() => announce('Copied path'));
    act(() => {
      vi.advanceTimersByTime(NOTICE_TIME - 1);
    });
    expect(toasts().map((each) => each.title)).toEqual(['Copied path']);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(notices()).toEqual([]);
  });

  it('take back a note that’s over, and leave the others', () => {
    act(() => {
      notify('Compare r1 → r2', 'Fetching.');
      announce('Copied path');
    });
    act(() => withdraw('Compare r1 → r2', 'Fetching.'));
    expect(toasts().map((each) => each.title)).toEqual(['Copied path']);
  });

  it('go as their button is pressed, before what it does, which may say the same again', () => {
    const line = 'Couldn’t restart rust-analyzer';
    const onClick = vi.fn<() => void>(() => {
      expect(titles()).toEqual(['Copied path']);
      if (onClick.mock.calls.length === 1) fail(line);
    });
    act(() => {
      notify(line, '', { action: { label: 'Try again', onClick } });
      announce('Copied path');
    });
    const button = document.querySelector<HTMLElement>('.toast button');
    expect(button?.textContent).toBe('Try again');
    act(() => button?.click());
    expect(onClick).toHaveBeenCalledOnce();
    expect(titles()).toEqual(['Copied path', line]);
  });

  // Where the design's toasts float, and how they're drawn, is `@lo/ui`'s `Toast.test.tsx`.
  it('are said in the design’s live region, each on its own', () => {
    act(() => notify('Back', 'Nowhere.'));
    expect(status()?.getAttribute('aria-atomic')).toBe('false');
    expect(status()?.textContent).toContain('Nowhere.');
  });

  it('put each reason on a line of its own', () => {
    act(() => notify('Make this a GitHub stack', 'One reason.\nAnother reason.'));
    const lines = [...(status()?.querySelectorAll('.toast span.block span.block') ?? [])];
    expect(lines.map((line) => line.textContent)).toEqual(['One reason.', 'Another reason.']);
  });

  it('set what’s between backticks as code, in the line and under it, never the backticks', () => {
    act(() => notify('Couldn’t install the `lo` command', 'Another `lo` file is already there.'));
    act(() => announce('Installed the `lo` command', 'Run `lo .` in a repo.'));
    const cards = [...(status()?.querySelectorAll('.toast') ?? [])];
    expect(cards.map((card) => card.textContent)).toEqual([
      'Couldn’t install the lo commandAnother lo file is already there.',
      'Installed the lo commandRun lo . in a repo.',
    ]);
    const code = [...(status()?.querySelectorAll('.toast .code-small') ?? [])];
    expect(code.map((each) => each.textContent)).toEqual(['lo', 'lo', 'lo', 'lo .']);
  });

  it('keep what came with a failure behind Details, with Copy', async () => {
    act(() => notify('Couldn’t update Lo', '', { details: 'Failed to copy Lo.app' }));
    const card = status()?.querySelector('.toast');
    const details = [...(card?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === 'Details',
    );
    expect(details?.getAttribute('aria-expanded')).toBe('false');
    expect(card?.textContent).not.toContain('Failed to copy Lo.app');
    await act(async () => {
      details?.click();
      await Promise.resolve();
    });
    expect(details?.getAttribute('aria-expanded')).toBe('true');
    const text = document.getElementById(details?.getAttribute('aria-controls') ?? '');
    expect(text?.textContent).toContain('Failed to copy Lo.app');
    expect(text?.querySelector('button')?.textContent).toMatch(/^Copy/);
  });

  it('show a failure as one, with Details or not, a block as a warning, and a reason as news', () => {
    act(() => {
      notify('Couldn’t update Lo', '', { details: 'Failed to copy Lo.app' });
      notify('Couldn’t open #82', 'The browser sent it straight back.');
      notify('Can’t check for updates', 'This copy of Lo is built from source.', {
        tone: 'warning',
      });
    });
    const icons = [...(status()?.querySelectorAll('.toast > span:first-child') ?? [])];
    expect(icons.map((icon) => icon.className)).toEqual([
      'toast-icon flex-none text-danger',
      'toast-icon flex-none text-danger',
      'toast-icon flex-none text-warning',
    ]);
    act(() => refuse('Sign in to comment'));
    const newest = [...(status()?.querySelectorAll('.toast > span:first-child') ?? [])].at(-1);
    expect(newest?.className).toBe('toast-icon flex-none text-info');
  });

  it('keep a note with Details or a button twice as long, whether or not a window draws it', () => {
    const back = { label: 'Back', onClick: () => undefined };
    act(() => {
      notify('Couldn’t update Lo', '', { details: 'Failed to copy Lo.app' });
      announce('Moved the comment', '', back);
      announce('Copied path');
    });
    act(() => {
      vi.advanceTimersByTime(NOTICE_TIME);
    });
    expect(notices().map((each) => each.title)).toEqual([
      'Couldn’t update Lo',
      'Moved the comment',
    ]);
    act(() => {
      vi.advanceTimersByTime(NOTICE_TIME);
    });
    expect(notices()).toEqual([]);
    act(() => root?.unmount());
    root = undefined;
    notify('Couldn’t update Lo', '', { details: 'Failed to copy Lo.app' });
    vi.advanceTimersByTime(NOTICE_TIME);
    expect(notice()).toMatchObject({ title: 'Couldn’t update Lo' });
    vi.advanceTimersByTime(NOTICE_TIME);
    expect(notice()).toBeUndefined();
  });

  it('say what’s done with a tick, in one line', () => {
    act(() => announce('Made #82, #83 and #84 a GitHub stack'));
    expect(toast()).toEqual({
      title: 'Made #82, #83 and #84 a GitHub stack',
      body: null,
      icon: true,
    });
    expect(status()?.querySelector('.toast .text-success')).not.toBeNull();
  });

  it('say what went wrong with no control in view at danger tone, in one line', () => {
    act(() => fail('Couldn’t copy the prompt'));
    expect(toast()).toEqual({ title: 'Couldn’t copy the prompt', body: null, icon: true });
    expect(status()?.querySelector('.toast .text-danger')).not.toBeNull();
    // What main said goes behind Details.
    act(() => fail('Couldn’t copy the prompt', 'The clipboard is busy.'));
    expect(notice()).toMatchObject({ tone: 'danger', details: 'The clipboard is busy.' });
    const more = [...(status()?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === 'Details',
    );
    expect(more).toBeDefined();
  });

  it('go after their time with no window drawing them', () => {
    act(() => root?.unmount());
    root = undefined;
    notify('Back', 'Nowhere.');
    vi.advanceTimersByTime(NOTICE_TIME - 1);
    expect(notice()).toMatchObject({ title: 'Back' });
    vi.advanceTimersByTime(1);
    expect(notice()).toBeUndefined();
  });
});

/** The reader presses `key`, `after` ms after what came before. */
function type(key: string, after = 100, init: KeyboardEventInit = {}): void {
  act(() => {
    vi.advanceTimersByTime(after);
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  });
}

/** Hears presses, and keys as the window does. Returns a function that stops both. */
function hear(): () => void {
  const stops = [hearPresses(window), listen(window, registry())];
  return () => {
    // A click ends what's still taken of the last keys.
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    for (const stop of stops) stop();
  };
}

describe('why a press did nothing', () => {
  beforeEach(hear);

  it('is in the status bar until the next press, and in no toast', () => {
    draw(true);
    press('c', () => refuse('No more changes'));
    expect(said()).toBe('No more changes');
    expect(toasts()).toEqual([]);
    // A key that only changes others is no press.
    press('Shift');
    expect(said()).toBe('No more changes');
    // Nor is the key that was refused, held down.
    act(() => {
      const held = { key: 'c', repeat: true, bubbles: true };
      document.body.dispatchEvent(new KeyboardEvent('keydown', held));
    });
    expect(said()).toBe('No more changes');
    press('j');
    expect(said()).toBe('');
    // The pointer's is one.
    press('c', () => refuse('No more changes'));
    act(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(said()).toBe('');
  });

  it('is the last press’s alone, said again as the same key is refused again', () => {
    draw(true);
    press('x', () => refuse('Go to a thread first'));
    press('c', () => refuse('No more changes'));
    expect(notices().map((each) => each.title)).toEqual(['No more changes']);
    const item = document.querySelector('footer [role="status"]')?.firstElementChild;
    press('c', () => refuse('No more changes'));
    // A new one, for a screen reader to say again.
    expect(said()).toBe('No more changes');
    expect(document.querySelector('footer [role="status"]')?.firstElementChild).not.toBe(item);
  });

  it('goes after a few seconds with nothing pressed', () => {
    draw(true);
    press('c', () => refuse('No more changes'));
    act(() => {
      vi.advanceTimersByTime(NOTICE_TIME - 1);
    });
    expect(said()).toBe('No more changes');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(said()).toBe('');
  });

  it('stays long enough to read when it comes a while after its press', () => {
    draw(true);
    press('d');
    act(() => {
      vi.advanceTimersByTime(500);
      refuse('No definition of `parse`');
    });
    press('j');
    expect(said()).toBe('No definition of parse');
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    press('j');
    expect(said()).toBe('');
  });

  it('takes no toast’s room, and leaves what else is said', () => {
    draw(true);
    act(() => {
      for (const each of ['One', 'Two', 'Three']) announce(each);
    });
    press('c', () => refuse('No more changes'));
    expect(toasts().map((each) => each.title)).toEqual(['One', 'Two', 'Three']);
    press('j');
    expect(notices().map((each) => each.title)).toEqual(['One', 'Two', 'Three']);
  });

  it('is a toast where no bar can say it, and goes with the next press all the same', () => {
    draw(false);
    press('c', () => refuse('No more changes'));
    expect(toasts().map((each) => each.title)).toEqual(['No more changes']);
    press('j');
    expect(notices()).toEqual([]);
    draw(true);
    // Several reasons are a line each, which a bar has no room for.
    press('s', () => refuse('One reason\nAnother'));
    expect(toasts()).toHaveLength(1);
    expect(said()).toBe('');
    // A dialog's scrim is over the bar.
    const scrim = document.createElement('div');
    scrim.dataset['loScrim'] = '';
    scrim.dataset['open'] = '';
    document.body.append(scrim);
    press('s', () => refuse('Write a comment first'));
    expect(toast()?.title).toBe('Write a comment first');
    expect(said()).toBe('');
  });

  it('stays through what’s pressed next with a button to press, as does what isn’t a refusal', () => {
    draw(true);
    const button = { label: 'Comment on file', onClick: () => undefined };
    press('c', () => refuse('These lines take no comment', button));
    act(() => remark('GitHub didn’t let rozed-bot resolve this thread'));
    press('j');
    expect(toasts().map((each) => each.title)).toEqual([
      'These lines take no comment',
      'GitHub didn’t let rozed-bot resolve this thread',
    ]);
    expect(said()).toBe('');
  });

  it('goes with the bar that says it, not to a toast in the next tab', () => {
    draw(true);
    press('c', () => refuse('No more changes'));
    draw(false);
    expect(notices()).toEqual([]);
    expect(toasts()).toEqual([]);
  });
});

describe('what’s typed on after a key for a field that didn’t open', () => {
  /** The commands run, by name. */
  let ran: string[];
  /** What a comment box is refused with as it's asked for, or later, if it's refused. */
  let why: string | undefined;
  let late: (() => void) | undefined;
  /** Whether the row the keyboard is on is scrolled out of sight. */
  let away: boolean;

  beforeEach(() => {
    away = false;
    ran = [];
    why = 'No thread on this line';
    late = undefined;
    const declared = defineCommands('notes', {
      write: { label: 'Write', group: 'Comments', keys: ['r'], opensField: true },
      mark: { label: 'Mark', group: 'Review', keys: ['e'] },
      next: { label: 'Next', group: 'Go', keys: ['j', 'down'], repeat: true },
      // Refused as `write` is, but opens nothing to type in.
      settle: { label: 'Settle', group: 'Comments', keys: ['x'] },
      reply: {
        label: 'Reply',
        group: 'Comments',
        keys: ['i'],
        targets: ['row'],
        opensField: 'reply to it',
      },
      unlabelled: {
        label: 'Edit',
        group: 'Comments',
        keys: ['g i'],
        targets: ['row'],
        opensField: true,
      },
    });
    const commands = handlers(declared, {
      write: {
        run: () => {
          ran.push('write');
          late = () => refuse('The thread’s diff is still loading');
        },
        enabled: () => why ?? true,
      },
      mark: { run: () => void ran.push('mark') },
      next: { run: () => void ran.push('next') },
      settle: { run: () => undefined, enabled: () => 'Go to a thread first' },
      reply: { run: () => void ran.push('reply') },
      unlabelled: { run: () => void ran.push('unlabelled') },
    });
    createRegistry(commands, 'mac');
    draw(true);
    const list = document.createElement('div');
    list.dataset['loScope'] = 'list';
    list.tabIndex = 0;
    document.body.append(list);
    const back = () => {
      away = false;
      return true;
    };
    setScopeSource(list, {
      target: () => ({ kind: 'row', row: '1', ...(away && { away: { line: back } }) }),
    });
    list.focus();
    return hear();
  });

  it('runs no command, and leaves why until the next key after it', () => {
    type('r');
    expect(said()).toBe('No thread on this line');
    for (const key of ['e', 'e', ' ', 'j', '.', 'j']) {
      type('Shift', 50);
      type(key, 300);
    }
    expect(ran).toEqual([]);
    // Longer than it would stay by itself.
    act(() => {
      vi.advanceTimersByTime(NOTICE_TIME * 2);
    });
    expect(said()).toBe('No thread on this line');
    type('j');
    expect(ran).toEqual(['next']);
    expect(said()).toBe('');
  });

  it('loses no key pressed on purpose: after a look, held down, or that types nothing', () => {
    type('r');
    type('j', 450);
    expect(ran).toEqual(['next']);
    type('r');
    type('ArrowDown');
    expect(ran).toEqual(['next', 'next']);
    expect(said()).toBe('');
    type('e');
    expect(ran).toEqual(['next', 'next', 'mark']);
    type('r');
    type('j');
    type('j', 30, { repeat: true });
    type('j', 30, { repeat: true });
    expect(ran.slice(3)).toEqual(['next', 'next']);
    type('r');
    act(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    type('e');
    expect(ran.slice(5)).toEqual(['mark']);
  });

  it('leaves the key that asked, which opens the field at once where it can by now, or says why again', () => {
    type('r');
    for (const key of ['e', 'r', 'e', 'r', 'r', 'j', 'R']) {
      type(key);
      expect(said()).toBe('No thread on this line');
    }
    expect(ran).toEqual([]);
    why = undefined;
    type('r');
    expect(ran).toEqual(['write']);
    // Asked for by none, as from a menu, no letter is the one that asked.
    why = 'No thread on this line';
    act(() => void registry().run('notes.write', NO_TARGET));
    why = undefined;
    type('r');
    type('e');
    expect(ran).toEqual(['write']);
  });

  it('runs no command after a key that only brought its row back, and says what to press once there’s any', () => {
    away = true;
    type('i');
    expect(away).toBe(false);
    expect(said()).toBe('');
    // At once, as one who knows does.
    type('i', 50);
    expect(ran).toEqual(['reply']);
    away = true;
    type('i');
    for (const key of ['e', 'j', 'e']) {
      type(key);
      expect(said()).toBe('Press i again to reply to it');
    }
    act(() => {
      vi.advanceTimersByTime(NOTICE_TIME * 2);
    });
    expect(said()).toBe('Press i again to reply to it');
    type('i');
    expect(ran).toEqual(['reply', 'reply']);
    expect(said()).toBe('');
    // It goes as that's pressed however soon, and names a sequence whole.
    away = true;
    type('g');
    type('i');
    type('e', 350);
    expect(said()).toBe('Press gi again');
    type('Escape', 50);
    expect(said()).toBe('');
    // Nothing typed, nothing said.
    away = true;
    type('i');
    type('j', 500);
    expect(ran).toEqual(['reply', 'reply', 'next']);
    expect(said()).toBe('');
  });

  it('is a command after one that opens no field', () => {
    type('x');
    expect(said()).toBe('Go to a thread first');
    type('e');
    expect(ran).toEqual(['mark']);
  });

  it('is none after one refused later either, unless something else was pressed since', () => {
    why = undefined;
    type('r');
    act(() => {
      vi.advanceTimersByTime(3000);
      late?.();
    });
    type('e');
    expect(ran).toEqual(['write']);
    type('r', 1000);
    // One the registry leaves to the view, as Vim's moves are.
    type('w');
    act(() => {
      vi.advanceTimersByTime(3000);
      late?.();
    });
    type('e');
    expect(ran).toEqual(['write', 'write', 'mark']);
  });

  it('keeps a toast that says why with a button there too, for as long again after it', () => {
    why = undefined;
    type('r');
    act(() =>
      refuse('These lines take no comment', { label: 'Comment on file', onClick: () => undefined }),
    );
    for (let typed = 0; typed < 50; typed++) type('e', 300);
    expect(ran).toEqual(['write']);
    act(() => {
      vi.advanceTimersByTime(NOTICE_TIME * 2 - 1);
    });
    expect(toasts().map((each) => each.title)).toEqual(['These lines take no comment']);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(notices()).toEqual([]);
  });
});

describe('toasts that wait', () => {
  it('stay below a note that passes, in a region of their own, and are there before and after it', () => {
    act(() => root?.render(<Notices waiting={<div data-testid="waiting">Lo 0.2.0 is out</div>} />));
    const waiting = () => region()?.querySelector('[data-testid="waiting"]');
    expect(waiting()?.textContent).toBe('Lo 0.2.0 is out');
    act(() => notify('Back', 'Nowhere.'));
    // Not inside the notes' region, which says each note as it comes.
    expect(status()?.contains(waiting() ?? null)).toBe(false);
    expect(waiting()?.closest('[role="status"]')).not.toBe(status());
    const [note, held] = [...(region()?.children ?? [])];
    expect(note?.textContent).toBe('BackNowhere.');
    expect(held?.contains(waiting() ?? null)).toBe(true);
    act(() => {
      vi.advanceTimersByTime(NOTICE_TIME);
    });
    expect(status()?.textContent).toBe('');
    expect(waiting()?.textContent).toBe('Lo 0.2.0 is out');
  });
});

describe('a command that did nothing', () => {
  it('says why when its handler says it can’t run, whoever asked', () => {
    const [command] = keys.commands;
    expect(command).toBeDefined();
    createRegistry(
      keys.commands.map((each) =>
        each.id === 'keys.help'
          ? { ...each, handler: { run() {}, enabled: () => 'Key help is busy.' } }
          : each,
      ),
      'mac',
    );
    act(() => {
      registry().run('keys.help', NO_TARGET);
    });
    // The reason alone: never under the name of what was asked for.
    expect(toasts()).toEqual([{ title: 'Key help is busy.', body: null, icon: true }]);
  });

  it('says nothing when it ran', () => {
    act(() => {
      registry().run('keys.help', NO_TARGET);
    });
    expect(status()?.textContent).toBe('');
  });

  it('dims Back and Forward with nowhere to go, no reason with them, and their keys say so', () => {
    expect(registry().enabled('keys.back', NO_TARGET)).toBe('');
    expect(registry().enabled('keys.forward', NO_TARGET)).toBe('');
    act(() => {
      registry().run('keys.back', NO_TARGET);
    });
    expect(notice()?.title).toBe('Nowhere to go back to');
    act(() => {
      registry().run('keys.forward', NO_TARGET);
    });
    expect(notice()?.title).toBe('Nowhere to go forward to');
    // A place a view can show again: Back has somewhere to go, and once there, Forward does.
    const { history } = registry();
    const shown: unknown[] = [];
    history.register('', 'diff', (at) => {
      shown.push(at);
      return true;
    });
    history.record({ view: 'diff', at: { kind: 'file', file: 'a.ts' } });
    expect(registry().enabled('keys.back', NO_TARGET)).toBe(true);
    expect(registry().enabled('keys.forward', NO_TARGET)).toBe('');
    act(() => {
      registry().run('keys.back', NO_TARGET);
    });
    expect(shown).toEqual([{ kind: 'file', file: 'a.ts' }]);
    expect(registry().enabled('keys.back', NO_TARGET)).toBe('');
  });

  it('skips a place that’s gone, and with none left, dims Back', () => {
    const { history } = registry();
    const gone = new Set<string>();
    const shown: string[] = [];
    history.register(
      '',
      'diff',
      (at) => {
        shown.push(fileOf(at) ?? '');
        return true;
      },
      (at) => !gone.has(fileOf(at) ?? ''),
    );
    history.record({ view: 'diff', at: { kind: 'file', file: 'a.ts' } });
    history.record({ view: 'diff', at: { kind: 'file', file: 'b.ts' } });
    // A push removes b.ts: Back goes past it, to a.ts.
    gone.add('b.ts');
    act(() => {
      registry().run('keys.back', NO_TARGET);
    });
    expect(shown).toEqual(['a.ts']);
    // Forward from a.ts has only b.ts, which is gone.
    expect(registry().enabled('keys.forward', NO_TARGET)).toBe('');
    act(() => {
      registry().run('keys.forward', NO_TARGET);
    });
    expect(shown).toEqual(['a.ts']);
  });

  it('skips where the cursor is, and with nowhere else, dims Back', () => {
    const { history } = registry();
    const at = { view: 'diff', at: { kind: 'file', file: 'a.ts' } } as const;
    history.register('', 'diff', () => true);
    history.record(at);
    let cursor: typeof at | undefined;
    const stop = setMiddle({ focus: () => undefined, holds: () => false, here: () => cursor });
    expect(registry().enabled('keys.back', NO_TARGET)).toBe(true);
    // The cursor goes back to the place by hand: Back from there has nowhere to go.
    cursor = at;
    expect(registry().enabled('keys.back', NO_TARGET)).toBe('');
    stop();
  });
});
