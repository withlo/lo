// @vitest-environment jsdom
// The shared pieces that wait, fail and float: a button at work, a control that can't be used, a
// problem, a button that copies, a dialog's foot, a popover, the toast stack, a view that waits and
// the mark that moves.

import { act, useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { buildCss, declarations, hasRule } from '../scripts/stylesheet.ts';
import { missingRules } from '../test/classes.ts';
import { cleanUp, click, render, rerender, tipOf } from '../test/dom.ts';
import { Button } from './Button.tsx';
import { catchFocus } from './commands/index.ts';
import { COPIED_MS, CopyButton, CopyRoute } from './CopyButton.tsx';
import { Dialog, type DialogState } from './Dialog.tsx';
import { Loading, LOADING_DELAY_MS, LOADING_SLOW_MS, loadingIn, Skeletons } from './Loading.tsx';
import { LogoMotion } from './LogoMotion.tsx';
import { logoSeconds } from './logoFrames.ts';
import { setMotion } from './motion.ts';
import { Popover } from './Popover.tsx';
import { Problem } from './Problem.tsx';
import { Skeleton } from './Spinner.tsx';
import { StatusItem } from './StatusBar.tsx';
import { Switch } from './Switch.tsx';
import { TOAST_LONG_MS, TOAST_MAX, TOAST_MS, ToastStack, type StackedToast } from './Toast.tsx';
import { TOOLTIP_DELAY } from './Tooltip.tsx';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  cleanUp();
  setMotion('system');
  vi.useRealTimers();
});

const buttons = (root: ParentNode) =>
  [...root.querySelectorAll('button')].map((button) => button.textContent);

/** What a button that does work says now: the face of it that shows. */
const says = (button: Element | null | undefined) =>
  button?.querySelector('span > span:not([aria-hidden])')?.textContent;

/** What a copy button's face reads now, and what the live region beside it says. */
const reading = (host: HTMLElement) => ({
  face: [...host.querySelectorAll('button .inline-grid > span')].find(
    (face) => !face.classList.contains('invisible'),
  )?.textContent,
  said: host.querySelector('[role="status"]')?.textContent,
});

