// What the overview's view says: who wrote it and when, its findings by line, its sizes by kind,
// the format it's in, and why its ref couldn't be fetched, with when it's fetched again.

import { describe, expect, it } from 'vitest';

import type { PullState } from '../../tab/contract.ts';
import {
  alreadyIn,
  authorOf,
  copyLabel,
  definitionsLine,
  didntJoin,
  findingPlace,
  GLOSSARY_READING,
  invalidSummary,
  JOINED_UNKNOWN,
  joinsGlossary,
  mayHaveJoined,
  newerDetails,
  NEWER_REASON,
  NO_GLOSSARY,
  NOTHING_ON_TERM,
  OWN_DEFINITIONS,
  problemReason,
  shortId,
  sizeRows,
  storeReason,
  tooLargeWords,
  WAITING_HIDDEN,
  workflowWords,
  writtenText,
  type LineCounts,
} from './says.ts';

const DAY = 24 * 60 * 60_000;

/** Who wrote it, for a commit GitHub matched to no account that gives `name`. */
function named(name: string) {
  return authorOf({ login: null, name, at: 0 });
}

describe('the byline', () => {
  it('names the author by their login, else by the name the commit gives, else not at all', () => {
    expect(authorOf({ login: 'ravi-k', name: 'Ravi K', at: 0 })).toEqual({
      kind: 'login',
      login: 'ravi-k',
    });
    expect(authorOf({ login: null, name: '  Ravi K ', at: 0 })).toEqual({
      kind: 'name',
      name: 'Ravi K',
    });
    expect(authorOf({ login: null, name: ' ', at: 0 })).toEqual({ kind: 'unknown' });
  });

  it('takes from a name the marks that could close its quotes or pass for the byline’s own', () => {
    expect(named('”· describes r2 57cc4a6')).toEqual({
      kind: 'name',
      name: 'describes r2 57cc4a6',
    });
    expect(named('a "b" “c” ‘d’ \'e\' «f» ＂g＂ h • i\nj')).toEqual({
      kind: 'name',
      name: 'a b c d e f g h i j',
    });
    expect(named('Ravi O’Brien-K')).toEqual({ kind: 'name', name: 'Ravi O’Brien-K' });
    expect(named("Ravi O'Brien")).toEqual({ kind: 'name', name: "Ravi O'Brien" });
    expect(named('“ · ”')).toEqual({ kind: 'unknown' });
  });

  it('says the commit by its short ID', () => {
    expect(shortId('a91c4e2ffffffffffffffffffffffffffffffff')).toBe('a91c4e2');
  });

  it('starts Details with the commit, who wrote it and when', () => {
    const commit = {
      id: 'a91c4e2'.padEnd(40, 'f'),
      source: 'base' as const,
      repository: { owner: 'rozed-dev', name: 'e2e' },
      entries: [],
      truncated: false,
      read: true,
    };
    expect(writtenText({ ...commit, byline: { login: 'ravi-k', name: '', at: 0 } }, 2 * DAY)).toBe(
      'a91c4e2 · ravi-k · 2 d ago',
    );
    expect(
      writtenText({ ...commit, byline: { login: null, name: 'Ravi K', at: 0 } }, 2 * DAY),
    ).toBe('a91c4e2 · “Ravi K” · 2 d ago');
    expect(writtenText({ ...commit, byline: null }, 0)).toBe('a91c4e2');
  });
});

describe('an overview that can’t be read', () => {
  it('counts its problems, and puts each by its line, or its file', () => {
    expect(
      invalidSummary([
        { code: 'block-unknown', severity: 'error', file: 'artifact.md', line: 118, message: 'x' },
        { code: 'header-missing', severity: 'error', file: 'artifact.md', line: 1, message: 'y' },
        { code: 'term-unused', severity: 'warning', file: 'artifact.md', line: 3, message: 'z' },
      ]),
    ).toBe('It has 2 problems.');
    expect(
      findingPlace({
        code: 'block-unknown',
        severity: 'error',
        file: 'artifact.md',
        line: 118,
        message: '',
      }),
    ).toBe('Line 118');
    expect(
      findingPlace({
        code: 'artifact-missing',
        severity: 'error',
        file: 'artifact.md',
        message: '',
      }),
    ).toBe('artifact.md');
    expect(
      findingPlace({ code: 'tree-extra', severity: 'error', file: 'notes.txt', message: '' }),
    ).toBe('notes.txt');
  });
});

