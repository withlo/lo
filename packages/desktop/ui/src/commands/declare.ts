// Commands: every action is one, with an id, a label, default keys, where it applies and a handler.
// A feature declares its commands in `keys.ts`, as plain data Node can import, and gives each a
// handler in its window code:
//
//   export default defineCommands('diff', {
//     markViewed: {
//       label: 'Mark viewed', group: 'Review', keys: ['e'], targets: ['line', 'file'],
//       when: { scope: ['diff', 'tree'], mode: 'normal' }, menu: { on: 'file', order: 20 },
//     },
//   });
//
//   export default { commands: handlers(keys, { markViewed: { run, enabled } }) };

import { parseKeys, type System } from './notation.ts';
import type { Mode } from './scopes.ts';
import type { NoTarget, Target, TargetKind, TargetOf } from './targets.ts';

/**
 * The groups every command is in, in their order: one list for the command palette's headings,
 * keyboard shortcuts' headings and the separators of a right-click menu.
 *
 * - `Go`: moving through the pull request, by history, change, file, thread, layer, line, match and
 *   row, and moving focus between its parts.
 * - `Review`: what a review ends in or records.
 * - `Comments`: comments, threads, drafts and the comment box.
 * - `Code`: what a line of code offers: definitions, references, the whole file, copying, and the
 *   language servers behind them.
 * - `View`: what shows and how: views, panels, the diff's layout, what's collapsed, which revisions
 *   and layers, zoom.
 * - `Merge`: the merge panel and the merge queue.
 * - `Tabs`: opening pull requests, and the tab itself.
 * - `App`: Settings, keyboard shortcuts, accounts, updates and what Lo installs.
 *
 * A list that belongs to one tool sits with the tool: the merge panel's rows are in `Merge`, not in
 * `Go`. "Open on GitHub" sits with what it opens.
 */
export const groups = ['Go', 'Review', 'Comments', 'Code', 'View', 'Merge', 'Tabs', 'App'] as const;

export type Group = (typeof groups)[number];

/**
 * Where a command is in the app menu: the menu and the section of it, by the names the app's list
 * of menus gives them (`apps/desktop/src/platform/menu.ts`), and its place in the section.
 */
export interface BarPlace {
  readonly menu: string;
  readonly section: string;
  readonly order: number;
  /**
   * The command whose place it takes while it can run, and which it leaves to it otherwise: "Restart
   * to update" in place of "Check for updates" once an update is ready.
   */
  readonly instead?: string;
}

/** A default key sequence in Lo's notation, for both systems or for one. */
export type KeySpec = string | { readonly keys: string; readonly on: System };

/**
 * Where a command's keys apply, as data the clash check can try every combination of. Every
 * condition given must hold.
 */
export interface When {
  /** The focused scope is one of these. Without it, the command applies anywhere. */
  readonly scope?: string | readonly string[];
  /** The focused scope is none of these, nor in one, as a box is in a dialog. */
  readonly except?: readonly string[];
  /** In a code view, Vim is in one of these modes. Other scopes have no mode. */
  readonly mode?: Mode | readonly Mode[];
  /** The command exists on this system only. */
  readonly system?: System;
  /**
   * Its keys are its only while what they act on is one of these, or a line that gives one: a
   * thread under the cursor's line, or with `card`, one drawn as a card there. There it beats a
   * command on the same keys for the scope, so one key does the same to different things, each named
   * for what it does: `z a` collapses a thread's card on one, and the file elsewhere.
   */
  readonly on?: TargetKind | 'card';
}

/** Where a command is in right-click menus: the kind of target's menu, and its place there. */
export interface MenuPlace {
  readonly on: TargetKind;
  readonly order: number;
  /** What that menu calls it, for a command that does something else to other targets. */
  readonly label?: string;
  /**
   * It starts a section of its own there, after a separator, though its group is the one before
   * it: a command of another sort than those above it, as "Move comment to file" after the rows
   * that change a comment's lines, or what acts on every section of an overview after what acts on
   * the one clicked.
   */
  readonly apart?: true;
}

