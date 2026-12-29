// What keyboard shortcuts (`?`) and the command palette (`⌘⇧P`) show, read from the registry: each
// command's live keys in this system's form, the area of the window they work in, and whether
// they're Vim's.

import { groups, isOwned, listOf, type Command, type Group } from './declare.ts';
import { startsOperator, type Focus } from './match.ts';
import { ariaShortcut, keyLabels, writeStrokes, type Stroke } from './notation.ts';
import type { Registry } from './registry.ts';
import { NO_TARGET, type Target } from './targets.ts';

/** One line of keyboard shortcuts: a command, or the commands of one area with one label. */
export interface HelpRow {
  /** The first command's id, which a search or "Show key" finds the row by. */
  readonly id: string;
  /** Every command the line stands for, the first's first. */
  readonly ids: readonly string[];
  readonly label: string;
  /** Its one line under the label, if it has one. */
  readonly description: string | undefined;
  /** Its keys now, the keymap file's first: one list of key labels per sequence (`⌘⇧P`, `] f`). */
  readonly keys: readonly (readonly string[])[];
  /**
   * The same keys as the keymap file writes them (`cmd+shift+p`, `shift+tab`), one for each of
   * `keys`, which a search matches too: a key's symbol, such as `⇥`, can't be typed into it.
   */
  readonly written: readonly string[];
  /**
   * A series' row, each of its commands with one key: its keys read as a range, the first's to the
   * last's (`⌘1` – `⌘8`).
   */
  readonly range: boolean;
  /** One of Vim's own keys, which keyboard shortcuts lists and Lo never takes. */
  readonly vim: boolean;
  /** One of an editor's own keys, such as the comment box's: listed, never run, and fixed. */
  readonly editor: boolean;
  /** Its keys take one of Vim's in code views. */
  readonly overVim: boolean;
}

/** One of keyboard shortcuts' groups, in the groups' order. */
export interface HelpGroup {
  readonly group: Group;
  readonly rows: readonly HelpRow[];
}

/** One area of the window, as keyboard shortcuts has a tab for it: a focus scope, by its name. */
export interface HelpArea {
  /** The scope, as `data-lo-scope` names it. */
  readonly scope: string;
  readonly name: string;
  readonly groups: readonly HelpGroup[];
}

/**
 * The window's areas, in keyboard shortcuts' order, each scope by the name its tab has. A scope
 * named the same as another is part of its area, as the line under Settings' search that matches
 * nothing is part of Settings. A menu has no tab: it shows its own keys.
 */
const areas: readonly (readonly [scope: string, name: string])[] = [
  ['window', 'Anywhere'],
  ['diff', 'Diff'],
  ['thread', 'Thread'],
  ['file', 'Whole file'],
  ['peek', 'Definitions'],
  ['references', 'References'],
  ['box', 'Comment box'],
  ['find', 'Find'],
  ['threads', 'Threads panel'],
  ['tree', 'Files'],
  ['stack', 'Stack'],
  ['overview', 'Overview'],
  ['glossary', 'Glossary'],
  ['timeline', 'Timeline'],
  ['video', 'Video'],
  ['revisions', 'Revisions'],
  ['merge', 'Merge panel'],
  ['commit', 'Commit message'],
  ['queue', 'Merge queue'],
  ['recent', 'Recent'],
  ['settings', 'Settings'],
  ['noMatch', 'Settings'],
  ['welcome', 'Welcome'],
  ['palette', 'Command palette'],
  ['finder', 'Go to file'],
  ['dialog', 'Sign-in'],
];

/** The area `scope` is part of, by its first scope, or none for a scope with no tab. */
function areaOf(scope: string): string | undefined {
  const name = areas.find(([each]) => each === scope)?.[1];
  return name === undefined ? undefined : areas.find(([, each]) => each === name)?.[0];
}

