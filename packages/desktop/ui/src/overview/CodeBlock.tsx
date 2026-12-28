/**
 * A code block's frame, and how it draws whatever it shows: the file and lines it points at in its
 * head, and under it the code, or what it says in the code's place. The code is real code, which
 * whoever has it draws; a plain fenced block is never code from the pull request, and draws as an
 * illustration.
 */

import { useRef, type ReactNode, type Ref } from 'react';

import type { CodeRange } from '@lo/artifact';
import type { Code } from '@lo/markdown';

import { unsearched } from '../find.ts';
import { useGiveUp } from '../giveUp.ts';
import { Icon } from '../Icon.tsx';
import { lineRange } from './placeholders.tsx';
import { ExcerptSpace } from './space.tsx';

/**
 * How a code block draws: its code, the file or lines it names missing (`unresolved`), or its
 * commit gone (`missing`).
 */
export type CodeBlockVariant = 'code' | 'unresolved' | 'missing';

/** A path, its file's name set apart. */
export function PathName({ path }: { path: string }) {
  const slash = path.lastIndexOf('/');
  return (
    <>
      {path.slice(0, slash + 1)}
      <b>{path.slice(slash + 1)}</b>
    </>
  );
}

/**
 * A code block: the file and lines `target` names, with what the reader can do about them,
 * `actions`, in its head, where they stay whatever happens to the body; under them, `flag`, when
 * lines it shows changed since (a {@link CodeFlag}); and under that, `children`.
 */
export function CodeBlock({
  target,
  variant = 'code',
  actions,
  flag,
  children,
}: {
  target: CodeRange;
  variant?: CodeBlockVariant | undefined;
  actions?: ReactNode;
  flag?: ReactNode;
  children: ReactNode;
}) {
  const className = variant === 'code' ? 'lo-codeblock' : `lo-codeblock lo-codeblock--${variant}`;
  return (
    <div className={className}>
      <div className="lo-codeblock__head">
        <span className="lo-codeblock__where">
          <span className="lo-codeblock__path">
            <PathName path={target.path} />
          </span>
          <span className="lo-codeblock__lines">{lineRange(target.lines)}</span>
        </span>
        {actions !== undefined && <span className="lo-codeblock__actions">{actions}</span>}
      </div>
      {flag}
      {children}
    </div>
  );
}

/** What a code block's flag gives up where it's narrow: its button beside its text, for a column. */
const FLAG_STEPS = ['beside'] as const;

/**
 * Under a code block's head, when lines it shows changed since the commit it shows: which, in
 * `children`, and the way to the comparison, `action`, at the line's end while the text shows whole
 * beside it. Where it doesn't, measured as `OutOfDate` measures, it's one column: the icon centred
 * on the first line, the text wrapping, and the button under its last line, on the text's left edge.
 * Given `widest`, its text and action at their widest, it's laid out for those whatever it says, as
 * `OutOfDate` is: its layout and its height depend on its width alone.
 */
export function CodeFlag({
  children,
  action,
  widest,
}: {
  children: ReactNode;
  action?: ReactNode;
  /**
   * What its text and action say at their widest, as they say the commits by their short ids
   * before the revisions are named: drawn out of sight under them, holding their room.
   */
  widest?: { readonly text: ReactNode; readonly action?: ReactNode } | undefined;
}) {
  const row = useRef<HTMLDivElement>(null);
  useGiveUp(row, FLAG_STEPS);
  return (
    <div ref={row} className="lo-codeblock__flag" role="note" data-lo-code-flag="">
      <Icon name="triangle-exclamation-point" size={12} />
      {/* Beside the button only while it shows whole, and its widest would. */}
      <span className="lo-codeblock__flagwords">
        <span className="lo-codeblock__flagtext" data-fit="">
          {children}
        </span>
        {widest !== undefined && (
          <span
            aria-hidden="true"
            className="lo-codeblock__flagtext lo-codeblock__widest"
            data-fit=""
          >
            {widest.text}
          </span>
        )}
      </span>
      {action !== undefined && (
        <span className="lo-codeblock__flagaction">
          <span className="lo-codeblock__flagbutton">{action}</span>
          {widest?.action !== undefined && (
            <span
              aria-hidden="true"
              inert
              className="lo-codeblock__flagbutton lo-codeblock__widest"
            >
              {widest.action}
            </span>
          )}
        </span>
      )}
    </div>
  );
}

/**
 * Where a code block's code goes: from the start at least as tall as an excerpt of `rows` lines,
 * whatever it holds until the code comes, so code that doesn't wrap and adds no lines moves
 * nothing as it comes.
 */
export function CodeBody({
  rows,
  children,
  ref,
}: {
  rows: number;
  children?: ReactNode;
  ref?: Ref<HTMLDivElement> | undefined;
}) {
  return (
    <div ref={ref} className="lo-codeblock__body">
      <div className="lo-codeblock__space">
        <ExcerptSpace rows={rows} />
      </div>
      {children}
    </div>
  );
}

/**
 * How lines of code in `body`, a {@link CodeBody}, are drawn, in words: their face, their size and
 * height, and how many of the screen's pixels one of the page's is, which zooming the window changes.
 */
export function linesDrawnAs(body: Element): string {
  const line = body.querySelector('.lo-codeblock__space .cm-line');
  const { fontFamily, fontSize, lineHeight } = getComputedStyle(line ?? body);
  return [fontFamily, fontSize, lineHeight, window.devicePixelRatio].join(' ');
}

/**
 * A code block's code while the local copy comes: a bar on each of its `rows` lines, laid out as
 * code is, in the room the code takes, which the code takes the place of. The block is busy until
 * then, so a screen reader waits for the code rather than reading the wait.
 */
export function CodeSkeleton({ rows }: { rows: number }) {
  return (
    <div className="lo-excerpt lo-codeblock__skeleton" aria-busy="true" {...unsearched('code')}>
      <div className="cm-editor">
        <div className="cm-scroller">
          <div className="cm-content" aria-hidden="true">
            {Array.from({ length: Math.max(1, rows) }, (_, index) => (
              <div key={index} className="cm-line">
                <span className="skeleton" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * What a code block says in its code's place: what's wrong, `title`, on its own line; why, in
 * `children`, under it; and what the reader can do about it, `action`.
 */
export function CodeNote({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="lo-codeblock__msg">
      <Icon name="triangle-exclamation-point" size={16} />
      <div className="lo-codeblock__said min-w-0">
        <strong className="block">{title}</strong>
        {children}
        {action !== undefined && <div>{action}</div>}
      </div>
    </div>
  );
}

/**
 * A plain fenced block in an overview: never code from the pull request, so it's drawn as an
 * illustration, dashed and labeled as one, with no line numbers or highlighting.
 */
export function Illustration({ node }: { node: Code }) {
  return (
    <div className="lo-codeblock lo-codeblock--illustration">
      <div className="lo-codeblock__head">
        <Icon name="info" size={12} />
        <span>
          <strong>Illustration</strong> · not from this pull request
        </span>
      </div>
      <pre>{node.text}</pre>
    </div>
  );
}
