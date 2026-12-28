// A fenced block of code in Markdown: colored as GitHub's rendering of the text says, where it's
// drawn from that, a diff with the diff's own tints, and Copy at its corner.

import { CODE_TOKENS, type Code, type CodeSource } from '@lo/markdown';
import { Fragment, useDeferredValue, useMemo, type ReactNode } from 'react';

import { showFormat } from '../controls.ts';
import { CopyButton, useCopy } from '../CopyButton.tsx';
import { Link, type LinkProps } from '../Link.tsx';
import { diffLines, linesOf, type DiffLine } from './diffLines.ts';
import { shown, type Purse } from './hidden.tsx';
import { isDiff, useShare, type Share } from './shares.ts';

export interface FenceProps {
  node: Code;
  /** What it may draw as pieces, of what its document may. */
  share: Share | undefined;
  /** Whether it has Copy. */
  copies: boolean;
  /** For code shown in place of a link to it, that link, or the name of its file. */
  name?: ReactNode;
}

/**
 * Code as it's written. It takes the text's whole width, where prose keeps to the read measure, and
 * it's set as code in a comment is (`code-small`). With `copies`, Copy shows at its corner under
 * the pointer and for focus in it. Code shown in place of a link to it (`from`) is under the link,
 * which is `name`, with its lines' numbers beside it.
 */
export function Fence({ node, share, copies, name }: FenceProps) {
  const copy = useCopy();
  const { most, atOnce } = useShare(node, share);
  const later = useDeferredValue<Code | null>(node, null);
  const { from, text } = node;
  // Code that says the same as before keeps its color until its new one is drawn.
  const colored = atOnce ? node : later?.text === text ? later : undefined;
  // Made once: what's around it is drawn again at each `j` in a timeline, and this isn't.
  const drawn = useMemo(
    () => (colored ? inColor(colored, most) : plain(node)),
    [colored, node, most],
  );
  const first = from?.line;
  const numbers = useMemo(() => first !== undefined && numbered(first, text), [first, text]);
  const tinted = isDiff(node);
  // Out of what a drag selects, so copying the code by hand leaves it out too.
  const copier = copies && (
    <span className="flex shy select-none">
      <CopyButton variant="secondary" size="sm" onCopy={() => copy(text)} />
    </span>
  );
  if (from) {
    return (
      <div
        className="overflow-hidden rounded-md border border-border"
        data-shy-scope={copies ? '' : undefined}
      >
        <div className="flex h-32 items-center gap-8 border-b border-border-subtle bg-bg-chrome ps-12 pe-4 whitespace-nowrap text-fg-muted text-small">
          <span className="flex min-w-0">{name}</span>
          <span className="flex-1">{whereabouts(from, text)}</span>
          {copier}
        </div>
        <pre className="flex overflow-x-auto rounded-none bg-code-bg py-8">
          {numbers !== false && (
            <span
              aria-hidden="true"
              className="sticky start-0 flex-none bg-code-bg px-12 text-end text-code-gutter code-small select-none"
            >
              {numbers}
            </span>
          )}
          <code
            className={`flex-none rounded-none bg-transparent p-0 shadow-none code-small ${numbers === false ? 'px-12' : 'pe-12'}`}
          >
            {drawn}
          </code>
        </pre>
      </div>
    );
  }
  return (
    <div className="relative" data-shy-scope={copies ? '' : undefined}>
      {/* A diff's tints are for the code's own ground, and run across it. The code's lines are as
          tall as its block's own, so the block's are its size too. */}
      <pre
        className={`overflow-x-auto rounded-md py-8 code-small ${tinted ? 'bg-code-bg' : 'bg-hover px-12'}`}
      >
        <code
          className={`rounded-none bg-transparent p-0 shadow-none code-small ${tinted ? 'block w-max min-w-full' : ''}`}
        >
          {drawn}
        </code>
      </pre>
      {copier && <span className="absolute end-4 top-4">{copier}</span>}
    </div>
  );
}

/**
 * The name of the file code is from, as GitHub gives it: its repository's, then its path. Where there
 * isn't room for all of it, its folders are cut, and the file's own name stays.
 */
export function FileName({ file }: { file: string }) {
  const name = showFormat(file);
  const at = name.lastIndexOf('/') + 1;
  return (
    <>
      <span className="min-w-0 truncate">{name.slice(0, at)}</span>
      <span className="max-w-full flex-none truncate">{name.slice(at)}</span>
    </>
  );
}

export interface FileLinkProps extends Pick<LinkProps, 'onFollow' | 'tip' | 'page' | 'focusable'> {
  /** The file, as GitHub names it. */
  file: string;
}