/** Presses the first button in `host`, and lets what it started settle. */
async function press(host: HTMLElement): Promise<void> {
  await act(async () => {
    host.querySelector('button')!.click();
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** Presses `Esc` in the dialog that's open. */
function escape(): void {
  act(() => {
    popup().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
}

/** Lets `ms` pass on the fake clock. */
function later(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** Lets a popup take focus, which it does as it mounts. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** A button that says more than one thing as its work goes on, at one stage of it. */
const stage = (busy: boolean, working: string) => (
  <Button size="sm" busy={busy} working={working} widest="Trusting…">
    Trust repo…
  </Button>
);

/** A popover opened from a status bar item, as the kept drafts' is. */
function Kept() {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="Kept drafts"
      trigger={
        <StatusItem hint="Show kept drafts" hintKeys={['g', 'K']}>
          2 kept drafts
        </StatusItem>
      }
    >
      <p>retry.ts · line 41 · r2</p>
    </Popover>
  );
}

describe('a button at work', () => {
  it('says what it’s doing in the room it kept, keeps focus, and does nothing when pressed', () => {
    const run = vi.fn<() => void>();
    const host = render(
      <Button variant="primary" busy={false} working="Merging" onClick={run}>
        Merge #264
      </Button>,
    );
    const button = host.querySelector('button')!;
    // Both faces are there from the start, so its width is the wider one's throughout.
    expect(button.querySelectorAll('.inline-grid > span')).toHaveLength(2);
    expect(says(button)).toBe('Merge #264');
    expect(button.hasAttribute('aria-busy')).toBe(false);
    button.focus();
    rerender(
      host,
      <Button variant="primary" busy working="Merging" onClick={run}>
        Merge #264
      </Button>,
    );
    expect(says(button)).toBe('Merging');
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.querySelector('.spinner')).not.toBeNull();
    // Not `disabled`: focus stays on it.
    expect(button.disabled).toBe(false);
    expect(document.activeElement).toBe(button);
    click(button);
    expect(run).not.toHaveBeenCalled();
  });

  it('is plain when it never works', () => {
    const host = render(<Button>Close</Button>);
    expect(host.querySelector('button')?.innerHTML).toBe('Close');
  });

  it('keeps its label, and so its name, when it has no words of its own for the wait', () => {
    const host = render(<Button busy>Fetch</Button>);
    const button = host.querySelector('button')!;
    expect(says(button)).toBe('Fetch');
    expect(button.querySelector('span > span:not([aria-hidden]) .spinner')).not.toBeNull();
  });

  it('holds the room of the widest thing it says, unseen, whatever it says now', () => {
    const host = render(stage(false, 'Waiting…'));
    const button = host.querySelector('button')!;
    const held = () => button.querySelector('.inline-grid > span:last-child')!;
    for (const [busy, working] of [
      [false, 'Waiting…'],
      [true, 'Waiting…'],
      [true, 'Trusting…'],
    ] as const) {
      rerender(host, stage(busy, working));
      expect(says(button)).toBe(busy ? working : 'Trust repo…');
      expect(held().textContent).toBe('Trusting…');
      expect(held().className).toContain('invisible');
      expect(held().getAttribute('aria-hidden')).toBe('true');
      // Beside the ring's room, as the words are while the ring turns.
      expect(held().firstElementChild?.className).toContain('size-12');
    }
  });

  it('gives a screen reader the key its tooltip shows, never the key caps', () => {
    const host = render(
      <>
        <Button
          icon
          aria-label="Command palette"
          hint="Command palette"
          hintKeys={['⌘⇧P']}
          hintShortcut="Meta+Shift+P"
        >
          P
        </Button>
        <Button icon aria-label="Next unread file" hint="Next unread file" hintKeys={[']', 'f']}>
          F
        </Button>
      </>,
    );
    const [chord, sequence] = [...host.querySelectorAll('button')];
    expect(chord?.getAttribute('aria-keyshortcuts')).toBe('Meta+Shift+P');
    expect(sequence?.hasAttribute('aria-keyshortcuts')).toBe(false);
    expect(sequence?.getAttribute('aria-description')).toBe('Keys ] then f');
  });
});

describe('a control that can’t be used', () => {
  it('keeps its box: a button its outline and fill, a switch its ring', async () => {
    const host = render(
      <>
        <Button disabled>Open</Button>
        <Button variant="primary" aria-disabled>
          Merge
        </Button>
        <Switch checked={false} onCheckedChange={() => {}} aria-label="Merge when ready" />
        <Switch checked onCheckedChange={() => {}} disabled aria-label="Start at login" />
      </>,
    );
    expect(await missingRules(host)).toEqual([]);
    const [plain, primary] = [...host.querySelectorAll('button')];
    for (const button of [plain, primary]) {
      expect(button?.className).toContain('disabled:border-border-subtle');
      expect(button?.className).toContain('not-aria-busy:aria-disabled:bg-bg-element');
      expect(button?.className).not.toContain('disabled:border-transparent');
    }
    const css = await buildCss(['inset-ring-fg-dim']);
    expect(declarations(css, 'inset-ring-fg-dim')).toContain('var(--lo-fg-dim)');
    expect(host.querySelector('[role="switch"]')?.className).toContain('inset-ring-fg-dim');
  });

  it('keeps a switch that’s on reading as on while it can’t be changed: its accent at half', async () => {
    const half = 'data-disabled:data-checked:bg-accent/50';
    const css = await buildCss([half]);
    expect(hasRule(css, half)).toBe(true);
    expect(css).toContain('color-mix(in oklab, var(--lo-accent) 50%, transparent)');
    const host = render(
      <Switch checked onCheckedChange={() => {}} disabled aria-label="Import rozed-bot" />,
    );
    const track = host.querySelector('[role="switch"]');
    expect(track?.className).toContain(half);
    expect(track?.querySelector('span')?.className).toContain(
      'data-disabled:data-checked:bg-on-accent',
    );
  });
});

describe('a button that can’t be pressed now', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is dimmed and out of the tab order, and says why in its tooltip and to a screen reader', () => {
    const run = vi.fn<() => void>();
    const host = render(
      <div className="lo-app">
        <Button disabled hint="Sign in to comment" hintKeys={['c']} onClick={run}>
          Comment
        </Button>
      </div>,
    );
    const button = host.querySelector('button')!;
    // Said to be disabled, not made so: a `disabled` button gets no pointer, and so no tooltip.
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.tabIndex).toBe(-1);
    expect(button.getAttribute('aria-description')).toBe('Sign in to comment');
    expect(button.className).toContain('not-aria-busy:aria-disabled:text-fg-disabled');
    click(button);
    expect(run).not.toHaveBeenCalled();
    // The pointer resting on it brings the reason, alone: not its key, which does nothing now.
    act(() => {
      button.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: host }));
      button.dispatchEvent(new MouseEvent('mouseenter', { relatedTarget: host }));
      button.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      vi.advanceTimersByTime(TOOLTIP_DELAY);
    });
    expect(host.querySelector('.tooltip')?.textContent).toBe('Sign in to comment');
  });

  it('shows its tooltip for focus a key moved to it, and never for focus put on it', () => {
    onTestFinished(catchFocus(window));
    const host = render(
      <div className="lo-app">
        <Button hint="Done" hintKeys={['⏎']}>
          Done
        </Button>
      </div>,
    );
    const button = host.querySelector('button')!;
    act(() => {
      button.focus();
      vi.advanceTimersByTime(TOOLTIP_DELAY);
    });
    expect(host.querySelector('.tooltip')).toBeNull();
    act(() => button.blur());
    // As the browser moves it, once the key is pressed.
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      button.focus();
      vi.advanceTimersByTime(TOOLTIP_DELAY);
    });
    expect(host.querySelector('.tooltip')?.textContent).toContain('Done');
    // It names the control's key too.
    expect(host.querySelectorAll('.tooltip kbd')).toHaveLength(1);
    // And it goes as focus does.
    act(() => {
      button.blur();
      vi.advanceTimersByTime(TOOLTIP_DELAY);
    });
    expect(host.querySelector('.tooltip')).toBeNull();
  });

  it('is dimmed with no tooltip where its reason is empty, as its dimmed label says it all', () => {
    const run = vi.fn<() => void>();
    const host = render(
      <div className="lo-app">
        <Button disabled hint="" onClick={run}>
          Back
        </Button>
      </div>,
    );
    const button = host.querySelector('button')!;
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('aria-description')).toBe(false);
    click(button);
    expect(run).not.toHaveBeenCalled();
    act(() => {
      button.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: host }));
      button.dispatchEvent(new MouseEvent('mouseenter', { relatedTarget: host }));
      button.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      vi.advanceTimersByTime(TOOLTIP_DELAY);
    });
    expect(host.querySelector('.tooltip')).toBeNull();
  });

  it('is plainly disabled with no reason to give', () => {
    const host = render(<Button disabled>Open</Button>);
    const button = host.querySelector('button')!;
    expect(button.disabled).toBe(true);
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(button.hasAttribute('aria-description')).toBe(false);
  });
});

