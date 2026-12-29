import { describe, expect, it } from 'vitest';

import { defineCommands, handlers, type Command } from './declare.ts';
import {
  areaOfCommand,
  filterHelp,
  filterPalette,
  helpAll,
  helpAreas,
  helpHere,
  noKey,
  noSequence,
  paletteItems,
  plainLabel,
  type HelpGroup,
  type HelpOptions,
} from './help.ts';
import { parseKeys, systemStrokes } from './notation.ts';
import { Registry } from './registry.ts';
import { NO_TARGET, type Target } from './targets.ts';

const run = { run() {} };

const declared = defineCommands(
  'diff',
  {
    down: { label: 'Line down', group: 'Go', keys: ['j'], vim: 'own' },
    markViewed: {
      label: 'Mark viewed',
      group: 'Review',
      keys: ['e'],
      targets: ['file'],
      overVim: true,
      when: { scope: ['diff', 'tree'], mode: 'normal' },
    },
    nextFile: { label: 'Next file', group: 'Go', keys: ['] f'] },
    palette: { label: 'Command palette', group: 'Go', keys: ['cmd+shift+p'] },
    open: { label: 'Open a PR', group: 'Go', keys: ['cmd+l', { keys: 'cmd+o', on: 'mac' }] },
    quit: {
      label: 'Quit Lo',
      group: 'Tabs',
      keys: ['cmd+q'],
      when: { system: 'linux' },
    },
    escape: {
      label: 'Back to the middle view',
      group: 'Tabs',
      keys: ['esc'],
      when: { except: ['menu', 'box'] },
    },
    merge: {
      label: 'Merge',
      description: 'Merges the whole pull request.',
      group: 'Review',
      keys: ['m'],
    },
  },
  { scopes: ['tree'] },
);

function registry(
  system: 'mac' | 'linux' = 'mac',
  disabled: readonly string[] = [],
  queued?: number,
) {
  return new Registry({
    system,
    commands: handlers(declared, {
      markViewed: run,
      nextFile: run,
      palette: run,
      open: run,
      quit: run,
      escape: run,
      merge: {
        run() {},
        enabled: () => (disabled.includes('merge') ? 'Nothing to merge.' : true),
        detail: () => (queued === undefined ? undefined : `${queued} queued`),
      },
    }),
  });
}

const vim = { vim: true };

/** The row keyboard shortcuts lists for `id` with `options`. */
const rowOf = (options: HelpOptions, id: string) =>
  helpAll(registry(), options)
    .flatMap((group) => group.rows)
    .find((each) => each.id === id);

/** Whether `command` is one only Vim has: here, `diff.down`. */
const vimOnly = (command: Command) => command.id === 'diff.down';

/** The ids of what "Here" lists in `scope`, on `target`, with the commands `disabled` disabled. */
const hereOf = (scope: string, disabled: readonly string[] = [], target: Target = NO_TARGET) =>
  helpHere(registry('mac', disabled), scope, target, vim).flatMap((group) =>
    group.rows.map((row) => row.id),
  );

/** The keys keyboard shortcuts shows for `id`, on `system`. */
function keysOf(system: 'mac' | 'linux', id: string) {
  return helpAll(registry(system), vim)
    .flatMap((group) => group.rows)
    .find((row) => row.id === id)?.keys;
}

/** The ids of the rows in `groups`, in order. */
const idsOf = (groups: readonly HelpGroup[]) =>
  groups.flatMap((group) => group.rows.map((row) => row.id));

/** Whether "Here" in the diff, inside scopes `within`, lists `diff.escape`, and the palette does. */
const escapesIn = (within: readonly string[]) => [
  idsOf(helpHere(registry(), 'diff', NO_TARGET, vim, within)).includes('diff.escape'),
  paletteItems(registry(), 'diff', NO_TARGET, within).some(({ id }) => id === 'diff.escape'),
];