/** Each right-click menu `command` is in. */
export function menuPlaces(command: Pick<Declaration, 'menu'>): readonly MenuPlace[] {
  const { menu } = command;
  if (menu === undefined) return [];
  return 'on' in menu ? [menu] : menu;
}

export interface Declaration {
  /** What it does, in a few words: "Mark viewed". `lo` between backticks is set as code. */
  readonly label: string;
  /**
   * One line under the label in the command palette and keyboard shortcuts, in the reader's words,
   * for the few commands whose label can't say all they do: "Closes what’s open in the view first."
   */
  readonly description?: string;
  /**
   * The one row keyboard shortcuts lists it in with the rest of its series, named so: "Tab 1–8",
   * its keys a range from the first's to the last's (`⌘1` – `⌘8`). The palette lists each command by
   * its own label.
   */
  readonly series?: string;
  readonly group: Group;
  /** Its default keys. The keymap file adds and removes keys over these. */
  readonly keys: readonly KeySpec[];
  /** What it acts on. Without it, nothing in particular (`none`). */
  readonly targets?: readonly TargetKind[];
  /**
   * What it acts on at a line or a header, where that's not the line or header itself: the `thread`
   * there, as `r` replies to it, or its `file`, whichever line that is, as `e` marks it viewed. A key
   * acts only on what's in sight: with the cursor scrolled away, one on the file takes the file on
   * screen, as the tree marks it, and any other brings what it acts on back first (`Away`). Or
   * `none`, for one that takes a list's row from that row's own menu, and at a key is for the whole
   * window or tab, as `m` is on any row of the timeline.
   */
  readonly acts?: 'thread' | 'file' | 'none';
  readonly when?: When;
  /**
   * `own`: one of Vim's keys, documented and never taken. `motion`: one of Lo's jumps, which a
   * code view's Vim runs with the keys the registry hands it, so counts and visual mode work;
   * elsewhere, and from the palette, its handler runs.
   */
  readonly vim?: 'own' | 'motion';
  /** Its key replaces one of Vim's in a code view, on purpose. */
  readonly overVim?: boolean;
  /**
   * Its keys belong to the editor in the scope it names (`when.scope`, which it must give): the
   * comment box's CodeMirror, which handles them itself, before and apart from the registry. Key
   * help and the docs list them and the clash and Vim checks cover them, but the registry never
   * runs or swallows them, the palette and menus don't offer them, nothing handles them, and the
   * keymap file can't change them.
   *
   * `first` says it has them before the registry does, as a video's player has: a command for
   * anywhere, or one the keymap file binds, never takes them from it, so the two can share a key.
   */
  readonly editor?: true | 'first';
  /**
   * It edits the field that has focus itself, so its keys run there even where they're keys that
   * edit text (`textEditingKeys`: `⌘⌫`, `⌥←`, `⌘A` and the like), which an editable field otherwise
   * keeps for its own text. Only for a command that changes that field's text; any other on such a
   * key goes in a scope that holds no field (`checkEditingKeys`).
   */
  readonly editsField?: true;
  /**
   * It opens a field with focus in it, as a comment box, so the reader may type on at once. Said of
   * one that can be refused: what's typed right after that was meant for the field, and is no command.
   * One that acts on what may be out of sight, which its key then only brings back, gives the rest of
   * "Press `c` again to …", which is its label as a sentence has it: "comment on the file".
   */
  readonly opensField?: true | string;
  /** Running it records the place it leaves in the tab's history first. */
  readonly jump?: boolean;
  /** A held key runs it again with each repeat. Without it, a held key runs it once. */
  readonly repeat?: boolean;
  /**
   * What a count typed before its keys counts, as in Vim's `3j`: `files` for `3e`. Its handler gets
   * the count, `1` for `1e`, or nothing without one. Without it, a count before its keys goes on to
   * Vim in a code view, and is dropped elsewhere.
   */
  readonly count?: string;
  /**
   * It's in the right-click menu of targets of this kind, or of each of these kinds, after the
   * commands with a lower `order`. A menu draws a separator wherever the key table's `group`
   * changes between neighbours, so commands of one group sit together, and before a place that's
   * `apart`.
   */
  readonly menu?: MenuPlace | readonly MenuPlace[];
  /** It's in the app menu, there: on macOS the menu bar, on Linux the menu at the strip's end. */
  readonly bar?: BarPlace;
  /**
   * It's a `switch`, a setting of Lo's or a panel that stays as it's set, checked while on, or one
   * option of a `choice`, checked while it's the one chosen. Its handler says which with `checked`,
   * and the app menu draws the check.
   */
  readonly toggle?: 'switch' | 'choice';
  /**
   * The control that runs it, drawn where its target is, in a few words: "the viewed ball in a
   * file's header". Every action has a key and a visible control, so every command names how the
   * mouse reaches it: its `control`, a right-click `menu`, or the app menu (`bar`). The route check
   * (`checkRoutes`) fails on a command with none.
   */
  readonly control?: string;
  /**
   * What says why it can't run: its `key` alone, where its label, dimmed in a menu or on a control,
   * says it all, as Back's does with nowhere to go. Without it, all of them do.
   */
  readonly why?: 'key';
}