/** The places keys pressed one after another work in, by scope, as a sentence names each. */
const places: ReadonlyMap<string, string> = new Map([
  ['diff', 'the diff'],
  ['file', 'code'],
  ['thread', 'a thread'],
  ['peek', 'the definitions'],
  ['threads', 'the threads panel'],
  ['tree', 'the files'],
  ['overview', 'the overview'],
  ['timeline', 'the timeline'],
  ['glossary', 'the glossary'],
  ['merge', 'the merge panel'],
  ['queue', 'the merge queue'],
]);

/**
 * What says why `strokes`, pressed one after another in `scope`, inside the scopes `within`, did
 * nothing: where they run a command, or that they run none: "`]f` works in the diff", "`]x` isn’t a
 * shortcut". The code a whole file and an overview show has the diff's name with it, and there a
 * thread's own keys, pressed on its line (`onThread`), wait for it to show. A thread's popover, over
 * the diff, goes without saying where the diff does.
 */
export function noSequence(
  registry: Registry,
  strokes: readonly Stroke[],
  scope: string,
  within: readonly string[] = [],
  onThread = false,
): string {
  const keys = `\`${keyLabels(strokes, registry.system).join('')}\``;
  const commands = registry.boundTo(strokes);
  if (commands.length === 0) return `${keys} isn’t a shortcut`;
  // Kept from running here by the code view's mode, or by what the keys act on.
  const here = commands.filter((command) => appliesIn(command, scope, within));
  if (here.some(({ when }) => when?.mode !== undefined))
    return `${keys} works with nothing selected`;
  const scopes = new Set(commands.flatMap((command) => listOf(command.when?.scope)));
  if (scopes.has('diff')) scopes.delete('thread');
  if (scopes.has('file')) scopes.delete('diff');
  if (scope === 'file' && here.length === 0) {
    if (onThread && commands.some(({ acts }) => acts === 'thread')) return 'Show the thread first';
    if (scopes.has('diff')) return `${keys} works in the diff`;
  }
  const named = [...places].flatMap(([each, name]) => (scopes.has(each) ? [name] : []));
  if (here.length > 0 || named.length === 0) return `${keys} doesn’t work here`;
  const last = named.pop()!;
  return `${keys} works in ${named.length > 0 ? `${named.join(', ')} and ` : ''}${last}`;
}

/**
 * What says why `stroke`, a character typed alone that does nothing in `scope`, did nothing, as
 * {@link noSequence} does: in code with fewer keys than the diff's, a file shown whole or an
 * overview's, for one of the diff's. Anywhere else it goes without saying.
 */
export function noKey(
  registry: Registry,
  stroke: Stroke,
  scope: string,
  within: readonly string[] = [],
  onThread = false,
): string | undefined {
  const bound = registry.boundTo([stroke]);
  if (scope !== 'file' || !bound.some(({ when }) => listOf(when?.scope).includes('diff'))) {
    return undefined;
  }
  return noSequence(registry, [stroke], scope, within, onThread);
}

/** What keyboard shortcuts lists. */
export interface HelpOptions {
  /**
   * Vim keys are on: Vim's own keys and those that take one of Vim's are tagged, and those only Vim
   * has, `vimOnly`, are listed.
   */
  readonly vim: boolean;
  /** Whether `command` is one of Vim's own keys that only Vim has, such as `v`. */
  readonly vimOnly?: ((command: Command) => boolean) | undefined;
  /** Commands with no key are listed too, as "Show all commands" asks. */
  readonly all?: boolean | undefined;
  /** How the code view that had focus stands, for "Here": on a selection, only its keys are there. */
  readonly view?: Pick<NonNullable<Focus['view']>, 'mode' | 'plain'> | undefined;
}

/** Whether `command` is on the registry's system. */
export function onSystem(registry: Registry, command: Command): boolean {
  return command.when?.system === undefined || command.when.system === registry.system;
}

/** `command`'s keys now, in this system's form. */
export function liveKeys(registry: Registry, command: Command): (readonly string[])[] {
  return registry.keysOf(command.id).map((strokes) => keyLabels(strokes, registry.system));
}