describe('Problem', () => {
  it('says what failed, why and what to do, and keeps what came back behind Details', async () => {
    const again = vi.fn<() => void>();
    const copy = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    const host = render(
      <CopyRoute copy={copy}>
        <Problem
          title="Couldn’t fetch the diff"
          reason="GitHub didn’t answer."
          action={{ label: 'Try again', onClick: again }}
          details="GET /repos/withlo/lo/pulls/264 502"
        />
      </CopyRoute>,
    );
    // The alert is what failed and why, and not the buttons after it.
    const alert = host.querySelector('[role="alert"]')!;
    expect([...alert.children].map((line) => line.textContent)).toEqual([
      'Couldn’t fetch the diff',
      'GitHub didn’t answer.',
    ]);
    expect(alert.querySelector('button')).toBeNull();
    expect(host.querySelector('pre')).toBeNull();
    const details = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Details')!;
    expect(details.getAttribute('aria-expanded')).toBe('false');
    click(details);
    expect(details.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('pre')?.textContent).toBe('GET /repos/withlo/lo/pulls/264 502');
    click([...host.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!);
    expect(again).toHaveBeenCalledTimes(1);
    const copyButton = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.startsWith('Copy'),
    )!;
    await act(async () => {
      copyButton.click();
      await Promise.resolve();
    });
    // Through the window's own way to copy.
    expect(copy).toHaveBeenCalledWith('GET /repos/withlo/lo/pulls/264 502');
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Copied');
    expect(await missingRules(host)).toEqual([]);
    cleanUp();
    const whole = render(<Problem layout="view" title="Can’t open #264" />);
    expect(await missingRules(whole)).toEqual([]);
  });

  it('has the command that puts it right under what failed, whole, with Copy', async () => {
    const copy = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    const host = render(
      <CopyRoute copy={copy}>
        <Problem tone="warn" title="Can’t find Git" commands={['xcode-select --install']} />
      </CopyRoute>,
    );
    const well = host.querySelector('pre')?.parentElement;
    expect(well?.querySelector('code')?.textContent).toBe('xcode-select --install');
    expect(host.querySelector('[role="alert"]')?.contains(well ?? null)).toBe(false);
    await act(async () => {
      well?.querySelector('button')?.click();
      await Promise.resolve();
    });
    expect(copy).toHaveBeenCalledWith('xcode-select --install');
    expect(await missingRules(host)).toEqual([]);
  });

  it('keeps a view’s text behind Details in a well as wide as what failed, under the buttons', async () => {
    const host = render(
      <Problem
        layout="view"
        title="Can’t show the timeline"
        reason="GitHub returned an error."
        action={{ label: 'Try again', onClick: () => {} }}
        details="GitHub answered 502: Bad Gateway"
      />,
    );
    click([...host.querySelectorAll('button')].find((b) => b.textContent === 'Details')!);
    const well = host.querySelector('pre')?.parentElement;
    // The well's own look, its Copy inside it after the text, and its text to the left.
    expect(well?.className).toContain('bg-bg-well');
    expect(well?.className).toContain('rounded-sm');
    expect(well?.className).toContain('p-12');
    expect(well?.className).toContain('text-start');
    // Its fill is the view's own ground, so a hairline draws it, as the overview's wells have.
    expect(well?.className).toContain('inset-ring inset-ring-border');
    const css = await buildCss(['bg-bg-well', 'inset-ring-border']);
    expect(declarations(css, 'bg-bg-well')).toContain('var(--lo-bg-well)');
    expect(css).toContain('var(--lo-border)');
    expect(well?.querySelector(':scope > pre ~ button')?.textContent).toMatch(/^Copy/);
    // 12 px under the buttons, inside what opens, and in the column the alert sets the width of,
    // adding none of its own.
    expect(well?.parentElement?.className).toBe('pt-12');
    const column = host.querySelector('[role="alert"]')?.parentElement;
    expect(column?.className).toContain('max-w-read-measure');
    expect(column?.contains(well ?? null)).toBe(true);
    expect(well?.closest('.w-0.min-w-full')).not.toBeNull();
    expect(await missingRules(host)).toEqual([]);
  });
});

