// What a comment box shows in its preview, in the diff and outside it, as the submit dialog's
// summary: its text as GitHub would render it, made by the background process, with the pull
// request's repository as what references refer to.

import { EmptyState } from '@lo/ui';
import { Markdown, type Followed } from '@lo/ui/markdown';
import { useEffect, useState, type ReactNode } from 'react';

import { followLink } from '../../open/window/shared.ts';
import { usePostMedia } from '../../tab/window/shared.ts';
import type { Rendered } from '../jobs.ts';
import type { PostPull } from './Post.tsx';
import { treeOf } from './store.ts';

export interface PreviewProps {
  /** The view of a pull request's tab the box is in, whose account loads its images and videos. */
  readonly view: string;
  /** The text, in Markdown. */
  readonly text: string;
  /** The pull request it's on, which its references and relative links are read against. */
  readonly pull: PostPull;
  /** The lines a suggested change in it replaces, as the diff shows them, where known. */
  readonly replaced?: string | undefined;
}

/** Follows a link in the preview, as in the comment it will be. */
function follow(target: Followed) {
  return target.kind === 'web' ? followLink(target.url) : undefined;
}

export function Preview({ view, text, pull, replaced }: PreviewProps): ReactNode {
  const [rendered, setRendered] = useState<{ text: string; rendered: Rendered }>();
  const { owner, repo, number } = pull;
  const media = usePostMedia(view);
  useEffect(() => {
    const stop = new AbortController();
    treeOf(text, { owner, repo, number })
      .then((tree) => {
        if (!stop.signal.aborted) setRendered({ text, rendered: tree });
      })
      .catch((error: unknown) => {
        if (!stop.signal.aborted) console.error("Lo couldn't draw a preview:", error);
      });
    return () => stop.abort();
  }, [text, owner, repo, number]);
  if (text.trim() === '') {
    return (
      <div className="px-12 py-8">
        <EmptyState fit="row" icon="eye" title="Nothing to preview" />
      </div>
    );
  }
  return (
    <div className="px-12 py-8">
      {rendered?.text === text ? (
        <Markdown
          tree={rendered.rendered.tree}
          onFollow={follow}
          {...media}
          replaced={replaced}
          className="lo-prose lo-prose--comment read-comment"
        />
      ) : (
        <p className="whitespace-pre-wrap">{text}</p>
      )}
    </div>
  );
}
