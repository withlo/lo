import { describe, expect, it } from 'vitest';

import { defineCommands, handlers } from './declare.ts';
import { menuSections } from './menu.ts';
import { Registry } from './registry.ts';
import type { Target } from './targets.ts';

const run = { run() {} };

const file: Target = { kind: 'file', file: 'plugins/rate-limit.ts' };
const line: Target = { kind: 'line', at: { file: 'rate-limit.ts', side: 'new', line: 41 } };

const declared = defineCommands('diff', {
  // Out of order on purpose: a menu follows `order`, not the order commands are declared in.
  copyPath: {
    label: 'Copy the path',
    group: 'Tabs',
    keys: ['y p'],
    targets: ['file'],
    menu: { on: 'file', order: 60 },
  },
  show: {
    label: 'Show in the diff',
    group: 'Go',
    keys: ['enter'],
    targets: ['file'],
    menu: { on: 'file', order: 10 },
  },
  markViewed: {
    label: 'Mark viewed',
    group: 'Go',
    keys: ['e'],
    targets: ['file'],
    menu: { on: 'file', order: 20 },
  },
  comment: {
    label: 'Comment on the file',
    group: 'Review',
    keys: ['c'],
    targets: ['file'],
    menu: { on: 'file', order: 30 },
  },
  openGithub: {
    label: 'Open on GitHub',
    group: 'Tabs',
    keys: ['g x'],
    targets: ['file'],
    menu: { on: 'file', order: 70 },
  },
  // A line's, not a file's, and one with a second key.
  suggest: {
    label: 'Suggest a change',
    group: 'Review',
    keys: ['s', 'cmd+shift+s'],
    targets: ['line'],
    menu: { on: 'line', order: 10 },
  },
  // For one system.
  quit: {
    label: 'Quit Lo',
    group: 'Tabs',
    keys: ['cmd+q'],
    when: { system: 'linux' },
    menu: { on: 'file', order: 80 },
  },
  open: {
    label: 'Open a PR',
    group: 'Go',
    keys: ['cmd+l', { keys: 'cmd+o', on: 'mac' }],
    menu: { on: 'file', order: 40 },
  },
  // Has keys, but isn't in a menu.
  next: { label: 'Next file', group: 'Go', keys: ['] f'], targets: ['file'] },
  // Vim's own, which nothing runs.
  down: {
    label: 'Line down',
    group: 'Go',
    keys: ['j'],
    vim: 'own',
    menu: { on: 'file', order: 1 },
  },
});

function registry(
  system: 'mac' | 'linux' = 'mac',
  enabled: Readonly<Record<string, true | string>> = {},
): Registry {
  const gate = (id: string) => ({ run() {}, enabled: () => enabled[id] ?? true });
  return new Registry({
    system,
    commands: handlers(declared, {
      copyPath: run,
      show: gate('show'),
      markViewed: gate('markViewed'),
      comment: run,
      openGithub: run,
      suggest: run,
      quit: run,
      open: run,
      next: run,
    }),
  });
}

/** The labels of a menu's items, a separator between sections. */
function labels(target: Target, ...rest: Parameters<typeof registry>): string[] {
  return menuSections(registry(...rest), target).flatMap((section, index) => [
    ...(index > 0 ? ['—'] : []),
    ...section.map((item) => item.label),
  ]);
}

/** The keys of each item in the menu of `target`, by label. */
function keysOf(system: 'mac' | 'linux', target: Target = file) {
  return Object.fromEntries(
    menuSections(registry(system), target)
      .flat()
      .map((item) => [item.label, item.keys]),
  );
}

/** The aria-keyshortcuts of each item in the menu of a file, by label. */
function shortcutsOf(system: 'mac' | 'linux') {
  return Object.fromEntries(
    menuSections(registry(system), file)
      .flat()
      .map((item) => [item.label, item.shortcut]),
  );
}

