import { describe, expect, test } from 'vitest';

import { queue, testCommands } from '../../test/commands.ts';
import {
  Bindings,
  declaredBindings,
  match,
  type Focus,
  type Outcome,
  type Pending,
} from './match.ts';
import { commandsOf, defineCommands } from './declare.ts';
import { parseKeys, systemStrokes, vimKeys, type System } from './notation.ts';
import type { Mode } from './scopes.ts';

const tables: Record<System, Bindings> = {
  mac: new Bindings('mac', declaredBindings(testCommands(), 'mac')),
  linux: new Bindings('linux', declaredBindings(testCommands(), 'linux')),
};

function view(scope: string, mode: Mode = 'normal', pending = false, count?: number): Focus {
  return { scope, text: false, view: { mode, pending, count } };
}
const diff = view('diff');
/** The diff with Vim keys off. */
const plain: Focus = { ...diff, view: { mode: 'normal', pending: false, plain: true } };
const tree: Focus = { scope: 'tree', text: false };
const anywhere: Focus = { scope: 'window', text: false };

/** The diff, with the key on a thread, or not. */
function onThread(thread: boolean): Focus {
  return { ...diff, on: (kind) => thread && kind === 'thread' };
}

function said(outcome: Outcome): string {
  switch (outcome.kind) {
    case 'run':
      return `run ${outcome.command.id}${outcome.count === undefined ? '' : ` ×${outcome.count}`}`;
    case 'replay':
      return `replay ${vimKeys(outcome.strokes)}`;
    case 'none':
      return `none ${vimKeys(outcome.strokes)}`;
    case 'arrow':
      return outcome.key;
    case 'pass':
    case 'hold':
    case 'stop':
      return outcome.kind;
    default:
      throw new Error(`an outcome Lo doesn't know: ${JSON.stringify(outcome satisfies never)}`);
  }
}

interface Typing {
  readonly system?: System;
  /** The bindings to match with, in place of the test commands'. */
  readonly bindings?: Bindings;
  readonly repeat?: readonly boolean[];
  readonly composing?: boolean;
  readonly pending?: Pending;
}

/**
 * Types `keys` (each written in Lo's notation) where `focus` is, as the registry does. Returns what
 * became of each, and what's left pending.
 */
function type(
  keys: readonly string[],
  focus: Focus,
  typing: Typing = {},
): { said: string[]; pending: Pending | undefined } {
  const system = typing.system ?? 'mac';
  const bindings = typing.bindings ?? tables[system];
  let pending = typing.pending;
  const outcomes: string[] = [];
  keys.forEach((text, index) => {
    const [stroke] = systemStrokes(parseKeys(text), system);
    if (!stroke) throw new Error(`No key in ${text}`);
    const press = {
      stroke,
      repeat: typing.repeat?.[index] ?? false,
      composing: typing.composing ?? false,
    };
    const step = match(bindings, pending, press, focus);
    outcomes.push(said(step.outcome));
    pending = step.pending;
  });
  return { said: outcomes, pending };
}

