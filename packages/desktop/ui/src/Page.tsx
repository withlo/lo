import type { ReactNode } from 'react';

import { Swap } from './Collapse.tsx';
import { ago } from './formats.ts';
import { ConnectionChip, type HeaderConnection } from './PRHeader.tsx';
import { Skeleton } from './Spinner.tsx';
import { StatusItem, type StatusDetails } from './StatusBar.tsx';

export interface PageProps {
  /** What the page is, its heading: "Glossary". */
  title: string;
  /** How it stands with GitHub: shown only when the connection isn't as usual. */
  connection?: HeaderConnection | undefined;
  /** Who it acts as, at the title's end: an `AccountButton`, or for every account's, how many. */
  account: ReactNode;
  /**
   * What it's about, under its title: its repo, and how many of what. It wraps, and is never cut.
   * None where its title says it all.
   */
  facts?: ReactNode;
  /** One row of controls over the body: a filter, or a switch of what it shows. */
  tools?: ReactNode;
  /** Names what the body shows: `reading`, `list`, `none`. What's shown fades in as it changes. */
  shows: string;
  /**
   * The body isn't read yet, and what it holds is its skeletons: a skeleton line stands for the
   * facts, and the body is busy and cuts the skeletons off at its foot.
   */
  waiting?: boolean | undefined;
  /** What the body holds fills it: an `EmptyState` or a `Problem` in its content's place. */
  fills?: boolean | undefined;
  /** Its rows, which scroll under the head. */
  children: ReactNode;
}

/**
 * What fills a tab that isn't a pull request's and has no panels, as a repo's glossary, a merge
 * queue and the recent pull requests: no header and no sheet, the ground from the tab strip to the
 * status bar, in one column. Its head doesn't scroll: its title, with how it stands with GitHub and
 * the account at the end, what it's about, and its controls. The head shows whatever the body does,
 * so the account is there on a page that can't be read. Its body scrolls under it. Room is kept for
 * the scrollbar in both, so they line up and nothing moves as it comes. A press on it anywhere but on
 * a control goes to what holds it, for its list to take the keys.
 */
export function Page({
  title,
  connection,
  account,
  facts,
  tools,
  shows,
  waiting = false,
  fills = false,
  children,
}: PageProps) {
  return (
    <div data-lo-page="" className="flex min-h-0 flex-1 flex-col bg-bg">
      <header className="flex-none gutter-stable overflow-hidden page-inset">
        <div className="mx-auto w-full max-w-timeline-w pt-16 pb-12">
          {/* It has room for the account whole, which never gives up its name. */}
          <div className="give-up flex h-control-h min-w-0 items-center gap-12">
            <h1 className="m-0 min-w-0 truncate text-title">{title}</h1>
            <span className="min-w-8 flex-1" />
            {connection !== undefined && <ConnectionChip connection={connection} />}
            {account}
          </div>
          {facts !== undefined && (
            <Swap
              id={waiting ? 'waiting' : 'known'}
              className="mt-4 wrap-anywhere text-fg-muted text-small"
            >
              {waiting ? (
                <div className="flex h-1lh items-center">
                  <Skeleton className="w-2/5" />
                </div>
              ) : (
                facts
              )}
            </Swap>
          )}
          {tools !== undefined && (
            // What doesn't fit scrolls sideways in its row, so the head never does. The row's room
            // clears a ring at its edges.
            <div data-lo-page-tools="" className="-mx-4 mt-12 -mb-4 scroll-quiet p-4">
              <div className="flex h-control-h min-w-0 items-center gap-8">{tools}</div>
            </div>
          )}
        </div>
      </header>
      <div
        data-lo-page-body=""
        className={`relative min-h-0 flex-1 gutter-stable page-inset ${waiting ? 'overflow-hidden' : 'overflow-auto'}`}
        aria-busy={waiting || undefined}
      >
        <Swap
          id={shows}
          className={fills ? 'h-full' : `mx-auto w-full max-w-timeline-w ${waiting ? '' : 'pb-64'}`}
        >
          {children}
        </Swap>
      </div>
    </div>
  );
}

/** What a `Page`'s last check failed with, as its status item says it. */
export interface PageFailure {
  /** What couldn't be checked, in a word or two: "Merge queue". */
  label: string;
  /** The `Problem` the item opens, in its `details` layout. */
  details: StatusDetails;
  /** Where its details are put in the page: an element inside `.lo-app`. */
  container?: HTMLElement | null | undefined;
}

/**
 * The start of a `Page`'s status bar: when what it shows was last checked, from the first check on,
 * and after it, so nothing moves as it comes, one item in red while the last check failed. It names
 * no account: the page's head does.
 */
export function PageStatus({
  checkedAt,
  now,
  failed,
}: {
  checkedAt: number | null;
  now: number;
  failed?: PageFailure | undefined;
}) {
  return (
    // Never shrunk: the hints at the bar's end give way to it.
    <span className="flex flex-none items-center gap-2">
      {checkedAt !== null && <StatusItem>{`Checked ${ago(checkedAt, now)}`}</StatusItem>}
      {failed !== undefined && (
        <StatusItem ball="failed" container={failed.container} details={failed.details}>
          {failed.label}
        </StatusItem>
      )}
    </span>
  );
}