/**
 * `command`'s first key now as `aria-keyshortcuts` says it, which a control gives a screen reader
 * in place of its key caps. A sequence has none.
 */
export function liveShortcut(registry: Registry, command: Command): string | undefined {
  const [first] = registry.keysOf(command.id);
  return first && ariaShortcut(first);
}

/** The commands keyboard shortcuts lists on the registry's system, with `options`. */
function listedCommands(registry: Registry, options: HelpOptions): Command[] {
  return registry
    .commands()
    .filter(
      (command) =>
        onSystem(registry, command) &&
        (options.vim || !(options.vimOnly?.(command) ?? false)) &&
        (options.all === true || registry.keysOf(command.id).length > 0),
    );
}

/**
 * `commands` as rows in the groups' order, those of one group with one label and description as one
 * row: commands named alike that do different things say what each does apart. A series is one row,
 * by its name.
 */
function grouped(registry: Registry, commands: readonly Command[], vim: boolean): HelpGroup[] {
  return groups.flatMap((group): HelpGroup[] => {
    const rows: HelpRow[] = [];
    for (const command of commands.filter((each) => each.group === group)) {
      const keys = liveKeys(registry, command);
      // Written from the same strokes as the labels, one for one, so a search finds a row only by
      // a key it shows.
      const written = registry
        .keysOf(command.id)
        .map((strokes) => writeStrokes(strokes, registry.system));
      const label = command.series ?? command.label;
      // What it says it does now, which a setting can change, as overviews off does Code beside's.
      const description = registry.described(command.id, NO_TARGET) ?? command.description;
      const at = rows.findIndex((row) => row.label === label && row.description === description);
      const same = rows[at];
      if (same) {
        const known = new Set(same.keys.map((each) => each.join(' ')));
        // A key the row already shows, by its label, isn't shown twice, nor found by another name.
        const added = keys.flatMap((each, index) =>
          known.has(each.join(' ')) ? [] : [{ keys: each, written: written[index] ?? '' }],
        );
        rows[at] = {
          ...same,
          ids: [...same.ids, command.id],
          keys: [...same.keys, ...added.map((each) => each.keys)],
          written: [...same.written, ...added.map((each) => each.written)],
          range: same.range && keys.length === 1,
        };
        continue;
      }
      rows.push({
        id: command.id,
        ids: [command.id],
        label,
        description,
        keys,
        written,
        range: command.series !== undefined && keys.length === 1,
        vim: vim && command.vim === 'own',
        editor: command.editor !== undefined,
        overVim: vim && command.overVim === true,
      });
    }
    return rows.length > 0 ? [{ group, rows }] : [];
  });
}

/** The areas `command`'s keys work in: the scopes it names, or Anywhere. */
function areasOfCommand(command: Command): string[] {
  const scopes = listOf(command.when?.scope);
  const named = (scopes.length > 0 ? scopes : ['window']).flatMap((scope) => areaOf(scope) ?? []);
  return [...new Set(named)];
}

/**
 * Keyboard shortcuts' areas, in their order: each with the commands whose keys work there, by
 * group. A command for anywhere is in Anywhere, and one for some scopes in each of theirs. An area
 * with nothing to list isn't there.
 */
export function helpAreas(registry: Registry, options: HelpOptions): HelpArea[] {
  const commands = listedCommands(registry, options);
  return areas.flatMap(([scope, name]): HelpArea[] => {
    if (areaOf(scope) !== scope) return [];
    const here = commands.filter((command) => areasOfCommand(command).includes(scope));
    const listed = grouped(registry, here, options.vim);
    return listed.length > 0 ? [{ scope, name, groups: listed }] : [];
  });
}

/**
 * Whether `command`'s `when` lets it run from `scope`, inside the scopes `within`, ignoring Vim's
 * mode: one kept out of any of them is out, as its key is.
 */
function appliesIn(command: Command, scope: string, within: readonly string[]): boolean {
  const { when } = command;
  if (when?.scope !== undefined && !listOf(when.scope).includes(scope)) return false;
  return !when?.except?.some((each) => each === scope || within.includes(each));
}