describe('sequences', () => {
  test('the first key of a sequence is held, and the next completes it', () => {
    expect(type(['y', 'l'], diff)).toEqual({
      said: ['hold', 'run diff.copyLink'],
      pending: undefined,
    });
    expect(type(['z', 'R'], tree).said).toEqual(['hold', 'run tree.openAll']);
  });

  test('in a code view with Vim, a key that doesn’t complete one goes to Vim after the held key', () => {
    // `y w` still yanks a word.
    expect(type(['y', 'w'], diff).said).toEqual(['hold', 'replay y']);
    // `e` marks a file viewed alone, and never here.
    expect(type(['y', 'e'], diff)).toEqual({ said: ['hold', 'replay y'], pending: undefined });
    // A chord Lo doesn't take goes to Vim too, and so does Vim's own `gg`.
    expect(type(['y', 'ctrl+x'], diff).said).toEqual(['hold', 'replay y']);
    expect(type(['g', 'g'], diff).said).toEqual(['hold', 'replay g']);
  });

  test('anywhere else it’s dropped with the held key, whatever it runs alone', () => {
    // `e` marks a file viewed alone, in the tree and with Vim keys off.
    expect(type(['z', 'e'], tree)).toEqual({ said: ['hold', 'none ze'], pending: undefined });
    expect(type(['z', 'e', 'e'], tree).said).toEqual(['hold', 'none ze', 'run diff.markViewed']);
    expect(type(['g', 'e'], plain).said).toEqual(['hold', 'none ge']);
    // The start of a sequence starts none, nor does the same key again.
    expect(type(['z', 'z', 'R'], tree).said).toEqual(['hold', 'none zz', 'pass']);
    // A count goes with them.
    expect(
      type(['z', 'q'], tree, { pending: { strokes: [], count: 3, scope: 'tree' } }).said,
    ).toEqual(['hold', 'none zq']);
    // A chord Lo doesn't take means what it does alone.
    expect(type(['z', 'cmd+c'], tree).said).toEqual(['hold', 'pass']);
    // With Vim keys off, `g g` is the view's own.
    expect(type(['g', 'g'], plain).said).toEqual(['hold', 'replay g']);
  });

  test('a chord Lo runs drops the held keys, so Vim isn’t left mid-command', () => {
    expect(type(['y', 'cmd+shift+p'], diff)).toEqual({
      said: ['hold', 'run keys.palette'],
      pending: undefined,
    });
    expect(type(['g', 'ctrl+o'], diff).said).toEqual(['hold', 'run keys.back']);
    expect(type(['z', 'cmd+w'], tree).said).toEqual(['hold', 'run tab.close']);
  });

  test('Esc drops the held keys, sending nothing back', () => {
    expect(type(['y', 'esc'], diff)).toEqual({ said: ['hold', 'stop'], pending: undefined });
    expect(type(['z', 'esc', 'R'], tree).said).toEqual(['hold', 'stop', 'pass']);
  });

  test('Esc can still complete a sequence of its own', () => {
    expect(type(['esc', 'esc'], view('box')).said).toEqual(['hold', 'run review.close']);
  });

  test('keys held in one scope are dropped in another', () => {
    const { pending } = type(['z'], tree);
    expect(pending).toBeDefined();
    expect(type(['R'], diff, { pending }).said).toEqual(['pass']);
  });

  test('keys held with focus nowhere in particular go on where it has moved', () => {
    const bindings = new Bindings('mac', declaredBindings(testCommands([], [queue]), 'mac'));
    const { pending } = type(['g'], anywhere, { bindings });
    expect(pending).toBeDefined();
    expect(type(['q'], diff, { bindings, pending }).said).toEqual(['run queue.show']);
    expect(type(['e'], diff, { bindings, pending }).said).toEqual(['replay g']);
    expect(type(['e'], tree, { bindings, pending }).said).toEqual(['none ge']);
    // Where keys type, the next one is text.
    expect(type(['e'], view('box', 'insert'), { bindings, pending }).said).toEqual(['pass']);
    expect(type(['e'], { scope: 'palette', text: true }, { bindings, pending }).said).toEqual([
      'pass',
    ]);
  });
});