describe('Problem in a status item’s details', () => {
  it('stacks what failed, why, the command and the buttons, with no box of its own', async () => {
    const copy = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    const host = render(
      <CopyRoute copy={copy}>
        <Problem
          layout="details"
          title="Can’t find Git"
          reason="Lo needs Git to fetch the local copy."
          commands={['xcode-select --install']}
          action={{ label: 'Check again', onClick: () => {} }}
          details="spawn git ENOENT"
        />
      </CopyRoute>,
    );
    const problem = host.firstElementChild!;
    // The popover is its box: no border or ground of its own.
    expect(problem.className).not.toMatch(/border|bg-/);
    // The title on its row after a red triangle, then the reason under it, across the width.
    const alert = host.querySelector('[role="alert"]')!;
    expect([...alert.querySelectorAll('p')].map((line) => line.textContent)).toEqual([
      'Can’t find Git',
      'Lo needs Git to fetch the local copy.',
    ]);
    expect(alert.querySelector('p svg')?.getAttribute('class')).toContain('text-danger');
    // The command whole in its own well, on a line that scrolls, with Copy at its end.
    const command = [...host.querySelectorAll('pre')].find(
      (pre) => pre.textContent === 'xcode-select --install',
    );
    const well = command?.parentElement;
    expect(well?.className).toContain('bg-bg-well');
    expect(well?.className).toContain('px-8 py-6');
    expect(command?.className).toContain('whitespace-pre');
    expect(command?.className).toContain('overflow-x-auto');
    const copyButton = well?.querySelector(':scope > pre ~ button');
    expect(copyButton?.textContent).toMatch(/^Copy/);
    await act(async () => {
      copyButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    expect(copy).toHaveBeenCalledWith('xcode-select --install');
    // Then the buttons, the one thing to do first and Details after.
    const row = [...host.querySelectorAll('button')]
      .filter((button) => !well?.contains(button))
      .map((button) => button.textContent);
    expect(row).toEqual(['Check again', 'Details']);
    expect(await missingRules(host)).toEqual([]);
  });

  it('is amber while it’s a wait, as its item’s ball is', () => {
    const host = render(
      <Problem
        layout="details"
        tone="warn"
        title="Can’t fetch the local copy"
        reason="GitHub didn’t respond."
      />,
    );
    expect(host.querySelector('[role="alert"] svg')?.getAttribute('class')).toContain(
      'text-warning',
    );
    cleanUp();
    const inline = render(<Problem tone="warn" title="Can’t fetch the local copy" />);
    expect(inline.firstElementChild?.className).toContain('bg-warning-bg');
    expect(inline.firstElementChild?.className).not.toContain('danger');
  });
});

/** The classes of the triangle of the problem in the dialog on screen. */
function triangle(): string | null | undefined {
  return document.querySelector('[role="dialog"] svg')?.getAttribute('class');
}

describe('CopyButton', () => {
  it('reads Copied for two seconds, and not at all when nothing was copied', async () => {
    vi.useFakeTimers();
    let copies = true;
    const host = render(<CopyButton onCopy={() => copies}>Copy the log</CopyButton>);
    // The live region is beside the button, not in it.
    expect(host.querySelector('button [role="status"]')).toBeNull();
    await press(host);
    expect(reading(host)).toEqual({ face: 'Copied', said: 'Copied' });
    act(() => {
      vi.advanceTimersByTime(COPIED_MS);
    });
    expect(reading(host)).toEqual({ face: 'Copy the log', said: '' });
    copies = false;
    await press(host);
    expect(reading(host)).toEqual({ face: 'Copy the log', said: '' });
  });

  it('puts its key’s chip after each thing it says, a button’s gap apart', async () => {
    const host = render(
      <CopyButton keys={['y', 'y']} size="sm" onCopy={() => true}>
        Copy
      </CopyButton>,
    );
    const button = host.querySelector('button')!;
    // Each face is its words, then the chips, in a row with the button's gap: the chips stay
    // beside the words that show, not past the room the widest face keeps.
    const faces = [...button.querySelectorAll('.inline-grid > span')];
    expect(
      faces.map((face) => [face.firstChild?.textContent, face.querySelectorAll('kbd').length]),
    ).toEqual([
      ['Copy', 2],
      ['Copied', 2],
      ['Couldn’t copy', 2],
    ]);
    expect(faces.every((face) => face.classList.contains('inline-flex'))).toBe(true);
    expect(faces.every((face) => face.classList.contains('gap-4'))).toBe(true);
    // A screen reader hears the key once, as the button's description, not as its chips' letters.
    expect(button.getAttribute('aria-description')).toBe('Keys y then y');
    expect(
      [...button.querySelectorAll('kbd')].every(
        (kbd) => kbd.getAttribute('aria-hidden') === 'true',
      ),
    ).toBe(true);
    await press(host);
    expect(reading(host)).toEqual({ face: 'Copiedyy', said: 'Copied' });
  });

  it('says it couldn’t copy when copying fails, and when nothing gives it a way to', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const host = render(
      <CopyButton onCopy={() => Promise.reject(new Error('refused'))}>Copy the log</CopyButton>,
    );
    await press(host);
    expect(reading(host)).toEqual({ face: 'Couldn’t copy', said: 'Couldn’t copy' });
    cleanUp();
    // A problem drawn with no `CopyRoute` around it.
    const alone = render(<Problem title="Couldn’t merge #264" details="405" />);
    click([...alone.querySelectorAll('button')].find((b) => b.textContent === 'Details')!);
    await press(alone.querySelector('pre')!.parentElement!);
    expect(reading(alone).said).toBe('Couldn’t copy');
    expect(logged).toHaveBeenCalledTimes(2);
    logged.mockRestore();
  });
});

/** The box in `host` that says what went wrong. */
const alertIn = (host: HTMLElement) => host.querySelector('[role="alert"]');

describe('a problem', () => {
  it('says only why where what it’s in is titled what failed', () => {
    const titled = render(<Problem layout="inline" title="Can’t merge #264" reason="Offline." />);
    expect(alertIn(titled)?.textContent).toBe('Can’t merge #264 Offline.');
    cleanUp();
    const only = render(
      <Problem layout="inline" reason="Offline." others={[{ label: 'Open', onClick: () => {} }]} />,
    );
    expect(alertIn(only)?.textContent).toBe('Offline.');
    expect(alertIn(only)?.children).toHaveLength(1);
    expect(buttons(only)).toEqual(['Open']);
  });
});

const popup = () => document.body.querySelector<HTMLElement>('[role="dialog"]')!;

/** The dialog's button that says `name`, before its key. */
const named = (name: string) =>
  [...popup().querySelectorAll('button')].find(
    (button) => (says(button) ?? button.textContent).replace(/(?:⌘⏎|Esc)$/, '') === name,
  );

describe('a dialog that does something', () => {
  const run = vi.fn<() => void>();
  const closed = vi.fn<() => void>();
  const dialog = (state: DialogState, open = true) => (
    <Dialog
      open={open}
      onOpenChange={() => {}}
      onClosed={closed}
      title="Merge #264"
      state={state}
      action={{ label: 'Merge #264', working: 'Merging', onRun: run }}
      problem={{ title: 'GitHub refused the merge.', details: '405' }}
    >
      <p>Squash and merge into main.</p>
    </Dialog>
  );

  beforeEach(() => {
    run.mockClear();
    closed.mockClear();
  });

  it('draws its own foot, whose words follow where it has got to', async () => {
    const host = render(dialog('ask'));
    await settle();
    expect(named('Cancel')).toBeDefined();
    // The dialog itself has focus as it opens, so plain `⏎` presses nothing.
    expect(document.activeElement).toBe(popup());
    click(named('Merge #264')!);
    expect(run).toHaveBeenCalledTimes(1);

    rerender(host, dialog('working'));
    const merging = named('Merging')!;
    expect(merging.getAttribute('aria-busy')).toBe('true');
    // Cancel is dimmed, and says why to a screen reader and in its tooltip.
    const cancel = named('Cancel');
    expect(cancel?.getAttribute('aria-disabled')).toBe('true');
    expect(cancel?.getAttribute('aria-description')).toBe('Wait for GitHub to answer');
    expect(cancel?.tabIndex).toBe(-1);
    click(merging);
    expect(run).toHaveBeenCalledTimes(1);

    rerender(host, dialog('failed'));
    expect(popup().querySelector('[role="alert"]')?.textContent).toContain(
      'GitHub refused the merge.',
    );
    expect(named('Close')).toBeDefined();
    expect(named('Try again')).toBeDefined();
    expect(named('Cancel')).toBeUndefined();

    rerender(host, dialog('done'));
    expect(buttons(popup())).toEqual(['Done⌘⏎']);
    expect(await missingRules(document.body)).toEqual([]);
  });

  it('dims a main button that can’t run yet, which says why, until it can', async () => {
    const waiting = (disabled?: string, state: DialogState = 'ask') => (
      <Dialog
        open
        onOpenChange={() => {}}
        title="Sign in to GitHub"
        state={state}
        action={{ label: 'Open GitHub', onRun: run, disabled }}
      />
    );
    const host = render(waiting('Getting code'));
    await settle();
    const main = named('Open GitHub')!;
    act(() => main.focus());
    expect(main.getAttribute('aria-disabled')).toBe('true');
    expect(main.getAttribute('aria-description')).toBe('Getting code');
    click(main);
    expect(run).not.toHaveBeenCalled();
    rerender(host, waiting());
    // The same button, still with the focus the reader gave it.
    expect(named('Open GitHub')).toBe(main);
    expect(document.activeElement).toBe(main);
    expect(main.hasAttribute('aria-disabled')).toBe(false);
    click(main);
    expect(run).toHaveBeenCalledTimes(1);
    // Done is that button too.
    rerender(host, waiting(undefined, 'done'));
    expect(named('Done')).toBe(main);
    expect(document.activeElement).toBe(main);
  });

  it('can’t be left while it works: Esc asks nothing until the work is done', async () => {
    const change = vi.fn<(open: boolean, by: 'leave' | 'outside') => void>();
    const asking = (state: DialogState) => (
      <Dialog
        open
        onOpenChange={change}
        title="Merge #264"
        state={state}
        action={{ label: 'Merge #264', working: 'Merging', onRun: run }}
      >
        <p>Squash and merge into main.</p>
      </Dialog>
    );
    const host = render(asking('working'));
    await settle();
    escape();
    expect(change).not.toHaveBeenCalled();
    rerender(host, asking('failed'));
    escape();
    expect(change).toHaveBeenCalledWith(false, 'leave');
  });

  const copying = (state: DialogState) => (
    <Dialog
      open
      onOpenChange={() => {}}
      title="Sign in to GitHub"
      state={state}
      action={{ label: 'Open GitHub', working: 'Waiting', onRun: run }}
    >
      {/* Its row stays once there's nothing left to copy, so the dialog keeps its height. */}
      <div className={state === 'ask' ? undefined : 'invisible'}>
        <button type="button">Copy</button>
      </div>
    </Dialog>
  );

  it('takes focus itself when the control that had it goes out of sight', async () => {
    // jsdom draws nothing and has no `checkVisibility`: what's out of sight is what's in an
    // invisible box.
    Object.defineProperty(HTMLElement.prototype, 'checkVisibility', {
      configurable: true,
      value(this: HTMLElement) {
        return this.closest('.invisible') === null;
      },
    });
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLElement.prototype, 'checkVisibility');
    });
    const host = render(copying('ask'));
    await settle();
    act(() => {
      [...popup().querySelectorAll('button')].find((each) => each.textContent === 'Copy')!.focus();
    });
    expect(document.activeElement?.textContent).toBe('Copy');
    rerender(host, copying('working'));
    expect(document.activeElement).toBe(popup());
  });

  const ending = (state: DialogState, again: string | null = null, unconfirmed = false) => (
    <Dialog
      open
      onOpenChange={() => {}}
      title="Merge #264"
      state={state}
      action={{ label: 'Merge #264', onRun: run, again, unconfirmed }}
      problem={{ title: 'Can’t merge #264' }}
    />
  );

  it('takes focus itself when the main button had it and goes, with nothing to do again', async () => {
    const host = render(ending('ask'));
    await settle();
    const main = named('Merge #264')!;
    act(() => main.focus());
    // Its key, said to a screen reader in place of the key caps.
    expect(main.getAttribute('aria-keyshortcuts')).toBe('Meta+Enter');
    rerender(host, ending('failed'));
    expect(named('Merge #264')).toBeUndefined();
    expect(document.activeElement).toBe(popup());
  });

  it('takes focus itself when the main button goes in a failure that stays one', async () => {
    const host = render(ending('failed', 'Check again'));
    await settle();
    act(() => named('Check again')!.focus());
    // Still failed, with nothing to do again now.
    rerender(host, ending('failed'));
    expect(named('Check again')).toBeUndefined();
    expect(document.activeElement).toBe(popup());
  });

  it('says what went wrong in amber while it can’t tell whether what it sent went, and in red once it failed', async () => {
    render(ending('failed', 'Check again', true));
    await settle();
    expect(triangle()).toContain('text-warning');
    cleanUp();
    // "Check again" for something missing: it failed.
    render(ending('failed', 'Check again'));
    await settle();
    expect(triangle()).toContain('text-danger');
    cleanUp();
    render(ending('failed', 'Try again'));
    await settle();
    expect(triangle()).toContain('text-danger');
  });

  it('says it has closed the moment it’s asked to, and keeps its words while it leaves', () => {
    const host = render(dialog('ask'));
    expect(closed).not.toHaveBeenCalled();
    rerender(host, dialog('ask', false));
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

function Picker({ onClosed }: { onClosed: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      onClosed={onClosed}
      label="Revisions"
      trigger={<button type="button">Compare</button>}
    >
      <button type="button" onClick={() => setOpen(false)}>
        r2
      </button>
    </Popover>
  );
}

describe('Popover', () => {
  it('opens from its trigger, and gives focus back and says so as it closes', async () => {
    const closed = vi.fn<() => void>();
    const host = render(<Picker onClosed={closed} />);
    const trigger = host.querySelector('button')!;
    trigger.focus();
    click(trigger);
    await settle();
    const panel = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(panel.getAttribute('aria-label')).toBe('Revisions');
    expect(panel.className).toContain('move-pop');
    expect(panel.contains(document.activeElement)).toBe(true);
    click(panel.querySelector('button')!);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
    expect(await missingRules(document.body)).toEqual([]);
  });

  it('opens from a status bar item as its trigger, which names its command in its tooltip', async () => {
    const host = render(<Kept />);
    const item = host.querySelector('button')!;
    expect(item.textContent).toBe('2 kept drafts');
    expect(item.hasAttribute('title')).toBe(false);
    expect(tipOf(item)).toBe('Show kept draftsgK');
    expect(item.getAttribute('aria-description')).toBe('Keys g then K');
    click(item);
    await settle();
    expect(item.getAttribute('aria-expanded')).toBe('true');
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toBe(
      'retry.ts · line 41 · r2',
    );
    click(item);
    await settle();
    expect(item.getAttribute('aria-expanded')).toBe('false');
  });
});

const toast = (id: string): StackedToast => ({ id, tone: 'success', title: `Merged #${id}` });

describe('ToastStack', () => {
  it('sends each toast away after its four seconds, which stop while the pointer is on it', () => {
    vi.useFakeTimers();
    const dismiss = vi.fn<(id: string) => void>();
    const host = render(<ToastStack toasts={[toast('1')]} onDismiss={dismiss} />);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Merged #1');
    const place = host.querySelector('.move-pop')!;
    act(() => {
      vi.advanceTimersByTime(TOAST_MS - 1000);
      place.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    });
    act(() => {
      vi.advanceTimersByTime(TOAST_MS);
    });
    expect(dismiss).not.toHaveBeenCalled();
    act(() => {
      place.dispatchEvent(new MouseEvent('pointerout', { bubbles: true }));
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(dismiss).toHaveBeenCalledWith('1');
    // Taken out by the caller, it leaves.
    rerender(host, <ToastStack toasts={[]} onDismiss={dismiss} />);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('');
  });

  it('counts no toast’s time while the reader is in another window, one that comes then too', () => {
    vi.useFakeTimers();
    const dismiss = vi.fn<(id: string) => void>();
    const first = toast('1');
    const host = render(<ToastStack toasts={[first]} onDismiss={dismiss} />);
    later(TOAST_MS - 1000);
    // Focus that goes into a frame in the window leaves the reader there.
    const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('blur')));
    later(500);
    focused.mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event('blur')));
    rerender(host, <ToastStack toasts={[first, toast('2')]} onDismiss={dismiss} />);
    later(TOAST_LONG_MS);
    expect(dismiss).not.toHaveBeenCalled();
    act(() => void window.dispatchEvent(new Event('focus')));
    later(500);
    expect(dismiss.mock.calls).toEqual([['1']]);
    later(TOAST_MS - 500);
    expect(dismiss.mock.calls).toEqual([['1'], ['2']]);
    focused.mockRestore();
  });

  it('goes on with a toast’s time at a press or a key in the window, where no focus says the reader’s back', () => {
    vi.useFakeTimers();
    const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    for (const back of ['pointerdown', 'keydown']) {
      const dismiss = vi.fn<(id: string) => void>();
      const host = render(<ToastStack toasts={[toast('1')]} onDismiss={dismiss} />);
      act(() => void window.dispatchEvent(new Event('blur')));
      later(TOAST_LONG_MS);
      expect(dismiss).not.toHaveBeenCalled();
      act(() => void host.dispatchEvent(new Event(back, { bubbles: true })));
      later(TOAST_MS);
      expect(dismiss.mock.calls).toEqual([['1']]);
    }
    focused.mockRestore();
  });

  it('starts a toast’s four seconds again when it’s shown again, and not when it’s drawn again', () => {
    vi.useFakeTimers();
    const dismiss = vi.fn<(id: string) => void>();
    // Drawn again with the same toast, it keeps its time.
    const first = toast('1');
    const host = render(<ToastStack toasts={[first]} onDismiss={dismiss} />);
    later(TOAST_MS - 500);
    rerender(host, <ToastStack toasts={[first]} onDismiss={dismiss} />);
    later(500);
    expect(dismiss.mock.calls).toEqual([['1']]);
    // Shown again, as a new toast with the same id, as a second "Copied" is, it starts over.
    rerender(host, <ToastStack toasts={[toast('2')]} onDismiss={dismiss} />);
    later(TOAST_MS - 500);
    rerender(host, <ToastStack toasts={[toast('2')]} onDismiss={dismiss} />);
    later(1000);
    expect(dismiss.mock.calls).toEqual([['1']]);
    later(TOAST_MS - 1000);
    expect(dismiss.mock.calls).toEqual([['1'], ['2']]);
  });

  it('keeps one with a button or Details twice as long, and while its Details is open', () => {
    vi.useFakeTimers();
    const dismiss = vi.fn<(id: string) => void>();
    const failed: StackedToast = {
      id: 'f',
      tone: 'danger',
      title: 'Couldn’t update Lo',
      details: 'Failed to copy Lo.app',
    };
    const undo: StackedToast = {
      id: 'u',
      tone: 'success',
      title: 'Moved the comment',
      action: { label: 'Back', onClick: () => {} },
    };
    const host = render(<ToastStack toasts={[failed, undo]} onDismiss={dismiss} />);
    later(TOAST_MS);
    expect(dismiss).not.toHaveBeenCalled();
    // Details opened before the eight seconds are up holds it, and closed lets the rest go.
    const opener = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Details')!;
    later(TOAST_LONG_MS - TOAST_MS - 1000);
    click(opener);
    expect(dismiss.mock.calls).toEqual([]);
    later(2000);
    expect(dismiss.mock.calls).toEqual([['u']]);
    later(TOAST_LONG_MS);
    expect(dismiss.mock.calls).toEqual([['u']]);
    click(opener);
    later(999);
    expect(dismiss.mock.calls).toEqual([['u']]);
    later(1);
    expect(dismiss.mock.calls).toEqual([['u'], ['f']]);
  });

  it('shows three at most: one more sends the oldest away', async () => {
    const dismiss = vi.fn<(id: string) => void>();
    const four = ['1', '2', '3', '4'].map(toast);
    const host = render(<ToastStack toasts={four} onDismiss={dismiss} />);
    expect(dismiss.mock.calls).toEqual([['1']]);
    expect(host.querySelectorAll('.toast')).toHaveLength(TOAST_MAX);
    expect(await missingRules(host)).toEqual([]);
  });
});

