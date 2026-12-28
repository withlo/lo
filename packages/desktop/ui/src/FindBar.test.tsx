// @vitest-environment jsdom
// The find bar: what it says was found, and that its buttons leave focus in its field.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { cleanUp, click, render } from '../test/dom.ts';
import { commandsOf, defineCommands, holdRegistry, Registry } from './commands/index.ts';
import { FindBar, type FindBarProps, foundWords } from './FindBar.tsx';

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

const PROPS: FindBarProps = {
  open: true,
  text: 'retry',
  onText: () => undefined,
  found: { count: 12, over: false, at: 3, more: 0 },
  commands: {
    next: 'find.next',
    previous: 'find.previous',
    more: 'find.more',
    close: 'find.close',
  },
};

describe('the find bar', () => {
  it('says which match the reader is at and of how many', () => {
    const found = { count: 12, over: false, at: 3, more: 0 };
    expect(foundWords(found)).toBe('3 of 12');
    expect(foundWords({ ...found, at: 0 })).toBe('12 matches');
    expect(foundWords({ ...found, count: 1, at: 0 })).toBe('1 match');
    expect(foundWords({ ...found, count: 10_000, over: true })).toBe('3 of 10,000+');
    expect(foundWords({ ...found, count: 0, at: 0 })).toBe('No matches');
  });

  it('says nothing with nothing typed, and what’s collapsed only when there’s some', () => {
    const host = render(
      <FindBar {...PROPS} text="" found={{ ...PROPS.found!, count: 0, at: 0 }} />,
    );
    expect(host.querySelector('[role="status"]')?.textContent).toBe('');
    expect(host.textContent).not.toContain('collapsed');
    const more = render(<FindBar {...PROPS} found={{ ...PROPS.found!, more: 5 }} />);
    expect(more.textContent).toContain('5 more collapsed');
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