describe('precedence', () => {
  test('a command for the focused scope beats one for anywhere', () => {
    // ⌘⏎ adds to the review in a box, and submits it elsewhere.
    expect(type(['cmd+enter'], view('box')).said).toEqual(['run review.add']);
    expect(type(['cmd+enter'], diff).said).toEqual(['run review.submit']);
    expect(type(['cmd+enter'], anywhere).said).toEqual(['run review.submit']);
  });

  test('a scope’s command applies only in its scopes', () => {
    expect(type(['e'], diff).said).toEqual(['run diff.markViewed']);
    expect(type(['e'], tree).said).toEqual(['run diff.markViewed']);
    expect(type(['e'], anywhere).said).toEqual(['pass']);
    expect(type(['z', 'R'], diff).said).toEqual(['hold', 'replay z']);
  });

  test('a scope can be left out', () => {
    expect(type(['ctrl+o'], diff).said).toEqual(['run keys.back']);
    expect(type(['ctrl+o'], view('box')).said).toEqual(['pass']);
  });

  test('a scope left out leaves out what’s in it, too', () => {
    const nested = { ...tree, within: ['box'] };
    expect(type(['ctrl+o'], nested).said).toEqual(['pass']);
    expect(type(['ctrl+o'], { ...tree, within: ['diff'] }).said).toEqual(['run keys.back']);
    // One for a scope is for that one alone.
    expect(type(['e'], { ...anywhere, within: ['diff'] }).said).toEqual(['pass']);
  });

  test('a mode limits a command in a code view, and nowhere else', () => {
    expect(type(['e'], view('diff', 'visual')).said).toEqual(['pass']);
    expect(type(['e'], tree).said).toEqual(['run diff.markViewed']);
  });

  test('a binding for one system exists only there', () => {
    expect(type(['cmd+o'], diff, { system: 'mac' }).said).toEqual(['run tab.open']);
    expect(type(['cmd+o'], diff, { system: 'linux' }).said).toEqual(['run keys.back']);
    expect(type(['cmd+shift+i'], diff, { system: 'mac' }).said).toEqual(['run tab.install']);
    expect(type(['cmd+shift+i'], diff, { system: 'linux' }).said).toEqual(['pass']);
  });

  test('a command for what the key acts on beats one for the scope, only while it acts on it', () => {
    const own = defineCommands('diff', {
      toggleFile: {
        label: 'Collapse file',
        group: 'View',
        keys: ['z a'],
        targets: ['line', 'header'],
        when: { scope: 'diff', mode: 'normal' },
      },
      toggleThread: {
        label: 'Collapse thread',
        group: 'Comments',
        keys: ['z a'],
        targets: ['thread'],
        when: { scope: 'diff', mode: 'normal', on: 'thread' },
      },
    });
    const bindings = new Bindings('mac', declaredBindings(commandsOf(own), 'mac'));
    expect(type(['z', 'a'], onThread(true), { bindings }).said).toEqual([
      'hold',
      'run diff.toggleThread',
    ]);
    expect(type(['z', 'a'], onThread(false), { bindings }).said).toEqual([
      'hold',
      'run diff.toggleFile',
    ]);
  });

  test('a keymap binding beats a default one at the same level, and a later one an earlier one', () => {
    const commands = testCommands();
    const byId = (id: string) => commands.find((command) => command.id === id)!;
    const strokes = systemStrokes(parseKeys('?'), 'mac');
    const bindings = new Bindings('mac', [
      { command: byId('keys.tree'), strokes },
      { command: byId('keys.palette'), strokes },
      ...declaredBindings(commands, 'mac'),
    ]);
    const [stroke] = strokes;
    const step = match(
      bindings,
      undefined,
      { stroke: stroke!, repeat: false, composing: false },
      anywhere,
    );
    expect(step.outcome).toEqual({ kind: 'run', command: byId('keys.tree') });
  });
});

describe('Vim', () => {
  test('in insert mode, only chords are Lo’s', () => {
    const box = view('box', 'insert');
    expect(type(['c'], box).said).toEqual(['pass']);
    expect(type(['?'], box).said).toEqual(['pass']);
    expect(type(['esc'], box).said).toEqual(['pass']);
    expect(type(['tab'], box).said).toEqual(['pass']);
    expect(type(['cmd+enter'], box).said).toEqual(['run review.add']);
    expect(type(['alt+enter'], box).said).toEqual(['run review.now']);
    expect(type(['cmd+shift+p'], box).said).toEqual(['run keys.palette']);
  });

  test('in the middle of a command, only chords are Lo’s', () => {
    // After a count or an operator, `e` is Vim's motion and `y` its operator.
    const counting = view('diff', 'normal', true);
    expect(type(['e'], counting).said).toEqual(['pass']);
    expect(type(['y'], counting).said).toEqual(['pass']);
    expect(type(['cmd+shift+p'], counting).said).toEqual(['run keys.palette']);
  });

  test('Vim’s own keys are never taken', () => {
    expect(type(['j'], diff).said).toEqual(['pass']);
    expect(type(['j'], tree).said).toEqual(['pass']);
    expect(type(['j'], anywhere).said).toEqual(['pass']);
  });

  test('Lo’s motions are Vim’s to run in a code view, and Lo’s elsewhere', () => {
    expect(type([']', 'f'], diff).said).toEqual(['pass', 'pass']);
    expect(type([']', 'f'], tree).said).toEqual(['hold', 'run diff.nextFile']);
  });

  test('with Vim keys off a code view has no Vim, so Lo runs its motions there too', () => {
    expect(type([']', 'f'], plain).said).toEqual(['hold', 'run diff.nextFile']);
    // The keys documented as Vim's own go on to the view, which has plain keys for them.
    expect(type(['j'], plain).said).toEqual(['pass']);
  });
});