describe('Loading', () => {
  it('shows nothing at first, then the mark over the wait’s name, then what’s slow and Cancel', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn<() => void>();
    const host = render(
      <Loading status="Fetching diff…" slow="Waiting for GitHub…" onCancel={cancel} />,
    );
    const region = host.querySelector('[role="status"]')!;
    expect(region.childElementCount).toBe(0);
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS);
    });
    expect(region.querySelector('svg')).not.toBeNull();
    expect(region.querySelector('p')?.textContent).toBe('Fetching diff…');
    // Cancel's room is kept, and it can't be reached yet.
    const button = region.querySelector('button')!;
    expect(button.parentElement?.className).toBe('invisible');
    act(() => {
      vi.advanceTimersByTime(LOADING_SLOW_MS);
    });
    expect(region.querySelector('p')?.textContent).toBe('Waiting for GitHub…');
    expect(button.parentElement?.className).toBe('move-swap');
    click(button);
    expect(cancel).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
    expect(await missingRules(host)).toEqual([]);
  });

  it('says a view that shows it has nothing to draw yet, even before it shows', () => {
    const host = render(
      <>
        <section id="waiting">
          <Loading status="Reading timeline…" />
        </section>
        <section id="drawn">
          <p>Opened by octocat</p>
        </section>
      </>,
    );
    expect(loadingIn(host.querySelector('#waiting')!)).toBe(true);
    expect(loadingIn(host.querySelector('[role="status"]')!)).toBe(true);
    expect(loadingIn(host.querySelector('#drawn')!)).toBe(false);
  });
});

