import { cassette } from '@lo/testing';
import { expect, test } from 'vitest';

import { unchecked } from '../json.ts';
import type { MergeFacts } from '../merge.ts';
import type { PullRequestCheck } from '../queries.ts';
import type { PullRequestSidebar } from '../sidebar.ts';
import type { ReviewThreadList } from '../threads.ts';
import type { PullRequestTimeline } from '../timeline.ts';
import {
  changedBefore,
  MERGE_FACTS,
  PENDING_REVIEW,
  PULL_REQUEST_SIDEBAR,
  PUSH_HISTORY,
  REVIEW_THREADS,
  STACK_LAYERS,
  stamp,
  stampDate,
  TIMELINE,
  type AnyReadKind,
} from './reads.ts';

/** The check as JSON, edited freely. */
// oxlint-disable-next-line typescript/no-explicit-any
type Json = Record<string, any>;

/** PR #1's recorded check, with a thread and a pending review of yours, each with a comment. */
function check(): Json {
  const [recorded] = cassette('graphql_pull_request_check_1').interactions;
  const body: Json = JSON.parse(JSON.stringify(recorded?.interaction.response.body ?? {}));
  const pull: Json = body.data.repository.pullRequest;
  pull.reviewThreads = {
    totalCount: 1,
    nodes: [{ isResolved: false, comments: { totalCount: 1 } }],
  };
  pull.viewerPendingReview = { nodes: [{ viewerDidAuthor: true, comments: { totalCount: 1 } }] };
  return pull;
}

/** Which of the review threads, your pending review and the timeline `edit` reads again. */
function readAgain(edit: (check: Json) => void): [boolean, boolean, boolean] {
  const before = check();
  const after = structuredClone(before);
  edit(after);
  const changed = (watched: readonly string[]) => stamp(before, watched) !== stamp(after, watched);
  return [
    changed(REVIEW_THREADS.watched),
    changed(PENDING_REVIEW.watched),
    changed(TIMELINE.watched),
  ];
}

const LATER = '2026-11-07T12:00:00Z';

/** The check's counts of check runs by state, with `inProgress` running and `success` passed. */
function counts(inProgress: number, success: number) {
  return {
    contexts: {
      checkRunCountsByState: [
        { state: 'IN_PROGRESS', count: inProgress },
        { state: 'SUCCESS', count: success },
      ],
      statusContextCountsByState: [{ state: 'PENDING', count: 0 }],
    },
  };
}

test('every kept read watches fields the check has', () => {
  const pull = check();
  for (const kind of [
    PUSH_HISTORY,
    STACK_LAYERS,
    REVIEW_THREADS,
    PENDING_REVIEW,
    TIMELINE,
    MERGE_FACTS,
    PULL_REQUEST_SIDEBAR,
  ]) {
    for (const pointer of kind.watched) {
      expect.soft(stamp(pull, [pointer])).not.toBe('<absent>');
    }
  }
});

