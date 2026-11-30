// @vitest-environment jsdom
// A stack overview's list of the stack's layers: a button for each, with the tree's rails, in the
// room each row's first words had, and what holds its place while the layers are read.

import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { missingRules } from '../../test/classes.ts';
import { cleanUp, click, render, rerender } from '../../test/dom.ts';
import { LOADING_DELAY_MS } from '../Loading.tsx';
import {
  StackLayers,
  StackLayersSkeleton,
  type LayerSummary,
  type StackLayer,
} from './StackLayers.tsx';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  cleanUp();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const LAYERS: StackLayer[] = [
  {
    key: '81',
    number: 81,
    title: 'Add the token bucket',
    state: 'merged',
    summary: { kind: 'tldr', text: 'Requests now wait for a token.' },
  },
  {
    key: '82',
    number: 82,
    title: 'Refill buckets on a timer',
    state: 'open',
    review: 'approved',
    summary: { kind: 'description', text: 'Moves the refill off the request path.' },
  },
  {
    key: '83',
    number: 83,
    title: 'Expose bucket metrics',
    state: 'draft',
    summary: { kind: 'none' },
  },
  {
    key: '84',
    number: 84,
    title: 'Docs for limits',
    state: 'open',
    review: 'required',
    sitsOn: 82,
    summary: { kind: 'reading', of: 'overview' },
  },
  {
    key: '85',
    number: 85,
    title: 'Limits for internal tools',
    state: 'closed',
    sitsOn: 82,
    summary: { kind: 'description', text: 'Per-key overrides.' },
  },
];

/** The row of layer `key`. */
function rowOf(host: HTMLElement, key: string): HTMLButtonElement {
  return host.querySelector<HTMLButtonElement>(`button[data-key="${key}"]`)!;
}

/** One layer, which says `summary`. */
function withSummary(summary: LayerSummary): StackLayer[] {
  return [{ ...LAYERS[0]!, summary }];
}

/** How many lines each tl;dr in `host` is cut to. */
function cut(host: HTMLElement): (string | undefined)[] {
  return [...host.querySelectorAll('[class*="line-clamp-"]')].map(
    (each) => /line-clamp-(\d)/.exec(each.className)?.[1],
  );
}

