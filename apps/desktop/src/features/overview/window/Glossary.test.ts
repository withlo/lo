// What an overview's document shows for each term with the repo's definitions: the definition, its
// tags, the repo's where it suggests another, and who it's by, or a wait while they're read.

import { definitionBlocks } from '@lo/artifact';
import { describe, expect, it } from 'vitest';

import type { StoredTerm, WaitingTerm } from '../jobs.ts';
import type { ShownTerm } from './definitions.ts';
import { shownOf } from './Glossary.tsx';
import { didntJoin, joinsGlossary, mayHaveJoined } from './says.ts';

const REPO = { owner: 'rozed-dev', name: 'e2e' };
const DAY = 24 * 60 * 60_000;
const AT = '2026-11-20T10:00:00Z';

/** A term the repo's definitions hold, with `more`. */
function stored(more: Partial<StoredTerm> = {}): StoredTerm {
  return {
    key: 'bucket',
    term: 'Bucket',
    definition: 'The tokens a tenant has.',
    blocks: definitionBlocks('The tokens a tenant has.') ?? [],
    aliases: [],
    written: 'agent',
    by: { login: 'ravi-k' },
    from: 264,
    at: AT,
    suggestions: [],
    changes: [],
    ...more,
  };
}

/** What the overview shows for Bucket, the repo's definition, with `more`. */
function term(more: Partial<ShownTerm> = {}): ShownTerm {
  const held = stored();
  return {
    key: 'bucket',
    name: 'Bucket',
    kind: 'glossary',
    blocks: held.blocks,
    stored: held,
    waiting: undefined,
    byline: { written: held.written, by: held.by, from: held.from, at: held.at },
    own: undefined,
    ignored: false,
    ...more,
  };
}

