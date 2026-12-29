import { useWaited } from './Loading.tsx';
import { Spinner } from './Spinner.tsx';
import { Time } from './Time.tsx';

/** How a comment or a review of yours, or an edit of a comment, on its way to GitHub stands. */
export interface CommentGoing {
  /** When it was sent, as `Date.now()` gives it: a quick answer shows no wait. */
  since: number;
  /** It goes once a file in it has uploaded, which can take minutes. */
  uploading?: boolean | undefined;
  /** It goes after your review, which waits for a comment in it, and can for minutes. */
  after?: boolean | undefined;
  /** Its answer was lost, and Lo is looking for it: it may be there. */
  checking?: boolean | undefined;
  /** It's an edit, of a comment GitHub has. */
  edit?: boolean | undefined;
  /** It's a review. */
  review?: boolean | undefined;
}

export interface CommentTimeProps {
  /** How long ago it was written, as its card says it: "2 d ago". */
  when: string;
  /** When, in ISO 8601, which its tooltip says. */
  at: string;
  /** How it stands on its way to GitHub, until GitHub has it. */
  going?: CommentGoing | undefined;
}

/**
 * When a comment or a review was written, or, for yours on its way to GitHub, how it stands: nothing
 * for its first moment, then a spinner in the room its time takes, so nothing moves as its time
 * comes, or "Uploading…" while it waits for a file, and "After your review" while it waits for that;
 * and "Checking…" once its answer was lost.
 */
export function CommentTime({ when, at, going }: CommentTimeProps) {
  if (going === undefined) return <Time at={at}>{when}</Time>;
  if (going.checking === true) return <span>Checking…</span>;
  if (going.after === true && going.uploading !== true) return <span>After your review</span>;
  return <OnItsWay when={when} going={going} />;
}

/** What stands in a comment's time's room while it's on its way, once that has taken a moment. */
function OnItsWay({ when, going }: { when: string; going: CommentGoing }) {
  const { since, uploading = false, edit = false, review = false } = going;
  const waited = useWaited(since);
  if (uploading && waited) return <span>Uploading…</span>;
  const says = edit ? 'Saving…' : review ? 'Submitting…' : 'Sending…';
  return (
    <span className="relative inline-block">
      <span aria-hidden="true" className="invisible">
        {when}
      </span>
      <span className="sr-only">{uploading ? 'Uploading…' : says}</span>
      {waited && (
        <span className="absolute inset-y-0 start-0 inline-flex items-center">
          <Spinner />
        </span>
      )}
    </span>
  );
}
