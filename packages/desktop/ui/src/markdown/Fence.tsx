// A fenced block of code in Markdown: colored as GitHub's rendering of the text says, where it's
// drawn from that, a diff with the diff's own tints, and Copy at its corner.

import { CODE_TOKENS, type Code, type CodeSource } from '@lo/markdown';
import { useDeferredValue, type ReactNode } from 'react';

import { CopyButton, useCopy } from '../CopyButton.tsx';

/**
 * The most stretches of code, or lines of a diff, colored in the frame the code first shows in.
 * More take a while to draw, so their code comes first, as it will stay, and its color in place
 * after it.
 */
const COLORED_AT_ONCE = 400;

/**
 * Code as it's written. It takes the text's whole width, where prose keeps to the read measure, and
 * it's set as code in a comment is (`code-small`). With `copies`, Copy shows at its corner under
 * the pointer and for focus in it. Code shown in place of a link to it (`from`) is under the link,
 * which is `name`, with its lines' numbers beside it.
 */
export function Fence({ node, copies, name }: { node: Code; copies: boolean; name?: ReactNode }) {
  const copy = useCopy();
  const later = useDeferredValue<Code | null>(node, null);
  const { from } = node;
  const isDiff = node.language === 'diff' || node.language === 'patch';
  const count = isDiff ? node.text.split('\n').length : (node.tokens?.length ?? 0) / 3;
  // Code that says the same as before keeps its color until its new one is drawn.
  const colored = count <= COLORED_AT_ONCE ? node : later?.text === node.text ? later : undefined;
  const drawn = isDiff ? (
    <Changes text={node.text} isColored={colored !== undefined} />
  ) : colored ? (
    stretches(colored)
  ) : (
    node.text
  );
  // Out of what a drag selects, so copying the code by hand leaves it out too.
  const copier = copies && (
    <span className="flex shy select-none">
      <CopyButton variant="secondary" size="sm" onCopy={() => copy(node.text)} />
    </span>
  );
  if (from) {
    return (
      <div
        className="overflow-hidden rounded-md border border-border"
        data-shy-scope={copies ? '' : undefined}
      >
        <div className="flex h-32 items-center gap-8 border-b border-border-subtle bg-bg-chrome ps-12 pe-4 whitespace-nowrap text-fg-muted text-small">
          <span className="min-w-0 truncate">{name}</span>
          <span className="flex-1">{whereabouts(from, node.text)}</span>
          {copier}
        </div>
        <pre className="flex overflow-x-auto rounded-none bg-code-bg py-8">
          <span
            aria-hidden="true"
            className="sticky start-0 flex-none bg-code-bg px-12 text-end text-code-gutter code-small select-none"
          >
            {numbers(from.line, node.text)}
          </span>
          <code className="flex-none rounded-none bg-transparent p-0 pe-12 shadow-none code-small">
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
        className={`overflow-x-auto rounded-md py-8 code-small ${isDiff ? 'bg-code-bg' : 'bg-hover px-12'}`}
      >
        <code
          className={`rounded-none bg-transparent p-0 shadow-none code-small ${isDiff ? 'block w-max min-w-full' : ''}`}
        >
          {drawn}
        </code>
      </pre>
      {copier && <span className="absolute end-4 top-4">{copier}</span>}
    </div>
  );
}

/** Which lines of its file `text` is, and at which commit: "lines 12–14 · 0123abc". */
function whereabouts({ line, commit }: CodeSource, text: string): string {
  const last = line + text.split('\n').length - 1;
  const lines = last === line ? `line ${line}` : `lines ${line}–${last}`;
  return commit === undefined ? lines : `${lines} · ${commit}`;
}

/** The number of each line of `text`, the first of them `line`, one on each line. */
function numbers(line: number, text: string): string {
  return text
    .split('\n')
    .map((_, at) => line + at)
    .join('\n');
}

/** Code, with each stretch its tree says something of in that token's color. */
function stretches({ text, tokens = [] }: Code): ReactNode[] {
  const drawn: ReactNode[] = [];
  let at = 0;
  for (let each = 0; each < tokens.length; each += 3) {
    const from = tokens[each]!;
    const to = tokens[each + 1]!;
    if (from > at) drawn.push(text.slice(at, from));
    drawn.push(
      <span key={from} className={`lo-syn-${CODE_TOKENS[tokens[each + 2]!] ?? ''}`}>
        {text.slice(from, to)}
      </span>,
    );
    at = to;
  }
  if (at < text.length) drawn.push(text.slice(at));
  return drawn;
}

/** How a diff's changed lines are drawn, by the sign each starts with: the diff's tint and sign. */
const CHANGED = {
  '+': { row: 'bg-diff-add-bg', mark: 'text-diff-add-fg' },
  '-': { row: 'bg-diff-del-bg', mark: 'text-diff-del-fg' },
} as const;

/** A line Git writes about those after it. */
const ABOUT = /^(?:@@ |diff --git |index [\da-f]+\.\.)/;

/**
 * A diff, each line a row across the block: a changed one as the diff draws it, and one about those
 * after it in grey.
 */
function Changes({ text, isColored }: { text: string; isColored: boolean }) {
  if (!isColored) return <span className="block px-12">{text}</span>;
  // A newline at the end adds no line, as in the plain text.
  const lines = text.replace(/\n$/, '').split('\n');
  return lines.map((line, at) => {
    const sign = line.slice(0, 1);
    // A file's two names. A removed line that starts `--` has no added one like it after it.
    const isName =
      (line.startsWith('--- ') && (lines[at + 1] ?? '').startsWith('+++ ')) ||
      (line.startsWith('+++ ') && (lines[at - 1] ?? '').startsWith('--- '));
    const isChange = (sign === '+' || sign === '-') && !isName;
    if (!isChange) {
      return (
        <span
          key={at}
          className={`block px-12 ${isName || ABOUT.test(line) ? 'text-fg-muted' : ''}`}
        >
          {line === '' ? <br /> : line}
        </span>
      );
    }
    const { row, mark } = CHANGED[sign];
    return (
      <span key={at} className={`block px-12 ${row}`}>
        <span className={mark}>{sign}</span>
        {line.slice(1)}
      </span>
    );
  });
}