it('“Here” on a selection lists what works on one: not a key of normal mode, nor one after Vim’s `y`', () => {
  const lines = defineCommands('lines', {
    comment: {
      label: 'Comment',
      group: 'Review',
      keys: ['c'],
      overVim: true,
      when: { mode: ['normal', 'visual'] },
    },
    copy: {
      label: 'Copy lines',
      group: 'Code',
      keys: ['y y'],
      overVim: true,
      when: { mode: ['normal', 'visual'] },
    },
    link: {
      label: 'Copy link to line',
      group: 'Code',
      keys: ['y l'],
      overVim: true,
      when: { mode: 'normal' },
    },
    threads: { label: 'Threads', group: 'View', keys: [] },
  });
  const commands = handlers(lines, { comment: run, copy: run, link: run, threads: run });
  const live = new Registry({ system: 'mac', commands });
  const listed = (view: HelpOptions['view']) =>
    idsOf(helpHere(live, 'diff', NO_TARGET, { vim: view?.plain !== true, view, all: true }));
  expect(listed({ mode: 'normal' })).toEqual([
    'lines.comment',
    'lines.copy',
    'lines.link',
    'lines.threads',
  ]);
  expect(listed({ mode: 'visual' })).toEqual(['lines.comment', 'lines.threads']);
  expect(listed({ mode: 'visual', plain: true })).toEqual([
    'lines.comment',
    'lines.copy',
    'lines.threads',
  ]);
});

