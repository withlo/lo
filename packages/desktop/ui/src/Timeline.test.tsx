// @vitest-environment jsdom
// The timeline's rows: the description card, comments and reviews as cards, pushes, force-pushes,
// checks, one-line events and the note about older events. Labels take their color from the style
// property, and only when it is six hex digits.

import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { buildCss } from '../scripts/stylesheet.ts';
import { missingRules } from '../test/classes.ts';
import { terms, testCommands, type Ran } from '../test/commands.ts';
import { cleanUp, click, render, rerender, tipOf } from '../test/dom.ts';
import { holdRegistry } from './commands/control.ts';
import { Registry } from './commands/registry.ts';
import { UNSEARCHED_ATTRIBUTE } from './find.ts';
import { exactly } from './formats.ts';
import { Label, labelColor } from './Label.tsx';
import { LOADING_DELAY_MS } from './Loading.tsx';
import {
  Timeline,
  TimelineChecks,
  TimelineComment,
  TimelineDescription,
  TimelineEnd,
  TimelineEvent,
  TimelineForcePush,
  TimelineLink,
  TimelineMoreThreads,
  TimelineUnread,
  TimelineName,
  TimelineNews,
  TimelineOlder,
  TimelinePush,
  TimelineReview,
  TimelineRow,
  TimelineSkeleton,
  TimelineThread,
  type TimelineLinks,
} from './Timeline.tsx';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(cleanUp);

/** Holds a registry for the timeline's controls until the test ends, and returns what they run. */
function holdCommands(): Ran[] {
  const ran: Ran[] = [];
  const registry = new Registry({ system: 'mac', commands: testCommands(ran, [terms]) });
  onTestFinished(holdRegistry(registry));
  return ran;
}

const AT = '2026-11-12T14:05:00Z';

/** What the links in a timeline's rows open, which these tests don't follow. */
const LINKS: TimelineLinks = {
  commit: (oid) => `https://github.com/rozed-dev/e2e/commit/${oid}`,
  follow: () => undefined,
};

/** The ring on the row a key moved the keyboard to. */
const RING = 'group-focus-visible/timeline:shadow-ring-inset';

/** A line under a review with the keyboard on it, which a key moved it to when `ringed`. */
function lineUnder(ringed: boolean): Element {
  return render(
    <Timeline links={LINKS} tabIndex={0} focused="PRR_1/T1" ringed={ringed}>
      <TimelineThread thread={undefined} item="PRR_1/T1" />
    </Timeline>,
  ).querySelector('ol > li')!;
}

/** What opens and closes a row's list. The app's own command for it isn't the design system's. */
const EXPAND = { command: 'terms.expand', target: { kind: 'row', row: 'c1' } } as const;

function row(host: HTMLElement, at = 0): HTMLElement {
  const found = host.querySelectorAll<HTMLElement>('ol > li')[at];
  if (found === undefined) throw new Error(`No row ${at}.`);
  return found;
}

function button(within: Element, label: string): HTMLButtonElement {
  const found = [...within.querySelectorAll('button')].find((each) =>
    each.textContent.startsWith(label),
  );
  if (found === undefined) throw new Error(`No button ${label}.`);
  return found;
}

/** What `host` says a search of it can't look in, down the page. */
function leftOut(host: HTMLElement): (string | null)[] {
  return [...host.querySelectorAll(`[${UNSEARCHED_ATTRIBUTE}]`)].map((each) =>
    each.getAttribute(UNSEARCHED_ATTRIBUTE),
  );
}

/** A timeline whose button for what's new says `says`. */
function news(says: string | undefined, chip = true) {
  return (
    <Timeline
      links={LINKS}
      news={<TimelineNews command="overview.nextBlock" says={says} chip={chip} />}
    >
      <TimelineEvent glyph="tag" when="now" at={AT}>
        added
      </TimelineEvent>
    </Timeline>
  );
}

describe('Label', () => {
  it('takes only six hex digits as its color', () => {
    expect(labelColor('4a8fdc')).toBe('#4a8fdc');
    expect(labelColor('#D9A03F')).toBe('#d9a03f');
    for (const bad of ['', 'fff', 'red', 'zzzzzz', '4a8fdc; x', 'url(https://example.com/a.png)']) {
      expect(labelColor(bad)).toBeUndefined();
    }
  });

  it("sets the dot's color through the style property, and builds no class from it", () => {
    const host = render(<Label color="4a8fdc">api</Label>);
    const dot = host.querySelector<HTMLElement>('span > span');
    expect(dot?.style.backgroundColor).toBe('rgb(74, 143, 220)');
    expect(
      [...host.querySelectorAll('[class]')].some((each) =>
        /4a8fdc/i.test(each.getAttribute('class') ?? ''),
      ),
    ).toBe(false);
    expect(host.textContent).toBe('api');
  });

  it('draws a color it does not take as no color at all, with the name still there', () => {
    const host = render(<Label color="url(https://example.com/a.png)">needs-load-test</Label>);
    const dot = host.querySelector<HTMLElement>('span > span');
    expect(dot?.getAttribute('style')).toBeNull();
    expect(host.textContent).toBe('needs-load-test');
  });
});