/** A feature's declarations, as `keys.ts` exports them. */
export interface Declarations<D extends Record<string, Declaration> = Record<string, Declaration>> {
  /** The feature's folder name. Its commands' ids are `<feature>.<name>`. */
  readonly feature: string;
  readonly commands: D;
  /** The scopes the feature names on the DOM, besides the engine's and the code views'. */
  readonly scopes: readonly string[];
}

/** What runs a command, given its target. */
export interface Handler<T extends Target = Target> {
  /**
   * `count` is the count typed before its keys, for a command that takes one, if one was. `asKey` is
   * whether its key ran it, or the app menu or the palette as its key would, rather than a control or
   * a right-click menu: for one a run of presses can take too far, as `e` can.
   */
  run(target: T, count?: number, asKey?: boolean): void | Promise<void>;
  /** `true`, or why it can't run on `target` now, as menus grey it out with. */
  enabled?(target: T): true | string;
  /**
   * Whether a right-click menu on `target` lists it: always, without this. For a keyless command
   * that applies to only some targets of its kind, such as a line's overview note on a line with
   * one, which no key could reach elsewhere.
   */
  listed?(target: T): boolean;
  /**
   * What the palette says after its label on `target` now, such as how many there are to act on:
   * "Submit review · 3 pending". Nothing, or without this, the label alone.
   */
  detail?(target: T): string | undefined;
  /**
   * What a right-click menu calls it on `target` now, for a command that does one of two things by
   * how its target stands: "Unresolve" on a resolved thread. Nothing, or without this, the menu's
   * own label for it.
   */
  named?(target: T): string | undefined;
  /**
   * What the palette calls it on `target` now, for a command that does one of two things by how its
   * target stands: "Unresolve thread" on a resolved thread. Nothing, or without this, its label.
   */
  labelled?(target: T): string | undefined;
  /**
   * What the palette and keyboard shortcuts say under its label on `target` now, for a command
   * whose doing changes with a setting, as Code beside's does with overviews off: "The diff to the
   * right of the timeline." Keyboard shortcuts asks with no target. Nothing, or without this, its
   * `description`.
   */
  described?(target: T): string | undefined;
  /**
   * Whether it's checked on `target` now, for a command declared as a `toggle`: the switch is on,
   * or the option is the one chosen. Every toggle has it, and nothing else does.
   */
  checked?(target: T): boolean;
}

/** The target a command's handler gets, from the kinds it declares. */
export type TargetFor<D extends Declaration> = D extends {
  readonly targets: readonly (infer K extends TargetKind)[];
}
  ? TargetOf<K>
  : NoTarget;

/**
 * A handler for each of a feature's commands, but Vim's own keys and those an editor handles
 * itself, which the registry never runs.
 */
export type HandlersFor<D extends Record<string, Declaration>> = {
  [
    K in keyof D as D[K] extends { readonly vim: 'own' } | { readonly editor: true | 'first' }
      ? never
      : K
  ]: Handler<TargetFor<D[K]>>;
};

/**
 * Whether the registry never runs `command`: it's one of Vim's own keys, or one the editor in its
 * scope handles itself. Its keys are listed and checked, but a key press is never Lo's for it.
 */
export function isOwned(command: Pick<Declaration, 'vim' | 'editor'>): boolean {
  return command.vim === 'own' || command.editor !== undefined;
}