describe('the Linux box rule', () => {
  test('in a box in insert mode, Linux keeps Ctrl+C, X, V, A, Z and W for editing', () => {
    const box = view('box', 'insert');
    // ⌘W closes the tab: Ctrl+W on Linux, which deletes a word in a box.
    expect(type(['cmd+w'], box, { system: 'linux' }).said).toEqual(['pass']);
    expect(type(['ctrl+w'], box, { system: 'linux' }).said).toEqual(['pass']);
    // Ctrl+Shift+V, write or preview, isn't one of them.
    expect(type(['cmd+shift+v'], box, { system: 'linux' }).said).toEqual(['run review.preview']);
    expect(type(['cmd+enter'], box, { system: 'linux' }).said).toEqual(['run review.add']);
  });

  test('only in a box, only in insert mode, only on Linux', () => {
    expect(type(['cmd+w'], view('box', 'normal'), { system: 'linux' }).said).toEqual([
      'run tab.close',
    ]);
    expect(type(['cmd+w'], diff, { system: 'linux' }).said).toEqual(['run tab.close']);
    expect(type(['cmd+w'], view('box', 'insert'), { system: 'mac' }).said).toEqual([
      'run tab.close',
    ]);
  });
});

describe('text', () => {
  test('keys during IME composition go to the text', () => {
    expect(type(['e'], diff, { composing: true })).toEqual({ said: ['pass'], pending: undefined });
    expect(type(['cmd+shift+p'], anywhere, { composing: true }).said).toEqual(['pass']);
    // A pending sequence waits through it.
    const { pending } = type(['y'], diff);
    expect(type(['l'], diff, { composing: true, pending }).pending).toBe(pending);
  });

  test('a text field outside a code view keeps typing and moving through its text', () => {
    const field: Focus = { scope: 'palette', text: true };
    expect(type(['?'], field).said).toEqual(['pass']);
    expect(type(['-'], field).said).toEqual(['pass']);
    expect(type(['backspace'], field).said).toEqual(['pass']);
    expect(type(['enter'], field).said).toEqual(['run palette.run']);
    expect(type(['down'], field).said).toEqual(['run palette.next']);
    expect(type(['cmd+shift+p'], field).said).toEqual(['run keys.palette']);
    // The same keys outside a text field.
    expect(type(['?'], anywhere).said).toEqual(['run keys.help']);
    expect(type(['backspace'], anywhere).said).toEqual(['run keys.erase']);
  });

  describe('the keys that edit text', () => {
    // Commands on them: for anywhere, for scopes, after another key, and one that edits its field.
    const editing = defineCommands('editing', {
      clear: { label: 'Clear', group: 'Go', keys: ['cmd+backspace'] },
      word: { label: 'Word', group: 'Go', keys: ['alt+backspace'], when: { scope: 'tree' } },
      all: { label: 'All', group: 'Go', keys: ['cmd+a'], when: { scope: 'palette' } },
      top: { label: 'Top', group: 'Go', keys: ['shift+home', 'cmd+up'] },
      end: { label: 'End', group: 'Go', keys: ['ctrl+e', 'alt+shift+up'] },
      later: { label: 'Later', group: 'Go', keys: ['g cmd+z'], when: { scope: 'box' } },
      erase: {
        label: 'Erase the query',
        group: 'App',
        keys: ['alt+delete', { keys: 'ctrl+delete', on: 'linux' }],
        when: { scope: 'palette' },
        editsField: true,
      },
      submit: { label: 'Submit', group: 'Review', keys: ['cmd+enter'] },
    });
    const editingTables = {
      mac: new Bindings('mac', declaredBindings(commandsOf(editing), 'mac')),
      linux: new Bindings('linux', declaredBindings(commandsOf(editing), 'linux')),
    };
    const typed = (keys: string[], focus: Focus, system: System = 'mac') =>
      type(keys, focus, { system, bindings: editingTables[system] }).said;
    const field: Focus = { scope: 'palette', text: true, editable: true };
    const box: Focus = { ...view('box', 'insert'), editable: true };

    test('an editable field keeps them, chords and all, on both systems', () => {
      for (const system of ['mac', 'linux'] as const) {
        expect(typed(['cmd+backspace'], field, system), `on ${system}`).toEqual(['pass']);
        expect(typed(['cmd+a'], field, system), `on ${system}`).toEqual(['pass']);
        expect(typed(['cmd+backspace'], box, system), `on ${system}`).toEqual(['pass']);
      }
      expect(typed(['cmd+up'], field)).toEqual(['pass']);
      // Ctrl+↑ on Linux, a paragraph up; on macOS, ⌃E is the line's end, and ⌥⇧↑ selects to a
      // paragraph's start.
      expect(typed(['cmd+up'], field, 'linux')).toEqual(['pass']);
      expect(typed(['ctrl+e'], field)).toEqual(['pass']);
      expect(typed(['alt+shift+up'], field)).toEqual(['pass']);
      expect(typed(['alt+backspace'], { scope: 'tree', text: true, editable: true })).toEqual([
        'pass',
      ]);
      // A box in Vim's normal mode is still the box's text.
      const normal: Focus = { ...view('box'), editable: true };
      expect(typed(['cmd+backspace'], normal)).toEqual(['pass']);
      expect(typed(['shift+home'], normal)).toEqual(['pass']);
      expect(typed(['shift+home'], view('box'))).toEqual(['run editing.top']);
    });

    test('elsewhere they run, and in a field so does every other key', () => {
      expect(typed(['cmd+enter'], field)).toEqual(['run editing.submit']);
      expect(typed(['cmd+enter'], box)).toEqual(['run editing.submit']);
      for (const system of ['mac', 'linux'] as const) {
        expect(typed(['cmd+backspace'], anywhere, system), `on ${system}`).toEqual([
          'run editing.clear',
        ]);
        expect(typed(['cmd+a'], { scope: 'palette', text: false }, system), `on ${system}`).toEqual(
          ['run editing.all'],
        );
      }
      // Nothing is edited in a read-only field, or in a code view's own text.
      expect(typed(['cmd+backspace'], { scope: 'palette', text: true })).toEqual([
        'run editing.clear',
      ]);
      expect(typed(['cmd+up'], diff)).toEqual(['run editing.top']);
      // Each system has its own: ⌃E is the line's end on macOS, and no text key on Linux.
      expect(typed(['ctrl+e'], field, 'linux')).toEqual(['run editing.end']);
      expect(typed(['alt+shift+up'], field, 'linux')).toEqual(['run editing.end']);
    });

    test('one later in a sequence counts too', () => {
      expect(typed(['g', 'cmd+z'], view('box'))).toEqual(['hold', 'run editing.later']);
      expect(typed(['g'], { ...view('box'), editable: true })).toEqual(['pass']);
    });

    test('a command that edits the field itself takes them there', () => {
      expect(typed(['alt+delete'], field)).toEqual(['run editing.erase']);
      expect(typed(['ctrl+delete'], field, 'linux')).toEqual(['run editing.erase']);
    });
  });

  test('in a menu, j and k move as ↓ and ↑', () => {
    const menu: Focus = { scope: 'menu', text: false };
    expect(type(['j', 'k'], menu).said).toEqual(['ArrowDown', 'ArrowUp']);
    expect(type(['j'], { scope: 'menu', text: true }).said).toEqual(['pass']);
  });

  test('in a menu, no command runs but the menu’s own', () => {
    const menu: Focus = { scope: 'menu', text: false };
    // Commands for anywhere stay out of it: key help or the palette over a menu would leave two
    // open, with each Esc going back into the menu.
    for (const key of ['?', 'cmd+shift+p', 'ctrl+o', 'ctrl+i', 'cmd+l', '-', 'esc']) {
      for (const system of ['mac', 'linux'] as const) {
        expect(type([key], menu, { system }), `${key} on ${system}`).toEqual({
          said: ['pass'],
          pending: undefined,
        });
      }
    }
    // Commands for other scopes do too, but not beyond it: the same keys run outside a menu.
    expect(type(['?'], anywhere).said).toEqual(['run keys.help']);
    expect(type(['cmd+shift+p'], anywhere).said).toEqual(['run keys.palette']);
    // A command that names the menu runs there.
    const own = defineCommands('menu', {
      pick: { label: 'Pick', group: 'Review', keys: ['p'], when: { scope: 'menu' } },
      both: { label: 'Both', group: 'Review', keys: ['b'], when: { scope: ['menu', 'tree'] } },
    });
    const bindings = new Bindings('mac', declaredBindings(commandsOf(own), 'mac'));
    const press = (key: string, focus: Focus) => {
      const [stroke] = systemStrokes(parseKeys(key), 'mac');
      return said(
        match(bindings, undefined, { stroke: stroke!, repeat: false, composing: false }, focus)
          .outcome,
      );
    };
    expect(press('p', menu)).toBe('run menu.pick');
    expect(press('b', menu)).toBe('run menu.both');
    expect(press('p', anywhere)).toBe('pass');
  });
});