describe('StackLayers', () => {
  it('is a list of the layers, each its title, number, state and summary', () => {
    vi.useFakeTimers();
    const host = render(<StackLayers layers={LAYERS} current="82" />);
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS);
    });
    const list = host.querySelector('[role="list"]')!;
    expect(list.getAttribute('aria-label')).toBe('Layers');
    expect([...list.querySelectorAll('[role="listitem"]')].map((item) => item.textContent)).toEqual(
      [
        'Add the token bucket#81MergedRequests now wait for a token.',
        'Refill buckets on a timer#82ApprovedMoves the refill off the request path.',
        'Expose bucket metrics#83DraftNo description',
        'Docs for limits#84Review required',
        'Limits for internal tools#85ClosedPer-key overrides.',
      ],
    );
    expect(rowOf(host, '84').querySelector('.skeleton')).not.toBeNull();
  });

  it('holds the room of a tl;dr while one is read, and keeps it as anything comes', () => {
    vi.useFakeTimers();
    const reading = { kind: 'reading', of: 'overview' } as const;
    const host = render(<StackLayers layers={withSummary(reading)} />);
    // How many lines' room the summary has.
    const room = () => {
      const box = host.querySelector('.read-comment')!;
      return [1, 2, 3].filter((lines) => box.classList.contains(`min-h-${lines}lh`));
    };
    expect(room()).toEqual([3]);
    // A quick read shows no bars.
    expect(host.querySelectorAll('.skeleton')).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS);
    });
    expect(host.querySelectorAll('.skeleton')).toHaveLength(3);
    for (const summary of [
      { kind: 'tldr', text: 'Short.' },
      { kind: 'reading', of: 'description' },
      { kind: 'description', text: 'Its description.' },
      { kind: 'none' },
    ] as const) {
      rerender(host, <StackLayers layers={withSummary(summary)} />);
      expect(room()).toEqual([3]);
    }
    // The room of one line, where only a description is read.
    const line = render(
      <StackLayers layers={withSummary({ kind: 'reading', of: 'description' })} />,
    ).querySelector('.read-comment')!;
    expect(line.classList.contains('min-h-1lh')).toBe(true);
  });

  it('cuts what takes the place of a row’s words to the lines they took', () => {
    const long = { kind: 'tldr', text: 'A tl;dr of three lines.' } as const;
    // A description's one line.
    const host = render(
      <StackLayers layers={withSummary({ kind: 'description', text: 'Its description.' })} />,
    );
    rerender(host, <StackLayers layers={withSummary(long)} />);
    expect(cut(host)).toEqual(['1']);
    // A tl;dr's two, of the three it may take.
    vi.spyOn(window, 'getComputedStyle').mockReturnValue(
      Object.assign(document.createElement('i').style, { lineHeight: '20px' }),
    );
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 600, 40),
    );
    const two = render(
      <StackLayers layers={withSummary({ kind: 'tldr', text: 'Two lines of it.' })} />,
    );
    expect(cut(two)).toEqual(['3']);
    rerender(two, <StackLayers layers={withSummary(long)} />);
    expect(cut(two)).toEqual(['2']);
    expect(two.querySelector('.read-comment')?.classList.contains('min-h-2lh')).toBe(true);
  });

  it('holds the place of layers being read, with bars once the wait has run a moment', () => {
    vi.useFakeTimers();
    const host = render(<StackLayersSkeleton layers={3} status="Checking stack…" />);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Checking stack…');
    expect(host.querySelectorAll('.stack-layer')).toHaveLength(3);
    expect(host.querySelectorAll('.skeleton')).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(LOADING_DELAY_MS);
    });
    // A title's two lines and a tl;dr's three for each.
    expect(host.querySelectorAll('.skeleton')).toHaveLength(15);
  });

  it('says when a layer merged or closed, and draws its ball as the tree does, with the halo', () => {
    const landed = LAYERS.map((layer) => ({ ...layer, when: '3 d ago', review: undefined }));
    const host = render(<StackLayers layers={landed} current="81" />);
    expect(rowOf(host, '81').textContent).toContain('Merged 3 d ago');
    expect(rowOf(host, '85').textContent).toContain('Closed 3 d ago');
    // A draft ended no time ago.
    expect(rowOf(host, '83').textContent).not.toContain('3 d ago');
    expect(rowOf(host, '81').querySelector('.stack-ball-merged-here')).not.toBeNull();
    expect(rowOf(host, '85').querySelector('.stack-ball-closed')).not.toBeNull();
  });

  it('says under them why there are no others', () => {
    const host = render(
      <StackLayers layers={LAYERS.slice(0, 1)} note="The others can’t be found." />,
    );
    expect(host.lastElementChild?.textContent).toBe('The others can’t be found.');
    expect(render(<StackLayers layers={LAYERS} />).querySelector('p')).toBeNull();
  });

  it('marks the layer in the header, and shows the one clicked', () => {
    const shown = vi.fn<(key: string) => void>();
    const host = render(<StackLayers layers={LAYERS} current="82" onShow={shown} />);
    expect(rowOf(host, '82').getAttribute('aria-current')).toBe('true');
    expect(rowOf(host, '83').hasAttribute('aria-current')).toBe(false);
    expect(rowOf(host, '82').querySelector('.stack-ball-current')).not.toBeNull();
    expect(rowOf(host, '81').querySelector('.stack-ball-merged')).not.toBeNull();
    click(rowOf(host, '83'));
    expect(shown).toHaveBeenCalledWith('83');
  });

  it('draws the tree’s rails: each branch bends off the trunk, and the bottom’s starts at its ball', () => {
    const host = render(<StackLayers layers={LAYERS} />);
    const shape = (key: string) => {
      const row = rowOf(host, key);
      const rail = row.querySelector('[aria-hidden]')!;
      return [
        row.classList.contains('stack-branch') && 'branch',
        row.classList.contains('stack-sprout') && 'elbow',
        row.classList.contains('stack-trunk') && 'trunk',
        rail.classList.contains('stack-rail-sprout') && 'starts',
        rail.classList.contains('stack-rail-last') && 'ends',
      ]
        .filter(Boolean)
        .join(' ');
    };
    expect(Object.fromEntries(LAYERS.map(({ key }) => [key, shape(key)]))).toEqual({
      81: 'starts',
      82: '',
      83: '',
      84: 'branch elbow trunk starts ends',
      85: 'branch elbow starts ends',
    });
  });

  it('only uses utilities that Lo’s stylesheet has, so nothing is silently dropped', async () => {
    const host = render(
      <>
        <StackLayers layers={LAYERS} current="82" />
        <StackLayersSkeleton layers={2} status="Checking stack…" />
      </>,
    );
    expect(await missingRules(host)).toEqual([]);
  });
});
