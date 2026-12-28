import { useWaited } from './Loading.tsx';
import { Spinner } from './Spinner.tsx';

/** How a comment of yours, or an edit of one, on its way to GitHub stands. */
export interface CommentGoing {
  /** When it was sent, as `Date.now()` gives it: a quick answer shows no wait. */
  since: number;
  /** Its answer was lost, and Lo is looking for it: it may be there. */
  checking?: boolean | undefined;
  /** It's an edit, of a comment GitHub has. */
  edit?: boolean | undefined;
}

export interface CommentTimeProps {
  /** How long ago it was written, as its card says it: "2 d ago". */
  when: string;
  /** How it stands on its way to GitHub, until GitHub has it. */
  going?: CommentGoing | undefined;
}

/**
 * When a comment was written, or, for one of yours on its way to GitHub, how it stands: nothing for
 * its first moment, then a spinner in the room its time takes, so nothing moves as its time comes;
 * and "Checking…" once its answer was lost.
 */
export function CommentTime({ when, going }: CommentTimeProps) {
  if (going === undefined) return <time>{when}</time>;
  if (going.checking === true) return <span>Checking…</span>;
  return (
    <span className="relative inline-block">
      <span aria-hidden="true" className="invisible">
        {when}
      </span>
      <OnItsWay since={going.since} edit={going.edit} />
    </span>
  );
}

/** What stands in a comment's time's room while it's on its way, once that has taken a moment. */
function OnItsWay({ since, edit = false }: Pick<CommentGoing, 'since' | 'edit'>) {
  const waited = useWaited(since);
  return (
    <>
      <span className="sr-only">{edit ? 'Saving…' : 'Sending…'}</span>
      {waited && (
        <span className="absolute inset-y-0 start-0 inline-flex items-center">
          <Spinner />
        </span>
      )}
    </>
  );
}
