// @vitest-environment jsdom
// Define…: what's selected in an overview, in one paragraph of its prose or not; whether a term can
// be made of it, or why not; and what opens on it, named in lower case where the overview has it so.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Connection } from '../../tab/contract.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import { defineReady, defineSelected, holdsWords, selectedIn, selectionTarget } from './define.ts';
import { editStore, forgetDrafts } from './edit.ts';
import type * as Standing from './standing.ts';
import { storeStates, terms } from './terms.ts';

const TAB: PullTab = { id: 't1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 80 };
const REPO = { owner: 'rozed-dev', name: 'e2e' };

/** A tab GitHub gives no answer, as Lo can't reach it. */
const OFFLINE: Connection = {
  kind: 'offline',
  retryAt: null,
  cause: { kind: 'offline' },
  error: 'getaddrinfo ENOTFOUND',
};

vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => TAB,
  pullOf: () => ({
    acting: { kind: 'account', login: 'ravi-k' },
    header: { state: 'open' },
    connection: said.offline ? OFFLINE : { kind: 'live' },
  }),
}));
/** The overview's words, as its tree has them, and whether the tab is offline. */
const said = vi.hoisted(() => ({ text: '', offline: false }));
vi.mock('./standing.ts', async (original) => ({
  ...(await original<typeof Standing>()),
  standingNow: () => ({
    kind: 'shown',
    parsed: {
      tree: { blocks: [{ kind: 'paragraph', children: [{ kind: 'text', value: said.text }] }] },
      glossary: [],
    },
    header: { pr: 80 },
  }),
}));

let article: HTMLElement;

beforeEach(() => {
  document.body.innerHTML = `
    <div class="before"><p>The header.</p></div>
    <div class="lo-ov__article">
      <h2><button>Token <em>buckets</em></button></h2>
      <p id="one">A  <em>Token</em>
        bucket<sup>1</sup> holds <code>tokens</code>, <a>leased</a>.</p>
      <p id="two">Another.</p>
      <ul><li id="item">A tight item</li><li><p id="loose">A loose one.</p></li></ul>
      <pre id="code">const bucket = 1;</pre>
      <div class="lo-codeblock"><div id="block">take(bucket)</div></div>
      <p id="broken">A token<br>bucket, <em>by<br></em>tenant.</p>
    </div>`;
  article = document.querySelector<HTMLElement>('.lo-ov__article')!;
  said.text = '';
  said.offline = false;
  terms.set(TAB.id, { kind: 'none', repository: REPO, problem: null });
  storeStates.set(TAB.id, undefined);
  forgetDrafts();
});

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  forgetDrafts();
});