/**
 * Whether a key of `command`'s works in a code view as `view` has it, where that's on a selection: not
 * one for normal mode alone, nor with Vim keys on, one that waits after an operator, as `y y`.
 */
function worksIn(registry: Registry, command: Command, view: HelpOptions['view']): boolean {
  if (view?.mode !== 'visual') return true;
  const modes = listOf(command.when?.mode);
  if (modes.length > 0 && !modes.includes('visual')) return false;
  const keys = registry.keysOf(command.id);
  return view.plain === true || keys.length === 0 || !keys.every(startsOperator);
}

/**
 * The keys that work in what had focus, keyboard shortcuts' first tab, "Here": every command whose
 * keys apply in `scope`, inside the scopes `within`, and can run on `target` now, as its key would,
 * by group. One that the registry never runs, one of Vim's or an editor's own, is there wherever it
 * applies. A series is there whole while any of it can run, as one row stands for it all.
 */
export function helpHere(
  registry: Registry,
  scope: string,
  target: Target,
  options: HelpOptions,
  within: readonly string[] = [],
): HelpGroup[] {
  const applying = listedCommands(registry, options).filter(
    (command) => appliesIn(command, scope, within) && worksIn(registry, command, options.view),
  );
  const runs = (command: Command) =>
    isOwned(command) || registry.enabled(command.id, target, true) === true;
  const series = new Set(applying.filter(runs).map((command) => command.series));
  const commands = applying.filter((command) =>
    command.series === undefined ? runs(command) : series.has(command.series),
  );
  return grouped(registry, commands, options.vim);
}

/**
 * Every command keyboard shortcuts lists, by group, for a search, which looks through every area
 * at once.
 */
export function helpAll(registry: Registry, options: HelpOptions): HelpGroup[] {
  return grouped(registry, listedCommands(registry, options), options.vim);
}

/** The area keyboard shortcuts shows command `id` in: the first it works in. */
export function areaOfCommand(registry: Registry, id: string): string | undefined {
  const command = registry.command(id);
  return command && areasOfCommand(command)[0];
}

/** Lowercase words, for matching what someone types against what's shown. */
function words(text: string): string[] {
  return text.toLowerCase().split(/\s+/).filter(Boolean);
}

/** A label as it reads, with no backticks around what's set as code. */
export function plainLabel(label: string): string {
  return label.replaceAll('`', '');
}

/**
 * The groups with only the rows that match `query`: each word of it is in the row's label, its
 * description, its group's name, an id or one of its keys, as shown (`⇧⇥`) or as the keymap file
 * writes it (`shift+tab`). A group whose name matches keeps every row.
 */
export function filterHelp(all: readonly HelpGroup[], query: string): HelpGroup[] {
  const wanted = words(query);
  if (wanted.length === 0) return [...all];
  const matches = (text: string) => wanted.every((word) => text.includes(word));
  return all.flatMap((each): HelpGroup[] => {
    if (matches(each.group.toLowerCase())) return [each];
    const rows = each.rows.filter((row) => {
      const keys = [...row.keys.map((sequence) => sequence.join(' ')), ...row.written].join(' ');
      const said = `${plainLabel(row.label)} ${row.description ?? ''}`;
      return matches(`${said} ${each.group} ${row.ids.join(' ')} ${keys}`.toLowerCase());
    });
    return rows.length > 0 ? [{ group: each.group, rows }] : [];
  });
}

/** One command in the palette. */
export interface PaletteItem {
  readonly id: string;
  readonly label: string;
  /** Its one line under the label, if it has one. */
  readonly description: string | undefined;
  readonly group: Group;
  /** What it's listed under with nothing typed: where focus was, "Most used", or its group. */
  readonly heading: string;
  /** Its first key now, as labels in this system's form, if it has one. */
  readonly keys: readonly string[] | undefined;
  /** That key as `aria-keyshortcuts` says it, if it's one key or a chord. */
  readonly shortcut: string | undefined;
  /**
   * For a toggle, whether it's checked now: a switch that's on, or the option of a choice that's
   * chosen. The row draws a check, as the app menu does.
   */
  readonly checked: boolean | undefined;
  /**
   * The command's own label, where its handler names it otherwise now: a search still finds it by
   * those words, as "sign in" finds "Add account…". Not shown.
   */
  readonly declared?: string | undefined;
}

