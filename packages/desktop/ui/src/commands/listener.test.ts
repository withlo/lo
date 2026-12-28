// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { FakeView, queue, testCommands, type Ran } from '../../test/commands.ts';
import { defineCommands } from './declare.ts';
import { KEY_EVENT, listen, takeKeys } from './listener.ts';
import { Registry } from './registry.ts';
import { setScopeSource } from './scopes.ts';

let ran: Ran[];
let log: string[];
let registry: Registry;
let stop: () => void;
let diffView: FakeView;
let boxView: FakeView;

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`No #${id}`);
  return found;
}

/** Presses `key` with focus on `id`, as the system would, and returns the event. */
function press(id: string, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const target = element(id);
  if (document.activeElement !== target) target.focus();
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

/** Presses `key` with focus nowhere in particular, as before a tab's view has drawn. */
function pressNowhere(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(event);
  return event;
}

/** Focuses the tree's row, as what catches focus that fell to the page does. */
function focusRow(): void {
  element('row').focus();
}

/** Records the keys that reach `id` itself, as a widget or CodeMirror would see them. */
function widget(id: string): void {
  element(id).addEventListener('keydown', (event) => {
    log.push(`${id} ${event.key}`);
  });
}

beforeEach(() => {
  document.body.innerHTML = `
    <div data-lo-scope="diff" id="diff">
      <div id="editor" contenteditable="true" tabindex="0"></div>
      <div class="cm-panels"><span>/</span><input id="prompt" type="text"></div>
      <div data-lo-scope="box" id="box"><div id="text" contenteditable="true" tabindex="0"></div></div>
    </div>
    <div data-lo-scope="tree" id="tree"><button id="row">a.ts</button><button id="other">b.ts</button></div>
    <form data-lo-scope="settings" data-lo-tab="browser"><input id="first"><input id="second"></form>
    <div data-lo-scope="dialog"><input id="name"><button id="ok">OK</button></div>
    <div data-lo-scope="menu"><div role="menuitem" tabindex="-1" id="item">Copy</div></div>
    <div data-lo-scope="palette"><input id="query"></div>
    <div data-lo-scope="overview" id="overview"><div id="block" tabindex="0"></div></div>
    <input id="loose"><button id="plain">Plain</button>
    <main id="middle" data-lo-middle tabindex="-1"></main>
  `;
  ran = [];
  log = [];
  diffView = new FakeView(log);
  boxView = new FakeView(log);
  setScopeSource(element('diff'), diffView);
  setScopeSource(element('box'), boxView);
  setScopeSource(element('tree'), { target: () => ({ kind: 'file', file: 'a.ts' }) });
  registry = new Registry({ system: 'mac', commands: testCommands(ran) });
  stop = listen(window, registry);
});

afterEach(() => {
  stop();
});

/** Makes `navigator.keyboard.getLayoutMap()` answer each map in turn, then the last again. */
function stubLayouts(...maps: Map<string, string>[]): void {
  let calls = 0;
  const keyboard = {
    getLayoutMap: () => Promise.resolve(maps[Math.min(calls++, maps.length - 1)]!),
  };
  Object.defineProperty(window.navigator, 'keyboard', { value: keyboard, configurable: true });
}

function unstubLayouts(): void {
  Reflect.deleteProperty(window.navigator, 'keyboard');
}

/** Lets promises already answered run their callbacks. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
}

/** Listens with a registry for `system` in place of the Mac's, with `keymap` applied. */
function listenAs(system: 'mac' | 'linux', keymap = ''): void {
  stop();
  registry = new Registry({ system, commands: testCommands(ran) });
  registry.setKeymap(keymap);
  stop = listen(window, registry);
}

const ids = () => ran.map(([id]) => id);

describe('the listener', () => {
  test('hands a key to what takes keys first, and a key it took goes no further', () => {
    widget('row');
    const taken: string[] = [];
    const stopTaking = takeKeys((event) => {
      taken.push(event.key);
      return event.key === 'e';
    });
    expect(press('row', 'e').defaultPrevented).toBe(true);
    expect(press('row', 'q').defaultPrevented).toBe(false);
    expect(taken).toEqual(['e', 'q']);
    expect(ran).toEqual([]);
    expect(log).toEqual(['row q']);
    stopTaking();
    press('row', 'e');
    expect(taken).toHaveLength(2);
    expect(ids()).toEqual(['diff.markViewed']);
  });

  test('takes Lo’s keys before the focused widget sees them', () => {
    widget('row');
    const taken = press('row', 'e');
    expect(taken.defaultPrevented).toBe(true);
    expect(ran).toEqual([['diff.markViewed', { kind: 'file', file: 'a.ts' }]]);
    const other = press('row', 'q');
    expect(other.defaultPrevented).toBe(false);
    expect(log).toEqual(['row q']);
  });

  test('tells the element a key is for once it’s the reader’s input, before the command it completes runs', () => {
    const heard: string[] = [];
    element('diff').addEventListener(KEY_EVENT, (event) => {
      const id = event.target instanceof Element ? event.target.id : '';
      heard.push(`${id}, ${ran.length} run`);
    });
    // A key on its own, at once, though the registry takes it.
    expect(press('editor', 'e').defaultPrevented).toBe(true);
    expect(heard).toEqual(['editor, 0 run']);
    // A sequence's keys only as it ends: run, or broken, its keys going to Vim.
    press('editor', 'z');
    expect(heard).toHaveLength(1);
    press('editor', 'o');
    expect(heard).toEqual(['editor, 0 run', 'editor, 1 run']);
    press('editor', 'y');
    expect(heard).toHaveLength(2);
    press('editor', 'w');
    expect(heard).toHaveLength(3);
    expect(ids()).toEqual(['diff.markViewed', 'diff.expand']);
  });

  test('tells of a sequence’s keys as it’s dropped, and of one a key broke as that key’s own ends', () => {
    vi.useFakeTimers();
    try {
      const heard: string[] = [];
      for (const id of ['diff', 'tree']) {
        element(id).addEventListener(KEY_EVENT, (event) => {
          heard.push(event.target instanceof Element ? event.target.id : '');
        });
      }
      // Outside a code view, the wait for the rest runs out after a second.
      press('row', 'z');
      vi.advanceTimersByTime(999);
      expect(heard).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(heard).toEqual(['row']);
      // In one, the wait lasts until a pointer down drops it, or focus leaving.
      press('editor', 'z');
      element('editor').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      expect(heard).toEqual(['row', 'editor']);
      press('editor', 'g');
      element('text').focus();
      expect(heard).toEqual(['row', 'editor', 'editor']);
      // `z`, broken by a `z` that starts the sequence again: both are told of as `zR` runs.
      press('row', 'z');
      press('row', 'z');
      expect(heard).toHaveLength(3);
      press('row', 'R', { shiftKey: true });
      expect(heard).toEqual(['row', 'editor', 'editor', 'row']);
      expect(ids()).toEqual(['tree.openAll']);
    } finally {
      vi.useRealTimers();
    }
  });

  test('tells nothing of a key that leaves a sequence pending until the sequence ends', () => {
    const heard: string[] = [];
    element('diff').addEventListener(KEY_EVENT, () => heard.push(`${ran.length} run`));
    press('editor', 'z');
    // The held key repeating, a modifier alone, and a key the input method composes.
    press('editor', 'z', { repeat: true });
    press('editor', 'Shift', { shiftKey: true });
    press('editor', 'x', { isComposing: true });
    expect(registry.isPending()).toBe(true);
    expect(heard).toEqual([]);
    press('editor', 'o');
    expect(heard).toEqual(['0 run']);
    expect(ids()).toEqual(['diff.expand']);
  });

  test('runs a key on the code view’s target', () => {
    press('editor', 'e');
    expect(ran).toEqual([
      ['diff.markViewed', { kind: 'line', at: { file: 'a.ts', side: 'new', line: 1 } }],
    ]);
  });

  test('hands a held key back to the code view before the next key reaches it', () => {
    widget('editor');
    expect(press('editor', 'y').defaultPrevented).toBe(true);
    expect(log).toEqual([]);
    expect(press('editor', 'w').defaultPrevented).toBe(false);
    // Vim gets `y`, then `w`: a word is yanked.
    expect(log).toEqual(['passKeys y', 'editor w']);
    expect(ids()).toEqual([]);
  });

  test('completes a sequence', () => {
    press('editor', 'y');
    press('editor', 'l');
    expect(ids()).toEqual(['diff.copyLink']);
  });

  test('`⌘⏎` doubled runs what it does once, and nothing the first brought up', () => {
    const clock = vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(0);
    /** `key` pressed on `id` at `ms`. */
    const at = (
      ms: number,
      id: string,
      key = 'Enter',
      init: KeyboardEventInit = { metaKey: true },
    ) => {
      clock.mockReturnValue(ms);
      return press(id, key, init);
    };
    // The first sends the comment, whose box closes: the second would submit the review.
    at(1_000, 'text');
    expect(ids()).toEqual(['review.add']);
    expect(at(1_100, 'row').defaultPrevented).toBe(true);
    at(1_400, 'row');
    expect(ids()).toEqual(['review.add']);
    // Pressed again on purpose, or after another key or a click, it's a press of its own.
    at(1_750, 'row');
    expect(ids()).toEqual(['review.add', 'review.submit']);
    at(1_800, 'row', 'e', {});
    at(1_850, 'row', 'Meta', { metaKey: true });
    at(1_900, 'row');
    element('row').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    at(1_950, 'row');
    expect(ids().filter((id) => id === 'review.submit')).toHaveLength(3);
    // Any other key does what it does each time.
    at(2_000, 'row', 'e', {});
    at(2_020, 'row', 'e', {});
    expect(ids().filter((id) => id === 'diff.markViewed')).toHaveLength(3);
    clock.mockRestore();
  });

  test('leaves keys during IME composition to the text', () => {
    widget('row');
    expect(press('row', 'e', { isComposing: true }).defaultPrevented).toBe(false);
    expect(press('row', 'Process').defaultPrevented).toBe(false);
    expect(ids()).toEqual([]);
    expect(log).toEqual(['row e', 'row Process']);
  });

  test('leaves typing to a text field, and takes its scope’s keys', () => {
    expect(press('query', '?').defaultPrevented).toBe(false);
    expect(press('query', 'Enter').defaultPrevented).toBe(true);
    expect(ids()).toEqual(['palette.run']);
  });

  test('leaves the keys that edit text to an editable field, and runs them where none is', () => {
    const erase = defineCommands('erase', {
      line: { label: 'Erase the line', group: 'Go', keys: ['cmd+backspace'] },
    });
    stop();
    registry = new Registry({ system: 'mac', commands: testCommands(ran, [erase]) });
    stop = listen(window, registry);
    const held = { metaKey: true };
    // The palette's field, a box's text and Vim's prompt in a code view edit their text.
    for (const id of ['query', 'text', 'prompt']) {
      expect({ id, taken: press(id, 'Backspace', held).defaultPrevented }).toEqual({
        id,
        taken: false,
      });
    }
    // A code view's own text is read-only, as is a field marked so, and a button has none.
    element('editor').setAttribute('aria-readonly', 'true');
    element('loose').setAttribute('readonly', '');
    for (const id of ['editor', 'loose', 'row']) {
      expect({ id, taken: press(id, 'Backspace', held).defaultPrevented }).toEqual({
        id,
        taken: true,
      });
    }
    expect(ids()).toEqual(['erase.line', 'erase.line', 'erase.line']);
  });

  test('reports a field that has focus in a scope listed as holding none', () => {
    stop();
    const reports: string[] = [];
    stop = listen(window, registry, {
      fieldless: ['tree', 'overview'],
      report: (message) => reports.push(message),
    });
    element('row').focus();
    element('block').focus();
    element('query').focus();
    // A read-only field edits nothing.
    const shown = document.createElement('input');
    shown.readOnly = true;
    element('overview').append(shown);
    shown.focus();
    expect(reports).toEqual([]);
    const filter = document.createElement('input');
    element('tree').append(filter);
    filter.focus();
    expect(reports).toEqual([
      '`tree` is listed as holding no field, but a field there has focus: the keys that edit text run commands in it.',
    ]);
  });

  test('matches a key pressed on the page where focus went as it was sent, as when it was caught', () => {
    stop();
    window.addEventListener('keydown', focusRow, { capture: true });
    stop = listen(window, registry);
    expect(pressNowhere('e').defaultPrevented).toBe(true);
    window.removeEventListener('keydown', focusRow, { capture: true });
    expect(ids()).toEqual(['diff.markViewed']);
  });

  test('sends ↓ and ↑ for j and k in a menu', () => {
    widget('item');
    const j = press('item', 'j');
    press('item', 'k');
    expect(j.defaultPrevented).toBe(true);
    expect(log).toEqual(['item ArrowDown', 'item ArrowUp']);
  });

  test('stops listening', () => {
    stop();
    expect(press('row', 'e').defaultPrevented).toBe(false);
    expect(ids()).toEqual([]);
  });
});

describe('the Tab backstop', () => {
  test('ends a Tab nobody handled in a box, so focus stays there in both modes', () => {
    for (const mode of ['insert', 'normal'] as const) {
      boxView.mode = mode;
      expect(press('text', 'Tab').defaultPrevented).toBe(true);
      expect(press('text', 'Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    }
    expect(ids()).toEqual([]);
  });

  test('ends an unhandled Tab with any modifiers, since macOS moves focus on ⌥Tab', () => {
    for (const held of [{ altKey: true }, { altKey: true, shiftKey: true }, { ctrlKey: true }]) {
      expect(press('text', 'Tab', held).defaultPrevented).toBe(true);
      expect(press('editor', 'Tab', held).defaultPrevented).toBe(true);
    }
    expect(ids()).toEqual([]);
  });

  test('ends an unhandled Tab in a code view, and in a field inside one', () => {
    expect(press('prompt', 'Tab').defaultPrevented).toBe(true);
  });

  test('ends an unhandled Tab in every Lo scope: the tree, the palette, a menu, the overview', () => {
    for (const id of ['row', 'query', 'item', 'block', 'plain']) {
      expect(press(id, 'Tab').defaultPrevented).toBe(true);
      expect(press(id, 'Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    }
    expect(ids()).toEqual([]);
  });

  test('leaves the browser’s Tab to dialogs, scopes that ask for it, and loose form fields', () => {
    expect(press('name', 'Tab').defaultPrevented).toBe(false);
    expect(press('ok', 'Tab', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(press('first', 'Tab').defaultPrevented).toBe(false);
    expect(press('second', 'Tab', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(press('loose', 'Tab').defaultPrevented).toBe(false);
  });

  test('leaves focus where a widget moved it while handling a Tab, as into a dialog', () => {
    for (const order of ['prevent first', 'focus first']) {
      const move = (event: KeyboardEvent) => {
        if (order === 'prevent first') event.preventDefault();
        element('name').focus();
        if (order === 'focus first') event.preventDefault();
      };
      element('text').addEventListener('keydown', move);
      press('text', 'Tab');
      expect(document.activeElement).toBe(element('name'));
      element('text').removeEventListener('keydown', move);
    }
  });

  test('forgets a noted Tab on a pointer down', () => {
    vi.useFakeTimers();
    try {
      element('text').addEventListener('keydown', (event) => event.stopPropagation());
      press('text', 'Tab');
      element('row').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      element('row').focus();
      expect(document.activeElement).toBe(element('row'));
    } finally {
      vi.useRealTimers();
    }
  });

  test('sends focus back when a widget stopped an unhandled Tab and the browser moved it', () => {
    vi.useFakeTimers();
    try {
      element('text').addEventListener('keydown', (event) => event.stopPropagation());
      expect(press('text', 'Tab').defaultPrevented).toBe(false);
      // The browser's own focus move, after the event.
      element('row').focus();
      expect(document.activeElement).toBe(element('text'));
      // Focus moved later, by anything else, stays where it went.
      vi.runAllTimers();
      element('row').focus();
      expect(document.activeElement).toBe(element('row'));
      // A Tab that moves focus within the scope is left alone.
      element('editor').addEventListener('keydown', (event) => event.stopPropagation());
      press('editor', 'Tab', { altKey: true });
      element('prompt').focus();
      expect(document.activeElement).toBe(element('prompt'));
    } finally {
      vi.useRealTimers();
    }
  });

  test('lets a scope’s Tab command run', () => {
    expect(press('editor', 'Tab').defaultPrevented).toBe(true);
    expect(ids()).toEqual(['diff.otherSide']);
  });
});

/** Holds `z` in the tree, does `drop`, then presses `R`, which would have completed it. */
function heldThen(drop: () => void): KeyboardEvent {
  expect(press('row', 'z').defaultPrevented).toBe(true);
  expect(registry.isPending()).toBe(true);
  drop();
  expect(registry.isPending()).toBe(false);
  return press('row', 'R');
}

describe('a pending sequence', () => {
  test('is dropped on a focus change', () => {
    const after = heldThen(() => element('other').focus());
    // R went to the focused row, and nothing ran.
    expect(after.defaultPrevented).toBe(false);
    expect(ids()).toEqual([]);
  });

  test('is dropped on a pointer down', () => {
    heldThen(() => element('row').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    expect(ids()).toEqual([]);
  });

  test('is dropped when the window loses focus', () => {
    heldThen(() => window.dispatchEvent(new FocusEvent('blur')));
    expect(ids()).toEqual([]);
  });

  test('is dropped by Esc', () => {
    heldThen(() => press('row', 'Escape'));
    expect(ids()).toEqual([]);
  });

  test('is dropped on a tab switch', () => {
    heldThen(() => registry.tab('two'));
    expect(ids()).toEqual([]);
  });

  test('a held g in a code view dies on blur, and never reaches Vim', () => {
    widget('editor');
    press('editor', 'g');
    window.dispatchEvent(new FocusEvent('blur'));
    const after = press('editor', 'i');
    // `g i` would have switched the layout; `i` goes to Vim alone, with nothing pending.
    expect(after.defaultPrevented).toBe(false);
    expect(ids()).toEqual([]);
    expect(log).toEqual(['clearPending', 'editor i']);
  });
});

describe('a sequence started with focus nowhere in particular', () => {
  beforeEach(() => {
    stop();
    registry = new Registry({ system: 'mac', commands: testCommands(ran, [queue]) });
    stop = listen(window, registry);
  });

  test('goes on in the view Lo gives focus to, as a diff that has drawn takes it', () => {
    widget('editor');
    expect(pressNowhere('g').defaultPrevented).toBe(true);
    element('editor').focus();
    expect(registry.heldKeys()).toBe('g');
    expect(press('editor', 'q').defaultPrevented).toBe(true);
    expect(ids()).toEqual(['queue.show']);
    // Vim saw neither key.
    expect(log).toEqual([]);
  });

  test('goes on through each move Lo makes, as a view drawn anew takes focus from the last', () => {
    pressNowhere('g');
    element('block').focus();
    element('editor').focus();
    press('editor', 'q');
    expect(ids()).toEqual(['queue.show']);
  });

  test('is dropped where focus goes that it can’t go on, as a dialog’s field', () => {
    widget('name');
    pressNowhere('g');
    element('name').focus();
    expect(registry.isPending()).toBe(false);
    expect(press('name', 'q').defaultPrevented).toBe(false);
    expect(log).toEqual(['name q']);
    expect(ids()).toEqual([]);
  });

  test('is dropped by a click, the window losing focus and a tab switch, as any is', () => {
    const drops = [
      () => element('editor').dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })),
      () => window.dispatchEvent(new FocusEvent('blur')),
      () => registry.tab('two'),
    ];
    for (const drop of drops) {
      pressNowhere('g');
      drop();
      expect(registry.isPending()).toBe(false);
    }
    press('editor', 'q');
    expect(ids()).toEqual([]);
  });

  test('is dropped by a click with no pointer press, as VoiceOver and Voice Control send', () => {
    widget('editor');
    // A button that shows the diff, as a file in the tree does.
    element('plain').addEventListener('click', () => element('editor').focus());
    pressNowhere('g');
    element('plain').click();
    expect(document.activeElement).toBe(element('editor'));
    expect(registry.isPending()).toBe(false);
    press('editor', 'q');
    expect(ids()).toEqual([]);
    expect(log).toEqual(['editor q']);
    // The press alone, and a right-click menu asked for without the pointer.
    for (const type of ['mousedown', 'contextmenu']) {
      pressNowhere('g');
      element('plain').dispatchEvent(new MouseEvent(type, { bubbles: true }));
      expect(registry.isPending()).toBe(false);
    }
  });

  test('counts a key typed on the middle of the window, which a view that draws takes focus from', () => {
    press('middle', 'g');
    element('editor').focus();
    press('editor', 'q');
    expect(ids()).toEqual(['queue.show']);
  });

  test('doesn’t count a key typed on a control: it was typed there, and focus leaving drops it', () => {
    widget('editor');
    expect(press('plain', 'g').defaultPrevented).toBe(true);
    element('editor').focus();
    expect(registry.isPending()).toBe(false);
    expect(press('editor', 'q').defaultPrevented).toBe(false);
    expect(ids()).toEqual([]);
    expect(log).toEqual(['editor q']);
  });

  test('goes to Vim before the next key when that key doesn’t go on with it, as `g g` does', () => {
    widget('editor');
    pressNowhere('g');
    element('editor').focus();
    expect(press('editor', 'g').defaultPrevented).toBe(false);
    expect(registry.isPending()).toBe(false);
    // Vim gets `g`, then `g`, as if both were typed there: it goes to the top.
    expect(log).toEqual(['passKeys g', 'editor g']);
    expect(ids()).toEqual([]);
  });

  test('isn’t handed to Vim once its wait has run out', () => {
    let time = 0;
    stop();
    registry = new Registry({
      system: 'mac',
      commands: testCommands(ran, [queue]),
      now: () => time,
    });
    stop = listen(window, registry);
    widget('editor');
    pressNowhere('g');
    element('editor').focus();
    // The next key comes a second later, before the wait's timer has gone off.
    time += 1000;
    expect(press('editor', 'g').defaultPrevented).toBe(true);
    expect(log).toEqual([]);
    expect(registry.heldKeys()).toBe('g');
  });
});

describe('a key pressed in no view', () => {
  /** What asked for what's in front, by whether it asked for a popup alone. */
  let asked: boolean[];

  /** Listens with a view in front, which `into` gives focus to. */
  function listenWith(into: (popup: boolean) => void): void {
    stop();
    asked = [];
    stop = listen(window, registry, {
      front: (popup) => {
        asked.push(popup);
        into(popup);
      },
    });
  }

  beforeEach(() => {
    listenWith((popup) => {
      if (!popup) focusRow();
    });
  });

  test('goes to the view in front, from a control of the window’s or from nothing', () => {
    widget('row');
    expect(press('plain', 'e').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(element('row'));
    expect(ran).toEqual([['diff.markViewed', { kind: 'file', file: 'a.ts' }]]);
    pressNowhere('e');
    expect(ids()).toEqual(['diff.markViewed', 'diff.markViewed']);
    // One that means nothing there is the view's own to see.
    pressNowhere('q');
    expect(log).toEqual(['row q']);
    expect(asked).toEqual([false, false, false]);
  });

  test('starts a sequence of the view’s, whose next key goes on with it', () => {
    press('plain', 'z');
    expect(ran).toEqual([]);
    press('row', 'R', { shiftKey: true });
    expect(ids()).toEqual(['tree.openAll']);
    expect(asked).toEqual([false]);
  });

  test('goes on being held, so it runs no command it wouldn’t there', () => {
    const held = press('plain', 'e', { repeat: true });
    expect(document.activeElement).toBe(element('row'));
    expect(ran).toEqual([]);
    expect(held.defaultPrevented).toBe(true);
  });

  test('is seen once, by the view and not by the control it was pressed on', () => {
    widget('plain');
    widget('row');
    const heard: string[] = [];
    const hear = ({ target }: Event) => {
      if (target instanceof Element) heard.push(target.id);
    };
    document.addEventListener(KEY_EVENT, hear);
    press('plain', 'q');
    document.removeEventListener(KEY_EVENT, hear);
    expect(log).toEqual(['row q']);
    expect(heard).toEqual(['row']);
  });

  test('leaves a control its own keys', () => {
    for (const key of ['Enter', ' ', 'Tab']) press('plain', key);
    press('plain', 'F10', { shiftKey: true });
    expect(asked).toEqual([]);
    expect(document.activeElement).toBe(element('plain'));
    // A switch moves between its segments by the arrows, which a plain button has no use for.
    element('plain').setAttribute('role', 'radio');
    press('plain', 'ArrowRight');
    expect(asked).toEqual([]);
    element('plain').removeAttribute('role');
    press('plain', 'ArrowDown');
    expect(asked).toEqual([false]);
  });

  test('stays in a text field of the window’s, and in a view', () => {
    press('loose', 'e');
    press('name', 'e');
    press('row', 'e');
    expect(asked).toEqual([]);
    expect(ids()).toEqual(['diff.markViewed']);
  });

  test('runs a chord for anywhere with focus where it is, and one of the view’s there', () => {
    press('plain', 'w', { metaKey: true });
    expect(ids()).toEqual(['tab.close']);
    expect(document.activeElement).toBe(element('plain'));
    listenWith((popup) => {
      if (!popup) element('text').focus();
    });
    press('plain', 'v', { metaKey: true, shiftKey: true });
    expect(ids()).toEqual(['tab.close', 'review.preview']);
    expect(asked).toEqual([true, false]);
  });

  test('is a popup’s while one is open, a chord and `Esc` too, as pressed when it was', () => {
    listenWith(() => element('text').focus());
    const seen: KeyboardEvent[] = [];
    element('text').addEventListener('keydown', (event) => seen.push(event));
    // Back is for anywhere but a box.
    const sent = press('plain', 'o', { ctrlKey: true });
    expect(ids()).toEqual([]);
    expect(seen.map(({ key, timeStamp }) => [key, timeStamp])).toEqual([['o', sent.timeStamp]]);
    press('plain', 'Escape');
    expect(document.activeElement).toBe(element('text'));
    expect(asked).toEqual([true, true]);
    // Sent on, `⌘⏎` is still one press, not itself doubled.
    pressNowhere('Enter', { metaKey: true });
    expect(ids()).toEqual(['review.add']);
  });

  test('leaves what’s selected to be copied', () => {
    const text = document.createElement('p');
    text.textContent = 'Lo 1.2.3';
    document.body.append(text);
    element('plain').focus();
    document.getSelection()?.selectAllChildren(text);
    press('plain', 'c', { metaKey: true });
    expect(asked).toEqual([]);
    document.getSelection()?.removeAllRanges();
    press('plain', 'c', { metaKey: true });
    expect(asked).toEqual([true, false]);
  });

  test('asks for `Esc` by itself, and runs it where it was with nothing to take it', () => {
    listenWith(() => undefined);
    press('plain', 'Escape');
    expect(asked).toEqual([true]);
    expect(document.activeElement).toBe(element('plain'));
  });

  test('is the window’s with no view to take it', () => {
    listenWith(() => undefined);
    widget('plain');
    expect(press('plain', 'q').defaultPrevented).toBe(false);
    expect(log).toEqual(['plain q']);
    press('plain', '?');
    expect(ids()).toEqual(['keys.help']);
  });
});

/** Presses the pointer on `target`. Says whether the browser goes on with the press. */
function pressOn(target: Element): boolean {
  return target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
}

describe('a press on the window around the views', () => {
  test('leaves focus where it is on a bar or a control, and not in text or a view', () => {
    const { body } = document;
    const bar = document.createElement('div');
    bar.style.userSelect = 'none';
    bar.append(element('plain'), element('loose'), element('tree'));
    body.append(bar);
    // jsdom inherits no `user-select`, as a browser does through a button's own style.
    element('plain').style.userSelect = 'none';
    expect(pressOn(bar)).toBe(false);
    expect(pressOn(element('plain'))).toBe(false);
    expect(pressOn(element('loose'))).toBe(true);
    expect(pressOn(element('row'))).toBe(true);
    const words = document.createElement('p');
    body.append(words);
    expect(pressOn(words)).toBe(true);
  });

  test('goes to a page from its ground, and leaves focus where it is on a control in it', () => {
    const page = document.createElement('div');
    page.dataset['loPage'] = '';
    page.append(element('plain'));
    document.body.append(page);
    page.style.userSelect = 'none';
    element('plain').style.userSelect = 'none';
    expect(pressOn(page)).toBe(true);
    expect(pressOn(element('plain'))).toBe(false);
  });
});

describe('keyboard layouts', () => {
  test('Linux’s Alt with a letter runs nothing the letter alone would', () => {
    listenAs('linux');
    expect(press('row', 'e', { altKey: true, code: 'KeyE' }).defaultPrevented).toBe(false);
    expect(press('editor', 'c', { altKey: true, code: 'KeyC' }).defaultPrevented).toBe(false);
    expect(ids()).toEqual([]);
  });

  test('a dead key runs nothing, wherever its layout puts it', () => {
    widget('row');
    widget('block');
    // German ^ is where US has `, which runs the next view.
    expect(press('row', 'Dead', { code: 'Backquote' }).defaultPrevented).toBe(false);
    // French ^ is where US has [, which starts `[ b` in the overview.
    expect(press('block', 'Dead', { code: 'BracketLeft' }).defaultPrevented).toBe(false);
    expect(registry.isPending()).toBe(false);
    expect(ids()).toEqual([]);
    expect(log).toEqual(['row Dead', 'block Dead']);
    // The key itself still runs.
    press('row', '`', { code: 'Backquote' });
    expect(ids()).toEqual(['keys.nextView']);
  });

  test('reads ⌥ chords by the keyboard’s layout, where Chromium gives it', async () => {
    // German has z where US has y.
    stubLayouts(new Map([['KeyY', 'z']]));
    try {
      listenAs('mac', 'bind alt+z keys.help');
      await settle();
      expect(press('row', 'Ω', { altKey: true, code: 'KeyY' }).defaultPrevented).toBe(true);
      expect(ids()).toEqual(['keys.help']);
    } finally {
      unstubLayouts();
    }
  });

  test('Linux’s Alt+Z is Alt+Z on a US keyboard, whatever a stale German layout says', async () => {
    stubLayouts(new Map([['KeyZ', 'y']]));
    try {
      listenAs('linux', 'bind alt+z keys.help');
      await settle();
      expect(press('row', 'z', { altKey: true, code: 'KeyZ' }).defaultPrevented).toBe(true);
      expect(ids()).toEqual(['keys.help']);
    } finally {
      unstubLayouts();
    }
  });

  test('a key on its own that a layout gets wrong drops it, before ⌥Z or ⌘⌥Z read through it', async () => {
    // German, then the user switches to US. Chromium keeps the German map until asked again.
    const german = new Map([
      ['KeyY', 'z'],
      ['KeyZ', 'y'],
    ]);
    stubLayouts(german, german);
    try {
      listenAs('mac', 'bind alt+z keys.help\nbind cmd+alt+z keys.palette');
      await settle();
      // `z` where German has y: the map is out of date. The key is read by its own event.key.
      press('row', 'z', { code: 'KeyZ' });
      await settle();
      // The stale map came back again, and isn't taken.
      expect(press('row', 'Ω', { altKey: true, code: 'KeyZ' }).defaultPrevented).toBe(true);
      expect(
        press('row', 'Ω', { altKey: true, metaKey: true, code: 'KeyZ' }).defaultPrevented,
      ).toBe(true);
      expect(ids()).toEqual(['keys.help', 'keys.palette']);
    } finally {
      unstubLayouts();
    }
  });

  test('French Alt+Z then R runs nothing in the tree, with no layout map', () => {
    listenAs('linux');
    widget('row');
    // French z is where US has w.
    expect(press('row', 'z', { altKey: true, code: 'KeyW' }).defaultPrevented).toBe(false);
    expect(press('row', 'R', { shiftKey: true, code: 'KeyR' }).defaultPrevented).toBe(false);
    expect(registry.isPending()).toBe(false);
    expect(ids()).toEqual([]);
  });

  test('of two layout reads, the newer wins, whichever answers last', async () => {
    const older = Promise.withResolvers<Map<string, string>>();
    const newer = Promise.withResolvers<Map<string, string>>();
    const answers = [older.promise, newer.promise];
    let calls = 0;
    const keyboard = { getLayoutMap: () => answers[Math.min(calls++, 1)]! };
    Object.defineProperty(window.navigator, 'keyboard', { value: keyboard, configurable: true });
    try {
      listenAs('mac', 'bind alt+z keys.help');
      window.dispatchEvent(new FocusEvent('focus'));
      // The newer read says US; the older, answering after it, says German.
      newer.resolve(new Map([['KeyZ', 'z']]));
      await settle();
      older.resolve(new Map([['KeyZ', 'y']]));
      await settle();
      expect(press('row', 'Ω', { altKey: true, code: 'KeyZ' }).defaultPrevented).toBe(true);
      expect(ids()).toEqual(['keys.help']);
    } finally {
      unstubLayouts();
    }
  });
});

describe('leaving a code view', () => {
  test('clears what Vim waits on when focus leaves it or the window loses focus', () => {
    diffView.pending = true;
    press('editor', 'x');
    element('row').focus();
    expect(log).toEqual(['clearPending']);
    expect(diffView.pending).toBe(false);
    press('editor', 'x');
    diffView.pending = true;
    window.dispatchEvent(new FocusEvent('blur'));
    expect(log).toEqual(['clearPending', 'clearPending']);
  });

  test('leaves the diff when focus moves to a box nested in it, so a g Vim waits on dies there', () => {
    // `q` sends the held `g` back to Vim, which then waits on the rest.
    press('editor', 'g');
    press('editor', 'q');
    expect(log).toEqual(['passKeys g']);
    element('text').focus();
    expect(log).toEqual(['passKeys g', 'clearPending']);
    expect(diffView.pending).toBe(false);
    // Back in the diff, `e` marks the file viewed: it isn't Vim's `ge`.
    expect(press('editor', 'e').defaultPrevented).toBe(true);
    expect(ids()).toEqual(['diff.markViewed']);
  });

  test('leaves Vim as it is when focus moves within the view, to its prompt', () => {
    diffView.pending = true;
    element('editor').focus();
    element('prompt').focus();
    expect(log).toEqual([]);
    expect(diffView.pending).toBe(true);
  });
});

describe('Vim’s prompt', () => {
  test('takes what’s typed into it, though it sits inside the diff', () => {
    widget('prompt');
    for (const key of ['e', 'y', 'l', 'Enter', 'Escape']) {
      expect(press('prompt', key).defaultPrevented).toBe(false);
    }
    expect(ids()).toEqual([]);
    expect(log).toEqual(['prompt e', 'prompt y', 'prompt l', 'prompt Enter', 'prompt Escape']);
    // Chords are still Lo's.
    expect(
      press('prompt', 'P', { metaKey: true, shiftKey: true, code: 'KeyP' }).defaultPrevented,
    ).toBe(true);
    expect(ids()).toEqual(['keys.palette']);
  });
});
