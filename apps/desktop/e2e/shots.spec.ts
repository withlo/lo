import { fileURLToPath, pathToFileURL } from 'node:url';

import { build } from 'vite';

import { expect, test } from './app.ts';

const LONG = `https://example.com/${'0123456789abcdef'.repeat(9)}`;
const alert = (type: string, inside: string) =>
  `<div class="markdown-alert markdown-alert-${type}"><p class="markdown-alert-title">${type}</p>${inside}</div>`;
const task = (words: string, more = '') =>
  `<li class="task-list-item"><input type="checkbox"${more}> ${words}</li>`;
const fold = (title: string, inside: string, open = '') =>
  `<details${open}><summary>${title}</summary>${inside}</details>`;

const POSTS: Record<string, string> = {
  lists: [
    '<h2>What changes</h2>',
    '<p>The reader takes a file whole. <strong>Nothing</strong> is drawn before its last line is read, and <code>readLines</code> says so.</p>',
    '<ul><li>One thing<ul><li>A part of it<ul><li>A part of that, long enough to run on to a second line where the post is as narrow as a thread is</li></ul></li></ul></li><li>Another</li></ul>',
    '<ol><li>First<ol><li>Under the first</li><li>Under it too</li></ol></li><li>Second</li></ol>',
    '<h3>Checklist</h3>',
    `<ul>${task('Read the whole of what a file holds before the first of its lines is drawn, however long it is, and say so once it has been', ' checked')}${task('Write it', ' checked')}${task(`Tell <code>readLines</code> of it<ul>${task('And its tests')}${task('And its docs', ' checked')}</ul>`)}</ul>`,
    '<ul><li class="task-list-item"><p><input type="checkbox" checked> A loose one</p><p>With a paragraph of its own.</p></li><li class="task-list-item"><p><input type="checkbox"> Another</p></li></ul>',
    `<p>It was at ${LONG}, and is no longer there.</p>`,
    '<p>שלום, עולם. זה משפט ארוך יותר.</p><ul><li>ראשון</li><li>שני</li></ul>',
  ].join('\n'),
  bots: [
    '<table><thead><tr><th>Name</th><th>Link</th></tr></thead><tbody><tr><td>Latest commit</td><td><code>1a2b3c4</code></td></tr><tr><td>Preview</td><td>preview--notes.example.com</td></tr></tbody></table>',
    '<table><thead><tr><th>requested offline_access</th><th align="right">Lines</th><th align="center">State</th></tr></thead><tbody><tr><td>The reader takes a file whole, and nothing is drawn before its last line has been read, in either theme</td><td align="right">312</td><td align="center">Ready</td></tr></tbody></table>',
    '<hr>',
    alert('note', '<p>Words of a note.</p>'),
    alert(
      'warning',
      '<p>Words, and code:</p><pre><code>pnpm install --frozen-lockfile</code></pre>',
    ),
    fold('<strong>Walkthrough</strong>', '<p>Held.</p>'),
    fold(
      'Files changed (4)',
      `<p>These.</p>${fold('src/reader.ts', '<p>One.</p>')}${fold('src/writer.ts', '<p>Shown, with a list:</p><ul><li>One</li><li>Two</li></ul>', ' open')}${fold('src/lines.ts', '<p>One.</p>')}<p>And no more.</p>`,
      ' open',
    ),
    fold('Tips', '<p>Held.</p>'),
    '<hr>',
    '<p>Thanks!</p>',
  ].join('\n'),
};

test('shots', async ({ page }) => {
  await expect(page.getByRole('tablist', { name: 'Tabs' })).toBeVisible();
  const folder = test.info().outputPath('drawn');
  await build({
    configFile: false,
    logLevel: 'warn',
    ssr: { noExternal: true },
    build: {
      ssr: fileURLToPath(new URL('shots.drawn.ts', import.meta.url)),
      outDir: folder,
      rollupOptions: { output: { entryFileNames: 'drawn.mjs' } },
    },
  });
  const { draw } = (await import(pathToFileURL(`${folder}/drawn.mjs`).href)) as {
    draw: (html: string) => string;
  };
  for (const theme of ['dark', 'light'] as const) {
    for (const [name, html] of Object.entries(POSTS)) {
      const markup = draw(html);
      for (const width of [780, 380]) {
        await page.evaluate(
          ([inside, wide, shown]) => {
            document.documentElement.dataset.theme = shown;
            document.getElementById('shot')?.remove();
            const holder = document.createElement('ol');
            holder.id = 'shot';
            holder.style.cssText = `position:absolute;top:0;left:0;z-index:99;margin:0;padding:16px;list-style:none;background:var(--lo-bg);width:${wide}px`;
            holder.innerHTML = `<li>${inside}</li>`;
            document.querySelector('.lo-app')!.append(holder);
          },
          [markup, width, theme] as const,
        );
        await page
          .locator('#shot')
          .screenshot({ path: test.info().outputPath(`${name}-${theme}-${width}.png`) });
      }
    }
  }
  expect('shots').toBe('kept');
});
