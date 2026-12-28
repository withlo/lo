// What the open box lists, and in what order, for what's typed, what Lo knows, and what main and
// GitHub's search have said.

import { describe, expect, it } from 'vitest';

import type { FoundPull, Opener, Preview } from '../contract.ts';
import { groupsOf, LATELY, type Listing, type Row } from './listing.ts';
import { rowKey, type ListedPull } from './pulls.ts';
import { readTyped } from './typed.ts';

const REPO = { owner: 'rozed-dev', repo: 'e2e' };

/** Pull request `number` of rozed-dev/e2e, as a list has it. */
function pull(number: number, title = `Change ${number}`): FoundPull & ListedPull {
  return { ...REPO, number, title, state: 'open', author: 'octocat' };
}

const preview: Extract<Preview, { kind: 'pull' }> = {
  kind: 'pull',
  ...REPO,
  number: 9,
  as: { kind: 'account', login: 'rozed-bot' },
  title: 'Nine',
  state: 'draft',
};

/** The box with `text` typed, e2e's #1 on screen, and nothing known but what `more` says. */
function listing(text: string, more: Partial<Listing> = {}): Listing {
  return {
    typed: readTyped(text, REPO, []),
    clipboard: undefined,
    preview: undefined,
    lately: [],
    layers: [],
    found: [],
    searched: undefined,
    onScreen: rowKey(pull(1)),
    ...more,
  };
}

/** What a row says: its number, or its account, and a mark for one still read and for its note. */
function short(row: Row): string {
  if (row.kind === 'as') return `as ${row.login}`;
  return [
    String(row.pull.number),
    ...(row.reading ? ['reading'] : []),
    ...(row.note === undefined ? [] : [row.note]),
  ].join(' ');
}

/** Each group of the box's: its label, and its rows. */
function groups(given: Listing): [string | undefined, string[]][] {
  return groupsOf(given).map(({ label, items }) => [label, items.map(short)]);
}

/** Pull requests `numbers`. */
function pulls(...numbers: number[]) {
  return numbers.map((number) => pull(number));
}

describe('the open box with nothing typed', () => {
  it('lists nothing until what was opened lately is known, and then all at once', () => {
    const copied = { typed: readTyped('e2e#9', REPO, []), preview: undefined };
    const layers = pulls(1, 2);
    expect(groups(listing('', { lately: undefined, clipboard: copied, layers }))).toEqual([]);
    expect(groups(listing('', { lately: pulls(3), clipboard: copied, layers }))).toEqual([
      [undefined, ['9 reading clipboard']],
      ['Recent', ['3']],
      ['This stack', ['2']],
    ]);
  });

  it('lists each pull request once, but the one on screen, with a stack’s layers after a few', () => {
    const lately = pulls(1, 3, 2, 4, 5, 6, 7, 8, 9);
    const copied = { typed: readTyped('e2e#4', REPO, []), preview: undefined };
    const shown = groups(listing('', { lately, layers: pulls(1, 2, 10), clipboard: copied }));
    expect(shown).toEqual([
      [undefined, ['4 clipboard']],
      ['Recent', ['3', '5', '6', '7', '8', '9']],
      ['This stack', ['2', '10']],
    ]);
    expect(LATELY).toBe(6);
    const more = groups(listing('', { lately: [...lately, ...pulls(11, 12)] }));
    expect(more).toEqual([
      ['Recent', ['3', '2', '4', '5', '6', '7']],
      ['Earlier', ['8', '9', '11', '12']],
    ]);
  });
});

describe('the open box with a pull request named', () => {
  it('shows it at once: as Lo knows it, or by its name until main has said', () => {
    expect(groups(listing('rozed-dev/e2e#3', { lately: pulls(3) }))).toEqual([[undefined, ['3']]]);
    expect(groups(listing('rozed-dev/e2e#9'))).toEqual([[undefined, ['9 reading']]]);
    const [group] = groupsOf(listing('rozed-dev/e2e#9', { preview }));
    expect(group?.items).toMatchObject([
      { id: 'rozed-dev/e2e#9', reading: false, pull: { title: 'Nine', login: 'rozed-bot' } },
    ]);
    const readOnly = { ...preview, as: { kind: 'anonymous' } } as const;
    expect(groups(listing('rozed-dev/e2e#9', { preview: readOnly }))).toEqual([
      [undefined, ['9 readOnly']],
    ]);
  });

  it('for a number alone, lists those that match it too, which it may be the start of', () => {
    const lately = [pull(90), pull(3, 'Wait 9 seconds'), pull(4)];
    expect(groups(listing('9', { lately, layers: pulls(9, 19) }))).toEqual([
      [undefined, ['9']],
      ['Recent', ['90', '3']],
      ['This stack', ['19']],
    ]);
  });

  it('asks which account opens it, and leaves out one that can’t be opened', () => {
    const ask: Opener = { kind: 'ask', logins: ['a', 'b'], remember: 'owner' };
    expect(groups(listing('e2e#9', { preview: { ...preview, as: ask } }))).toEqual([
      [undefined, ['as a', 'as b']],
    ]);
    const blocked: Preview = { kind: 'blocked', ...REPO, number: 9, why: { kind: 'missing' } };
    expect(groups(listing('e2e#9', { preview: blocked, lately: pulls(90) }))).toEqual([]);
    // Its number may still be another's, or a word.
    expect(groups(listing('9', { preview: blocked, lately: pulls(90) }))).toEqual([
      ['Recent', ['90']],
    ]);
  });

  it('lists nothing for a link that isn’t known to be a pull request’s', () => {
    expect(groups(listing('https://github.com/rozed-dev/e2e/issues/12'))).toEqual([]);
  });
});

describe('the open box with words typed', () => {
  it('lists those Lo knows that have them, then what GitHub found, each once', () => {
    const lately = [pull(3, 'Retry with backoff'), pull(4, 'Lexer')];
    const found = [pull(3, 'Retry with backoff'), pull(5, 'Back off on retry'), pull(6, 'Parser')];
    const words = listing('retry', { lately, layers: [pull(2, 'Count each retry')], found });
    expect(groups(words)).toEqual([
      ['Recent', ['3']],
      ['This stack', ['2']],
      ['On GitHub', ['5']],
    ]);
  });

  it('keeps what GitHub found for the words before while it searches, where it has them all', () => {
    const found = [pull(5, 'Back off on retry'), pull(6, 'Retrying'), pull(7, 'Try again')];
    const keys = new Set([rowKey(pull(7))]);
    // GitHub matches a word's other forms too, which count for the words they were found for alone.
    expect(groups(listing('retries', { found, searched: { words: 'retries', keys } }))).toEqual([
      ['On GitHub', ['7']],
    ]);
    expect(groups(listing('retry', { found, searched: { words: 'retries', keys } }))).toEqual([
      ['On GitHub', ['5', '6']],
    ]);
  });
});