test('threads your pending review and the timeline are read again only when they change', () => {
  // Someone mentions the pull request elsewhere: only the whole timeline moves.
  const mentioned = readAgain((pull) => {
    pull.timelineItems.updatedAt = LATER;
    pull.timelineItems.totalCount += 1;
  });
  expect(mentioned).toEqual([false, false, false]);
  // A comment on the pull request, or a label.
  const commented = readAgain((pull) => {
    pull.comments.totalCount += 1;
    pull.timelineEvents.filteredCount += 1;
    pull.timelineEvents.updatedAt = LATER;
  });
  expect(commented).toEqual([false, false, true]);
  // The newest item's time moves alone: an item added as another was deleted.
  expect(readAgain((pull) => (pull.timelineEvents.updatedAt = LATER))).toEqual([
    false,
    false,
    true,
  ]);
  // A comment edited: only the pull request's own time moves.
  expect(readAgain((pull) => (pull.updatedAt = LATER))).toEqual([false, false, true]);
  // Checks start on the latest commit, and the description is edited.
  expect(readAgain((pull) => (pull.statusCheckRollup = { state: 'PENDING' }))).toEqual([
    false,
    false,
    true,
  ]);
  expect(readAgain((pull) => (pull.lastEditedAt = LATER))).toEqual([false, false, true]);
  // A reply, posted at once: a review of its own, in the timeline too.
  const replied = readAgain((pull) => {
    pull.reviewThreads.nodes[0].comments.totalCount += 1;
    pull.reviews.totalCount += 1;
    pull.submittedReviews.totalCount += 1;
    pull.timelineEvents.filteredCount += 1;
    pull.timelineEvents.updatedAt = LATER;
  });
  expect(replied).toEqual([true, false, true]);
  // A thread resolved, or a push.
  expect(readAgain((pull) => (pull.reviewThreads.nodes[0].isResolved = true))).toEqual([
    true,
    false,
    false,
  ]);
  const pushed = readAgain((pull) => {
    pull.headRefOid = 'c7f30e9b1a5d7c3e9f1b5d7a3c9e1f5b7d3a9c62';
    pull.timelineEvents.filteredCount += 1;
  });
  expect(pushed).toEqual([true, false, true]);
  // You add to your pending review, from Lo or from GitHub's web pages: the threads hold your
  // pending comments too.
  const pending = readAgain((pull) => {
    pull.viewerPendingReview.nodes[0].comments.totalCount += 1;
  });
  expect(pending).toEqual([true, true, false]);
  // You delete it.
  expect(readAgain((pull) => (pull.viewerPendingReview.nodes = []))).toEqual([true, true, false]);
  // You submit it: its comments are posted, though no count of the threads moves.
  const submitted = readAgain((pull) => {
    pull.viewerPendingReview.nodes = [];
    pull.submittedReviews.totalCount += 1;
    pull.timelineEvents.filteredCount += 1;
    pull.timelineEvents.updatedAt = LATER;
  });
  expect(submitted).toEqual([true, true, true]);
});

test('what decides a merge is read again when github may decide otherwise', () => {
  const before = check();
  const changed = (edit: (pull: Json) => void) => {
    const after = structuredClone(before);
    edit(after);
    return stamp(before, MERGE_FACTS.watched) !== stamp(after, MERGE_FACTS.watched);
  };

  // Someone mentions the pull request elsewhere, or edits its description.
  expect(changed((pull) => (pull.timelineItems.totalCount += 1))).toBe(false);
  expect(changed((pull) => (pull.lastEditedAt = LATER))).toBe(false);
  const edits: ((pull: Json) => void)[] = [
    // A push, or GitHub working out mergeability again.
    (pull) => (pull.headRefOid = 'c7f30e9b1a5d7c3e9f1b5d7a3c9e1f5b7d3a9c62'),
    (pull) => (pull.mergeStateStatus = 'DIRTY'),
    // The base moves on, or another one is picked.
    (pull) => (pull.baseRefOid = 'd4c3b2a1d4c3b2a1d4c3b2a1d4c3b2a1d4c3b2a1'),
    (pull) => (pull.baseRefName = 'release'),
    // A review, a check, a thread resolved, the queue, the draft.
    (pull) => (pull.submittedReviews.totalCount += 1),
    (pull) => (pull.statusCheckRollup = { state: 'FAILURE' }),
    (pull) => (pull.reviewThreads.nodes[0].isResolved = true),
    (pull) => (pull.mergeQueueEntry = { position: 1 }),
    (pull) => (pull.isDraft = true),
    // Your pending review, which approve and ship submits.
    (pull) => (pull.viewerPendingReview.nodes = []),
    // A review requested, auto-merge turned on, or a comment.
    (pull) => (pull.timelineEvents.filteredCount += 1),
  ];
  for (const edit of edits) expect(changed(edit)).toBe(true);

  // A required check finishes while others still run: the combined state stays pending, and only
  // the counts move. Only the merge read is read again.
  const running = structuredClone(before);
  running.statusCheckRollup = { state: 'PENDING' };
  running.checkCounts = counts(2, 1);
  const finished = structuredClone(running);
  finished.checkCounts = counts(1, 2);
  const moved = (watched: readonly string[]) =>
    stamp(running, watched) !== stamp(finished, watched);
  expect(moved(MERGE_FACTS.watched)).toBe(true);
  for (const kind of [
    PUSH_HISTORY,
    STACK_LAYERS,
    REVIEW_THREADS,
    PENDING_REVIEW,
    TIMELINE,
    PULL_REQUEST_SIDEBAR,
  ]) {
    expect.soft(moved(kind.watched)).toBe(false);
  }
});