/** A command as the registry has it: its declaration, its id, and its handler. */
export interface Command extends Declaration {
  /** `<feature>.<name>`. */
  readonly id: string;
  readonly feature: string;
  readonly name: string;
  /** Absent for Vim's own keys, and for declarations read without their handlers. */
  readonly handler?: Handler;
}

const NAME = /^[a-z][a-zA-Z0-9]*$/;

/** Whether `id` is written as a command's id is: `<feature>.<name>`. */
export function isCommandId(id: string): boolean {
  const [feature, name, ...rest] = id.split('.');
  return (
    feature !== undefined &&
    name !== undefined &&
    rest.length === 0 &&
    NAME.test(feature) &&
    NAME.test(name)
  );
}

/**
 * Declares a feature's commands. `feature` is its folder's name. Each default key is read here, so
 * a key Lo's notation can't read fails when the declaration loads.
 */
export function defineCommands<const D extends Record<string, Declaration>>(
  feature: string,
  commands: D,
  options: { readonly scopes?: readonly string[] } = {},
): Declarations<D> {
  if (!NAME.test(feature)) throw new Error(`"${feature}" isn’t a feature name, such as diff.`);
  for (const [name, declaration] of Object.entries(commands)) {
    if (!NAME.test(name)) throw new Error(`"${feature}.${name}" isn’t a command id.`);
    for (const spec of declaration.keys) parseKeys(typeof spec === 'string' ? spec : spec.keys);
    if (declaration.editor !== undefined) {
      const id = `${feature}.${name}`;
      if (listOf(declaration.when?.scope).length === 0) {
        throw new Error(
          `${id} says its editor handles its keys, but names no scope for the editor.`,
        );
      }
      const extra = (
        [
          'vim',
          'targets',
          'menu',
          'bar',
          'toggle',
          'count',
          'jump',
          'repeat',
          'overVim',
          'editsField',
          'opensField',
        ] as const
      )
        .filter((field) => declaration[field] !== undefined)
        .join(', ');
      if (extra !== '') {
        throw new Error(`${id} is handled by its editor, so it has no ${extra}: nothing runs it.`);
      }
    }
  }
  return { feature, commands, scopes: options.scopes ?? [] };
}

/** A feature's commands with no handlers: what Node reads for the checks and the docs. */
export function commandsOf(declarations: Declarations): readonly Command[] {
  return Object.entries(declarations.commands).map(([name, declaration]) => ({
    ...declaration,
    id: `${declarations.feature}.${name}`,
    feature: declarations.feature,
    name,
  }));
}

/**
 * A feature's commands with their handlers, one for each, typed from the declarations: each
 * handler gets a target of a kind its command declares. A handler for a command the feature
 * doesn't declare, or for one of Vim's own keys, fails as it loads.
 */
export function handlers<const D extends Record<string, Declaration>>(
  declarations: Declarations<D>,
  given: HandlersFor<D>,
): readonly Command[] {
  const byName: Readonly<Record<string, Handler | undefined>> = given;
  const { feature, commands } = declarations;
  for (const name of Object.keys(byName)) {
    const declaration = Object.hasOwn(commands, name) ? commands[name] : undefined;
    if (declaration === undefined) {
      throw new Error(
        `${feature}.${name} has a handler, but ${feature}’s keys.ts doesn’t declare it.`,
      );
    }
    if (declaration.vim === 'own') {
      throw new Error(
        `${feature}.${name} is one of Vim’s own keys, which nothing runs, so it has no handler.`,
      );
    }
    if (declaration.editor !== undefined) {
      throw new Error(
        `${feature}.${name} is handled by its scope’s editor, which nothing here runs, so it has no handler.`,
      );
    }
  }
  return commandsOf(declarations).map((command) => {
    const handler = Object.hasOwn(byName, command.name) ? byName[command.name] : undefined;
    return handler === undefined ? command : { ...command, handler };
  });
}

/** The scopes `when` names, as a list. */
export function listOf<T extends string>(value: T | readonly T[] | undefined): readonly T[] {
  if (value === undefined) return [];
  return typeof value === 'string' ? [value] : value;
}
