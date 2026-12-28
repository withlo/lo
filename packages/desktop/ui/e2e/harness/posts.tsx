// The page the posts spec drives: a post as GitHub renders one, with a list, tasks, tables, a rule,
// alerts and folds in it, in a list, as the timeline is one.

import { createRoot } from 'react-dom/client';

import { githubTree } from '@lo/markdown';

import { Markdown } from '../../src/markdown/index.ts';

/** A word longer than any line. */
const LONG = `https://example.com/${'0123456789abcdef'.repeat(12)}`;

const alert = (type: string, inside: string) =>
  `<div class="markdown-alert markdown-alert-${type}"><p class="markdown-alert-title">${type}</p>${inside}</div>`;

const task = (words: string, more = '') =>
  `<li class="task-list-item"><input type="checkbox"${more}> ${words}</li>`;

const HTML = [
  `<p>It was at ${LONG}, and is no longer there.</p>`,
  '<ul><li>One<ul><li>Two<ul><li>Three</li></ul></li></ul></li><li>Four</li></ul>',
  `<ul>${task('Read the whole of what a file holds before the first of its lines is drawn, however long it is, and say so once it has been', ' checked')}${task('Write it')}</ul>`,
  '<table><thead><tr><th>Requested</th><th align="right">Lines</th></tr></thead><tbody><tr><td>apples</td><td align="right">3</td></tr></tbody></table>',
  `<table><thead><tr><th>Where</th></tr></thead><tbody><tr><td>${LONG}</td></tr></tbody></table>`,
  '<hr>',
  alert('note', '<p>Words.</p>'),
  alert('tip', '<pre><code>code</code></pre>'),
  '<details><summary>First</summary><p>Held.</p></details>',
  '<details open><summary>Second</summary><p>Shown.</p></details>',
  '<p>שלום, עולם.</p>',
].join('\n');

const root = document.getElementById('root');
if (!root) throw new Error('The page has no root.');
createRoot(root).render(
  <ol className="m-0 list-none p-24">
    <li id="post">
      <Markdown
        tree={githubTree({ html: HTML, markdown: '' })}
        className="lo-prose lo-prose--comment read-comment"
      />
    </li>
  </ol>,
);