describe('keyboard shortcuts', () => {
  it('lists the groups in their fixed order, with each command on this system', () => {
    const groups = helpAll(registry(), vim);
    expect(groups.map((group) => group.group)).toEqual(['Go', 'Review', 'Tabs']);
    expect(groups.find((group) => group.group === 'Tabs')?.rows.map((row) => row.id)).toEqual([
      'diff.escape',
    ]);
    expect(
      helpAll(registry('linux'), vim)
        .find((group) => group.group === 'Tabs')
        ?.rows.map((row) => row.id),
    ).toEqual(['diff.quit', 'diff.escape']);
  });

  it('shows keys in this system’s form, every key a command has', () => {
    expect(keysOf('mac', 'diff.palette')).toEqual([['⌘⇧P']]);
    expect(keysOf('linux', 'diff.palette')).toEqual([['Ctrl+Shift+P']]);
    expect(keysOf('mac', 'diff.open')).toEqual([['⌘L'], ['⌘O']]);
    expect(keysOf('linux', 'diff.open')).toEqual([['Ctrl+L']]);
    expect(keysOf('mac', 'diff.nextFile')).toEqual([[']', 'f']]);
  });

  it('follows the keymap file live, and leaves out a command with no key unless asked', () => {
    const live = registry();
    const nextFile = (all?: boolean) =>
      helpAll(live, { vim: true, all })
        .flatMap((group) => group.rows)
        .find((row) => row.id === 'diff.nextFile')?.keys;
    live.setKeymap('bind g n diff.nextFile');
    expect(nextFile()).toEqual([
      ['g', 'n'],
      [']', 'f'],
    ]);
    live.setKeymap('bind g n diff.nextFile\nunbind ] f');
    expect(nextFile()).toEqual([['g', 'n']]);
    live.setKeymap('unbind ] f');
    expect(nextFile()).toBeUndefined();
    expect(nextFile(true)).toEqual([]);
  });

  it('tags Vim’s own keys and those that replace Vim’s only with Vim keys on', () => {
    expect(rowOf(vim, 'diff.down')).toMatchObject({ vim: true, overVim: false });
    expect(rowOf(vim, 'diff.markViewed')).toMatchObject({ vim: false, overVim: true });
    expect(rowOf({ vim: false }, 'diff.down')).toMatchObject({ vim: false, overVim: false });
    expect(rowOf({ vim: false }, 'diff.markViewed')).toMatchObject({ vim: false, overVim: false });
    // A key only Vim has is gone with Vim keys off.
    expect(rowOf({ vim: false, vimOnly }, 'diff.down')).toBeUndefined();
    expect(rowOf({ vim: true, vimOnly }, 'diff.down')).toBeDefined();
  });

  it('opens on the keys that work where focus is and can run on its target', () => {
    // Vim's own keys are listed wherever they apply: nothing checks them against a target.
    expect(hereOf('window')).toEqual([
      'diff.down',
      'diff.nextFile',
      'diff.palette',
      'diff.open',
      'diff.merge',
      'diff.escape',
    ]);
    expect(hereOf('window', ['merge'])).not.toContain('diff.merge');
    expect(hereOf('box')).not.toContain('diff.escape');
    expect(hereOf('diff', [], { kind: 'file', file: 'a.ts' })).toContain('diff.markViewed');
  });

  it('leaves out one kept out of a scope around where focus is, as its key is, in the palette too', () => {
    expect(escapesIn([])).toEqual([true, true]);
    expect(escapesIn(['window', 'menu'])).toEqual([false, false]);
  });

  it('gives each area a tab of the keys that work there, in the areas’ order', () => {
    const areas = helpAreas(registry(), vim);
    expect(areas.map(({ scope, name }) => [scope, name])).toEqual([
      ['window', 'Anywhere'],
      ['diff', 'Diff'],
      ['tree', 'Files'],
    ]);
    expect(idsOf(areas.find((area) => area.scope === 'tree')?.groups ?? [])).toEqual([
      'diff.markViewed',
    ]);
    expect(areaOfCommand(registry(), 'diff.markViewed')).toBe('diff');
    expect(areaOfCommand(registry(), 'diff.open')).toBe('window');
  });

  it('makes one row of the commands in a group with one label, with all their keys', () => {
    const twins = new Registry({
      system: 'mac',
      commands: handlers(
        defineCommands('diff', {
          next: { label: 'Next', group: 'Go', keys: ['n'], when: { scope: 'diff' } },
          nextRow: { label: 'Next', group: 'Go', keys: ['j', 'n'], when: { scope: 'tree' } },
        }),
        { next: run, nextRow: run },
      ),
    });
    const [merged] = helpAll(twins, vim).flatMap((group) => group.rows);
    expect(merged).toMatchObject({ id: 'diff.next', ids: ['diff.next', 'diff.nextRow'] });
    expect(merged?.keys).toEqual([['n'], ['j']]);
  });

  it('makes one row of a series, its keys a range, there whole in "Here" while any of it runs', () => {
    const shown = new Set(['tab.show2']);
    const [all] = helpAll(tabs(shown), vim).flatMap((group) => group.rows);
    expect(all).toMatchObject({
      label: 'Tab 1–3',
      ids: ['tab.show1', 'tab.show2', 'tab.show3'],
      keys: [['⌘1'], ['⌘2'], ['⌘3']],
      range: true,
    });
    const here = helpHere(tabs(shown), 'window', NO_TARGET, vim).flatMap((group) => group.rows);
    expect(here.map((row) => row.ids)).toEqual([['tab.show1', 'tab.show2', 'tab.show3']]);
    expect(helpHere(tabs(new Set()), 'window', NO_TARGET, vim)).toEqual([]);
    // The palette lists each by its own label.
    expect(paletteItems(tabs(shown), 'window', NO_TARGET).map((item) => item.label)).toEqual([
      'Tab 2',
    ]);
  });

  it('keeps commands with one label apart where their descriptions say they do different things', () => {
    const apart = new Registry({
      system: 'mac',
      commands: handlers(
        defineCommands('tab', {
          page: {
            label: 'Open',
            description: 'The page.',
            group: 'Tabs',
            keys: ['g x'],
            when: { scope: 'diff' },
          },
          row: {
            label: 'Open',
            description: 'The row.',
            group: 'Tabs',
            keys: ['g x'],
            when: { scope: 'tree' },
          },
        }),
        { page: run, row: run },
      ),
    });
    const rows = helpAll(apart, vim).flatMap((group) => group.rows);
    expect(rows.map((row) => [row.ids, row.description])).toEqual([
      [['tab.page'], 'The page.'],
      [['tab.row'], 'The row.'],
    ]);
  });

  it('narrows to the commands, descriptions, groups, ids or keys typed', () => {
    const groups = helpAll(registry(), vim);
    const ids = (query: string) => idsOf(filterHelp(groups, query));
    expect(ids('')).toHaveLength(7);
    expect(ids('mark')).toEqual(['diff.markViewed']);
    expect(ids('tabs')).toEqual(['diff.escape']);
    expect(ids('⌘o')).toEqual(['diff.open']);
    // A key's symbol can't be typed, so its words as the keymap file writes them find it too.
    expect(ids('shift')).toEqual(['diff.palette']);
    expect(ids('cmd+l')).toEqual(['diff.open']);
    expect(ids('] f')).toEqual(['diff.nextFile']);
    expect(ids('next file')).toEqual(['diff.nextFile']);
    expect(ids('whole pull request')).toEqual(['diff.merge']);
    expect(ids('nothing like it')).toEqual([]);
    // What's matched as written is the keys each row shows, one for one, and nothing more.
    for (const row of groups.flatMap((group) => group.rows)) {
      expect(row.written).toHaveLength(row.keys.length);
    }
  });

  it('reads a label without its backticks', () => {
    expect(plainLabel('Install `lo` command')).toBe('Install lo command');
  });
});

