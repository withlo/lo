// What each of Lo's keys in code does with the cursor scrolled out of sight: none acts on a line or
// a thread that can't be seen. One on a file takes the file on screen, and one on a line or a thread
// brings that back. A command added for a line, a header or a thread goes in one of these lists. And
// each key on a row of the timeline brings that back.

import {
  commandsOf,
  listOf,
  Registry,
  type Command,
  type Declarations,
  type LineTarget,
  type RowTarget,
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
  const cursor: LineTarget = line(4);
  if (command.targets?.includes('draft')) cursor.draft = true;
  else cursor.thread = 't';
  cursor.away = {
    file: line(90),
    line: () => (did = 'brings the line'),
    thread: () => (did = 'brings the thread'),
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
      'diff.openFile',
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
      'diff.openAll',
      'diff.openOnGithub',
      'diff.openRun',
      'diff.otherEnd',
      'diff.overviewNote',
      'diff.showInOverview',
    ],
  });
});

/** What `command`'s key does on a row out of sight, then on it in sight. */
function onRow(command: Command): string[] {
  const did: string[] = [];
  const handler = { run: () => void did.push('acts') };
  const registry = new Registry({ system: 'mac', commands: [{ ...command, handler }] });
  const row: RowTarget = { kind: 'row', row: 'r' };
  const away = { line: () => void did.push('brings the row') };
  registry.run(command.id, { ...row, away }, undefined, true);
  registry.run(command.id, row, undefined, true);
  return did;
}

test('each key on a row of the timeline acts on one in sight, or brings it there', () => {
  const onRows = declared.filter(({ targets = [] }) => targets.includes('row'));
  const inList = onRows.filter(({ when }) => listOf(when?.scope).includes('timeline'));
  expect(inList).not.toHaveLength(0);
  for (const command of inList) {
    expect([command.id, ...onRow(command)]).toEqual([command.id, 'brings the row', 'acts']);
  }
  // One that holds there and isn't about the row, as `m`, has nothing to bring back.
  const anywhere = onRows.filter(({ when }) => listOf(when?.scope).length === 0);
  expect(anywhere).not.toHaveLength(0);
  for (const command of anywhere) {
    expect([command.id, ...onRow(command)]).toEqual([command.id, 'acts', 'acts']);
  }
});