/** {@link check}, with its head's checks passed, a review asked for and the pull request queued. */
function checked(): Json {
  const pull = check();
  pull.statusCheckRollup = { state: 'SUCCESS' };
  pull.checkCounts = counts(0, 3);
  pull.reviewDecision = 'REVIEW_REQUIRED';
  pull.mergeQueueEntry = { state: 'QUEUED', position: 2 };
  return pull;
}

/** Whether the first read of each kind that goes beside the check, all as {@link checked}, is as `now` has it. */
function agreeing(now: Json): Map<AnyReadKind, boolean | undefined> {
  const pull = checked();
  const against = unchecked<PullRequestCheck>(now);
  const threads = unchecked<ReviewThreadList>({
    nodes: [{ isResolved: false, comments: { totalCount: 1, nodes: [{ state: 'PENDING' }] } }],
    missing: 0,
  });
  const timeline = unchecked<PullRequestTimeline>({
    description: { lastEditedAt: undefined },
    items: [{ item: { kind: 'commit', commit: { oid: pull.headRefOid, checks: 'SUCCESS' } } }],
    shownUpdatedAt: pull.timelineEvents.updatedAt,
  });
  const facts = unchecked<MergeFacts>({
    pullRequest: {
      state: 'OPEN',
      draft: false,
      head: pull.headRefOid,
      base: pull.baseRefName,
      reviewDecision: 'REVIEW_REQUIRED',
      mergeState: pull.mergeStateStatus,
      queuePosition: 2,
      unresolvedThreads: 1,
      pendingReview: { comments: { totalCount: 1 } },
      checkCounts: counts(0, 3),
    },
  });
  return new Map<AnyReadKind, boolean | undefined>([
    [REVIEW_THREADS, REVIEW_THREADS.agrees?.(threads, against)],
    [TIMELINE, TIMELINE.agrees?.(timeline, against)],
    [
      PULL_REQUEST_SIDEBAR,
      PULL_REQUEST_SIDEBAR.agrees?.(unchecked<PullRequestSidebar>({ isDraft: false }), against),
    ],
    [MERGE_FACTS, MERGE_FACTS.agrees?.(facts, against)],
  ]);
}

/** The JSON pointers to each value within `value`, which `pointer` names, that holds no others. */
function fieldsIn(value: unknown, pointer: string): string[] {
  if (typeof value !== 'object' || value === null) return [pointer];
  return Object.entries(value).flatMap(([key, each]) => fieldsIn(each, `${pointer}/${key}`));
}

/** The value `pointer` names in `pull`, and what holds it. */
function within(pull: Json, pointer: string): { holder: Json; name: string } {
  const names = pointer.slice(1).split('/');
  const name = names.pop() ?? '';
  return { holder: names.reduce<Json>((found, each) => found[each], pull), name };
}

/** {@link checked}, with the field `pointer` names saying otherwise, and nothing else. */
function otherwise(pointer: string): Json {
  const pull = checked();
  const { holder, name } = within(pull, pointer);
  const value: unknown = holder[name];
  if (typeof value === 'number') holder[name] = value + 1;
  else holder[name] = typeof value === 'boolean' ? !value : 'OTHER';
  return pull;
}

/**
 * The fields each kind watches that its first read isn't compared with, and what tells of a change to
 * each. A kind that watches one more has to compare it, or say so here.
 */