/** The aria-keyshortcuts of a command in the palette, on `system`. */
function shortcutOf(system: 'mac' | 'linux', id: string) {
  return paletteItems(registry(system), 'window', NO_TARGET).find((item) => item.id === id)
    ?.shortcut;
}

describe('the palette', () => {
  it('lists one of the commands that read the same there, the one with a key', () => {
    const onHeader = { scope: 'diff', on: 'header' } as const;
    const twins = new Registry({
      system: 'mac',
      commands: handlers(
        defineCommands('diff', {
          show: { label: 'Collapse file', group: 'View', keys: [], when: { scope: 'diff' } },
          toggle: { label: 'Collapse file', group: 'View', keys: ['z a'], when: { scope: 'diff' } },
          enter: { label: 'Collapse file', group: 'View', keys: ['enter'], when: onHeader },
          other: {
            label: 'Collapse file',
            description: 'And the next.',
            group: 'View',
            keys: ['e'],
            when: { scope: 'diff' },
          },
        }),
        { show: run, toggle: run, enter: run, other: run },
      ),
    });
    const header: Target = { kind: 'header', file: 'a.ts', side: 'new' };
    expect(paletteItems(twins, 'diff', header).map(({ id }) => id)).toEqual([
      'diff.toggle',
      'diff.other',
    ]);
  });

  it('lists every command that applies where focus was and can run on its target', () => {
    const ids = (scope: string, disabled: readonly string[] = []) =>
      paletteItems(registry('mac', disabled), scope, NO_TARGET).map((item) => item.id);
    // Not Vim's own, not one that needs a file, and in the groups' order.
    expect(ids('window')).toEqual([
      'diff.nextFile',
      'diff.palette',
      'diff.open',
      'diff.merge',
      'diff.escape',
    ]);
    expect(ids('box')).not.toContain('diff.escape');
    expect(ids('window', ['merge'])).not.toContain('diff.merge');
    expect(
      paletteItems(registry(), 'diff', { kind: 'file', file: 'a.ts' }).map((item) => item.id),
    ).toContain('diff.markViewed');
    expect(paletteItems(registry('linux'), 'window', NO_TARGET).map((item) => item.id)).toContain(
      'diff.quit',
    );
  });

  it('lists what’s for where focus was first, then the others run most, then the rest by group', () => {
    const FILE: Target = { kind: 'file', file: 'a.ts' };
    const listed = (scope: string, uses: Readonly<Record<string, number>> = {}) =>
      paletteItems(registry(), scope, FILE, [], new Map(Object.entries(uses))).map(
        ({ id, heading }) => `${heading}: ${id.replace('diff.', '')}`,
      );
    const rest = ['Go: palette', 'Go: open'];
    expect(listed('tree')).toEqual([
      'Files: markViewed',
      'Go: nextFile',
      ...rest,
      'Review: merge',
      'Tabs: escape',
    ]);
    // Each is there once, and one that's for where focus was stays there however little it's run.
    expect(listed('tree', { 'diff.merge': 1, 'diff.nextFile': 3, 'diff.gone': 9 })).toEqual([
      'Files: markViewed',
      'Most used: nextFile',
      'Most used: merge',
      ...rest,
      'Tabs: escape',
    ]);
    // Of what's for everywhere, none is this place's own.
    expect(listed('window')[0]).toBe('Go: nextFile');
  });

  it('lists what’s run most first of what’s for where focus was, and five of the others at most', () => {
    const go = { group: 'Go', keys: [] } as const;
    const many = new Registry({
      system: 'mac',
      commands: handlers(
        defineCommands('diff', {
          one: { ...go, label: 'one' },
          two: { ...go, label: 'two' },
          three: { ...go, label: 'three' },
          four: { ...go, label: 'four' },
          five: { ...go, label: 'five' },
          six: { ...go, label: 'six' },
          here: { ...go, label: 'here', when: { scope: 'diff' } },
          there: { ...go, label: 'there', when: { scope: 'diff' } },
        }),
        { one: run, two: run, three: run, four: run, five: run, six: run, here: run, there: run },
      ),
    });
    const uses = new Map(many.commands().map(({ id }, count) => [id, count + 1]));
    const items = paletteItems(many, 'diff', NO_TARGET, [], uses);
    const under = (heading: string) =>
      items.filter((item) => item.heading === heading).map(({ label }) => label);
    expect(under('Diff')).toEqual(['there', 'here']);
    expect(under('Most used')).toEqual(['six', 'five', 'four', 'three', 'two']);
    expect(under('Go')).toEqual(['one']);
    // As good a match as another, what's nearer the top comes first.
    expect(filterPalette(items, 't').map(({ item }) => item.label)).toEqual([
      'there',
      'three',
      'two',
    ]);
  });

  it('lists one of Lo’s motions on a file’s header, as its key goes from one as from a line', () => {
    const steps = new Registry({
      system: 'mac',
      commands: handlers(
        defineCommands('diff', {
          nextThread: {
            label: 'Next thread',
            group: 'Go',
            keys: ['] t'],
            targets: ['line'],
            vim: 'motion',
            when: { scope: 'diff' },
          },
          reply: {
            label: 'Reply',
            group: 'Comments',
            keys: ['r'],
            targets: ['line'],
            when: { scope: 'diff' },
          },
        }),
        { nextThread: run, reply: run },
      ),
    });
    const header: Target = { kind: 'header', file: 'a.ts', side: 'new' };
    // A command that isn't a motion still needs the line it's declared for.
    expect(paletteItems(steps, 'diff', header).map((item) => item.id)).toEqual(['diff.nextThread']);
    expect(idsOf(helpHere(steps, 'diff', header, vim))).toEqual(['diff.nextThread']);
  });

  it('shows each command’s first key in this system’s form', () => {
    const items = paletteItems(registry('linux'), 'window', NO_TARGET);
    expect(items.find((item) => item.id === 'diff.palette')).toEqual({
      id: 'diff.palette',
      label: 'Command palette',
      group: 'Go',
      heading: 'Go',
      keys: ['Ctrl+Shift+P'],
      shortcut: 'Control+Shift+P',
    });
  });

  it('says after a label what its handler says of it now, which the query matches too', () => {
    const label = (queued?: number) =>
      paletteItems(registry('mac', [], queued), 'window', NO_TARGET).find(
        (item) => item.id === 'diff.merge',
      )?.label;
    expect(label()).toBe('Merge');
    expect(label(3)).toBe('Merge · 3 queued');
    const items = paletteItems(registry('mac', [], 3), 'window', NO_TARGET);
    expect(filterPalette(items, 'queued').map(({ item }) => item.id)).toEqual(['diff.merge']);
  });

  it('says whether a switch is on, and nothing of a command that isn’t one', () => {
    const switches = defineCommands('code', {
      wrap: { label: 'Wrap lines', group: 'View', keys: [], toggle: 'switch' },
      fold: { label: 'Fold all', group: 'View', keys: [] },
    });
    const checked = (on: boolean) =>
      paletteItems(
        new Registry({
          system: 'mac',
          commands: handlers(switches, { wrap: { run() {}, checked: () => on }, fold: run }),
        }),
        'window',
        NO_TARGET,
      ).map((item) => [item.label, item.checked]);
    expect(checked(true)).toEqual([
      ['Wrap lines', true],
      ['Fold all', undefined],
    ]);
    expect(checked(false)).toEqual([
      ['Wrap lines', false],
      ['Fold all', undefined],
    ]);
  });

  it('names a command by what it would do now, where its handler says', () => {
    const named = new Registry({
      system: 'mac',
      commands: handlers(declared, {
        markViewed: run,
        nextFile: run,
        palette: run,
        open: run,
        quit: run,
        escape: run,
        merge: { run() {}, labelled: () => 'Merge again', detail: () => '3 queued' },
      }),
    });
    const item = paletteItems(named, 'window', NO_TARGET).find(({ id }) => id === 'diff.merge');
    expect(item?.label).toBe('Merge again · 3 queued');
  });

  it('finds a command named otherwise now by its own label too', () => {
    const accounts = defineCommands('accounts', {
      add: { label: 'Sign in with GitHub…', group: 'App', keys: [] },
    });
    let listed = false;
    const items = () =>
      paletteItems(
        new Registry({
          system: 'mac',
          commands: handlers(accounts, {
            add: { run() {}, labelled: () => (listed ? 'Add account…' : undefined) },
          }),
        }),
        'window',
        NO_TARGET,
      );
    const found = (query: string) => filterPalette(items(), query).map(({ item }) => item.label);
    expect(found('sign in')).toEqual(['Sign in with GitHub…']);
    listed = true;
    expect(found('sign in')).toEqual(['Add account…']);
    expect(found('github')).toEqual(['Add account…']);
    expect(found('add')).toEqual(['Add account…']);
  });

  it('says under a label what its handler says it does now, in the palette and keyboard shortcuts alike, which a search matches', () => {
    let off = false;
    const said = new Registry({
      system: 'mac',
      commands: handlers(declared, {
        markViewed: run,
        nextFile: run,
        palette: run,
        open: run,
        quit: run,
        escape: run,
        merge: { run() {}, described: () => (off ? 'Merges the one layer.' : undefined) },
      }),
    });
    const item = () =>
      paletteItems(said, 'window', NO_TARGET).find(({ id }) => id === 'diff.merge');
    const row = () =>
      helpAll(said, vim)
        .flatMap((group) => group.rows)
        .find(({ id }) => id === 'diff.merge');
    // Without a word from its handler, its declaration's.
    expect([item()?.description, row()?.description]).toEqual([
      'Merges the whole pull request.',
      'Merges the whole pull request.',
    ]);
    off = true;
    expect([item()?.description, row()?.description]).toEqual([
      'Merges the one layer.',
      'Merges the one layer.',
    ]);
    const items = paletteItems(said, 'window', NO_TARGET);
    expect(filterPalette(items, 'layer').map(({ item: each }) => each.id)).toEqual(['diff.merge']);
    expect(filterPalette(items, 'whole')).toEqual([]);
  });

  it('gives each command’s key as aria-keyshortcuts too, for one key or a chord only', () => {
    expect(shortcutOf('mac', 'diff.palette')).toBe('Meta+Shift+P');
    expect(shortcutOf('mac', 'diff.escape')).toBe('Escape');
    // A sequence can't be said in the attribute, whose spaces separate alternatives.
    expect(shortcutOf('mac', 'diff.nextFile')).toBeUndefined();
    expect(shortcutOf('linux', 'diff.open')).toBe('Control+L');
  });

  it('narrows to labels with the letters typed in order, the best first, marking them', () => {
    const items = paletteItems(registry(), 'window', NO_TARGET);
    const found = (query: string) =>
      filterPalette(items, query).map(({ item, marks }) => [item.label, marks.join(',')]);
    expect(found('')).toHaveLength(items.length);
    expect(found('opr')).toEqual([['Open a PR', '0,1,8']]);
    // Starts of words beat letters in the middle of one.
    expect(found('cp')[0]).toEqual(['Command palette', '0,8']);
    // A run of letters beats the same letters spread out.
    expect(found('back')).toEqual([['Back to the middle view', '0,1,2,3']]);
    expect(found('nf')).toEqual([['Next file', '0,5']]);
    // The description, group or id, when the label has none of it.
    expect(found('review')).toEqual([['Merge', '']]);
    expect(found('whole')).toEqual([['Merge', '']]);
    expect(found('zzz')).toEqual([]);
  });

  it('matches and marks a label as it reads, without its backticks, and leaves out its own', () => {
    const own = new Registry({
      system: 'mac',
      commands: handlers(
        defineCommands('keys', {
          install: { label: 'Install `lo` command', group: 'App', keys: ['i'] },
          palette: { label: 'Command palette', group: 'App', keys: ['cmd+shift+p'] },
        }),
        { install: run, palette: run },
      ),
    });
    const items = paletteItems(own, 'window', NO_TARGET);
    expect(items.map((item) => item.id)).toEqual(['keys.install']);
    expect(filterPalette(items, 'lo c')[0]?.marks).toEqual([8, 9, 11]);
  });

  it('marks what’s typed unbroken where the label has it, unless the starts of words match better', () => {
    const own = new Registry({
      system: 'mac',
      commands: handlers(
        defineCommands('menu', {
          add: { label: 'Add account…', group: 'App', keys: [] },
          read: { label: 'Mark all read', group: 'App', keys: [] },
          reload: { label: 'Reload all', group: 'App', keys: [] },
        }),
        { add: run, read: run, reload: run },
      ),
    });
    const items = paletteItems(own, 'window', NO_TARGET);
    const marked = (query: string) =>
      filterPalette(items, query).map(({ item, marks }) => [item.label, marks.join(',')]);
    // "account" itself, not the A of "Add" and the rest of the word.
    expect(marked('account')).toEqual([['Add account…', '4,5,6,7,8,9,10']]);
    expect(marked('add acc')).toEqual([['Add account…', '0,1,2,4,5,6']]);
    // The starts of two words beat two letters in the middle of one.
    expect(marked('ar')[0]).toEqual(['Mark all read', '5,9']);
    // Letters picked one by one, the A of "all" first, would miss the run that's there.
    expect(marked('ad')).toContainEqual(['Reload all', '4,5']);
  });
});