describe('repeats', () => {
  test('a held key runs a command once, unless it repeats', () => {
    expect(type(['e', 'e', 'e'], diff, { repeat: [false, true, true] }).said).toEqual([
      'run diff.markViewed',
      'stop',
      'stop',
    ]);
    const field: Focus = { scope: 'palette', text: true };
    expect(type(['down', 'down'], field, { repeat: [false, true] }).said).toEqual([
      'run palette.next',
      'run palette.next',
    ]);
  });

  test('a held key that starts a sequence is held once', () => {
    const held = type(['y', 'y', 'y'], diff, { repeat: [false, true, true] });
    expect(held.said).toEqual(['hold', 'stop', 'stop']);
    expect(held.pending?.strokes.map((each) => each.id)).toEqual(['y']);
    // A repeat never starts one.
    expect(type(['y'], diff, { repeat: [true] })).toEqual({ said: ['stop'], pending: undefined });
  });

  test('holding a sequence’s last key runs it once, even a command that repeats', () => {
    expect(type(['y', 'l', 'l'], diff, { repeat: [false, false, true] }).said).toEqual([
      'hold',
      'run diff.copyLink',
      'pass',
    ]);
    expect(
      type([']', 'b', 'b'], { scope: 'overview', text: false }, { repeat: [false, false, true] })
        .said,
    ).toEqual(['hold', 'run overview.nextBlock', 'pass']);
  });
});