/** The palette's own command, which it doesn't list. */
const PALETTE = 'keys.palette';

/** How many of the commands run most the palette lists apart. */
const MOST_USED = 5;

/**
 * The palette's commands, for what had focus before it opened: `scope`, inside the scopes `within`,
 * and `target`. Every command on this system that applies there and can run on the target now, as its
 * key would, but Vim's own keys and an editor's, which nothing here runs, and the palette's own.
 * First come those for `scope` alone, and scopes like it, the ones run most from the palette first,
 * as `uses` counts them by id; then the few others run most; then the rest, in the groups' order. Of
 * commands that would read the same there, as `⏎` and `za` on a file's header, one is listed.
 */
export function paletteItems(
  registry: Registry,
  scope: string,
  target: Target,
  within: readonly string[] = [],
  uses: ReadonlyMap<string, number> = new Map(),
): PaletteItem[] {
  const labelOf = (command: Command): string =>
    withDetail(
      registry.labelled(command.id, target) ?? command.label,
      registry.detail(command.id, target),
    );
  const describe = (command: Command): string | undefined =>
    registry.described(command.id, target) ?? command.description;
  const running = registry
    .commands()
    .filter(
      (command) =>
        !isOwned(command) &&
        command.id !== PALETTE &&
        onSystem(registry, command) &&
        appliesIn(command, scope, within) &&
        registry.enabled(command.id, target, true) === true,
    );
  // The one with a key, or else the first.
  const told = new Map<string, Command>();
  for (const command of running) {
    const reads = JSON.stringify([labelOf(command), describe(command)]);
    const other = told.get(reads);
    const keyed = (each: Command): boolean => registry.keysOf(each.id).length > 0;
    if (!other || (!keyed(other) && keyed(command))) told.set(reads, command);
  }
  const listed = new Set(told.values());
  const commands = running.filter((command) => listed.has(command));
  const usesOf = (command: Command) => uses.get(command.id) ?? 0;
  const byUse = (one: Command, other: Command) => usesOf(other) - usesOf(one);
  const inGroups = groups.flatMap((group) => commands.filter((each) => each.group === group));
  const area = areas.find(([each]) => each === scope)?.[1];
  const own = inGroups
    .filter((command) => area !== undefined && listOf(command.when?.scope).includes(scope))
    .toSorted(byUse);
  const others = inGroups.filter((command) => !own.includes(command));
  const most = others
    .filter((command) => usesOf(command) > 0)
    .toSorted(byUse)
    .slice(0, MOST_USED);
  const itemOf = (command: Command, heading: string): PaletteItem => {
    const named = registry.labelled(command.id, target);
    return {
      id: command.id,
      label: labelOf(command),
      description: describe(command),
      group: command.group,
      heading,
      keys: liveKeys(registry, command)[0],
      shortcut: liveShortcut(registry, command),
      checked: registry.checked(command.id, target),
      declared: named === undefined || named === command.label ? undefined : command.label,
    };
  };
  return [
    ...own.map((command) => itemOf(command, area ?? command.group)),
    ...most.map((command) => itemOf(command, 'Most used')),
    ...others.flatMap((command) => (most.includes(command) ? [] : itemOf(command, command.group))),
  ];
}

/** A command's label with what its handler says of it now, if anything: "Submit review · 3 pending". */
function withDetail(label: string, detail: string | undefined): string {
  return detail === undefined || detail === '' ? label : `${label} · ${detail}`;
}

/** A palette item that matches what's typed, with the letters of its label that matched. */
export interface PaletteMatch {
  readonly item: PaletteItem;
  /** Indexes into the label as it reads, without backticks, of the letters matched, to mark. */
  readonly marks: readonly number[];
}