describe('what a term shows', () => {
  it('has the repo’s definition, its tags, and who it’s by, as of now', () => {
    const shown = shownOf(term(), false, Date.parse(AT) + 3 * DAY, REPO);
    expect(shown).toMatchObject({
      source: 'store',
      name: 'Bucket',
      marks: { mark: undefined, suggestions: 0 },
      byline: {
        by: { login: 'ravi-k', image: 'lo-image://avatar/ravi-k?s=40' },
        written: 'agent',
        pull: { number: 264 },
        when: '3 d ago',
      },
    });
    expect(shown.byline).toHaveProperty('pull.onOpen', expect.any(Function));
  });

  it('tags a term’s suggestions, and one it suggests another definition of, with the repo’s', () => {
    const suggestion = {
      definition: 'A pool.',
      blocks: definitionBlocks('A pool.') ?? [],
      written: 'agent' as const,
      by: { login: 'elle-kzn' },
      from: 270,
      at: AT,
    };
    const held = stored({ suggestions: [suggestion, { ...suggestion, from: 271 }] });
    const blocks = definitionBlocks('The tokens a tenant holds.') ?? [];
    const shown = shownOf(term({ kind: 'suggestion', stored: held, blocks }), false, 0, REPO);
    expect(shown.source).toBe('overview');
    expect(shown.marks).toEqual({ mark: 'suggestion', suggestions: 2 });
    expect(shown.blocks).toBe(blocks);
    expect(shown.stored).toBe(held.blocks);
    expect(shownOf(term({ stored: held }), false, 0, REPO)).toMatchObject({
      marks: { mark: undefined, suggestions: 2 },
      stored: undefined,
    });
  });

  it('tags a term that waits, which has who and when, and when it joins the glossary over them', () => {
    const blocks = definitionBlocks('A pool of tokens.') ?? [];
    const waiting: WaitingTerm = {
      key: 'bucket',
      term: 'bucket',
      definition: 'A pool of tokens.',
      blocks,
      aliases: ['token pool'],
      written: 'human',
      by: { login: 'elle-kzn' },
      at: AT,
    };
    const held = term({ kind: 'waiting', blocks, stored: undefined, waiting, byline: undefined });
    const shown = shownOf(held, false, Date.parse(AT) + DAY, REPO, undefined, 264);
    expect(shown).toMatchObject({
      source: 'waiting',
      marks: { mark: 'waiting', suggestions: 0 },
      stored: undefined,
      byline: { by: { login: 'elle-kzn' }, when: '1 d ago' },
      details: {
        note: joinsGlossary(264),
        adds: false,
        aliases: ['token pool'],
        suggestions: [],
      },
    });
    expect(shown.byline).not.toHaveProperty('written');
    // It has no history: the glossary doesn't hold it.
    expect(shown.details?.earlier).toBeUndefined();
    // Merged, until it's known whether it joined.
    const merged = { ...held, kind: 'unsettled' as const };
    expect(shownOf(merged, false, Date.parse(AT) + DAY, REPO, undefined, 264)).toMatchObject({
      source: 'waiting',
      marks: { mark: 'unsettled', suggestions: 0 },
      byline: { by: { login: 'elle-kzn' }, when: '1 d ago' },
      details: { note: mayHaveJoined(264), adds: false, aliases: ['token pool'] },
    });
  });

  it('tags one that didn’t join, says so over who added it, and offers to add what the glossary doesn’t have', () => {
    const blocks = definitionBlocks('A pool of tokens.') ?? [];
    const waiting: WaitingTerm = {
      key: 'bucket',
      term: 'bucket',
      definition: 'A pool of tokens.',
      blocks,
      aliases: ['token pool'],
      written: 'human',
      by: { login: 'elle-kzn' },
      at: AT,
    };
    const held = term({ kind: 'late', blocks, stored: undefined, waiting, byline: undefined });
    const now = Date.parse(AT) + DAY;
    expect(shownOf(held, false, now, REPO, undefined, 264)).toMatchObject({
      source: 'waiting',
      marks: { mark: 'late', suggestions: 0 },
      stored: undefined,
      byline: { by: { login: 'elle-kzn' }, when: '1 d ago' },
      details: { note: didntJoin(264), adds: true, aliases: ['token pool'] },
    });
    // The glossary has another definition of it by now: that's under it, and there's nothing to add.
    const other = stored();
    const over = term({ kind: 'late', blocks, stored: other, waiting });
    expect(shownOf(over, false, now, REPO, undefined, 264)).toMatchObject({
      marks: { mark: 'late', suggestions: 0 },
      blocks,
      stored: other.blocks,
      byline: { by: { login: 'elle-kzn' }, when: '1 d ago' },
      details: { note: didntJoin(264), adds: false, earlier: [] },
    });
  });

  it('names who wrote it by name where GitHub matched no account, and no pull request for an edit in Lo', () => {
    const byline = { written: 'human' as const, by: { name: 'Ravi' }, from: 'lo' as const, at: AT };
    const shown = shownOf(term({ byline }), false, Date.parse(AT), REPO);
    expect(shown.byline).toEqual({
      by: { name: 'Ravi' },
      written: 'human',
      pull: undefined,
      when: 'just now',
    });
  });

  it('says the overview’s own is its own, whose row offers to add it, and waits while they’re read', () => {
    const own = term({ kind: 'own', stored: undefined, byline: undefined });
    const shown = shownOf(own, false, 0, REPO, undefined, 264);
    expect(shown).toMatchObject({ source: 'overview', byline: { own: true } });
    expect(shown.details).toEqual({
      note: undefined,
      adds: true,
      aliases: [],
      suggestions: [],
      capped: false,
    });
    const reading = shownOf(own, true, 0, undefined);
    expect(reading.byline).toEqual({ reading: true });
    expect(reading.details).toBeUndefined();
  });

  it('has what its row holds expanded: its other names, suggestions oldest first, and earlier definitions', () => {
    const at = (days: number) => new Date(Date.parse(AT) - days * DAY).toISOString();
    const suggestion = (from: number, days: number) => ({
      definition: `Offered by ${from}.`,
      blocks: definitionBlocks(`Offered by ${from}.`) ?? [],
      written: from === 272 ? ('human' as const) : ('agent' as const),
      by: { login: 'mona' },
      from,
      at: at(days),
    });
    const change = (days: number) => ({
      definition: `Old by ${days} d.`,
      blocks: definitionBlocks(`Old by ${days} d.`) ?? [],
      written: 'human' as const,
      by: { name: 'Elle' },
      from: 'lo' as const,
      at: at(days),
    });
    const held = stored({
      aliases: ['buckets', 'token bucket'],
      // The repo's definitions keep the newest first.
      suggestions: [suggestion(272, 1), suggestion(270, 5)],
      changes: [change(3), change(9)],
    });
    const details = shownOf(term({ stored: held }), false, Date.parse(AT), REPO).details;
    expect(details).toMatchObject({
      aliases: ['buckets', 'token bucket'],
      suggestions: [
        {
          byline: {
            by: { login: 'mona' },
            written: 'agent',
            pull: { number: 270 },
            when: '5 d ago',
          },
        },
        {
          byline: {
            by: { login: 'mona' },
            written: 'human',
            pull: { number: 272 },
            when: '1 d ago',
          },
        },
      ],
      earlier: [
        {
          key: '2',
          byline: { by: { name: 'Elle' }, written: 'human', pull: undefined, when: '3 d ago' },
        },
        { key: '1', byline: { when: '9 d ago' } },
      ],
      capped: false,
    });
    expect(details?.suggestions[0]?.blocks).toEqual(definitionBlocks('Offered by 270.'));
    expect(details?.earlier?.[1]?.blocks).toEqual(definitionBlocks('Old by 9 d.'));
    expect(details?.earlier?.[1]?.blocks).not.toEqual([]);

    // Each suggestion is named by its pull request and when, and Dismiss at work on one is busy on
    // it alone.
    const dismissing = shownOf(term({ stored: held }), false, 0, REPO, {
      kind: 'dismiss',
      verb: 'Dismissing…',
      suggestion: { from: 272, at: at(1) },
    }).details;
    expect(dismissing?.suggestions.map(({ name, busy }) => [name, busy])).toEqual([
      [{ from: 270, at: at(5) }, undefined],
      [{ from: 272, at: at(1) }, 'dismiss'],
    ]);
    // Of two from one pull request, the one it's on alone.
    const twice = stored({ suggestions: [suggestion(270, 1), suggestion(270, 5)] });
    const accepting = shownOf(term({ stored: twice }), false, 0, REPO, {
      kind: 'accept',
      verb: 'Accepting…',
      suggestion: { from: 270, at: at(5) },
    }).details;
    expect(accepting?.suggestions.map(({ busy }) => busy)).toEqual(['accept', undefined]);
    // `a` and `x` take the oldest, whose buttons give those keys.
    expect(dismissing?.suggestions.map(({ keyed }) => keyed)).toEqual([true, false]);
    // The repo's definitions keep 50 at most: there may be more.
    const full = stored({ changes: Array.from({ length: 50 }, (_, days) => change(days)) });
    expect(shownOf(term({ stored: full }), false, 0, REPO).details?.capped).toBe(true);
  });
});
