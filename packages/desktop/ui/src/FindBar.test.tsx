// @vitest-environment jsdom
// The find bar: what it says was found and what it couldn't look in, and that its buttons leave focus
// in its field.

import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { cleanUp, click, render, rerender } from '../test/dom.ts';
import { commandsOf, defineCommands, holdRegistry, Registry } from './commands/index.ts';
import { FindBar, type FindBarProps, foundWords, missedInShort, missedWords } from './FindBar.tsx';
import type { Found } from './find.ts';
import { LOADING_DELAY_MS } from './Loading.tsx';

const ran = vi.fn<(name: string) => void>();
const NAMES = { next: 'Next match', previous: 'Previous match', more: 'Show', close: 'Close' };

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const declared = defineCommands('find', {
    next: { label: NAMES.next, group: 'Go', keys: ['enter'] },
    previous: { label: NAMES.previous, group: 'Go', keys: ['shift+enter'] },
    more: { label: NAMES.more, group: 'Go', keys: ['cmd+enter'] },
    close: { label: NAMES.close, group: 'Go', keys: ['esc'] },
  });
  holdRegistry(
    new Registry({
      system: 'mac',
      commands: commandsOf(declared).map((command) => ({
        ...command,
        handler: { run: () => ran(command.name) },
      })),
    }),
  );
});

afterEach(() => {
  cleanUp();
  ran.mockClear();
});

const FOUND: Found = { count: 12, at: 3, more: 0, looking: false, missed: [] };
const READING: Found['missed'] = [{ what: 'reading', count: 2 }];

const PROPS: FindBarProps = {
  open: true,
  text: 'retry',
  onText: () => undefined,
  found: FOUND,
  commands: {
    next: 'find.next',
    previous: 'find.previous',
    more: 'find.more',
    close: 'find.close',
  },
};

/** What a bar drawn in `host` says of its matches. */
const says = (host: HTMLElement) => host.querySelector('[role="status"]')?.textContent;

describe('the find bar', () => {
  it('says which match the reader is at and of how many, and there are none only once it’s looked', () => {
    expect(foundWords(FOUND)).toBe('3 of 12');
    expect(foundWords({ ...FOUND, at: 0 })).toBe('12 matches');
    expect(foundWords({ ...FOUND, count: 1, at: 0 })).toBe('1 match');
    expect(foundWords({ ...FOUND, count: 30_000 })).toBe('3 of 30,000');
    const none = { ...FOUND, count: 0, at: 0 };
    expect(foundWords(none)).toBe('No matches');
    expect(foundWords(none, 'code')).toBe('No matches in code');
    expect(foundWords({ ...none, missed: READING })).toBe('No matches so far');
    const partly = [{ what: 'leftOut', count: 1 }] as const;
    expect(foundWords({ ...none, missed: partly }, 'code')).toBe('No matches so far');
    expect(foundWords({ ...none, more: 5 })).toBe('None shown');
  });

  it('says what it couldn’t look in, in few words', () => {
    expect(missedWords(READING)).toBe('2 files still to come');
    expect(
      missedWords([
        { what: 'large', count: 1 },
        { what: 'failed', count: 1_204 },
        { what: 'unchanged', count: 3 },
      ]),
    ).toBe('1 file too large · 1,204 files, unchanged code not read');
    expect(missedWords([{ what: 'older', count: 1 }])).toBe('Older events not read');
    expect(missedWords([{ what: 'leftOut', count: 1 }])).toBe('More files still to come');
    expect(missedWords([{ what: 'figure', count: 1 }])).toBe('1 figure not searched');
    expect(missedWords([{ what: 'figure', count: 2 }])).toBe('2 figures not searched');
    expect(missedWords([{ what: 'hidden', count: 1 }])).toBe('1 hidden comment');
  });

  it('says a reason that neighbours share once', () => {
    const overview: Found['missed'] = [
      { what: 'section', count: 1 },
      { what: 'step', count: 8 },
      { what: 'figure', count: 1 },
    ];
    expect(missedWords(overview)).toBe(
      '1 section collapsed · 8 steps’ code, 1 figure not searched',
    );
    expect(missedWords([...overview, { what: 'comments', count: 2 }])).toBe(
      '1 section collapsed · 8 steps’ code, 1 figure, comments on code not searched',
    );
  });

  it('says it in short by its count, or that it can’t be counted, or that more is still to come', () => {
    const large = { what: 'large', count: 1 } as const;
    expect(missedInShort([large, { what: 'failed', count: 1_204 }])).toBe(
      '1,205 parts not searched',
    );
    expect(missedInShort([{ what: 'figure', count: 1 }])).toBe('1 part not searched');
    expect(missedInShort([large, { what: 'unchanged', count: 3 }])).toBe('Not all searched');
    expect(missedInShort([...READING, large])).toBe('More still to come');
  });

  it('says nothing with nothing typed, and what’s collapsed only when there’s some', () => {
    const none = { ...FOUND, count: 0, at: 0, missed: READING };
    const host = render(<FindBar {...PROPS} text="" found={none} />);
    expect(says(host)).toBe('');
    expect(host.textContent).not.toMatch(/collapsed|to come/);
    const more = render(<FindBar {...PROPS} found={{ ...FOUND, more: 5, missed: READING }} />);
    expect(more.textContent).toContain('5 more collapsed');
    expect(more.textContent).toContain('2 files still to come');
    const all = render(<FindBar {...PROPS} found={{ ...none, more: 5 }} />);
    expect(all.textContent).toContain('5 collapsed');
    expect(says(all)).toBe('None shown');
  });

  it('keeps what it says for a moment while it looks, then says it’s searching', () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const host = render(<FindBar {...PROPS} />);
    const looking = { ...FOUND, count: 0, at: 0, looking: true };
    rerender(host, <FindBar {...PROPS} text="retry t" found={looking} />);
    expect(says(host)).toBe('3 of 12');
    act(() => void vi.advanceTimersByTime(LOADING_DELAY_MS));
    expect(says(host)).toBe('Searching…');
    rerender(host, <FindBar {...PROPS} text="retry t" found={{ ...FOUND, count: 2, at: 1 }} />);
    expect(says(host)).toBe('1 of 2');
  });

  it('runs its commands from its buttons, with focus left in the field', () => {
    const host = render(<FindBar {...PROPS} />);
    const field = host.querySelector('input')!;
    field.focus();
    for (const label of ['Previous match', 'Next match', 'Close find']) {
      const button = host.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!;
      const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      button.dispatchEvent(press);
      expect(press.defaultPrevented).toBe(true);
      click(button);
    }
    expect(ran.mock.calls).toEqual([['previous'], ['next'], ['close']]);
    expect(document.activeElement).toBe(field);
  });

  it('is gone once it’s closed', () => {
    const host = render(<FindBar {...PROPS} open={false} />);
    expect(host.childElementCount).toBe(0);
  });
});