describe('Skeletons', () => {
  it('shows nothing at first, then its skeletons in one Swap, naming the wait to a screen reader', async () => {
    vi.useFakeTimers();
    const host = render(
      <section>
        <Skeletons status="Reading timeline…">
          <Skeleton className="w-1/2" />
        </Skeletons>
      </section>,
    );
    const region = host.querySelector('[role="status"]')!;
    expect(region.getAttribute('aria-busy')).toBe('true');
    expect(region.textContent).toBe('Reading timeline…');
    expect(region.querySelector('.skeleton')).toBeNull();
    // A view showing it hasn't laid out what it will show, even before it shows.
    expect(loadingIn(host.querySelector('section')!)).toBe(true);
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS);
    });
    const shown = region.querySelector('[aria-hidden="true"]')!;
    expect(shown.className).toBe('move-swap');
    expect(shown.querySelector('.skeleton')).not.toBeNull();
    vi.useRealTimers();
    expect(await missingRules(host)).toEqual([]);
  });

  it('shows its skeletons at once, still, in a wait that has run its first moments', () => {
    const host = render(
      <Skeletons status="Reading threads…" since={Date.now() - LOADING_DELAY_MS}>
        <Skeleton className="w-1/2" />
      </Skeletons>,
    );
    const shown = host.querySelector('[aria-hidden="true"]')!;
    expect(shown.querySelector('.skeleton')).not.toBeNull();
    expect(shown.className).toBe('');
  });
});

