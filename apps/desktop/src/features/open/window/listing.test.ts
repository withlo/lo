// What the open box lists, and in what order, for what's typed, what Lo knows, and what main and
// GitHub's search have said; and what becomes of the rows shown as more is learned.

import { describe, expect, it } from 'vitest';

import type { FoundPull, Opener, Preview } from '../contract.ts';
import { groupsOf, grown, LATELY, type Listing, type Row } from './listing.ts';
import { rowKey, type ListedPull } from './pulls.ts';
import { readTyped } from './typed.ts';

const REPO = { owner: 'rozed-dev', repo: 'e2e' };

/** Pull request `number` of rozed-dev/e2e, as a list has it. */
function pull(number: number, title = `Change ${number}`): FoundPull & ListedPull {
  return { ...REPO, number, title, state: 'open', author: 'octocat', login: 'ada' };
}

const preview: Extract<Preview, { kind: 'pull' }> = {
  kind: 'pull',
  ...REPO,
  number: 9,
  as: { kind: 'account', login: 'rozed-bot' },
  title: 'Nine',
  state: 'draft',
};

const missing: Preview = { kind: 'blocked', ...REPO, number: 9, why: { kind: 'missing' } };
const hidden: Preview = { ...missing, why: { kind: 'hidden', signedIn: true } };

/** Accounts a and b both see it, and it opens as `first` unless the other is chosen. */
function ask(first: string | null): Opener {
  return { kind: 'ask', logins: ['a', 'b'], first, remember: 'owner' };
}

/** The box with `text` typed, e2e's #1 on screen, and nothing known but what `more` says. */
function listing(text: string, more: Partial<Listing> = {}): Listing {
  return {
    typed: readTyped(text, REPO, []),
    clipboard: undefined,
    preview: undefined,
    unasked: undefined,
    lately: [],
    layers: [],
    found: [],
    keys: undefined,
    offer: undefined,
    onScreen: rowKey(pull(1)),
    ...more,
  };
}

/** What a row says: its number, account or words, and a mark for one still read, and for its note. */
function short(row: Row): string {
  if (row.kind === 'as') return `as ${row.login}`;
  if (row.kind === 'way') return row.way.kind;
  if (row.kind === 'search') return `search ${row.words}`;
  return [
    String(row.pull.number),
    ...(row.reading ? ['reading'] : []),
    ...(row.blocked ? [row.blocked.why.kind] : []),
    ...(row.note === undefined ? [] : [row.note]),
  ].join(' ');
}

/**
 * Each group of the box's, its label and its rows, for what it's `given`, one after another with the
 * same text.
 */
function groups(...given: Listing[]): [string | undefined, string[]][] {
  const [first = [], ...rest] = given.map(groupsOf);
  return rest.reduce(grown, first).map(({ label, items }) => [label, items.map(short)]);
}

/** Pull requests `numbers`. */
function pulls(...numbers: number[]) {
  return numbers.map((number) => pull(number));
}

