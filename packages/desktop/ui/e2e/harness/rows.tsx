// The page the timeline's narrow spec drives: a row of each kind in a pane as wide as the spec says,
// down to the narrowest a view is drawn, with the longest names each can have. The spec works it
// through `window.rows`.

import { Fragment, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

import { holdRegistry } from '../../src/commands/control.ts';
import { Registry } from '../../src/commands/registry.ts';
import { Label } from '../../src/Label.tsx';
import { setMotion } from '../../src/motion.ts';
import {
  Timeline,
  TimelineChecks,
  TimelineComment,
  TimelineDescription,
  TimelineEvent,
  TimelineForcePush,
  TimelineLink,
  TimelineMoreThreads,
  TimelineName,
  TimelineOlder,
  TimelinePush,
  TimelineReview,
  TimelineThread,
  type TimelineThreadWords,
  TimelineUnread,
} from '../../src/Timeline.tsx';
import { testCommands } from '../../test/commands.ts';

holdRegistry(new Registry({ system: 'mac', commands: testCommands() }));
setMotion('reduce');

const AT = '2026-05-05T10:00:00Z';
const WHEN = { when: 'May 5', at: AT };
const COMMAND = { command: 'overview.nextBlock' };
const nothing = (): void => {};

/** A label as long as GitHub lets one be. */
const LONG_LABEL = 'needs-investigation-by-the-platform-team-and-docs';

/** What a thread's line says at its longest: replies by a long name, and every tag it can have. */
const THREAD: TimelineThreadWords = {
  path: 'pkg/cmd/issue/edit/edit_test.go',
  where: 'line 835',
  words: 'We also need TTY test cases for type and parent prompts.',
  replies: 2,
  last: 'copilot-pull-request-reviewer',
  resolved: true,
  outdated: true,
};

const COMMITS = [
  { oid: '0d64a8d1', headline: 'Rename the parser, move wrap into it and the numbers' },
  { oid: '7e787550', headline: 'Read empty input as no lines' },
];

/** A row of each kind, and more than one where it says more. */
function Rows() {
  return (
    <>
      <TimelineDescription
        author="BagToad"
        {...WHEN}
        edited={AT}
        draft
        body="Adds support for issue types."
        labels={[
          { name: 'external', color: '5319e7' },
          { name: LONG_LABEL, color: '0e8a16' },
        ]}
        reviewers={[
          { login: 'copilot-pull-request-reviewer', state: 'commented' },
          { login: 'a-login-as-long-as-github-lets-one-be-x', state: 'requested' },
        ]}
        menu
      />
      <TimelineOlder count={120} onSee={nothing} menu />
      <TimelinePush actor="cenkalti" {...WHEN} revision="r1" commits={COMMITS} menu />
      <TimelineChecks state="passed" revision="r1" menu />
      <TimelineEvent glyph="link" {...WHEN} data-row="link" menu>
        <TimelineName>scornz</TimelineName> mentioned this in{' '}
        <TimelineLink address="https://github.com/withlo/lo/pull/90">withlo/lo#90</TimelineLink>{' '}
        feat(ui): show a file’s lines as an excerpt, and an overview’s markers in the diff
      </TimelineEvent>
      <TimelineEvent glyph="tag" {...WHEN} menu>
        <TimelineName bot>github-actions</TimelineName> added{' '}
        {['external', 'needs-triage', LONG_LABEL].map((name) => (
          <Fragment key={name}>
            <span className="inline-flex max-w-full py-2 align-middle">
              <Label color="5319e7">{name}</Label>
            </span>{' '}
          </Fragment>
        ))}
      </TimelineEvent>
      <TimelineEvent glyph="branch" {...WHEN} menu>
        <TimelineName>a-login-as-long-as-github-lets-one-be-x</TimelineName> deleted{' '}
        <span className="code-small">
          a_branch_with_a_name_that_has_nowhere_to_break_and_runs_on_and_on
        </span>
      </TimelineEvent>
      <TimelineComment
        author="github-actions"
        bot
        when="22 h ago"
        at={AT}
        edited={AT}
        data-row="edited"
        byAuthor
        body="Thanks for your pull request."
        menu
      />
      <TimelineForcePush
        actor="rozed-bot"
        {...WHEN}
        before="45e4f221"
        after="57cc4a61"
        revision="r2"
        compare={{ from: 'r1', to: 'r2' }}
        commits={COMMITS}
        menu
      />
      <TimelineReview
        author="copilot-pull-request-reviewer"
        bot
        {...WHEN}
        verdict="commented"
        revision="r1"
        body="Three comments."
        comments={{ count: 3, onShowInDiff: nothing }}
        menu
      />
      <TimelineReview
        author="babakks"
        {...WHEN}
        verdict="changes"
        revision="r4"
        dismissed
        body="I went through most of the changes. And found these items."
        under
        menu
      />
      <TimelineThread thread={THREAD} menu />
      <TimelineThread thread={{ ...THREAD, outdated: false, last: 'BagToad' }} menu />
      <TimelineThread thread={{ ...THREAD, resolved: false, outdated: false, replies: 0 }} menu />
      <TimelineThread thread={{ ...THREAD, resolved: false, last: 'BagToad' }} menu />
      <TimelineThread
        thread={{
          ...THREAD,
          path: 'pkg/cmd/pr/shared/TemplateManagerWithLegacyFallback_test.go',
          where: 'lines 1204–1261 · r12',
          replies: 12,
          pending: 3,
        }}
        menu
      />
      <TimelineMoreThreads count={34} unresolved={4} open={false} command={COMMAND} menu />
      <TimelineUnread count={12} onRetry={nothing} last menu />
      <TimelineEvent glyph="merged" tone="merged" {...WHEN} menu>
        <TimelineName>BagToad</TimelineName> merged this
      </TimelineEvent>
    </>
  );
}

const root = createRoot(document.getElementById('root')!);

/** Draws `children` at once: React would do it when it gets to it, frames late on a slow machine. */
function draw(width: number, children: ReactNode, height = 800): void {
  const drawn = (
    <div className="lo-app bg-bg text-fg">
      <div
        id="pane"
        className="gutter-stable overflow-y-auto"
        style={{ height: `${height}px`, width: `${width}px` }}
      >
        <Timeline links={{ commit: (oid) => oid, follow: nothing }}>{children}</Timeline>
      </div>
    </div>
  );
  flushSync(() => root.render(drawn));
}

const pane = (): HTMLElement => document.getElementById('pane')!;

const rectOf = (element: Element): DOMRect => element.getBoundingClientRect();

/** The middle of the first words of row head `head`. */
function firstLine(head: Element): number {
  const range = document.createRange();
  const text = document
    .createTreeWalker(head.querySelector('.row-head-words')!, NodeFilter.SHOW_TEXT)
    .nextNode()!;
  range.setStart(text, 0);
  range.setEnd(text, 1);
  const { top, bottom } = range.getBoundingClientRect();
  return (top + bottom) / 2;
}

/** The threads' lines, as `Threads` last drew them. */
let lines: TimelineThreadWords[] = [];

function Threads() {
  return lines.map((thread, index) => <TimelineThread key={index} thread={thread} menu />);
}

/** The files the threads under each review are in, as `Reviews` last drew them, by their review. */
let reviews: Record<string, readonly string[]> = {};

function Reviews() {
  return Object.entries(reviews).flatMap(([review, files]) =>
    files.map((path) => (
      <TimelineThread
        key={`${review}/${path}`}
        review={review}
        thread={{ ...THREAD, path, outdated: false }}
        menu
      />
    )),
  );
}

/** What thread's line `row` gave up, what's still heard of it, and how its file's name shows. */
function lineOf(row: Element) {
  const name = row.querySelector('bdi')!;
  const box = rectOf(name.parentElement!);
  return {
    gaveUp: row.getAttribute('data-gave-up') ?? '',
    says: row.textContent,
    // The room it has, of which it takes as much as holds whole letters.
    name: rectOf(name.closest('[data-cuts]')!).width,
    // How far its end is from its place's: none, where a name cut short is cut at its start.
    nameEnd: Math.abs(rectOf(name).right - box.right),
    // How many of its letters its place has room for.
    letters: (box.width / rectOf(name).width) * name.textContent.length,
  };
}

const allLines = (): Element[] => [...document.querySelectorAll('.tl-under .give-up')];

const rows = {
  /** Draws a row of each kind in a pane `width` wide, tall enough for all of them. */
  async draw(width: number): Promise<void> {
    draw(width, <Rows />, 2400);
    await window.waits.frames('the rows drawn', 3);
  },
  /** Each box that holds more than it shows sideways: the pane, a card, a row's head or a line. */
  over(): string[] {
    return [pane(), ...document.querySelectorAll('li .rounded-md, .row-head, .tl-under .give-up')]
      .filter((box) => box.scrollWidth > box.clientWidth)
      .map((box) => `${box.className}: ${box.textContent.slice(0, 40)}`);
  },
  /** How many lines each row marked `data-row` says its words on, and where it says when. */
  heads(): Record<string, { lines: number; when: 'first' | 'under' }> {
    return Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>('[data-row]')].map((row) => {
        const head = row.querySelector('.row-head')!;
        const words = head.querySelector('.row-head-words')!;
        const { top, bottom, height } = rectOf(head.querySelector('.row-head-end')!);
        const beside = Math.abs((top + bottom) / 2 - firstLine(head)) < height / 2;
        const tall = Number.parseFloat(getComputedStyle(words).lineHeight);
        return [
          row.dataset.row!,
          {
            lines: Math.floor(rectOf(words).height / tall),
            when: beside ? 'first' : 'under',
          } as const,
        ];
      }),
    );
  },
  /** The most an event's marker is off the middle of its words' first line. */
  markerOff(): number {
    return Math.max(
      ...[...document.querySelectorAll('li > div > .row-head')].map((head) => {
        const { top, bottom } = rectOf(head.closest('li')!.querySelector('.tl-marker')!);
        return Math.abs((top + bottom) / 2 - firstLine(head));
      }),
    );
  },
  /** Draws `count` threads' lines in a pane `width` wide. */
  async threads(count: number, width: number): Promise<void> {
    lines = Array.from({ length: count }, () => THREAD);
    draw(width, <Threads />);
    await window.waits.frames('the lines drawn', 3);
  },
  /**
   * Draws a line for a thread in each file of `under`, by its review, in a pane `width` wide: what
   * each has given up in the first frame they're painted in.
   */
  async reviews(width: number, under: Record<string, readonly string[]>): Promise<string[]> {
    reviews = under;
    draw(width, <Reviews />);
    await window.waits.frames('the reviews’ lines painted', 2);
    return allLines().map((row) => lineOf(row).gaveUp);
  },
  /** The first line, once the pane is `width` wide, with nothing drawn again. */
  async first(width: number) {
    pane().style.width = `${width}px`;
    await window.waits.frames(`the line laid out ${width} px wide`, 2);
    return lineOf(allLines()[0]!);
  },
  /**
   * How much wider than the pane, once it's `width` wide, what's in it is in any frame until the
   * last line is fitted.
   */
  async spare(width: number): Promise<number> {
    pane().style.width = `${width}px`;
    let spare = 0;
    while (rows.last() === '') {
      await window.waits.frames(`the last line fitted ${width} px wide`);
      spare = Math.max(spare, pane().scrollWidth - pane().clientWidth);
    }
    return spare;
  },
  /** What the last line has given up. */
  last: (): string => lineOf(allLines().at(-1)!).gaveUp,
  /**
   * The first line says only a short name and its words, drawn again: what it has given up by the
   * next frame.
   */
  async firstSaysLess(): Promise<string> {
    const said = { path: 'edit.go', where: 'file', words: THREAD.words };
    lines = [{ ...said, replies: 0, resolved: false }, ...lines.slice(1)];
    draw(pane().offsetWidth, <Threads />);
    await window.waits.frames('the first line fitted');
    return lineOf(allLines()[0]!).gaveUp;
  },
};

declare global {
  interface Window {
    rows: typeof rows;
  }
}

window.rows = rows;