describe('two keys that are no shortcut where they were pressed', () => {
  const sequences = new Registry({
    system: 'mac',
    commands: handlers(
      defineCommands('diff', {
        nextFile: { label: 'Next file', group: 'Go', keys: ['] f'], when: { scope: 'diff' } },
        path: {
          label: 'Copy path',
          group: 'Tabs',
          keys: ['y p'],
          when: { scope: ['diff', 'file', 'tree'] },
        },
        inline: {
          label: 'Inline',
          group: 'View',
          keys: ['g i'],
          when: { scope: 'diff', mode: 'normal' },
        },
        overview: {
          label: 'Overview',
          group: 'View',
          keys: ['g 1'],
          when: { except: ['dialog'] },
        },
      }),
      { nextFile: run, path: run, inline: run, overview: run },
    ),
  });
  const said = (keys: string, scope: string, within?: readonly string[]) =>
    noSequence(sequences, systemStrokes(parseKeys(keys), 'mac'), scope, within);

  it('say where they’d work, by the place’s name', () => {
    expect(said('] f', 'timeline')).toBe('`]f` works in the diff');
    // A whole file and an overview's code count with the diff's as code.
    expect(said('y p', 'timeline')).toBe('`yp` works in code and the files');
  });

  it('say what keeps them from working in a code view, and what no place is named for', () => {
    expect(said('g i', 'diff')).toBe('`gi` works with nothing selected');
    expect(said('g 1', 'dialog')).toBe('`g1` doesn’t work here');
    expect(said('g 1', 'tree', ['dialog'])).toBe('`g1` doesn’t work here');
  });

  it('say so where they’re none anywhere', () => {
    expect(said('] x', 'diff')).toBe('`]x` isn’t a shortcut');
  });

  it('in a file shown whole or an overview’s code say that they work in the diff', () => {
    expect(said('] f', 'file')).toBe('`]f` works in the diff');
    expect(said('] x', 'file')).toBe('`]x` isn’t a shortcut');
  });

  it('follow the keymap', () => {
    sequences.setKeymap('bind ] x diff.nextFile');
    expect(said('] x', 'tree')).toBe('`]x` works in the diff');
    sequences.setKeymap('');
  });
});