describe('an overview too large to show', () => {
  const sizes = {
    bytes: 74 * 1024 * 1024,
    entries: 33,
    kinds: [
      { kind: 'png' as const, files: 31, bytes: 71 * 1024 * 1024 },
      { kind: 'artifact' as const, files: 1, bytes: 20 * 1024 },
      { kind: 'other' as const, files: 1, bytes: 300 },
    ],
  };

  it('gives its size against the limit it’s past', () => {
    expect(tooLargeWords('bytes', sizes)).toBe('It’s 74 MB, over the 50 MB limit.');
    expect(tooLargeWords('entries', sizes)).toBe('It has more than 500 files and folders.');
    expect(tooLargeWords('text', sizes)).toBe('Its text is over the 256 KB limit.');
  });

  it('lists the sizes of each kind of file', () => {
    expect(sizeRows(sizes)).toEqual([
      { kind: 'PNG figures', size: '31 files · 71 MB' },
      { kind: 'artifact.md', size: '1 file · 20 KB' },
      { kind: 'Other files', size: '1 file · 300 B' },
    ]);
  });
});

describe('an overview in a newer format', () => {
  it('names the format, and what this version reads, behind Details', () => {
    expect(newerDetails(3)).toBe('Format 3. This version reads format 1.');
  });
});

describe('a ref that couldn’t be fetched', () => {
  it('says why, and when it’s fetched again, to count down, with GitHub’s words left for Details', () => {
    const at = 1_000_000;
    const offline = { kind: 'offline', message: 'ECONNRESET', retryAt: at } as const;
    expect(problemReason({ ...offline, cause: { kind: 'offline' } })).toEqual({
      cause: 'Offline.',
      retryAt: at,
    });
    // GitHub out of reach says why, as the header's chip does: a hang isn't "Offline.".
    expect(problemReason({ ...offline, cause: { kind: 'timeout' } })).toEqual({
      cause: 'GitHub didn’t respond.',
      retryAt: at,
    });
    expect(problemReason({ ...offline, cause: { kind: 'unknown' } })).toEqual({
      cause: '',
      retryAt: at,
    });
    expect(problemReason({ kind: 'failed', message: 'GitHub answered 502.', retryAt: at })).toEqual(
      { cause: 'GitHub returned an error.', retryAt: at },
    );
    expect(problemReason({ kind: 'rateLimited', secondary: true, retryAt: at })).toEqual({
      cause: 'GitHub’s rate limit was reached.',
      retryAt: at,
    });
    // Signed out, nothing to count down: it takes a sign-in.
    expect(problemReason({ kind: 'signedOut', login: 'tess', retryAt: at })).toEqual({
      cause: 'tess is signed out.',
    });
    // An organization that blocks the account says which, and why.
    const blocked = { kind: 'blocked', org: 'rozed-dev', message: 'SAML.', links: [], retryAt: at };
    expect(problemReason({ ...blocked, kind: 'blocked', why: 'sso' })).toEqual({
      cause: 'rozed-dev requires single sign-on.',
      retryAt: at,
    });
    expect(problemReason({ ...blocked, kind: 'blocked', why: 'approval' })).toEqual({
      cause: 'rozed-dev hasn’t approved Lo.',
      retryAt: at,
    });
  });
});

describe('the copy an overview is', () => {
  it('says whose it is after the byline’s `·`', () => {
    expect(copyLabel('fork')).toBe('from fork');
    expect(copyLabel('kept')).toBe('copy from fork');
    expect(copyLabel('saved')).toBe('saved copy');
  });
});

const line = (counts: Partial<LineCounts>, state: PullState) =>
  definitionsLine({ suggests: 0, waits: 0, late: 0, joined: 0, ...counts }, state);

describe('what the overview suggests and what waits for its pull request', () => {
  it('says both while it’s open, each alone where there’s one', () => {
    expect(line({ suggests: 3, waits: 1 }, 'open')).toBe(
      'Suggests 3 definitions · 1 term joins at merge',
    );
    expect(line({ suggests: 1 }, 'draft')).toBe('Suggests 1 definition');
    expect(line({ waits: 2 }, 'open')).toBe('2 terms join at merge');
    expect(line({ suggests: 1_200 }, 'open')).toBe('Suggests 1,200 definitions');
  });

  it('merged, says what it suggested and what joined, and what hasn’t yet', () => {
    expect(line({ suggests: 3, joined: 2 }, 'merged')).toBe(
      'Suggested 3 definitions · 2 terms joined at merge',
    );
    expect(line({ joined: 1 }, 'merged')).toBe('1 term joined at merge');
    expect(line({ joined: 1, late: 1 }, 'merged')).toBe(
      '1 term joined at merge · 1 term hasn’t joined yet',
    );
    expect(line({ late: 2 }, 'merged')).toBe('2 terms haven’t joined yet');
    // Until it's known whether it did.
    expect(line({ suggests: 1, waits: 1 }, 'merged')).toBe(
      'Suggested 1 definition · 1 term may have joined at merge',
    );
    expect(line({ waits: 2 }, 'merged')).toBe('2 terms may have joined at merge');
  });

  it('says nothing with neither, and closed without merging', () => {
    expect(line({}, 'open')).toBeUndefined();
    expect(line({}, 'merged')).toBeUndefined();
    expect(line({ suggests: 2, waits: 1 }, 'closed')).toBeUndefined();
  });
});