const NOT_COMPARED = new Map([
  [
    REVIEW_THREADS.name,
    {
      '/headRefOid': 'the pull request’s own date, seconds after a push',
      '/viewerPendingReview/nodes/0/viewerDidAuthor': 'always yours',
    },
  ],
  [
    TIMELINE.name,
    {
      '/timelineEvents/filteredCount': 'an item added has a date, and one removed moves the next',
      '/updatedAt': 'a date',
    },
  ],
  [
    PULL_REQUEST_SIDEBAR.name,
    {
      '/updatedAt': 'a date',
      '/timelineEvents/filteredCount': 'as for the timeline',
      '/timelineEvents/updatedAt': 'a date',
      '/submittedReviews/totalCount': 'a review is an item of the timeline',
    },
  ],
  [
    MERGE_FACTS.name,
    {
      '/baseRefOid': 'moves only with the head and the base branch’s name, which are compared',
      '/statusCheckRollup/state': 'follows from the counts of checks, and isn’t in the read',
      '/mergeQueueEntry/state': 'isn’t in the read',
      '/submittedReviews/totalCount': 'a review is an item of the timeline',
      '/reviewThreads/totalCount': 'it has how many are unresolved, which is compared',
      '/reviewThreads/nodes/0/comments/totalCount': 'a reply changes nothing it has',
      '/viewerPendingReview/nodes/0/viewerDidAuthor': 'always yours',
      '/timelineEvents/filteredCount': 'as for the timeline',
    },
  ],
]);

test('a first read is compared with each field of the check it watches, but for those something else tells of', () => {
  expect([...agreeing(checked()).values()]).toEqual([true, true, true, true]);
  for (const kind of agreeing(checked()).keys()) {
    const fields = kind.watched.flatMap((pointer) => {
      const { holder, name } = within(checked(), pointer);
      return fieldsIn(holder[name], pointer);
    });
    const same = fields.filter((pointer) => agreeing(otherwise(pointer)).get(kind));
    expect.soft(same, kind.name).toEqual(Object.keys(NOT_COMPARED.get(kind.name) ?? {}));
  }
});

/** Whether a read sent half a second after noon has the last change of the check with `edit` made. */
function dated(edit: (pull: Json) => void): boolean {
  const pull = checked();
  edit(pull);
  return changedBefore(unchecked<PullRequestCheck>(pull), Date.parse('2026-11-07T12:00:00.500Z'));
}

test('a first read has a change github dates to well before it was sent', () => {
  const at = (time: string) => dated((pull) => (pull.updatedAt = `2026-11-07T${time}Z`));
  expect([at('11:50:00'), at('11:59:59'), at('12:00:00'), at('12:00:03')]).toEqual([
    true,
    // Not every one of GitHub's servers may have had it yet.
    false,
    // Its dates are cut to the second, so this may be of after it.
    false,
    false,
  ]);
  // An item of the timeline has its date before the pull request does.
  expect(dated((pull) => (pull.timelineEvents.updatedAt = '2026-11-07T12:00:01Z'))).toBe(false);
});

test('a timeline is from before a check that dates something newer in it', () => {
  const [newest, before, after] = [LATER, '2026-11-07T11:59:59Z', '2026-11-07T12:00:01Z'];
  const pull = unchecked<PullRequestCheck>({ timelineEvents: { updatedAt: newest } });
  const predates = (shownUpdatedAt: string) =>
    TIMELINE.predates?.(unchecked<PullRequestTimeline>({ shownUpdatedAt }), pull);
  expect([before, newest, after].map(predates)).toEqual([true, false, false]);
});

test('a stamp says when the pull request last changed, where it has that', () => {
  const pull = { headRefOid: 'abc', updatedAt: '2026-11-07T12:00:00Z' };
  const said = (watched: string[], of: Json = pull) => stampDate(stamp(of, watched), watched);
  expect(said(['/headRefOid', '/updatedAt'])).toBe(Date.parse('2026-11-07T12:00:00Z'));
  expect(said(['/headRefOid'])).toBeUndefined();
  expect(said(['/updatedAt'], {})).toBeUndefined();
  expect(stampDate(undefined, ['/updatedAt'])).toBeUndefined();
});

test('a stamp holds the watched fields values', () => {
  const pull = { headRefOid: 'abc', reviews: { totalCount: 9 } };
  expect(stamp(pull, ['/headRefOid', '/reviews/totalCount'])).toBe('"abc"\n9');
  // A field the check doesn't have isn't a null one.
  expect(stamp(pull, ['/nope'])).toBe('<absent>');
  expect(stamp({ nope: null }, ['/nope'])).toBe('null');
});