/** Selects from `from` to `to`, each a node and an offset in it. */
function select(from: [Node, number], to: [Node, number]): void {
  const range = document.createRange();
  range.setStart(...from);
  range.setEnd(...to);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

const by = (id: string) => document.getElementById(id)!;
/** The first text in `id`, or its `nth` child's. */
const text = (id: string, nth = 0): Node => {
  const child = by(id).childNodes[nth]!;
  return child.firstChild ?? child;
};

describe('what’s selected in an overview', () => {
  it('is its words, run together, without a footnote’s number', () => {
    select([text('one', 1), 0], [text('one', 4), 6]);
    expect(selectedIn(article)).toEqual({ kind: 'text', text: 'Token bucket holds' });
    select([text('one', 5), 0], [text('one', 5), 6]);
    expect(selectedIn(article)).toEqual({ kind: 'text', text: 'tokens' });
    select([text('item'), 2], [text('item'), 7]);
    expect(selectedIn(article)).toEqual({ kind: 'text', text: 'tight' });
    // Across a line's end, and not one past what's selected.
    select([text('broken'), 2], [text('broken', 2), 6]);
    expect(selectedIn(article)).toEqual({ kind: 'text', text: 'token bucket' });
    select([text('broken', 3), 0], [text('broken', 4), 6]);
    expect(selectedIn(article)).toEqual({ kind: 'text', text: 'by tenant' });
    // A heading's, in its button.
    const heading = article.querySelector('h2 button')!;
    select([heading.firstChild!, 0], [heading.querySelector('em')!.firstChild!, 6]);
    expect(selectedIn(article)).toEqual({ kind: 'text', text: 'Token bucket' });
  });

  it('is a whole paragraph’s where it ends at the start of the next, as three clicks end it', () => {
    select([text('two'), 0], [by('item'), 0]);
    expect(selectedIn(article)).toEqual({ kind: 'text', text: 'Another.' });
    select([by('two'), 0], [by('two'), 1]);
    expect(selectedIn(article)).toEqual({ kind: 'text', text: 'Another.' });
  });

  it('is apart in more than one paragraph, or beside code, and code in a block of it', () => {
    select([text('one'), 0], [text('two'), 3]);
    expect(selectedIn(article)).toEqual({ kind: 'apart' });
    select([text('item'), 0], [text('loose'), 3]);
    expect(selectedIn(article)).toEqual({ kind: 'apart' });
    select([text('loose'), 0], [text('code'), 3]);
    expect(selectedIn(article)).toEqual({ kind: 'apart' });
    select([text('code'), 0], [text('code'), 5]);
    expect(selectedIn(article)).toEqual({ kind: 'code' });
    select([text('code'), 6], [text('block'), 4]);
    expect(selectedIn(article)).toEqual({ kind: 'code' });
    // From over the overview into it.
    select([document.querySelector('.before p')!.firstChild!, 0], [text('two'), 3]);
    expect(selectedIn(article)).toEqual({ kind: 'apart' });
  });

  it('is nothing where nothing is, or only outside it, or only space', () => {
    expect(selectedIn(article)).toBeUndefined();
    select([text('two'), 3], [text('two'), 3]);
    expect(selectedIn(article)).toBeUndefined();
    select([text('one'), 1], [text('one'), 2]);
    expect(selectedIn(article)).toBeUndefined();
    const header = document.querySelector('.before p')!.firstChild!;
    select([header, 0], [header, 3]);
    expect(selectedIn(article)).toBeUndefined();
  });
});

/** `value`, selected in prose. */
function words(value: string) {
  return selectionTarget({ kind: 'text', text: value }, undefined);
}

/** What Define… names the term it opens on, with `value` selected. */
function named(value: string): string | undefined {
  defineSelected(words(value));
  return editStore.getState().open?.term;
}

describe('Define…', () => {
  it('says why it can’t: nothing selected, across paragraphs, code, or as adding a term refuses', () => {
    expect(defineReady(undefined)).toBe('Select the text to define');
    expect(defineReady(selectionTarget({ kind: 'apart' }, undefined))).toBe(
      'Select within one paragraph',
    );
    expect(defineReady(selectionTarget({ kind: 'code' }, undefined))).toBe('Not for code');
    expect(defineReady(words('token bucket'))).toBe(true);
    // As the tab's chip says, though its definitions were last read before that.
    said.offline = true;
    expect(defineReady(words('token bucket'))).toBe('Offline');
    defineSelected(words('token bucket'));
    expect(editStore.getState().open).toBeUndefined();
    terms.set(TAB.id, { kind: 'reading' });
    expect(defineReady(words('token bucket'))).toBe('Reading glossary…');
  });

  it('opens on the words, in lower case only where the overview has them so', () => {
    said.text = 'A token bucket, by Electron. Tokens in React.createContext and C#.';
    expect(named('Token bucket')).toBe('token bucket');
    expect(named('Electron')).toBe('Electron');
    // Not a part of a word.
    expect(named('Tok')).toBe('Tok');
    expect(named('React.createContext')).toBe('React.createContext');
    expect(editStore.getState().open).toMatchObject({
      held: 'none',
      start: 'definition',
      pull: 80,
    });
  });

  it('finds whole words, whatever characters they hold', () => {
    expect(holdsWords('a c# file', 'c#')).toBe(true);
    expect(holdsWords('a.b', 'a+b')).toBe(false);
    expect(holdsWords('rebucket', 'bucket')).toBe(false);
    expect(holdsWords('“bucket”', 'bucket')).toBe(true);
  });

  it('keeps what a key acts on under the words', () => {
    const block = { kind: 'block', block: 'b1' } as const;
    expect(selectionTarget({ kind: 'apart' }, block)).toEqual({
      kind: 'selection',
      selected: { kind: 'apart' },
      on: block,
    });
    expect(selectionTarget({ kind: 'apart' }, { kind: 'none' })).toEqual({
      kind: 'selection',
      selected: { kind: 'apart' },
    });
  });
});
