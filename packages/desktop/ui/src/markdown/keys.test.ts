import { describe, expect, it } from 'vitest';

import { markdownTree, type Block, type Details } from '@lo/markdown';

import { NodeKeys } from './keys.ts';

const blocks = (markdown: string): Block[] => markdownTree(markdown).blocks;

const fold = (title: string, text = 'Behind it.'): Details => ({
  kind: 'details',
  open: false,
  summary: [{ kind: 'text', value: title }],
  children: blocks(text),
});

const image = (name: string) =>
  blocks(`![shot](https://user-images.githubusercontent.com/1/${name}.png)`);

/** Paragraphs of `word`, more than are compared with as many others. */
const many = (word: string) => Array.from({ length: 600 }, (_, at) => `${word} ${at}`);

/** The keys `last` is drawn by, and those `next` is once it takes its place. */
function drawn(last: Block[], next: Block[], keys = new NodeKeys()) {
  const after = keys.after(last, next);
  return {
    after,
    was: last.map((node, index) => keys.of(node, index)),
    now: next.map((node, index) => after.of(node, index)),
  };
}

describe('NodeKeys', () => {
  it('is each node’s place in a document’s first tree', () => {
    const keys = new NodeKeys();
    expect(blocks('One\n\nTwo').map((node, index) => keys.of(node, index))).toEqual([0, 1]);
  });

  it('keeps every key of a tree that says the same, however deep', () => {
    const markdown = '# A\n\n- one\n- **two** `three`\n\n> four\n\n| a | b |\n| - | - |\n| 1 | 2 |';
    const { was, now, after } = drawn(blocks(markdown), blocks(markdown));
    expect(now).toEqual(was);
    const again = blocks(markdown);
    const list = again[1];
    if (list?.kind !== 'list') throw new Error('Not the list.');
    const later = after.after(blocks(markdown), again);
    expect(list.items.map((item, index) => later.of(item, index))).toEqual([0, 1]);
  });

  it('keeps what stayed around what came, what went and what changed', () => {
    const { was, now, after } = drawn(
      blocks('One\n\nTwo\n\n---\n\nThree'),
      blocks('New\n\nOne\n\n---\n\nThree changed\n\nLast'),
    );
    const [one, , rule, three] = was;
    expect([now[1], now[2], now[3]]).toEqual([one, rule, three]);
    // What came has a key none of the others had or has.
    expect(new Set([...was, now[0], now[4]]).size).toBe(6);
    expect(after.of({}, 7)).toBe(7);
  });

  it('knows a fold by its title and an image by its address, never by their place', () => {
    const logs = fold('Logs');
    const { was, now } = drawn(
      [logs, fold('Trace')],
      [fold('Setup'), fold('Logs', 'Behind it.\n\nAnd more.')],
    );
    expect(now[1]).toBe(was[0]);
    expect(was).not.toContain(now[0]);

    const inside = (last: Block[], next: Block[]) => {
      const { after } = drawn(last, next);
      const [paragraph] = next;
      const child = paragraph?.kind === 'paragraph' ? paragraph.children[0] : undefined;
      if (child?.kind !== 'image') throw new Error('Not an image.');
      return after.of(child, 0);
    };
    expect(inside(image('a'), image('a'))).toBe(0);
    expect(inside(image('a'), image('b'))).not.toBe(0);
  });

  it('knows code by what it says, before its colors come and after', () => {
    const code: Block = { kind: 'code', language: 'ts', text: 'if' };
    const { was, now } = drawn([code], [...blocks('New'), { ...code, tokens: [0, 2, 6] }]);
    expect(now[1]).toBe(was[0]);
  });

  it('keeps the keys of a key kept before, and gives new ones no other had', () => {
    const first = blocks('One\n\nTwo');
    const second = blocks('New\n\nOne\n\nTwo');
    const third = blocks('Newer\n\nNew\n\nOne\n\nTwo');
    const once = drawn(first, second);
    const twice = drawn(second, third, once.after);
    expect(twice.now.slice(1)).toEqual(once.now);
    expect(new Set(twice.now).size).toBe(4);
  });

  it('keeps what’s before and after a change too large to compare', () => {
    const { was, now } = drawn(
      blocks(['First', ...many('old'), 'Last'].join('\n\n---\n\n')),
      blocks(['First', ...many('new'), 'Last'].join('\n\n---\n\n')),
    );
    expect(now[0]).toBe(was[0]);
    expect(now.at(-1)).toBe(was.at(-1));
    expect(new Set(now).size).toBe(now.length);
  });
});
