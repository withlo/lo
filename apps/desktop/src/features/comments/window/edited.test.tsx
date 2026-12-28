// @vitest-environment jsdom
// The card of a comment as the reader's edit of it goes, with a GitHub that renders the text it has
// as it's asked: the card says the new words from the press on, and never the old ones again.

import { githubTree, markdownTree } from '@lo/markdown';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, onTestFinished, test, vi } from 'vitest';

import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { AskedPosts, Bodies, KeptBodies, ThreadRow } from '../contract.ts';
import type { RenderInput, Rendered, WrittenInput } from '../jobs.ts';
import { Card } from './Card.tsx';
import type { Going } from './outbox.ts';
import { layComment, takeThreads } from './threads.ts';

/** The text GitHub has of the comment, and what it had each time its rendering was asked for. */
const github = vi.hoisted(() => ({ text: '', asked: [] as string[] }));
/** What main keeps of each rendering, by the text the window asked for it with. */
const kept = vi.hoisted(() => new Map<string, string>());

/** Makes a post's tree as the background process does. */
function render({ html, markdown, page }: RenderInput): Promise<Rendered> {
  const options = { repo: { owner: 'rozed-dev', name: 'e2e' }, page };
  const tree =
    html === null ? markdownTree(markdown, options) : githubTree({ html, markdown }, options);
  return Promise.resolve({ tree });
}

vi.mock('./main.ts', () => ({
  main: () => ({
    bodies({ posts }: AskedPosts): Promise<Bodies> {
      const { text, asked } = github;
      asked.push(text);
      const html = `<p>${text}</p>`;
      for (const { markdown } of posts) kept.set(markdown, html);
      return Promise.resolve({
        description: null,
        posts: posts.map(({ id }) => ({ id, html })),
        gone: [],
      });
    },
    kept: ({ posts }: AskedPosts): Promise<KeptBodies> =>
      Promise.resolve({
        description: null,
        posts: posts.flatMap(({ id, markdown }) => {
          const html = kept.get(markdown);
          return html === undefined ? [] : [{ id, html }];
        }),
      }),
  }),
  commentsJobs: () => ({
    render,
    written: (input: WrittenInput) => render({ html: null, ...input }),
    excerpts: ({ bodies }: { bodies: string[] }) => Promise.resolve(bodies),
  }),
}));
vi.mock('../../../window/commands/registry.ts', () => ({
  registry: () => ({ keysOf: () => [], system: 'mac' }),
}));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  usePull: () => ({ acting: { kind: 'account', login: 'rozed-bot' } }),
}));

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

const TAB: PullTab = { id: 'v1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 };

/** Thread T1 of one comment, C1, the reader's, which says `body`. */
function saying(body: string): ThreadRow {
  return {
    id: 'T1',
    path: 'src/backoff.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line: 5,
    startLine: null,
    originalLine: 5,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: null,
    writtenOn: null,
    comments: [
      {
        id: 'C1',
        author: 'rozed-bot',
        authorType: 'User',
        body,
        state: 'SUBMITTED',
        createdAt: '2026-11-13T11:55:00Z',
        url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
        hidden: null,
        viewerCanUpdate: true,
        viewerCanDelete: true,
        review: null,
      },
    ],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
  };
}

/** Does `change`, and lets what it starts run: the ask, its answer, and the tree made of it. */
async function then(change: () => void): Promise<void> {
  act(change);
  await act(async () => {
    for (let turn = 0; turn < 5; turn += 1) await new Promise((done) => setTimeout(done, 0));
  });
}

/** Main sends the threads, C1 saying `body`. */
function read(body: string): void {
  const rows = { status: 'ready' as const, threads: [saying(body)], missing: 0 };
  takeThreads({ id: TAB.id, ...rows, compared: null, problem: null });
}

/** The reader's edit of C1 to `text`, over "Old words.", stands as `state` says. */
function edited(text: string, state: Going['state']): void {
  layComment(TAB.id, {
    send: 'box',
    place: { kind: 'edit', thread: 'T1', comment: 'C1' },
    text,
    over: ['Old words.'],
    author: 'rozed-bot',
    on: null,
    pending: false,
    state,
    at: Date.now(),
  });
}

test('an edited comment never says its old words again, though GitHub still has them for a while', async () => {
  github.text = 'Old words.';
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  onTestFinished(() => {
    act(() => root.unmount());
    element.remove();
  });
  await then(() => {
    read('Old words.');
    root.render(<Card tab={TAB} id="T1" open onToggle={() => undefined} />);
  });
  const post = element.querySelector('[data-lo-post="C1"]')!;
  expect(post.textContent).toBe('Old words.');
  expect(github.asked).toEqual(['Old words.']);

  // From the press, waiting for a file first: what it says each time it changes.
  const upload = '![Uploading a.png…](lo-upload:9f86d081884c7d65)';
  act(() => edited(`New words. ${upload}`, 'uploading'));
  const texts = [post.textContent];
  const watching = new MutationObserver(() => texts.push(post.textContent));
  watching.observe(post, { childList: true, subtree: true, characterData: true });
  onTestFinished(() => watching.disconnect());
  await then(() => edited('New words.', 'uploading'));
  await then(() => edited('New words.', 'sending'));
  // The threads as they were read before GitHub had it.
  await then(() => read('Old words.'));
  await then(() => edited('New words.', 'checking'));
  github.text = 'New words.';
  await then(() => edited('New words.', 'sent'));
  await then(() => read('Old words.'));
  expect(post.textContent).toBe('New words.');
  // Nothing GitHub had meanwhile was taken for its rendering.
  expect(github.asked).toEqual(['Old words.']);
  // Once the threads have it, its rendering is GitHub's.
  await then(() => read('New words.'));
  expect(github.asked).toEqual(['Old words.', 'New words.']);
  expect(post.textContent).toBe('New words.');
  expect(texts.filter((text) => text.includes('Old words'))).toEqual([]);
  // What's kept for the next time is the rendering of each text, too.
  expect([...kept]).toEqual([
    ['Old words.', '<p>Old words.</p>'],
    ['New words.', '<p>New words.</p>'],
  ]);
});
