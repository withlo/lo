import {
  Bindings,
  commandsOf,
  declaredBindings,
  match,
  menuPlaces,
  parseKeys,
  systemStrokes,
  type Focus,
  type System,
} from '@lo/ui/commands';
import { describe, expect, it } from 'vitest';

import keys from './keys.ts';

const commands = commandsOf(keys);

/** What a key runs where `focus` is, on `system`. */
function runs(key: string, focus: Focus, system: System = 'mac'): string | undefined {
  const bindings = new Bindings(system, declaredBindings(commands, system));
  const [stroke] = systemStrokes(parseKeys(key), system);
  const { outcome } = match(
    bindings,
    undefined,
    { stroke: stroke!, repeat: false, composing: false, time: 0 },
    focus,
  );
  return outcome.kind === 'run' ? outcome.command.id : undefined;
}

const view = (scope: string, mode: 'normal' | 'visual' | 'insert' = 'normal'): Focus => ({
  scope,
  text: false,
  view: { mode, pending: false },
});

/** What `g` then `,` run where `focus` is. */
function opens(focus: Focus, system: System = 'mac'): boolean {
  const bindings = new Bindings(system, declaredBindings(commands, system));
  let pending;
  let outcome;
  for (const key of ['g', ',']) {
    const [stroke] = systemStrokes(parseKeys(key), system);
    ({ pending, outcome } = match(
      bindings,
      pending,
      { stroke: stroke!, repeat: false, composing: false, time: 0 },
      focus,
    ));
  }
  return outcome?.kind === 'run' && outcome.command.id === 'keys.openKeymap';
}

describe("the registry's own keys", () => {
  it('Esc goes back to the middle view, except where Esc closes something or is Vim’s', () => {
    expect(runs('esc', { scope: 'window', text: false })).toBe('keys.escape');
    expect(runs('esc', { scope: 'tree', text: false })).toBe('keys.escape');
    expect(runs('esc', view('diff'))).toBe('keys.escape');
    for (const scope of ['menu', 'dialog', 'palette', 'merge']) {
      expect(runs('esc', { scope, text: false })).toBeUndefined();
    }
    expect(runs('esc', view('box'))).toBeUndefined();
    expect(runs('esc', view('diff', 'visual'))).toBeUndefined();
  });

  it('⌃o and ⌃i walk the history everywhere but a box, where they’re Vim’s', () => {
    for (const system of ['mac', 'linux'] as const) {
      expect(runs('ctrl+o', view('diff'), system)).toBe('keys.back');
      expect(runs('ctrl+i', { scope: 'window', text: false }, system)).toBe('keys.forward');
      expect(runs('ctrl+o', view('box'), system)).toBeUndefined();
    }
  });

  it('⌃o goes back in no field on macOS, which opens a line with it there', () => {
    const fields: Focus[] = [
      { scope: 'dialog', text: true, editable: true },
      { scope: 'palette', text: true, editable: true },
      { scope: 'window', text: true, editable: true },
    ];
    for (const field of fields) {
      expect(runs('ctrl+o', field), `in ${field.scope}`).toBeUndefined();
      expect(runs('ctrl+o', field, 'linux'), `in ${field.scope}`).toBe('keys.back');
    }
    // Out of the field, or in one that's read-only, it goes back.
    expect(runs('ctrl+o', { scope: 'dialog', text: false })).toBe('keys.back');
    expect(runs('ctrl+o', { scope: 'palette', text: true })).toBe('keys.back');
  });
});

describe('the keymap file', () => {
  it('g , opens it, anywhere but where g is typed or is Vim’s', () => {
    for (const system of ['mac', 'linux'] as const) {
      expect(opens({ scope: 'window', text: false }, system)).toBe(true);
      expect(opens({ scope: 'tree', text: false }, system)).toBe(true);
      expect(opens(view('diff'), system)).toBe(true);
      expect(opens(view('diff', 'visual'), system)).toBe(false);
      expect(opens(view('box'), system)).toBe(false);
      for (const scope of ['menu', 'dialog', 'palette']) {
        expect(opens({ scope, text: false }, system)).toBe(false);
      }
      expect(opens({ scope: 'window', text: true }, system)).toBe(false);
    }
  });
});

describe('key help and the palette', () => {
  it('? shows every key, anywhere but in a field, where it’s typed', () => {
    expect(runs('?', { scope: 'window', text: false })).toBe('keys.help');
    expect(runs('?', view('diff'))).toBe('keys.help');
    expect(runs('?', { scope: 'dialog', text: false })).toBe('keys.help');
    expect(runs('?', { scope: 'palette', text: true })).toBeUndefined();
    expect(runs('?', { scope: 'window', text: true })).toBeUndefined();
  });

  it('⌘⇧P and ⌘K open the palette, even from a field', () => {
    for (const key of ['cmd+shift+p', 'cmd+k']) {
      for (const system of ['mac', 'linux'] as const) {
        const places = [
          runs(key, { scope: 'window', text: true }, system),
          runs(key, view('box', 'insert'), system),
          // In the palette too, which it closes.
          runs(key, { scope: 'palette', text: true }, system),
        ];
        expect({ key, places }).toEqual({ key, places: Array(3).fill('keys.palette') });
      }
    }
    // macOS's own ⌃K, which cuts to a field's line's end, stays the field's.
    expect(runs('ctrl+k', { scope: 'window', text: true, editable: true })).toBeUndefined();
  });

  it('shows ⌘⇧P for the palette, its first key', () => {
    expect(commands.find(({ id }) => id === 'keys.palette')?.keys[0]).toBe('cmd+shift+p');
  });

  it('⌥⏎ shows the highlighted action’s key, in the palette only', () => {
    expect(runs('alt+enter', { scope: 'palette', text: true })).toBe('keys.showKey');
    expect(runs('alt+enter', { scope: 'window', text: false })).toBeUndefined();
    expect(runs('alt+enter', { scope: 'palette', text: true }, 'linux')).toBe('keys.showKey');
  });
});

describe('the right-click menu', () => {
  it('the menu key and ⇧F10 show it, anywhere but a menu, a dialog or a palette', () => {
    for (const system of ['mac', 'linux'] as const) {
      for (const key of ['menu', 'shift+f10']) {
        expect(runs(key, { scope: 'window', text: false }, system)).toBe('keys.menu');
        expect(runs(key, { scope: 'tree', text: false }, system)).toBe('keys.menu');
        expect(runs(key, view('diff'), system)).toBe('keys.menu');
        // Neither types anything, so a text field leaves them to the registry.
        expect(runs(key, { scope: 'window', text: true }, system)).toBe('keys.menu');
        for (const scope of ['menu', 'dialog', 'palette']) {
          expect(runs(key, { scope, text: false }, system)).toBeUndefined();
        }
      }
    }
  });

  it('is the window’s own: what a right-click on nothing in particular lists, Back and Forward', () => {
    const items = commands
      .flatMap((command) => menuPlaces(command).map((place) => ({ command, place })))
      .toSorted((a, b) => a.place.order - b.place.order)
      .map(({ command, place }) => [command.id, place.on]);
    expect(items).toEqual([
      ['keys.back', 'none'],
      ['keys.forward', 'none'],
    ]);
  });
});
