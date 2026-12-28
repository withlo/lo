// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import keys from '../../features/keys/window/index.ts';
import type { Bridge } from '../../ipc/bridge.ts';
import {
  closeOverlay,
  openPalette,
  overlay,
  Overlays,
  showHighlighted,
  toggleHelp,
  togglePalette,
} from './overlays.tsx';
import { applyKeymapFile } from './keymap.ts';
import { createRegistry, registry, setMiddle } from './registry.ts';
import { countUse, startUses } from './uses.ts';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

let root: Root | undefined;

beforeEach(() => {
  createRegistry(keys.commands, 'mac');
  startUses({}, () => undefined);
  const page = document.createElement('div');
  page.id = 'root';
  page.className = 'lo-app';
  const middle = document.createElement('main');
  middle.tabIndex = -1;
  page.append(middle);
  document.body.append(page);
  middle.focus();
  root = createRoot(page.appendChild(document.createElement('div')));
  act(() => root?.render(<Overlays />));
});

afterEach(() => {
  act(() => closeOverlay());
  act(() => root?.unmount());
  document.body.replaceChildren();
});

const dialog = (name: string) =>
  [...document.querySelectorAll('[role="dialog"]')].find(
    (each) =>
      each.getAttribute('aria-label') === name ||
      document.getElementById(each.getAttribute('aria-labelledby') ?? '')?.textContent === name,
  );