/**
 * The letters of `query` (spaces aside) in `label` in order, preferring the starts of words and
 * runs of letters, and a score for how well they match: none when they don't all appear. Where the
 * label has what's typed unbroken, as "Add account…" has "account", that run is marked, rather
 * than letters picked one by one, the A of "Add" and the rest of "account", unless those match
 * better, as the starts of words "ar" picks in "Mark all read".
 */
function matchLabel(label: string, query: string): { marks: number[]; score: number } | undefined {
  const text = label.toLowerCase();
  const typed = query.toLowerCase();
  const found = [pickLetters(text, typed.replace(/\s+/g, '')), ...runsOf(text, typed)];
  let best: { marks: number[]; score: number } | undefined;
  for (const marks of found) {
    if (marks === undefined) continue;
    const score = scoreOf(text, marks);
    if (best === undefined || score > best.score) best = { marks, score };
  }
  return best;
}

/**
 * The places of `letters` in `text`, in order, one by one: each at the next start of a word with
 * it, or else where it next appears, keeping a run going rather than jumping to a later word. None
 * when they don't all appear that way.
 */
function pickLetters(text: string, letters: string): number[] | undefined {
  const marks: number[] = [];
  let from = 0;
  for (const letter of letters) {
    // The next start of a word with the letter, or else the next place it appears at all.
    let at = -1;
    for (let index = from; index < text.length; index++) {
      if (text[index] !== letter) continue;
      if (at === -1) at = index;
      if (index === 0 || text[index - 1] === ' ') {
        at = index;
        break;
      }
    }
    // Keep a run going rather than jump to a later word.
    if (text[from] === letter && marks.at(-1) === from - 1) at = from;
    if (at === -1) return undefined;
    marks.push(at);
    from = at + 1;
  }
  return marks;
}

/**
 * Each place `typed` is in `text` unbroken, its spaces as one, as the places of its letters: "lo c"
 * in "install lo command".
 */
function runsOf(text: string, typed: string): number[][] {
  const run = typed.trim().replace(/\s+/g, ' ');
  if (run === '') return [];
  const runs: number[][] = [];
  for (let at = text.indexOf(run); at !== -1; at = text.indexOf(run, at + 1)) {
    const marks: number[] = [];
    for (let offset = 0; offset < run.length; offset++) {
      if (run[offset] !== ' ') marks.push(at + offset);
    }
    runs.push(marks);
  }
  return runs;
}

/**
 * How well letters at `marks` match `text`: more for each that follows the one before and each at
 * the start of a word, and a little less the further each is from the one before.
 */
function scoreOf(text: string, marks: readonly number[]): number {
  let score = 0;
  let from = 0;
  for (const [index, at] of marks.entries()) {
    if (index > 0 && at === (marks[index - 1] ?? -2) + 1) score += 3;
    if (at === 0 || text[at - 1] === ' ') score += 2;
    score -= (at - from) * 0.01;
    from = at + 1;
  }
  return score;
}

/**
 * The palette's items that match `query`, the best first: its letters in order in the label, or
 * else every word of it in the command's description, group, id or own label, where its handler
 * names it otherwise now. With nothing typed, every item, in order.
 */
export function filterPalette(items: readonly PaletteItem[], query: string): PaletteMatch[] {
  if (query.trim() === '') return items.map((item) => ({ item, marks: [] }));
  const wanted = words(query);
  const scored = items.flatMap((item, index) => {
    const label = matchLabel(plainLabel(item.label), query);
    if (label) return [{ item, marks: label.marks, score: label.score, index }];
    const other =
      `${item.description ?? ''} ${item.group} ${item.id} ${item.declared ?? ''}`.toLowerCase();
    return wanted.every((word) => other.includes(word))
      ? [{ item, marks: [], score: -100, index }]
      : [];
  });
  return scored
    .toSorted((a, b) => b.score - a.score || a.index - b.index)
    .map(({ item, marks }) => ({ item, marks }));
}