describe('LogoMotion', () => {
  it('draws the mark melted into its corner, ready to move', () => {
    const host = render(<LogoMotion play="unmeld" className="size-mark-lg" />);
    const svg = host.querySelector('svg')!;
    expect(svg.getAttribute('aria-label')).toBe('Lo');
    // The shapes twice: blurred into one another, and crisp on top.
    expect(svg.querySelectorAll('ellipse')).toHaveLength(2);
    expect(svg.querySelector('filter feColorMatrix')?.getAttribute('values')).toMatch(/48 -26$/);
    expect(svg.querySelector('g[filter]')?.getAttribute('filter')).toBe(
      `url(#${svg.querySelector('filter')?.id})`,
    );
  });

  it('plays once and comes to rest, in the mark’s color, and says it’s done once', () => {
    const frames: FrameRequestCallback[] = [];
    const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((step) => {
      frames.push(step);
      return frames.length;
    });
    onTestFinished(() => request.mockRestore());
    const done = vi.fn<() => void>();
    const host = render(<LogoMotion play="kiss" onDone={done} />);
    const frame = (at: number) => act(() => frames.shift()?.(at));
    frame(0);
    frame(500);
    expect(host.querySelectorAll('ellipse')).toHaveLength(2);
    expect(done).not.toHaveBeenCalled();
    frame(logoSeconds('kiss') * 1000);
    expect(host.querySelector('ellipse')).toBeNull();
    expect(host.querySelectorAll('circle')).toHaveLength(1);
    expect(done).toHaveBeenCalledTimes(1);
    // It asks for no frame once it rests.
    expect(frames).toHaveLength(0);
    // Chalk on dark and ink on light, as the mark's color is in each theme.
    expect(host.querySelector('svg > g')?.getAttribute('class')).toBe('fill-mark');
  });

  it('is the mark at rest with Reduce Motion on, and says it’s done at once, except the loop', () => {
    setMotion('reduce');
    const done = vi.fn<() => void>();
    const host = render(<LogoMotion play="kiss" onDone={done} decorative />);
    expect(host.querySelector('ellipse')).toBeNull();
    expect(host.querySelector('circle')?.getAttribute('r')).toBe('21');
    expect(host.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(done).toHaveBeenCalledTimes(1);
    rerender(host, <LogoMotion play="meld" onDone={done} decorative />);
    expect(done).toHaveBeenCalledTimes(1);
  });
});