/** Types into the field, as React hears it: through the setter React watches. */
function type(field: HTMLInputElement, text: string): void {
  act(() => {
    Reflect.set(HTMLInputElement.prototype, 'value', text, field);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** What keyboard shortcuts' alerts say. */
function alerts(): (string | null)[] {
  return [...document.querySelectorAll('[role="alert"]')].map((each) => each.textContent);
}

/** The keys keyboard shortcuts shows for Back, in its tab for anywhere in the window. */
function backKeys(): (string | null)[] {
  const anywhere = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (each) => each.textContent === 'Anywhere',
  );
  act(() => anywhere?.click());
  return [...document.querySelectorAll('[data-command="keys.back"] kbd')].map(
    (kbd) => kbd.textContent,
  );
}

describe('keyboard shortcuts', () => {
  it('opens on the keys that work in what has focus, with a tab for each area', () => {
    act(() => toggleHelp());
    const tabs = [...document.querySelectorAll('[role="tab"]')];
    expect(tabs[0]?.textContent).toBe('Here');
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
    expect(tabs.map((tab) => tab.textContent)).toContain('Anywhere');
    const here = [...document.querySelectorAll('[data-command]')].map((row) =>
      row.getAttribute('data-command'),
    );
    expect(here).toContain('keys.help');
    // Back has nowhere to go, so its key does nothing here.
    expect(here).not.toContain('keys.back');
  });

  it('opens and closes with ?', async () => {
    act(() => toggleHelp());
    expect(dialog('Keyboard shortcuts')).toBeDefined();
    act(() => toggleHelp());
    await vi.waitFor(() => expect(dialog('Keyboard shortcuts')).toBeUndefined());
    expect(overlay()).toBeUndefined();
  });

  it('closes on Esc, giving focus back to what had it', async () => {
    const middle = document.querySelector('main');
    act(() => toggleHelp());
    const search = dialog('Keyboard shortcuts')?.querySelector('input[type="search"]');
    await vi.waitFor(() => expect(document.activeElement).toBe(search));
    act(() => {
      search?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await vi.waitFor(() => expect(dialog('Keyboard shortcuts')).toBeUndefined());
    expect(overlay()).toBeUndefined();
    await vi.waitFor(() => expect(document.activeElement).toBe(middle));
  });

  it('shows a remap from the keymap file as it happens', () => {
    act(() => toggleHelp());
    expect(backKeys()).toEqual(['⌃o']);
    act(() => {
      registry().setKeymap('bind ctrl+b keys.back');
    });
    expect(backKeys()).toEqual(['⌃b', '⌃o']);
    act(() => {
      registry().setKeymap('nonsense');
    });
    expect(backKeys()).toEqual(['⌃o']);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Line 1 ·');
  });
});

describe('keyboard shortcuts and the keymap file', () => {
  it('shows what is wrong with the file, and its lines that can’t be used, as they change', () => {
    act(() => toggleHelp());
    expect(alerts()).toEqual([]);
    act(() =>
      applyKeymapFile({
        text: '',
        problem: {
          title: 'Can’t read the keymap file',
          reason: 'It’s 1.1 MB, over the 1 MB limit.',
        },
        canOpen: false,
      }),
    );
    expect(alerts()).toEqual(['Can’t read the keymap file It’s 1.1 MB, over the 1 MB limit.']);
    act(() =>
      applyKeymapFile({ text: 'bind x nope.nothing\n# fine\nbnid y keys.back', canOpen: true }),
    );
    expect(alerts()).toEqual([
      'Can’t use 2 lines of the keymap file Line 1 · No command nope.nothingLine 3 · Lines start with bind, unbind, vim or #',
    ]);
    act(() => applyKeymapFile({ text: 'bind ctrl+b keys.back', canOpen: true }));
    expect(alerts()).toEqual([]);
    expect(backKeys()).toEqual(['⌃b', '⌃o']);
  });

  it('opens the keymap file from its button, through the command', async () => {
    const invoke = vi.fn<Bridge['invoke']>(async () => ({ ok: true, value: undefined }));
    Reflect.set(window, 'lo', { invoke, subscribe: () => () => undefined });
    act(() => toggleHelp());
    const button = [...document.querySelectorAll('button')].find(
      (each) => each.textContent === 'Open keymap file',
    );
    act(() => button?.click());
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('keys.openKeymap', undefined));
    // Keyboard shortcuts stays up, so the file's errors are there when Lo is back.
    expect(dialog('Keyboard shortcuts')).toBeDefined();
  });
});

/** Keyboard shortcuts' button for the keymap file, if it has one. */
const button = () =>
  [...document.querySelectorAll('button')].find((each) => each.textContent === 'Open keymap file');

describe('keyboard shortcuts’ button for the keymap file', () => {
  it('is there when Lo will open the file, and gone when it won’t', () => {
    act(() => applyKeymapFile({ text: '', canOpen: true }));
    act(() => toggleHelp());
    expect(button()).toBeDefined();
    act(() =>
      applyKeymapFile({
        text: '',
        problem: { title: 'Can’t read the keymap file', reason: 'It isn’t a file.' },
        canOpen: false,
      }),
    );
    expect(button()).toBeUndefined();
    expect(alerts()).toEqual(['Can’t read the keymap file It isn’t a file.']);
    // An executable file's keys apply: only opening it is refused, and that's why there's no
    // button, with what to do about it.
    act(() =>
      applyKeymapFile({
        text: '',
        canOpen: false,
        refusal: 'The keymap file is executable',
        remedy: 'Clear its execute permission to open it from here.',
      }),
    );
    expect(button()).toBeUndefined();
    expect(alerts()).toEqual([
      'The keymap file is executable Clear its execute permission to open it from here.',
    ]);
    act(() => applyKeymapFile({ text: '', canOpen: true }));
    expect(button()).toBeDefined();
    expect(alerts()).toEqual([]);
  });
});

/** The palette's headings, each with the first command under it. */
function headed(): (string | null | undefined)[][] {
  const palette = dialog('Command palette');
  return [...(palette?.querySelectorAll('[role="group"]') ?? [])].map((group) => [
    document.getElementById(group.getAttribute('aria-labelledby') ?? '')?.textContent,
    group.querySelector('[role="option"]')?.textContent,
  ]);
}

describe('the palette', () => {
  it('lists the commands for what had focus, and runs one with ⏎ once it has closed', async () => {
    act(() => togglePalette());
    const palette = dialog('Command palette');
    expect(palette?.getAttribute('data-lo-scope')).toBe('palette');
    const input = palette?.querySelector('input');
    expect(input?.getAttribute('placeholder')).toBe('Search commands');
    type(input!, 'keyboard');
    expect(palette?.querySelector('[role="option"]')?.textContent).toContain('Keyboard shortcuts');
    act(() => {
      input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await vi.waitFor(() => expect(dialog('Keyboard shortcuts')).toBeDefined());
    expect(dialog('Command palette')).toBeUndefined();
  });

  it('lists the commands it has run most under a heading of their own, and has each run kept', async () => {
    const kept = vi.fn<(id: string) => void>();
    startUses({ 'keys.menu': 1 }, kept);
    act(() => openPalette());
    expect(headed()[0]).toEqual(['Most used', expect.stringContaining('Show right-click menu')]);
    const input = dialog('Command palette')?.querySelector('input');
    for (let run = 0; run < 2; run++) countUse('keys.help');
    type(input!, 'keyboard');
    act(() => {
      input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await vi.waitFor(() => expect(dialog('Keyboard shortcuts')).toBeDefined());
    expect(kept.mock.calls).toEqual([['keys.help'], ['keys.help'], ['keys.help']]);
    act(() => closeOverlay(() => openPalette()));
    await vi.waitFor(() =>
      expect(headed()[0]).toEqual(['Most used', expect.stringContaining('Keyboard shortcuts')]),
    );
  });

  it('leaves Go to view out with focus already where the middle view puts it, and nothing open', () => {
    const list = document.querySelector('main')!;
    const stop = setMiddle({
      focus: () => list.focus(),
      holds: (element) => element === list,
      here: () => undefined,
    });
    act(() => openPalette());
    const labels = [...(dialog('Command palette')?.querySelectorAll('[role="option"]') ?? [])].map(
      (each) => each.textContent,
    );
    expect(labels.some((label) => label?.includes('Keyboard shortcuts'))).toBe(true);
    expect(labels.some((label) => label?.includes('Go to view'))).toBe(false);
    // Asked from there, it refuses with nothing to say, so its key does nothing either.
    expect(registry().enabled('keys.escape', { kind: 'none' })).toBe('');
    stop();
  });

  it('says a command’s key as aria-keyshortcuts, with its key caps hidden from its name', () => {
    act(() => openPalette());
    const option = [...(dialog('Command palette')?.querySelectorAll('[role="option"]') ?? [])].find(
      (each) => each.textContent?.startsWith('Keyboard shortcuts'),
    );
    expect(option?.getAttribute('aria-keyshortcuts')).toBe('?');
    const caps = option?.querySelector('kbd');
    expect(caps?.closest('[aria-hidden="true"]')).not.toBeNull();
    // It doesn't list itself.
    expect(
      [...(dialog('Command palette')?.querySelectorAll('[role="option"]') ?? [])].some((each) =>
        each.textContent?.startsWith('Command palette'),
      ),
    ).toBe(false);
  });

  it('says why ⌥⏎ did nothing when no command matches, until what’s typed changes', () => {
    act(() => openPalette());
    const palette = dialog('Command palette');
    const input = palette?.querySelector('input');
    type(input!, 'zzzz');
    expect(palette?.querySelector('[role="option"]')).toBeNull();
    let shown: true | string = true;
    act(() => {
      shown = showHighlighted();
    });
    expect(shown).toBe('No commands match');
    // The palette stays open and says it, in a live region.
    expect(dialog('Command palette')).toBeDefined();
    const said = () =>
      [...(palette?.querySelectorAll('[role="status"]') ?? [])].map((each) => each.textContent);
    expect(said()).toContain('No commands match');
    expect(palette?.textContent).toContain('No commands match “zzzz”');
    type(input!, 'keyboard');
    expect(said()).not.toContain('No commands match');
  });

  it('shows the highlighted command in keyboard shortcuts from Show key in its foot', async () => {
    act(() => openPalette());
    const palette = dialog('Command palette');
    type(palette!.querySelector('input')!, 'go to view');
    const show = [...(palette?.querySelectorAll('button') ?? [])].find(
      (each) => each.textContent === 'Show key⌥⏎',
    );
    act(() => show?.click());
    await vi.waitFor(() =>
      expect(document.querySelector('[aria-current="true"]')?.getAttribute('data-command')).toBe(
        'keys.escape',
      ),
    );
  });

  it('shows the highlighted command in keyboard shortcuts on ⌥⏎', async () => {
    expect(showHighlighted()).toBe('No command highlighted');
    act(() => openPalette());
    const input = dialog('Command palette')?.querySelector('input');
    type(input!, 'go to view');
    let shown: true | string = '';
    act(() => {
      shown = showHighlighted();
    });
    expect(shown).toBe(true);
    await vi.waitFor(() =>
      expect(document.querySelector('[aria-current="true"]')?.getAttribute('data-command')).toBe(
        'keys.escape',
      ),
    );
  });
});