describe('the open box with nothing typed', () => {
  it('lists the clipboard’s first, and under the others where main says it after them', () => {
    const copied = { ...REPO, number: 9 };
    const now = listing('', { lately: pulls(3), clipboard: copied, layers: pulls(1, 2) });
    expect(groups(now)).toEqual([
      [undefined, ['9 clipboard']],
      ['Recent', ['3']],
      ['This stack', ['2']],
    ]);
    expect(groups({ ...now, clipboard: undefined }, now)).toEqual([
      ['Recent', ['3']],
      ['This stack', ['2']],
      [undefined, ['9 clipboard']],
    ]);
  });

  it('keeps each row where it is as the stack’s layers, or another pull request, come', () => {
    const alone = listing('', { lately: pulls(3, 2, 4) });
    const layers = pulls(1, 2, 10);
    expect(groups(alone, { ...alone, layers })).toEqual([
      ['Recent', ['3', '2', '4']],
      ['This stack', ['10']],
    ]);
    expect(groups(alone, { ...alone, lately: pulls(5, 3, 2) })).toEqual([
      ['Recent', ['3', '2', '4', '5']],
    ]);
  });

  it('lists each pull request once, but the one on screen, with a stack’s layers after a few', () => {
    const lately = pulls(1, 3, 2, 4, 5, 6, 7, 8, 9);
    const copied = { ...REPO, number: 4 };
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

  it('keeps its row where two accounts see it, as the first of them, with the other’s added under', () => {
    const asked = listing('rozed-dev/e2e#9');
    const both = { ...asked, preview: { ...preview, as: ask('b') } };
    expect(groups(asked, both)).toEqual([
      [undefined, ['9']],
      ['Accounts', ['as a']],
    ]);
    const [group] = grown(groupsOf(asked), groupsOf(both));
    expect(group?.items).toMatchObject([{ kind: 'pull', pull: { login: 'b' } }]);
    // Where Lo can't tell which, its row names neither, and there's one for each.
    const either = { ...asked, preview: { ...preview, as: ask(null) } };
    expect(groups(asked, either)).toEqual([
      [undefined, ['9']],
      ['Accounts', ['as a', 'as b']],
    ]);
  });

  it('keeps the row of a number its repository lacks, or that couldn’t be checked, and says so', () => {
    const asked = listing('9', { lately: pulls(90) });
    expect(groups(asked, { ...asked, preview: missing })).toEqual([
      [undefined, ['9 missing']],
      ['Recent', ['90']],
    ]);
    expect(groups(asked, { ...asked, unasked: 'failed' })).toEqual([
      [undefined, ['9']],
      ['Recent', ['90']],
    ]);
  });

  it('puts what helps with one that can’t be opened in rows of its own, under those there', () => {
    const asked = listing('9', { lately: pulls(90) });
    expect(groups(asked, { ...asked, preview: hidden })).toEqual([
      [undefined, ['9 hidden']],
      ['Recent', ['90']],
      [undefined, ['addAccount', 'link']],
    ]);
    expect(groups(listing('rozed-dev/e2e#9', { preview: hidden }))).toEqual([
      [undefined, ['9 hidden', 'addAccount', 'link']],
    ]);
  });

  it('reads nothing of a number that was pasted, unless Lo knows it', () => {
    const pasted = listing('9', { lately: pulls(90), unasked: 'pasted' });
    expect(groups(pasted)).toEqual([
      [undefined, ['9 unasked']],
      ['Recent', ['90']],
    ]);
    expect(groups({ ...pasted, lately: pulls(9) })).toEqual([[undefined, ['9']]]);
  });

  it('opens a row as the account it named, whoever it opens as by now', () => {
    const asked = listing('rozed-dev/e2e#9', { preview });
    const lately = [{ ...pull(9, 'Nine, again'), login: 'ada' }];
    const [group] = grown(groupsOf(asked), groupsOf({ ...asked, lately }));
    expect(group?.items).toMatchObject([{ pull: { title: 'Nine, again', login: 'rozed-bot' } }]);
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
    // GitHub matches a word's other forms too, which count for the words they were found for alone.
    const keys = new Set([rowKey(pull(7))]);
    expect(groups(listing('retries', { found, keys }))).toEqual([['On GitHub', ['7']]]);
    expect(groups(listing('retry', { found }))).toEqual([['On GitHub', ['5', '6']]]);
  });

  it('puts what GitHub finds under every row there, whatever it’s listed with', () => {
    const lately = [pull(6, 'Retry the client')];
    const before = listing('retry client', { lately });
    const found = [pull(5, 'Handle retries in the client'), pull(8, 'Retry client errors')];
    const keys = new Set([rowKey(pull(5))]);
    const layers = [pull(2, 'Count each client retry')];
    expect(groups(before, { ...before, found, keys }, { ...before, found, keys, layers })).toEqual([
      ['Recent', ['6']],
      ['On GitHub', ['5', '8']],
      ['This stack', ['2']],
    ]);
  });

  it('offers to search GitHub for them last, and lists what that finds under it', () => {
    const pasted = listing('retry', { lately: [pull(3, 'Retry')], offer: 'always' });
    expect(groups(pasted)).toEqual([
      ['Recent', ['3']],
      [undefined, ['search retry']],
    ]);
    expect(groups(pasted, { ...pasted, found: [pull(5, 'Retry on 502')] })).toEqual([
      ['Recent', ['3']],
      [undefined, ['search retry']],
      ['On GitHub', ['5']],
    ]);
    // Once a search has failed, only under rows: with none, what failed has Try again.
    expect(groups(listing('retry', { offer: 'underRows' }))).toEqual([]);
    expect(groups({ ...pasted, offer: 'underRows' })).toEqual(groups(pasted));
  });
});
