// What each of Lo's keys in code does with the cursor scrolled out of sight: none acts on a line or
// a thread that can't be seen. One on a file takes the file on screen, and one on a line or a thread
// brings that back. A command added for a line, a header or a thread goes in one of these lists. And
// each key on a row of a list brings that back.

import {
  commandsOf,
  listOf,
  Registry,
  type BringBack,
  type Command,
  type Declarations,
  type HeaderTarget,
  type LineTarget,
  type Target,
} from '@lo/ui/commands';
import { expect, test } from 'vitest';

import { checkDeclarations } from './declarations.ts';

const declared = checkDeclarations(
  import.meta.glob<Declarations>('../../features/*/keys.ts', { eager: true, import: 'default' }),
).flatMap(commandsOf);

const line = (at: number): LineTarget => ({
  kind: 'line',
  at: { file: `file ${at}`, side: 'new', line: at },
});

/** What `command`'s key does with the cursor, its line and its thread out of sight. */
function outOfSight(command: Command): string {
  let did = 'nothing';
  const handler = {
    run(target: Target) {
      const at = target.kind === 'line' && 'line' in target.at ? target.at.file : undefined;
      did = at ?? (target.kind === 'file' ? target.file : target.kind);
    },
  };
  const registry = new Registry({ system: 'mac', commands: [{ ...command, handler }] });
  const brings = (what: string): boolean => {
    did = `brings ${what}`;
    return true;
  };
  const { targets } = command;
  const onHeader = targets?.includes('header') === true && !targets.includes('line');
  const cursor: LineTarget | HeaderTarget = onHeader
    ? { kind: 'header', file: 'file 4', side: 'new' }
    : line(4);
  if (cursor.kind === 'line' && targets?.includes('draft')) cursor.draft = true;
  else cursor.thread = 't';
  cursor.away = {
    file: line(90),
    line: () => brings('the line'),
    thread: () => brings('the thread'),
  };
  registry.run(command.id, cursor, undefined, true);
  return did;
}

test('each key in code acts on what’s in sight, or brings it there', () => {
  const inCode = declared.filter(({ targets = [], when, vim }) => {
    const scopes = listOf(when?.scope);
    const code = scopes.length === 0 || scopes.includes('diff') || scopes.includes('file');
    const places = ['line', 'header', 'thread', 'draft', 'note'] as const;
    return code && vim !== 'motion' && targets.some((each) => places.some((one) => one === each));
  });
  const by = new Map<string, string[]>();
  for (const command of inCode) {
    const did = outOfSight(command);
    by.set(did, [...(by.get(did) ?? []), command.id].toSorted());
  }
  expect(Object.fromEntries(by)).toEqual({
    'file 90': [
      'code.outline',
      'diff.copyPath',
      'diff.loadWhole',
      'diff.markViewed',
      'diff.nextUnviewed',
      'diff.openFile',
      'diff.previousUnviewed',
      'diff.toggleFile',
      'diff.wholeFile',
    ],
    'brings the thread': [
      'comments.edit',
      'comments.openThread',
      'comments.remove',
      'comments.reply',
      'comments.resolve',
      'diff.toggleThread',
    ],
    'brings the line': [
      'code.definition',
      'code.references',
      'code.type',
      'comments.comment',
      'comments.commentNow',
      'comments.commentOnBlock',
      'comments.onFileInstead',
      'comments.openDraft',
      'comments.suggest',
      'diff.closeRun',
      'diff.copyLines',
      'diff.copyLink',
      'diff.enterFile',
      'diff.openAll',
      'diff.openOnGithub',
      'diff.openRun',
      'diff.otherEnd',
      'diff.overviewNote',
      'diff.showInOverview',
    ],
  });
});

/** What a key on a row of each list acts on, by the list's scope, in sight and out of it. */
const LISTS: Readonly<Record<string, (back?: BringBack) => Target>> = {
  timeline: (back) => ({ kind: 'row', row: 'r', ...(back && { away: { line: back } }) }),
  queue: (back) => ({ kind: 'row', row: 'r', ...(back && { away: { line: back } }) }),
  recent: (back) => ({ kind: 'row', row: 'r', ...(back && { away: { line: back } }) }),
  tree: (back) => ({ kind: 'file', file: 'f', ...(back && { away: { line: back } }) }),
  stack: (back) => ({ kind: 'layer', layer: 1, ...(back && { away: { line: back } }) }),
  threads: (back) => ({ kind: 'thread', thread: 't', ...(back && { away: { thread: back } }) }),
  glossary: (back) => ({
    kind: 'term',
    term: 't',
    row: true,
    onTerm: true,
    ...(back && { away: { line: back } }),
  }),
};

/** What `command`'s key does on a row that `on` gives, out of sight, then in it. */
function onRow(command: Command, on: (back?: BringBack) => Target): string {
  const did: string[] = [];
  const handler = { run: () => void did.push('acts') };
  const registry = new Registry({ system: 'mac', commands: [{ ...command, handler }] });
  const back = () => did.push('brings the row') > 0;
  registry.run(command.id, on(back), undefined, true);
  registry.run(command.id, on(), undefined, true);
  return did.join(', then ');
}

test('each key on a row of a list acts on one in sight, or brings it there', () => {
  const atOnce = Object.entries(LISTS).map(([scope, on]) => {
    const { kind } = on();
    const held = declared.filter(({ targets = [], when }) => {
      const scopes = listOf(when?.scope);
      return targets.includes(kind) && (scopes.length === 0 || scopes.includes(scope));
    });
    const by = Map.groupBy(held, (command) => onRow(command, on));
    expect([scope, by.get('brings the row, then acts')?.length ?? 0]).not.toEqual([scope, 0]);
    return [scope, (by.get('acts, then acts') ?? []).map(({ id }) => id).toSorted()];
  });
  // What isn't about the row, as `m`, has nothing to bring back.
  const ofPull = ['merge.askAgain', 'merge.panel', 'merge.ship', 'tab.chooseAccount'];
  expect(Object.fromEntries(atOnce)).toEqual({
    timeline: ofPull,
    queue: ofPull,
    recent: ofPull,
    tree: [],
    stack: ['stacks.convert'],
    threads: [],
    glossary: [],
  });
});