describe('a right-click menu', () => {
  it('lists the commands that declare a menu on the kind of target clicked', () => {
    expect(labels(file)).toContain('Show in the diff');
    expect(labels(file)).not.toContain('Suggest a change');
    expect(labels(line)).toEqual(['Suggest a change']);
    // Nothing declares a menu on a thread, so there's no menu to open.
    expect(menuSections(registry(), { kind: 'thread', thread: 't1' })).toEqual([]);
    // A command with keys but no menu isn't in one, nor are Vim's own keys.
    expect(labels(file)).not.toContain('Next file');
    expect(labels(file)).not.toContain('Line down');
  });

  it('follows each command’s order, whatever order they were declared in', () => {
    expect(labels(file).filter((label) => label !== '—')).toEqual([
      'Show in the diff',
      'Mark viewed',
      'Comment on the file',
      'Open a PR',
      'Copy the path',
      'Open on GitHub',
    ]);
  });

  it('puts a separator wherever the key table’s group changes', () => {
    expect(labels(file)).toEqual([
      'Show in the diff',
      'Mark viewed',
      '—',
      'Comment on the file',
      '—',
      'Open a PR',
      '—',
      'Copy the path',
      'Open on GitHub',
    ]);
  });

  it('starts a section at a command whose place is apart, whatever its group', () => {
    const box = defineCommands('comments', {
      above: {
        label: 'Add line above',
        group: 'Comments',
        keys: [],
        targets: ['lines'],
        menu: { on: 'lines', order: 10 },
      },
      below: {
        label: 'Add line below',
        group: 'Comments',
        keys: [],
        targets: ['lines'],
        menu: { on: 'lines', order: 20 },
      },
      toFile: {
        label: 'Move comment to file',
        group: 'Comments',
        keys: [],
        targets: ['lines'],
        menu: { on: 'lines', order: 30, apart: true },
      },
    });
    const apart = new Registry({
      system: 'mac',
      commands: handlers(box, { above: run, below: run, toFile: run }),
    });
    const sections = menuSections(apart, { kind: 'lines', box: 'b' }).map((section) =>
      section.map((item) => item.label),
    );
    expect(sections).toEqual([['Add line above', 'Add line below'], ['Move comment to file']]);
  });

  it('leaves out a command its handler doesn’t list for the target', () => {
    const listedOn = new Registry({
      system: 'mac',
      commands: handlers(declared, {
        copyPath: run,
        show: run,
        markViewed: run,
        comment: run,
        openGithub: run,
        // Listed on line 41 alone.
        suggest: { run() {}, listed: (target) => 'line' in target.at && target.at.line === 41 },
        quit: run,
        open: run,
        next: run,
      }),
    });
    const flat = (target: Target) =>
      menuSections(listedOn, target)
        .flat()
        .map((item) => item.label);
    expect(flat(line)).toEqual(['Suggest a change']);
    expect(flat({ kind: 'line', at: { file: 'rate-limit.ts', side: 'new', line: 42 } })).toEqual(
      [],
    );
    // A command with no `listed` is listed, greyed or not.
    expect(flat(file)).toContain('Show in the diff');
  });

  it('names a command in several menus as each one says', () => {
    const fold = defineCommands('diff', {
      toggle: {
        label: 'Open or close the thread, or the file',
        group: 'View',
        keys: ['z a'],
        targets: ['header', 'thread'],
        menu: [
          { on: 'header', order: 10, label: 'Open or close the file' },
          { on: 'thread', order: 30 },
        ],
      },
    });
    const folding = new Registry({ system: 'mac', commands: handlers(fold, { toggle: run }) });
    const named = (target: Target) =>
      menuSections(folding, target)
        .flat()
        .map((item) => `${item.label} ${item.keys?.join(' ') ?? ''}`);
    expect(named({ kind: 'header', file: 'f', side: 'new' })).toEqual([
      'Open or close the file z a',
    ]);
    expect(named({ kind: 'thread', thread: 't1' })).toEqual([
      'Open or close the thread, or the file z a',
    ]);
    expect(named(file)).toEqual([]);
    // A handler names what it would do there, over what the menu says.
    const telling = new Registry({
      system: 'mac',
      commands: handlers(fold, {
        toggle: {
          ...run,
          named: (target) => (target.kind === 'thread' && target.collapsed ? 'Expand' : undefined),
        },
      }),
    });
    const labelled = (target: Target) =>
      menuSections(telling, target)
        .flat()
        .map((item) => item.label);
    expect(labelled({ kind: 'thread', thread: 't1', collapsed: true })).toEqual(['Expand']);
    expect(labelled({ kind: 'thread', thread: 't1', collapsed: false })).toEqual([
      'Open or close the thread, or the file',
    ]);
  });

  it('puts a separator before a place that’s apart, within its group too', () => {
    const sections = defineCommands('overview', {
      fold: {
        label: 'Collapse section',
        group: 'View',
        keys: ['z a'],
        targets: ['block'],
        menu: { on: 'block', order: 10 },
      },
      foldAll: {
        label: 'Collapse all sections',
        group: 'View',
        keys: ['z M'],
        targets: ['block'],
        menu: { on: 'block', order: 20, apart: true },
      },
      unfoldAll: {
        label: 'Expand all sections',
        group: 'View',
        keys: ['z R'],
        targets: ['block'],
        menu: { on: 'block', order: 30 },
      },
    });
    const apart = new Registry({
      system: 'mac',
      commands: handlers(sections, { fold: run, foldAll: run, unfoldAll: run }),
    });
    expect(
      menuSections(apart, { kind: 'block', block: '1.4' }).map((section) =>
        section.map((item) => item.label),
      ),
    ).toEqual([['Collapse section'], ['Collapse all sections', 'Expand all sections']]);
  });

  it('says whether each switch is on for the target, and nothing of other commands or a switch it names otherwise', () => {
    const switches = defineCommands('overview', {
      foldHere: {
        label: 'Collapse in this repo',
        group: 'View',
        keys: [],
        targets: ['block'],
        toggle: 'switch',
        menu: { on: 'block', order: 10 },
      },
      fold: {
        label: 'Collapse section',
        group: 'View',
        keys: ['z a'],
        targets: ['block'],
        menu: { on: 'block', order: 20 },
      },
      // Named by what it does in the menu, it's an action there, whatever it is.
      offer: {
        label: 'Offer GitHub stacks',
        group: 'View',
        keys: [],
        targets: ['block'],
        toggle: 'switch',
        menu: { on: 'block', order: 30, label: 'Dismiss for all stacks' },
      },
    });
    const on = new Registry({
      system: 'mac',
      commands: handlers(switches, {
        foldHere: {
          run() {},
          checked: (target) => target.kind === 'block' && target.block === '1.4',
        },
        fold: run,
        offer: { run() {}, checked: () => true },
      }),
    });
    const checks = (block: string) =>
      menuSections(on, { kind: 'block', block })
        .flat()
        .map((item) => [item.label, item.checked]);
    expect(checks('1.4')).toEqual([
      ['Collapse in this repo', true],
      ['Collapse section', undefined],
      ['Dismiss for all stacks', undefined],
    ]);
    expect(checks('1.9')[0]).toEqual(['Collapse in this repo', false]);
  });

  it('lists the commands for the system it is on only', () => {
    expect(labels(file, 'mac')).not.toContain('Quit Lo');
    expect(labels(file, 'linux')).toContain('Quit Lo');
    expect(labels(file, 'linux').at(-1)).toBe('Quit Lo');
  });

  it('shows each item’s first key as its system shows it', () => {
    expect(keysOf('mac')).toMatchObject({
      'Show in the diff': ['⏎'],
      'Mark viewed': ['e'],
      'Copy the path': ['y', 'p'],
      'Open on GitHub': ['g', 'x'],
      'Open a PR': ['⌘L'],
    });
    expect(keysOf('linux')).toMatchObject({
      'Show in the diff': ['Enter'],
      'Copy the path': ['y', 'p'],
      'Open a PR': ['Ctrl+L'],
      'Quit Lo': ['Ctrl+Q'],
    });
    // The first of two keys; the other is in key help.
    expect(keysOf('mac', line)['Suggest a change']).toEqual(['s']);
  });

  it('gives each item’s key as aria-keyshortcuts too, for one key or a chord only', () => {
    expect(shortcutsOf('mac')).toMatchObject({
      'Show in the diff': 'Enter',
      'Mark viewed': 'e',
      'Open a PR': 'Meta+L',
      // A sequence can't be said in the attribute, whose spaces separate alternatives.
      'Copy the path': undefined,
    });
    expect(shortcutsOf('linux')).toMatchObject({
      'Open a PR': 'Control+L',
      'Quit Lo': 'Control+Q',
    });
  });

  it('shows the keys as they are now, a remap included', () => {
    const live = registry();
    live.setKeymap('bind cmd+shift+e diff.markViewed\nunbind e diff.markViewed');
    const viewed = menuSections(live, file)
      .flat()
      .find((item) => item.id === 'diff.markViewed');
    expect(viewed?.keys).toEqual(['⌘⇧E']);
    live.setKeymap('unbind e diff.markViewed');
    const none = menuSections(live, file)
      .flat()
      .find((item) => item.id === 'diff.markViewed');
    expect(none?.keys).toBeUndefined();
  });

  it('enables what can run on the target', () => {
    const items = menuSections(registry(), file).flat();
    expect(items.every((item) => item.disabled === undefined)).toBe(true);
  });

  it('greys what can’t run on the target, with the command’s reason, and keeps its place', () => {
    const items = menuSections(
      registry('mac', { markViewed: 'The file is outside the PR.', show: 'Nothing to show.' }),
      file,
    ).flat();
    const byId = Object.fromEntries(items.map((item) => [item.id, item.disabled]));
    expect(byId).toMatchObject({
      'diff.show': 'Nothing to show.',
      'diff.markViewed': 'The file is outside the PR.',
      'diff.comment': undefined,
    });
    expect(items.map((item) => item.id).slice(0, 3)).toEqual([
      'diff.show',
      'diff.markViewed',
      'diff.comment',
    ]);
    // A greyed item still shows its key.
    expect(items.find((item) => item.id === 'diff.show')?.keys).toEqual(['⏎']);
  });

  it('greys one whose label says it all with no reason, which its key still gives', () => {
    const back = defineCommands('keys', {
      back: {
        label: 'Back',
        group: 'Go',
        keys: ['ctrl+o'],
        menu: { on: 'none', order: 10 },
        why: 'key',
      },
    });
    const refused: string[] = [];
    const nowhere = new Registry({
      system: 'mac',
      commands: handlers(back, { back: { ...run, enabled: () => 'Nowhere to go back to' } }),
      onRefused: (reason) => refused.push(reason),
    });
    const [item] = menuSections(nowhere, { kind: 'none' }).flat();
    expect(item).toMatchObject({ label: 'Back', disabled: '' });
    nowhere.run('keys.back', { kind: 'none' });
    expect(refused).toEqual(['Nowhere to go back to']);
  });

  it('asks each handler about the target clicked', () => {
    const asked: Target[] = [];
    const checked = new Registry({
      system: 'mac',
      commands: handlers(declared, {
        copyPath: run,
        show: {
          run() {},
          enabled(target) {
            asked.push(target);
            return true;
          },
        },
        markViewed: run,
        comment: run,
        openGithub: run,
        suggest: run,
        quit: run,
        open: run,
        next: run,
      }),
    });
    menuSections(checked, file);
    expect(asked).toEqual([file]);
  });

  it('of text selected lists its own commands, then those of what it’s over', () => {
    const words = defineCommands('terms', {
      define: {
        label: 'Define…',
        group: 'Review',
        keys: ['D'],
        targets: ['selection', 'none'],
        menu: { on: 'selection', order: 10 },
      },
      edit: {
        label: 'Edit term…',
        group: 'Review',
        keys: ['i'],
        targets: ['term'],
        menu: { on: 'term', order: 10 },
      },
    });
    const both = new Registry({
      system: 'mac',
      commands: handlers(words, { define: run, edit: run }),
    });
    const selected = { kind: 'text', text: 'bucket' } as const;
    const over = (on?: { kind: 'term'; term: string }) =>
      menuSections(both, { kind: 'selection', selected, ...(on && { on }) }).map((section) =>
        section.map((item) => item.label),
      );
    expect(over({ kind: 'term', term: 'bucket' })).toEqual([['Define…'], ['Edit term…']]);
    expect(over()).toEqual([['Define…']]);
  });
});