describe('Timeline', () => {
  it('is one list of rows, each with its marker on the rail', () => {
    const host = render(
      <Timeline links={LINKS}>
        <TimelineEvent glyph="tag" when="3 d ago" at={AT}>
          <TimelineName>ravi-k</TimelineName> added <Label color="8b6fd6">needs-load-test</Label>
        </TimelineEvent>
        <TimelineRow marker={{ login: 'tess-okafor' }}>a box</TimelineRow>
      </Timeline>,
    );
    expect(host.querySelector('ol')?.getAttribute('aria-label')).toBe('Timeline');
    expect(host.querySelectorAll('ol > li')).toHaveLength(2);
    expect(row(host, 0).textContent).toBe('ravi-k added needs-load-test3 d ago');
    // A glyph's disc is decoration; a person's avatar is too, beside their login.
    expect(row(host, 0).querySelector('[aria-hidden="true"]')).not.toBeNull();
    expect(row(host, 1).textContent).toBe('TOa box');
  });

  it('draws what follows the rows, as the box at the end, outside the list, beside its marker', () => {
    const host = render(
      <Timeline
        links={LINKS}
        end={
          <TimelineEnd marker={{ login: 'tess-okafor' }} data-testid="end">
            a box
          </TimelineEnd>
        }
      >
        <TimelineEvent glyph="tag" when="now" at={AT}>
          added
        </TimelineEvent>
      </Timeline>,
    );
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(1);
    const end = host.querySelector('[data-testid="end"]');
    expect(end?.closest('ol')).toBeNull();
    expect(end?.textContent).toBe('TOa box');
  });

  it('draws the description as a card: who opened it, the text, labels in color and the reviewers', () => {
    const host = render(
      <Timeline links={LINKS}>
        <TimelineDescription
          author="ravi-k"
          when="3 d ago"
          at={AT}
          draft
          body={<p>GraphQL requests are now limited by what they cost.</p>}
          labels={[
            { name: 'api', color: '4a8fdc' },
            { name: 'rate-limiting', color: 'd9a03f' },
          ]}
          reviewers={[
            { login: 'tess-okafor', state: 'changes' },
            { login: 'jun-park', state: 'requested' },
            { login: 'mira-chen', state: 'approved' },
          ]}
        />
      </Timeline>,
    );
    const card = row(host);
    for (const said of [
      'ravi-k opened this 3 d ago',
      'Author',
      'Draft',
      'GraphQL requests are now limited by what they cost.',
      'Reviewers',
    ]) {
      expect(card.textContent).toContain(said);
    }
    const dots = [...card.querySelectorAll<HTMLElement>('[style]')].map(
      (each) => each.style.backgroundColor,
    );
    expect(dots).toEqual(['rgb(74, 143, 220)', 'rgb(217, 160, 63)']);
    // Each reviewer's login, then where they stand as a mark, named in its tooltip.
    const reviewers = [...card.querySelectorAll('ul li')];
    expect(reviewers.map((each) => each.textContent)).toEqual([
      'TOtess-okafor',
      'JPjun-park',
      'MCmira-chen',
    ]);
    expect(reviewers.map((each) => tipOf(each.querySelector('[role="img"]')!))).toEqual([
      'Requested changes',
      'Review requested',
      'Approved',
    ]);
    expect(card.querySelector('[title]')).toBeNull();
  });

  it('says a pull request with no description has none, and no Draft tag unless it is one', () => {
    const host = render(
      <Timeline links={LINKS}>
        <TimelineDescription author="ravi-k" when="now" at={AT} />
      </Timeline>,
    );
    expect(host.textContent).toContain('No description');
    expect(host.textContent).not.toContain('Draft');
    expect(host.textContent).not.toContain('Reviewers');
  });

  it('draws a comment as a card, and holds a hidden one back until it is shown', () => {
    const onShow = vi.fn<() => void>();
    const body = <p data-testid="body">The 429s flatten out once the ceiling kicks in.</p>;
    const open = render(
      <Timeline links={LINKS}>
        <TimelineComment author="jun-park" when="2 d ago" at={AT} byAuthor body={body} />
      </Timeline>,
    );
    expect(row(open).textContent).toContain('jun-park commented');
    expect(row(open).textContent).toContain('Author');
    expect(open.querySelector('[data-testid="body"]')).not.toBeNull();

    const hidden = render(
      <Timeline links={LINKS}>
        <TimelineComment
          author="jun-park"
          when="2 d ago"
          at={AT}
          body={body}
          hidden={{ reason: 'outdated', onShow }}
        />
      </Timeline>,
    );
    // Its text isn't drawn, so nothing in it loads.
    expect(hidden.querySelector('[data-testid="body"]')).toBeNull();
    expect(row(hidden).textContent).toContain('Hidden · outdated');
    expect(leftOut(hidden)).toEqual(['hidden']);
    click(button(row(hidden), 'Show comment'));
    expect(onShow).toHaveBeenCalledOnce();
  });

  it('draws a review as a card: what was said on which revision, and that it no longer counts', () => {
    const host = render(
      <Timeline links={LINKS}>
        <TimelineReview
          author="tess-okafor"
          when="2 d ago"
          at={AT}
          verdict="changes"
          revision="r2"
          body={<p>Close. Two things before I'm happy.</p>}
        />
        <TimelineReview author="jun-park" when="1 day ago" at={AT} verdict="approved" />
        <TimelineReview author="mira-chen" when="1 day ago" at={AT} verdict="approved" dismissed />
      </Timeline>,
    );
    const [changes, approved, dismissed] = [row(host, 0), row(host, 1), row(host, 2)];
    expect(changes.textContent).toContain('tess-okafor requested changes · r2');
    expect(changes.textContent).toContain('Close. Two things before I');
    expect(approved.textContent).toContain('jun-park approved these changes');
    expect(dismissed.textContent).toContain('mira-chen approved these changes Dismissed');
    expect(approved.textContent).not.toContain('Dismissed');
  });

  it('draws the threads a review left comments in as lines under it, options of the timeline’s own', () => {
    const host = render(
      <Timeline links={LINKS} aria-label="Timeline" focused="t1">
        <TimelineReview
          item="r1"
          author="ravi-k"
          when="2 h ago"
          at={AT}
          verdict="changes"
          under
          railEnds
        />
        <TimelineThread
          item="t1"
          rail={false}
          thread={{
            path: 'src/net/retry.ts',
            where: 'line 41',
            words: 'Should this back off?',
            replies: 2,
            last: 'jun-park',
            pending: 1,
            resolved: false,
          }}
        />
        <TimelineThread
          rail={false}
          thread={{
            path: 'limits.ts',
            where: 'line 9 · r2',
            words: 'Nit: name it.',
            replies: 1,
            last: 'ravi-k',
            resolved: true,
            outdated: true,
          }}
        />
        <TimelineThread rail={false} last thread={undefined} />
      </Timeline>,
    );
    const [, first, second, waiting] = [0, 1, 2, 3].map((at) => row(host, at));
    expect(first!.textContent).toBe(
      'retry.ts · line 41Should this back off?2 replies · jun-park1 pending',
    );
    expect(tipOf(first!.querySelector('.code-small')!)).toBe('src/net/retry.ts');
    expect(second!.textContent).toBe(
      'limits.ts · line 9 · r2Out of dateNit: name it.1 reply · ravi-kResolved',
    );
    // Until it's read, nothing to see is said of it.
    expect(waiting!.textContent).toBe('Reading comment…');
    expect(waiting!.getAttribute('aria-busy')).toBe('true');
    // The keyboard goes to a line as it does to an event.
    expect([...host.querySelectorAll('[role="option"]')]).toHaveLength(4);
    expect(first!.getAttribute('aria-selected')).toBe('true');
  });

  it('says how many more threads a review has, and how many of them still need someone', () => {
    const ran = holdCommands();
    const host = render(
      <Timeline links={LINKS}>
        <TimelineMoreThreads count={34} unresolved={4} open={false} command={EXPAND} />
        <TimelineMoreThreads count={34} unresolved={0} open command={EXPAND} />
        <TimelineMoreThreads count={34} open={false} command={EXPAND} />
      </Timeline>,
    );
    expect([0, 1, 2].map((at) => row(host, at).textContent)).toEqual([
      '34 more · 4 unresolved',
      '34 more',
      '34 more',
    ]);
    // A search looks in the threads once they're shown.
    expect([0, 1, 2].map((at) => leftOut(row(host, at)))).toEqual([['row'], [], ['row']]);
    click(row(host).querySelector('button')!);
    expect(ran).toHaveLength(1);
  });

  it('says once that a review’s comments can’t be shown, all of them or some, with a way to read them again', () => {
    const onRetry = vi.fn<() => void>();
    const review = { author: 'ravi-k', when: '2 h ago', at: AT, verdict: 'commented' } as const;
    const host = render(
      <Timeline links={LINKS}>
        <TimelineReview {...review} unread={{ count: 3, onRetry }} />
        <TimelineReview {...review} unread={{ count: 1, onRetry }} />
        <TimelineUnread count={2} onRetry={onRetry} />
        <TimelineUnread count={1} trying onRetry={onRetry} />
      </Timeline>,
    );
    expect(row(host, 0).textContent).toContain('Can’t show its 3 comments');
    expect(row(host, 1).textContent).toContain('Can’t show its comment');
    // Some of them only, after those that can be.
    expect(row(host, 2).textContent).toContain('Can’t show 2 more comments');
    // It says so in the button's place while they're read again.
    expect(row(host, 3).textContent).toContain('Can’t show 1 more commentTrying…');
    click(button(row(host, 0), 'Try again'));
    click(button(row(host, 2), 'Try again'));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('says how many comments a review left while their threads have no lines yet', () => {
    const onShowInDiff = vi.fn<() => void>();
    const review = { author: 'ravi-k', when: 'just now', at: AT, verdict: 'commented' } as const;
    const host = render(
      <Timeline links={LINKS}>
        <TimelineReview {...review} comments={{ count: 2, onShowInDiff }} />
        <TimelineReview {...review} comments={{ count: 1, onShowInDiff }} />
      </Timeline>,
    );
    expect(row(host, 0).textContent).toContain('2 comments');
    expect(row(host, 1).textContent).toContain('1 comment');
    click(button(row(host, 0), 'Show in diff'));
    expect(onShowInDiff).toHaveBeenCalledOnce();
  });

  it('draws consecutive commits as one push with their revision, and a lone one in the singular', () => {
    const host = render(
      <Timeline links={LINKS}>
        <TimelinePush
          actor="ravi-k"
          when="2 d ago"
          at={AT}
          revision="r2"
          commits={[
            { oid: '3e0b7c1aaaaaaaa', headline: 'Weight list fields by their page size' },
            { oid: 'b2f19d4bbbbbbbb', headline: 'Refuse queries over the plan ceiling' },
            { oid: '9c1d2aacccccccc', headline: 'Skip introspection' },
          ]}
        />
        <TimelinePush
          actor="ravi-k"
          when="40 min ago"
          at={AT}
          commits={[{ oid: 'a91c4e2dddddddd', headline: 'Rebase' }]}
        />
      </Timeline>,
    );
    expect(row(host, 0).textContent).toContain('ravi-k pushed 3 commits');
    expect(row(host, 0).textContent).toContain('r2');
    const commits = [...row(host, 0).querySelectorAll('ul li')].map((each) => each.textContent);
    expect(commits).toEqual([
      '3e0b7c1Weight list fields by their page size',
      'b2f19d4Refuse queries over the plan ceiling',
      '9c1d2aaSkip introspection',
    ]);
    expect(row(host, 1).textContent).toContain('pushed 1 commit');
    expect(row(host, 1).textContent).not.toContain('pushed 1 commits');
  });

  it('draws a force-push apart, with the commits it moved between and a button to compare', () => {
    const onCompare = vi.fn<() => void>();
    const host = render(
      <Timeline links={LINKS}>
        <TimelineForcePush
          actor="ravi-k"
          when="1 day ago"
          at={AT}
          before="9c1d2aaffffffff"
          after="a91c4e2eeeeeeee"
          revision="r3"
          compare={{ from: 'r2', to: 'r3', onCompare }}
        />
        <TimelineForcePush actor="ravi-k" when="1 day ago" at={AT} branch="base" />
      </Timeline>,
    );
    expect(row(host, 0).textContent).toContain('ravi-k force-pushed 9c1d2aa→a91c4e2');
    expect(row(host, 0).textContent).toContain('r3');
    click(button(row(host, 0), 'Compare r2 → r3'));
    expect(onCompare).toHaveBeenCalledOnce();
    expect(row(host, 1).textContent).toContain('force-pushed the base branch');
    expect(row(host, 1).textContent).not.toContain('Compare');
  });

  it('draws force-pushes one after another as one, which its chevron lists', () => {
    const ran = holdCommands();
    const onCompare = vi.fn<() => void>();
    const drawn = (open: boolean) => (
      <Timeline links={LINKS}>
        <TimelineForcePush
          actor="ravi-k"
          when="1 h ago"
          at={AT}
          before="9c1d2aaffffffff"
          after="b2f19d4bbbbbbbb"
          revision="r4"
          compare={{ from: 'r2', to: 'r4' }}
          commits={[{ oid: 'b2f19d4bbbbbbbb', headline: 'Refuse queries over the plan ceiling' }]}
          each={{
            pushes: [
              {
                when: '1 day ago',
                at: AT,
                before: '9c1d2aaffffffff',
                after: 'a91c4e2eeeeeeee',
                revision: 'r3',
                compare: { from: 'r2', to: 'r3', onCompare },
              },
              {
                when: '1 h ago',
                at: AT,
                before: 'a91c4e2eeeeeeee',
                after: 'b2f19d4bbbbbbbb',
                revision: 'r4',
              },
            ],
            command: EXPAND,
            open,
          }}
        />
      </Timeline>
    );
    const host = render(drawn(false));
    const only = row(host);
    expect(leftOut(host)).toEqual(['row']);
    // Folded, what they did together, and the commits they brought.
    expect(only.textContent).toContain('ravi-k force-pushed 2 times 9c1d2aa→b2f19d4 r4');
    expect(only.textContent).not.toContain('a91c4e2');
    expect(only.querySelector('ul')?.textContent).toBe(
      'b2f19d4Refuse queries over the plan ceiling',
    );
    const chevron = only.querySelector('[aria-expanded]')!;
    expect(chevron.getAttribute('aria-expanded')).toBe('false');
    click(chevron);
    expect(ran).toEqual([[EXPAND.command, EXPAND.target]]);

    rerender(host, drawn(true));
    expect(chevron.getAttribute('aria-expanded')).toBe('true');
    const list = host.ownerDocument.getElementById(chevron.getAttribute('aria-controls') ?? '');
    const pushes = [...(list?.querySelectorAll('li') ?? [])];
    expect(pushes.map((each) => each.querySelector('time')?.textContent)).toEqual([
      '1 day ago',
      '1 h ago',
    ]);
    expect(pushes[0]?.textContent).toContain('9c1d2aa→a91c4e2 r3');
    click(button(pushes[0]!, 'Compare r2 → r3'));
    expect(onCompare).toHaveBeenCalledOnce();
  });

  it("says a commit's checks by their state and revision", () => {
    const host = render(
      <Timeline links={LINKS}>
        <TimelineChecks state="failed" revision="r2" />
        <TimelineChecks state="running" revision="r5" />
        <TimelineChecks state="passed" />
      </Timeline>,
    );
    expect([0, 1, 2].map((at) => row(host, at).textContent)).toEqual([
      'Checks failed · r2',
      'Checks running · r5',
      'Checks passed',
    ]);
  });

  it('says how many older events are left out, in the singular too, as a row on the rail', () => {
    const onSee = vi.fn<() => void>();
    const host = render(
      <Timeline links={LINKS}>
        <TimelineOlder count={120} onSee={onSee} />
        <TimelineOlder count={1} />
      </Timeline>,
    );
    const [many, one] = [...host.querySelectorAll('li')];
    expect(many?.textContent).toBe('120 older eventsOpen on GitHub');
    expect(leftOut(host)).toEqual(['older', 'older']);
    expect(one?.textContent).toBe('1 older eventOpen on GitHub');
    click(button(many!, 'Open on GitHub'));
    expect(onSee).toHaveBeenCalledOnce();
  });

  it('says the older events are being read, with no way to GitHub, while they are', () => {
    const host = render(
      <Timeline links={LINKS}>
        <TimelineOlder count={120} reading onSee={vi.fn<() => void>()} />
      </Timeline>,
    );
    const older = host.querySelector('li');
    expect(older?.textContent).toBe('Reading older events…');
    expect(leftOut(host)).toEqual(['olderReading']);
    expect(older?.querySelector('.spinner')).not.toBeNull();
    expect(older?.querySelector('button')).toBeNull();
  });

  it('says when each row was, exactly, in its time’s tooltip, and that a post was edited, and when', () => {
    const later = '2026-11-13T09:30:00Z';
    const host = render(
      <Timeline links={LINKS}>
        <TimelineDescription author="ravi-k" when="3 d ago" at={AT} edited={later} />
        <TimelineComment author="jun-park" when="2 d ago" at={AT} edited={later} body="text" />
        <TimelineReview author="jun-park" when="2 d ago" at={AT} verdict="approved" />
        <TimelinePush actor="ravi-k" when="2 d ago" at={AT} commits={[]} />
        <TimelineEvent glyph="tag" when="2 d ago" at={AT}>
          added
        </TimelineEvent>
      </Timeline>,
    );
    const times = (at: number) => [...row(host, at).querySelectorAll('time')];
    const [first, edited] = times(0);
    expect(row(host, 0).textContent).toContain('ravi-k opened this 3 d ago · edited');
    expect([first!, edited!].map((each) => each.dateTime)).toEqual([AT, later]);
    expect(tipOf(first!)).toBe(exactly(Date.parse(AT)));
    expect(tipOf(edited!)).toBe(`Edited ${exactly(Date.parse(later))}`);
    expect(times(1).map((each) => each.textContent)).toEqual(['2 d ago', 'edited']);
    for (const at of [2, 3, 4]) {
      expect(times(at).map((each) => tipOf(each))).toEqual([exactly(Date.parse(AT))]);
    }
  });

  it('says that who did something is a bot, on every kind of row', () => {
    const host = render(
      <Timeline links={LINKS}>
        <TimelineDescription author="renovate" bot when="now" at={AT} />
        <TimelineComment author="renovate" bot when="now" at={AT} body="text" />
        <TimelineReview author="renovate" bot when="now" at={AT} verdict="approved" />
        <TimelinePush actor="renovate" bot when="now" at={AT} commits={[]} />
        <TimelineForcePush actor="renovate" bot when="now" at={AT} />
        <TimelineEvent glyph="tag" when="now" at={AT}>
          <TimelineName bot>renovate</TimelineName> asked <TimelineName>ravi-k</TimelineName>
        </TimelineEvent>
      </Timeline>,
    );
    const said = [...host.querySelectorAll('ol > li')].map((each) => each.textContent);
    expect(said.map((each) => /renovate Bot ([a-z-]+?)(?: |now)/.exec(each)?.[1])).toEqual([
      'opened',
      'commented',
      'approved',
      'pushed',
      'force-pushed',
      'asked',
    ]);
    expect(said[5]).toContain('asked ravi-know');
  });

  it('links what its rows name to its page, says where in a tooltip, and leaves following it to its owner', () => {
    const follow = vi.fn<TimelineLinks['follow']>();
    const host = render(
      <Timeline links={{ ...LINKS, follow }}>
        <TimelinePush
          actor="ravi-k"
          when="now"
          at={AT}
          commits={[{ oid: 'a91c4e2dddddddd', headline: 'Rebase' }]}
        />
        <TimelineForcePush actor="ravi-k" when="now" at={AT} before="9c1d2aaff" after="a91c4e2ee" />
        <TimelineEvent glyph="link" when="now" at={AT}>
          <TimelineLink address="https://github.com/rozed-dev/e2e/issues/3">#3</TimelineLink>
          <TimelineLink address="javascript:alert(1)">not a page</TimelineLink>
        </TimelineEvent>
      </Timeline>,
    );
    const links = [...host.querySelectorAll<HTMLElement>('[role="link"]')];
    const pages = [
      LINKS.commit('a91c4e2dddddddd'),
      LINKS.commit('9c1d2aaff'),
      LINKS.commit('a91c4e2ee'),
      'https://github.com/rozed-dev/e2e/issues/3',
    ];
    expect(links.map((each) => each.textContent)).toEqual(['a91c4e2', '9c1d2aa', 'a91c4e2', '#3']);
    expect(links.map((each) => tipOf(each))).toEqual(pages);
    for (const link of links) click(link);
    expect(follow.mock.calls).toEqual(pages.map((page) => [page]));
    expect(host.querySelector('[href]')).toBeNull();
  });

  it('is one focusable list: it takes a ref, tabIndex and the rest, and names the row the keyboard is on', () => {
    let held: HTMLOListElement | null = null;
    const host = render(
      <Timeline
        links={LINKS}
        tabIndex={0}
        role="listbox"
        aria-activedescendant="queue-1"
        data-lo-scope="timeline"
        listRef={(element) => {
          held = element;
        }}
      >
        <TimelineEvent glyph="queue" when="now" at={AT} focused id="queue-1" data-key="queue-1">
          queued
        </TimelineEvent>
        <TimelineEvent glyph="queue" when="now" at={AT} id="queue-2">
          other
        </TimelineEvent>
      </Timeline>,
    );
    const list = host.querySelector('ol')!;
    expect(held).toBe(list);
    expect(list.getAttribute('tabindex')).toBe('0');
    expect(list.getAttribute('role')).toBe('listbox');
    expect(list.getAttribute('data-lo-scope')).toBe('timeline');
    // It's still the Timeline unless it's told otherwise.
    expect(
      render(<Timeline links={LINKS}>{null}</Timeline>)
        .querySelector('ol')
        ?.getAttribute('aria-label'),
    ).toBe('Timeline');
    expect(list.getAttribute('aria-activedescendant')).toBe('queue-1');
    expect(row(host, 0).dataset['key']).toBe('queue-1');
    expect(row(host, 0).hasAttribute('data-focused')).toBe(true);
    expect(row(host, 1).hasAttribute('data-focused')).toBe(false);
  });

  it('is a listbox of its rows, naming the one the keyboard is on by its item', () => {
    const host = render(
      <Timeline links={LINKS} tabIndex={0} focused="PRR_2">
        <TimelineEvent glyph="queue" when="now" at={AT} item="PRR_1">
          queued
        </TimelineEvent>
        <TimelineEvent glyph="queue" when="now" at={AT} item="PRR_2">
          removed
        </TimelineEvent>
        <TimelineOlder count={3} item="older" />
      </Timeline>,
    );
    const list = host.querySelector('ol')!;
    expect(list.getAttribute('role')).toBe('listbox');
    const rows = [...host.querySelectorAll('ol > li')];
    expect(rows.map((each) => each.getAttribute('role'))).toEqual(['option', 'option', 'option']);
    const ids = rows.map((each) => each.id);
    // Each row's own id, unique in the page.
    expect(new Set(ids).size).toBe(3);
    expect(ids.every((id) => id !== '' && host.ownerDocument.getElementById(id) !== null)).toBe(
      true,
    );
    expect(list.getAttribute('aria-activedescendant')).toBe(ids[1]);
    expect(rows.map((each) => each.getAttribute('aria-selected'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    expect(rows.map((each) => each.hasAttribute('data-focused'))).toEqual([false, true, false]);
    // It's marked, and ringed only once a key has moved the keyboard there.
    expect(rows.map((each) => each.classList.contains('tl-current'))).toEqual([false, true, false]);
    expect(rows.some((each) => each.classList.contains(RING))).toBe(false);
    const ringed = render(
      <Timeline links={LINKS} tabIndex={0} focused="PRR_1" ringed>
        <TimelineEvent glyph="queue" when="now" at={AT} item="PRR_1">
          queued
        </TimelineEvent>
        <TimelineOlder count={3} item="older" />
      </Timeline>,
    ).querySelectorAll('ol > li');
    expect([...ringed].map((each) => each.classList.contains(RING))).toEqual([true, false]);
    // A line under a review is marked too, and its ring is on the line, inside the review's card.
    const opened = lineUnder(false);
    expect(opened.classList.contains('tl-current')).toBe(true);
    expect(opened.querySelector(`[class~="${RING}"]`)).toBeNull();
    expect(lineUnder(true).querySelector(`[class~="${RING}"]`)).not.toBeNull();
    // With no row named, it names none.
    const unfocused = render(
      <Timeline links={LINKS}>
        <TimelineEvent glyph="queue" when="now" at={AT} item="PRR_1">
          queued
        </TimelineEvent>
      </Timeline>,
    ).querySelector('ol')!;
    expect(unfocused.hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('draws one of your comments with its mark, and every post’s `⋯`, which opens its row’s menu', () => {
    const host = render(
      <Timeline links={LINKS}>
        <TimelineComment author="tess-okafor" when="now" at={AT} mine body={<p>Mine.</p>} menu />
        <TimelineComment author="jun-park" when="now" at={AT} body={<p>Theirs.</p>} menu />
        <TimelineReview author="jun-park" when="now" at={AT} verdict="approved" menu />
        <TimelineDescription author="ravi-k" when="3 d ago" at={AT} menu />
        <TimelineComment author="jun-park" when="now" at={AT} body={<p>No menu.</p>} />
      </Timeline>,
    );
    const [mine, theirs] = [row(host, 0), row(host, 1)];
    expect(mine.textContent).toContain('tess-okafor (you) commented');
    expect(theirs.textContent).not.toContain('(you)');
    // No Edit or Delete drawn: they're in the menu, with their keys, as a right-click has them.
    expect(host.textContent).not.toContain('Edit');
    expect(host.textContent).not.toContain('Delete');
    const mores = [0, 1, 2, 3, 4].map((at) =>
      row(host, at).querySelector('button[aria-label="More actions"]'),
    );
    expect(mores.map((each) => each !== null)).toEqual([true, true, true, true, false]);
    // Each row is what its `⋯` shows in: under the pointer, the keyboard's, or with focus in it.
    expect([0, 1, 2, 3, 4].map((at) => row(host, at).hasAttribute('data-shy-scope'))).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
    const asked: (Element | null)[] = [];
    host.addEventListener('contextmenu', (event) => {
      if (event.target instanceof Element) asked.push(event.target.closest('li'));
    });
    click(mores[0]!);
    expect(asked).toEqual([mine]);
  });

  it('gives every event the same `⋯` at its line’s end, after its time, which opens its row’s menu', () => {
    const host = render(
      <Timeline links={LINKS}>
        <TimelineEvent glyph="merged" tone="merged" when="now" at={AT} menu>
          merged
        </TimelineEvent>
        <TimelinePush
          actor="a"
          when="now"
          at={AT}
          commits={[{ oid: 'abcdef0', headline: 'h' }]}
          menu
        />
        <TimelineForcePush
          actor="a"
          when="now"
          at={AT}
          before="1111111"
          after="2222222"
          compare={{ from: 'r1', to: 'r2' }}
          menu
        />
        <TimelineChecks state="failed" revision="r2" menu />
        <TimelineOlder count={3} menu />
        <TimelineEvent glyph="tag" when="now" at={AT}>
          No menu.
        </TimelineEvent>
      </Timeline>,
    );
    const at = [0, 1, 2, 3, 4, 5];
    const mores = at.map((each) =>
      row(host, each).querySelector('button[aria-label="More actions"]'),
    );
    expect(mores.map((each) => each !== null)).toEqual([true, true, true, true, true, false]);
    expect(at.map((each) => row(host, each).hasAttribute('data-shy-scope'))).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
    // It's the last of its line, after the time where the row has one, and after a force-push's
    // Compare.
    for (const more of mores.slice(0, 5)) {
      const buttons = [...more!.closest('div')!.querySelectorAll('button')];
      expect(buttons.at(-1)).toBe(more);
    }
    expect(mores[0]!.closest('span:not(.shy)')?.querySelector('time')?.textContent).toBe('now');
    expect(row(host, 1).querySelector('ul')?.contains(mores[1]!)).toBe(false);
    const asked: (Element | null)[] = [];
    host.addEventListener('contextmenu', (event) => {
      if (event.target instanceof Element) asked.push(event.target.closest('li'));
    });
    click(mores[2]!);
    expect(asked).toEqual([row(host, 2)]);
  });

  it('shows an edit box in place of the text while a comment is edited, as no option, and holds back its buttons', () => {
    const host = render(
      <Timeline links={LINKS}>
        <TimelineComment
          author="tess-okafor"
          when="now"
          at={AT}
          mine
          body={<p data-testid="text">Mine.</p>}
          editing={<textarea aria-label="Edit your comment" />}
          menu
        />
      </Timeline>,
    );
    expect(host.querySelector('[data-testid="text"]')).toBeNull();
    expect(host.querySelector('textarea')).not.toBeNull();
    // Its `⋯` steps aside meanwhile.
    expect(host.querySelector('button')).toBeNull();
    // An option's content is read as its name: while the box shows, the row isn't one.
    expect(row(host).getAttribute('role')).toBe('none');
    expect(row(host).hasAttribute('aria-selected')).toBe(false);
    // A hidden comment shows no buttons either: it isn't being read.
    const hidden = render(
      <Timeline links={LINKS}>
        <TimelineComment
          author="tess-okafor"
          when="now"
          at={AT}
          mine
          body="x"
          hidden={{ reason: 'spam' }}
        />
      </Timeline>,
    );
    expect(hidden.textContent).toContain('Hidden · spam');
    expect([...hidden.querySelectorAll('button')].map((each) => each.textContent)).toEqual([
      'Show comment',
    ]);
  });

  it('draws a comment or a review on its way as it will be, a spinner in its time’s room once that takes a moment', () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const host = render(
      <Timeline links={LINKS}>
        <TimelineComment
          author="tess-okafor"
          when="now"
          at={AT}
          mine
          menu
          going={{ since: Date.now() }}
          body={<p>Mine.</p>}
        />
        <TimelineComment author="tess-okafor" when="now" at={AT} mine menu body={<p>Sent.</p>} />
        <TimelineReview
          author="tess-okafor"
          when="now"
          at={AT}
          verdict="approved"
          going={{ since: Date.now(), review: true }}
        />
      </Timeline>,
    );
    const [going, sent, review] = [row(host, 0), row(host, 1), row(host, 2)];
    expect(review.textContent).toContain('tess-okafor approved these changes');
    expect(review.querySelector('.sr-only')?.textContent).toBe('Submitting…');
    expect(going.textContent).toContain('tess-okafor (you) commented');
    expect(going.textContent).toContain('Mine.');
    // In the room its time will take, nothing at first.
    expect(going.querySelector('.invisible')?.textContent).toBe('now');
    expect(going.querySelector('.spinner')).toBeNull();
    act(() => void vi.advanceTimersByTime(LOADING_DELAY_MS));
    expect(going.querySelector('.spinner')).not.toBeNull();
    expect(review.querySelector('.spinner')).not.toBeNull();
    // Its `⋯` is there from the start, so nothing moves as GitHub has it.
    expect(going.querySelectorAll('button')).toHaveLength(1);
    expect(sent.querySelector('time')?.textContent).toBe('now');
    expect(sent.querySelectorAll('button')).toHaveLength(1);
  });

  it('says what’s new on a button that goes to it, heard once however its count changes', () => {
    const ran = holdCommands();

    const host = render(news(undefined));
    // There from the start, so what comes in it is heard.
    const status = host.querySelector('[role="status"]')!;
    expect(status.textContent).toBe('');
    expect(host.querySelector('button')).toBeNull();
    rerender(host, news('1 new comment'));
    expect(status.textContent).toBe('1 new comment');
    expect(button(host, '1 new comment').closest('ol')).toBeNull();
    // Two now: the button says it, and nothing more is heard.
    rerender(host, news('2 new comments'));
    expect(status.textContent).toBe('1 new comment');
    click(button(host, '2 new comments'));
    expect(ran.map(([command]) => command)).toEqual(['overview.nextBlock']);
    // Its key doesn't work while the reader types.
    expect(button(host, '2 new comments').querySelector('kbd')).not.toBeNull();
    rerender(host, news('2 new comments', false));
    expect(button(host, '2 new comments').querySelector('kbd')).toBeNull();
    // Seen: what comes next is heard again.
    rerender(host, news(undefined));
    expect(status.textContent).toBe('');
    rerender(host, news('1 new review'));
    expect(status.textContent).toBe('1 new review');
  });

  it('says what’s new beside the box at the end while the rows’ end is out of sight above it', () => {
    const ran = holdCommands();
    const host = render(
      <Timeline
        links={LINKS}
        news={<TimelineNews command="overview.nextBlock" says="1 new comment" above />}
        end={
          <TimelineEnd
            marker={{ login: 'tess-okafor' }}
            news={{ command: 'overview.nextBlock', says: '1 new comment' }}
          >
            <textarea />
          </TimelineEnd>
        }
      >
        <TimelineEvent glyph="tag" when="now" at={AT}>
          added
        </TimelineEvent>
      </Timeline>,
    );
    const buttons = host.querySelectorAll('button');
    expect([...buttons].map((each) => each.getAttribute('aria-label'))).toEqual(['1 new comment']);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('1 new comment');
    // A press leaves focus in the box, as the browser moves it on a press that isn't prevented.
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    buttons[0]!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    click(buttons[0]!);
    expect(ran).toHaveLength(1);
  });

  it("only uses utilities that Lo's stylesheet has, and runs the rail marker to marker", async () => {
    holdCommands();
    const said = { command: 'overview.nextBlock', says: '1 new comment' };
    const host = render(
      <Timeline
        links={LINKS}
        news={<TimelineNews {...said} />}
        end={
          <TimelineEnd marker={{ login: 'a' }} news={said}>
            box
          </TimelineEnd>
        }
      >
        <TimelineDescription
          author="ravi-k"
          bot
          when="3 d ago"
          at={AT}
          draft
          labels={[{ name: 'api', color: '4a8fdc' }]}
          reviewers={[{ login: 'jun-park', state: 'approved' }]}
        />
        <TimelineComment
          author="jun-park"
          when="now"
          at={AT}
          byAuthor
          body="text"
          hidden={{}}
          menu
        />
        <TimelineReview
          author="tess-okafor"
          when="now"
          at={AT}
          verdict="changes"
          dismissed
          body="x"
          under
          unread={{ count: 1, onRetry: () => undefined }}
          menu
        />
        <TimelineThread
          thread={{
            path: 'src/a.ts',
            where: 'line 5',
            words: 'text',
            replies: 1,
            last: 'a',
            pending: 1,
            resolved: false,
            outdated: true,
          }}
          menu
        />
        <TimelineThread thread={undefined} rail={false} />
        <TimelineMoreThreads count={3} unresolved={1} open={false} command={EXPAND} menu />
        <TimelineUnread count={2} onRetry={() => undefined} last menu />
        <TimelinePush
          actor="a"
          when="now"
          at={AT}
          commits={[{ oid: 'abcdef0', headline: 'h' }]}
          menu
        />
        <TimelineForcePush
          actor="a"
          when="now"
          at={AT}
          compare={{ from: 'r1', to: 'r2' }}
          commits={[{ oid: 'abcdef1', headline: 'h' }]}
          each={{
            pushes: [
              { when: 'now', at: AT, before: 'a', after: 'b' },
              { when: 'now', at: AT },
            ],
            command: EXPAND,
            open: true,
          }}
          menu
        />
        <TimelineChecks state="passed" menu />
        <TimelineEvent glyph="merged" tone="merged" when="now" at={AT} focused menu>
          merged
        </TimelineEvent>
        <TimelineOlder count={3} menu />
      </Timeline>,
    );
    expect(await missingRules(host, [RING])).toEqual([]);
    expect(await missingRules(render(<TimelineSkeleton />))).toEqual([]);
    const css = await buildCss(['tl-row']);
    expect(css).toMatch(/&:first-child::before\s*\{\s*top: calc\(/);
    expect(css).toMatch(
      /&:last-child::before,\s*&\[data-rail='ends'\]::before\s*\{\s*bottom: calc\(/,
    );
    // The row is inset by what the rail's line is offset by, so the line stays at the marker.
    expect(css).toMatch(/padding-inline: var\(--lo-sp-8\)/);
    expect(css).toMatch(/inset-inline-start: calc\(var\(--lo-sp-8\) \+ var\(--lo-sp-16\)/);
  });
});