describe('a character that does nothing in code', () => {
  const keyed = new Registry({
    system: 'mac',
    commands: handlers(
      defineCommands('diff', {
        viewed: {
          label: 'Mark viewed',
          group: 'Review',
          keys: ['e'],
          when: { scope: ['diff', 'thread'] },
        },
        reply: {
          label: 'Reply',
          group: 'Comments',
          keys: ['r'],
          targets: ['line', 'thread'],
          acts: 'thread',
          when: { scope: ['diff', 'thread', 'threads'] },
        },
        accept: { label: 'Accept', group: 'Review', keys: ['a'], when: { scope: 'overview' } },
        copy: { label: 'Copy', group: 'Code', keys: ['y'], when: { scope: ['diff', 'file'] } },
      }),
      { viewed: run, reply: run, accept: run, copy: run },
    ),
  });
  const said = (key: string, scope: string, onThread = false) =>
    noKey(keyed, systemStrokes(parseKeys(key), 'mac')[0]!, scope, [], onThread);

  it('says where one of the diff’s works, in a file shown whole and an overview’s code', () => {
    expect(said('e', 'file')).toBe('`e` works in the diff');
    expect(said('r', 'file')).toBe('`r` works in the diff');
    expect(said('r', 'file', true)).toBe('Show the thread first');
    expect(said('e', 'file', true)).toBe('`e` works in the diff');
  });

  it('says nothing anywhere else, nor of a key that isn’t the diff’s', () => {
    expect(said('e', 'timeline')).toBeUndefined();
    expect(said('a', 'file')).toBeUndefined();
    expect(said('w', 'file')).toBeUndefined();
  });
});

/** Tabs 1 to 3 by their places, a series, each running only while `on` holds it. */
function tabs(on: ReadonlySet<string>): Registry {
  return new Registry({
    system: 'mac',
    commands: handlers(
      defineCommands('tab', { show1: place(1), show2: place(2), show3: place(3) }),
      {
        show1: runsWhile(on, 'tab.show1'),
        show2: runsWhile(on, 'tab.show2'),
        show3: runsWhile(on, 'tab.show3'),
      },
    ),
  });
}

/** Tab `position`, by its place, one of a series. */
function place(position: number) {
  return {
    label: `Tab ${position}`,
    series: 'Tab 1–3',
    group: 'Tabs' as const,
    keys: [`cmd+${position}`],
  };
}

/** A handler that runs only while `on` holds its command, `id`, and refuses silently otherwise. */
function runsWhile(on: ReadonlySet<string>, id: string) {
  return { run() {}, enabled: () => on.has(id) || '' };
}