describe('counts', () => {
  const counting = defineCommands(
    'counted',
    {
      markViewed: {
        label: 'Mark viewed',
        group: 'Review',
        keys: ['e'],
        overVim: true,
        count: 'files',
        when: { scope: ['diff', 'tree'], mode: 'normal' },
      },
      copyLines: {
        label: 'Copy the lines',
        group: 'Tabs',
        keys: ['y y'],
        overVim: true,
        count: 'lines',
        when: { scope: ['diff', 'file'], mode: ['normal', 'visual'] },
      },
      copyLink: {
        label: 'Copy the line’s link',
        group: 'Tabs',
        keys: ['y l'],
        overVim: true,
        when: { scope: ['diff', 'file'], mode: 'normal' },
      },
      inline: {
        label: 'Inline or side by side',
        group: 'View',
        keys: ['g i'],
        overVim: true,
        when: { scope: 'diff', mode: 'normal' },
      },
      nextLayer: {
        label: 'Next layer',
        group: 'Go',
        keys: ['] s'],
        count: 'layers',
        when: { except: ['box'], mode: 'normal' },
      },
      down: {
        label: 'Next row of the tree',
        group: 'Go',
        keys: ['j'],
        repeat: true,
        count: 'rows',
        when: { scope: 'tree' },
      },
      mode: { label: 'Tree or review order', group: 'Go', keys: ['t'], when: { scope: 'tree' } },
      openAll: { label: 'Open all', group: 'Go', keys: ['z R'], when: { scope: 'tree' } },
      middle: { label: 'Back to the middle view', group: 'View', keys: ['esc'] },
      palette: { label: 'Every action', group: 'Go', keys: ['cmd+shift+p'] },
    },
    { scopes: ['tree'] },
  );
  const bindings = new Bindings('mac', declaredBindings(commandsOf(counting), 'mac'));
  /** The diff with `3` typed: Vim holds the count. */
  const three = view('diff', 'normal', true, 3);
  /** The diff once Vim has an operator too. */
  const operator = view('diff', 'normal', true);

  test('in a code view the count is Vim’s, and a command that takes one takes it', () => {
    expect(type(['e'], three, { bindings }).said).toEqual(['run counted.markViewed ×3']);
    expect(type(['y', 'y'], three, { bindings }).said).toEqual([
      'hold',
      'run counted.copyLines ×3',
    ]);
    expect(type([']', 's'], three, { bindings }).said).toEqual([
      'hold',
      'run counted.nextLayer ×3',
    ]);
    // Without one, they run once.
    expect(type(['e'], diff, { bindings }).said).toEqual(['run counted.markViewed']);
  });

  test('in a code view a count goes on to Vim with any other key', () => {
    // `3yl` is Vim's: the held `y` goes back, and `l` after it.
    expect(type(['y', 'l'], three, { bindings }).said).toEqual(['hold', 'replay y']);
    expect(type(['g'], three, { bindings }).said).toEqual(['pass']);
    // In visual mode `y` is Vim's, at once, and with Vim keys off, the start of Lo's `yy`.
    expect(type(['y', 'y'], view('diff', 'visual'), { bindings }).said).toEqual(['pass', 'pass']);
    const selected: Focus = { ...plain, view: { mode: 'visual', pending: false, plain: true } };
    expect(type(['y', 'y'], selected, { bindings }).said).toEqual([
      'hold',
      'run counted.copyLines',
    ]);
    // In visual mode a count is Vim's, to move the selection's end.
    expect(type(['e'], view('diff', 'visual', true, 3), { bindings }).said).toEqual(['pass']);
    // After an operator, the count isn't all Vim holds.
    expect(type(['e'], operator, { bindings }).said).toEqual(['pass']);
    // Chords are Lo's, and the count stays Vim's.
    expect(type(['cmd+shift+p'], three, { bindings }).said).toEqual(['run counted.palette']);
  });

  test('elsewhere digits are held as a count where the scope has a command that takes one', () => {
    expect(type(['3', 'j'], tree, { bindings })).toEqual({
      said: ['hold', 'run counted.down ×3'],
      pending: undefined,
    });
    expect(type(['1', '2', 'j'], tree, { bindings }).said).toEqual([
      'hold',
      'hold',
      'run counted.down ×12',
    ]);
    expect(type(['1', '0', 'e'], tree, { bindings }).said).toEqual([
      'hold',
      'hold',
      'run counted.markViewed ×10',
    ]);
    // A command for anywhere that takes one takes it there.
    expect(type(['2', ']', 's'], tree, { bindings }).said).toEqual([
      'hold',
      'hold',
      'run counted.nextLayer ×2',
    ]);
    // `0` starts none, as in Vim.
    expect(type(['0'], tree, { bindings }).said).toEqual(['pass']);
  });

  test('with Vim keys off, a code view’s count is Lo’s to keep, as it is elsewhere', () => {
    expect(type(['2', 'y', 'y'], plain, { bindings }).said).toEqual([
      'hold',
      'hold',
      'run counted.copyLines ×2',
    ]);
    // A box is typed in: a digit there is text.
    const box: Focus = { scope: 'box', text: false, view: { ...plain.view!, mode: 'insert' } };
    expect(type(['2'], box, { bindings }).said).toEqual(['pass']);
  });

  test('a count before a command that takes none is dropped, and the command runs once', () => {
    expect(type(['3', 't'], tree, { bindings }).said).toEqual(['hold', 'run counted.mode']);
    expect(type(['3', 'z', 'R'], tree, { bindings }).said).toEqual([
      'hold',
      'hold',
      'run counted.openAll',
    ]);
    // Esc drops it, and does nothing else: alone, it's a command of its own.
    expect(type(['3', 'esc', 'j'], tree, { bindings }).said).toEqual([
      'hold',
      'stop',
      'run counted.down',
    ]);
    expect(type(['esc'], tree, { bindings }).said).toEqual(['run counted.middle']);
    expect(type(['z', 'esc'], tree, { bindings }).said).toEqual(['hold', 'stop']);
  });

  test('Esc is a code view’s own while something is selected there with Vim keys off', () => {
    const selecting: Focus = { ...plain, view: { ...plain.view!, selects: true } };
    expect(type(['esc'], selecting, { bindings }).said).toEqual(['pass']);
    expect(type(['z', 'esc'], selecting, { bindings }).said).toEqual(['hold', 'stop']);
    expect(type(['esc'], plain, { bindings }).said).toEqual(['run counted.middle']);
  });

  test('is kept only where a command of the scope’s takes one', () => {
    // Nothing of its own takes one in the window: `]s` there is for anywhere.
    expect(type(['3'], anywhere, { bindings }).said).toEqual(['pass']);
    expect(type(['3'], { scope: 'tree', text: true }, { bindings }).said).toEqual(['pass']);
  });

  test('a held digit counts once', () => {
    expect(type(['3', '3', 'j'], tree, { bindings, repeat: [false, true, false] }).said).toEqual([
      'hold',
      'stop',
      'run counted.down ×3',
    ]);
  });
});