/**
 * The link over code a post shows in place of a permalink to it, by its file's name. Its `tip` says
 * where it goes, with the file's path whole, since the name can be cut.
 */
export function FileLink({ file, ...link }: FileLinkProps) {
  return (
    <Link
      {...link}
      // The ring is inside it, since what's around it is cut off at its edges.
      className="-ms-4 flex min-w-0 px-4 focus-visible:shadow-ring-inset"
    >
      <FileName file={file} />
    </Link>
  );
}

/** Which lines of its file `text` is, and at which commit: "lines 12–14 · 0123abc". */
function whereabouts({ line, commit }: CodeSource, text: string): string {
  const said: string[] = [];
  if (line !== undefined) {
    const last = line + text.split('\n').length - 1;
    said.push(last === line ? `line ${line}` : `lines ${line}–${last}`);
  }
  if (commit !== undefined) said.push(commit);
  return said.join(' · ');
}

/** The number of each line of `text`, the first of them `line`, one on each line. */
function numbered(line: number, text: string): string {
  return text
    .split('\n')
    .map((_, at) => line + at)
    .join('\n');
}

/** Code before its color comes, and as large as with it: its text alone. */
function plain(node: Code): ReactNode {
  return isDiff(node) ? row('plain', linesOf(node.text).join('\n')) : showFormat(node.text);
}

/** Code in color: a diff's lines by their sign, and any other's stretches by what its tree says. */
function inColor(node: Code, most: number): ReactNode {
  return isDiff(node) ? changes(node.text, most) : stretches(node, { left: most });
}

/** Code, with each stretch its tree says something of in that token's color. */
function stretches({ text, tokens = [] }: Code, purse: Purse): ReactNode[] {
  const drawn: ReactNode[] = [];
  let at = 0;
  for (let each = 0; each < tokens.length; each += 3) {
    const from = tokens[each]!;
    const to = tokens[each + 1]!;
    if (from > at) drawn.push(shown(text.slice(at, from), purse));
    drawn.push(
      <span key={from} className={`lo-syn-${CODE_TOKENS[tokens[each + 2]!] ?? ''}`}>
        {shown(text.slice(from, to), purse)}
      </span>,
    );
    at = to;
  }
  if (at < text.length) drawn.push(shown(text.slice(at), purse));
  return drawn;
}

/** How a diff's changed lines are drawn: what says so, and the diff's tint and sign. */
const CHANGED = {
  added: { Tag: 'ins', tint: 'bg-diff-add-bg', mark: 'text-diff-add-fg' },
  removed: { Tag: 'del', tint: 'bg-diff-del-bg', mark: 'text-diff-del-fg' },
} as const;

/**
 * A diff: the lines added together, and those removed together, as the diff draws them across the
 * block, and those about the lines after them in grey. The first `most` lines, and the rest as text.
 */
function changes(text: string, most: number): ReactNode[] {
  const lines = linesOf(text);
  const kinds = diffLines(lines.slice(0, most));
  const purse = { left: most - kinds.length };
  const drawn: ReactNode[] = [];
  for (let from = 0, to = 0; from < kinds.length; from = to) {
    const kind = kinds[from]!;
    while (to < kinds.length && kinds[to] === kind) to += 1;
    drawn.push(run(kind, from, lines.slice(from, to), purse));
  }
  if (kinds.length < lines.length) {
    drawn.push(row('rest', lines.slice(kinds.length).join('\n')));
  }
  return drawn;
}

/** `lines` one after another of a diff that are all `kind`, the first of them its `at`th. */
function run(kind: DiffLine, at: number, lines: readonly string[], purse: Purse): ReactNode {
  if (kind === 'same' || kind === 'about') {
    return row(at, lines.join('\n'), kind === 'about' ? 'text-fg-muted' : '', purse);
  }
  const { Tag, tint, mark } = CHANGED[kind];
  return (
    <Tag key={at} className={`block px-12 no-underline ${tint}`}>
      {lines.map((line, index) => (
        <Fragment key={index}>
          {index > 0 && '\n'}
          {/* Which `del` and `ins` say to a screen reader. */}
          <span aria-hidden="true" className={mark}>
            {line.slice(0, 1)}
          </span>
          {shown(line.slice(1), purse)}
        </Fragment>
      ))}
    </Tag>
  );
}

/** `text`, lines of a diff, across its block. */
function row(key: string | number, text: string, className = '', purse: Purse = { left: 0 }) {
  return (
    <span key={key} className={`block px-12 ${className}`}>
      {shown(text, purse)}
      {/* The last line has a line's height when it's empty too. */}
      {(text === '' || text.endsWith('\n')) && <br />}
    </span>
  );
}