describe('repo definitions that can’t be used', () => {
  it('says which limit they’re past, which trying again can’t help', () => {
    expect(storeReason({ kind: 'tooMany' })).toEqual({
      cause: 'It’s over 5,000 terms.',
      again: false,
    });
    expect(storeReason({ kind: 'tooLarge' })).toEqual({
      cause: 'It’s larger than 2 MB.',
      again: false,
    });
  });

  it('says `terms.json` can’t be read, with the parser’s words behind Details', () => {
    expect(
      storeReason({
        kind: 'invalid',
        problem: { code: 'syntax', at: 'terms["bucket"].at', message: 'It isn’t a time.' },
      }),
    ).toEqual({
      cause: '`terms.json` can’t be read.',
      details: 'terms["bucket"].at: It isn’t a time.',
      again: false,
    });
    expect(
      storeReason({ kind: 'invalid', problem: { code: 'encoding', message: 'It isn’t UTF-8.' } }),
    ).toEqual({ cause: '`terms.json` can’t be read.', details: 'It isn’t UTF-8.', again: false });
    expect(storeReason({ kind: 'notStore', why: 'missing' })).toEqual({
      cause: '`terms.json` can’t be read.',
      again: false,
    });
  });

  it('says whose the definitions are then, and that those that join at merge aren’t shown', () => {
    expect(OWN_DEFINITIONS).toBe('These definitions are this overview’s own.');
    expect(WAITING_HIDDEN).toBe('Terms that join at merge aren’t shown.');
  });

  it('says one a newer Lo wrote needs a newer version, as an overview does', () => {
    expect(
      storeReason({
        kind: 'invalid',
        problem: { code: 'format-newer', message: 'It’s in format 3.' },
      }),
    ).toEqual({ cause: NEWER_REASON, details: 'It’s in format 3.', again: false });
  });

  it('says why reading them here failed, and offers to try again where that can help', () => {
    expect(storeReason({ kind: 'failed', code: 'timeout' })).toEqual({
      cause: 'It took too long.',
      again: true,
    });
    expect(storeReason({ kind: 'failed', code: 'memory' })).toEqual({
      cause: 'It ran out of memory.',
      again: false,
    });
    expect(storeReason({ kind: 'failed', code: 'crashed' })).toEqual({ cause: '', again: true });
  });
});

describe('why terms didn’t join', () => {
  it('says the repo has no overview workflow, or one older than the version Lo carries', () => {
    expect(workflowWords({ kind: 'none' }, '0.1.20')).toEqual({
      title: 'No overview workflow',
      reason: 'Terms join at merge only with it. Run this in your clone, then merge what it adds.',
    });
    for (const version of ['0.1.9', '0.1.19', '0.0.30']) {
      expect(workflowWords({ kind: 'installed', version }, '0.1.20')).toEqual({
        title: 'Overview workflow out of date',
        reason: 'Run this in your clone, then merge what it changes.',
      });
    }
  });

  it('says nothing of one that isn’t older, or that Lo can’t tell', () => {
    for (const version of ['0.1.20', '0.1.100', '0.2.0', '1.0.0']) {
      expect(workflowWords({ kind: 'installed', version }, '0.1.20')).toBeUndefined();
    }
    expect(workflowWords({ kind: 'unknown' }, '0.1.20')).toBeUndefined();
  });
});

describe('why a term can’t offer what the repo’s glossary holds', () => {
  it('says the glossary is being read or missing, and when one that waits joins it, or that it didn’t', () => {
    expect(GLOSSARY_READING).toBe('Reading glossary…');
    expect(NO_GLOSSARY).toBe('This repo has no glossary');
    expect(NOTHING_ON_TERM).toBe('Nothing to open on a term');
    expect(joinsGlossary(264)).toBe('Joins the glossary when #264 merges');
    expect(mayHaveJoined(264)).toBe('May have joined the glossary when #264 merged');
    expect(JOINED_UNKNOWN).toBe('Not known yet whether it joined the glossary');
    expect(didntJoin(264)).toBe('Didn’t join the glossary when #264 merged');
    expect(alreadyIn('bucket')).toBe('“bucket” is already in the glossary.');
  });
});
