import tokens from '@lo/design/tokens.json' with { type: 'json' };
import { describe, expect, it } from 'vitest';

import {
  fit,
  fitSides,
  fitWidths,
  readSizes,
  shareOf,
  SIDE_MIN,
  SIDE_ROOM,
  sideRoom,
  type Layout,
} from './fit.ts';

/** The sizes as the window reads them from the tokens' variables. */
const sizes = readSizes({
  getPropertyValue: (name) =>
    [...tokens.size.tokens, ...tokens.spacing.tokens].find((token) => `--${token.name}` === name)
      ?.value ?? '',
});

/** A layout with what's named open, at the default widths. */
function layout(open: { left?: boolean; threads?: boolean; beside?: boolean }): Layout {
  return {
    left: { open: open.left ?? false },
    threads: { open: open.threads ?? false },
    beside: open.beside ?? false,
  };
}

describe('readSizes', () => {
  it('reads the panels, a view, the reading view and the gap from the tokens', () => {
    expect(sizes).toEqual({
      left: { width: 300, min: 220, max: 480 },
      threads: { width: 340, min: 280, max: 560 },
      view: 340,
      reading: 904,
      gap: 8,
    });
  });
});

describe('fit', () => {
  it.each([
    ['720, left panel', 720, { left: true }, undefined, { left: 300, views: [420], away: [] }],
    [
      '720, code beside, both panels open',
      720,
      { left: true, threads: true, beside: true },
      'beside',
      { views: [356, 356], away: ['left', 'threads'] },
    ],
    [
      '720, both panels, threads asked last',
      720,
      { left: true, threads: true },
      'threads',
      { threads: 340, views: [380], away: ['left'] },
    ],
    [
      '1440, left, code beside',
      1440,
      { left: true, beside: true },
      'beside',
      { left: 300, views: [566, 566], away: [] },
    ],
    [
      '1440, all',
      1440,
      { left: true, threads: true, beside: true },
      'beside',
      { left: 300, threads: 340, views: [396, 396], away: [] },
    ],
    ['2560, left panel', 2560, { left: true }, undefined, { left: 300, views: [2260], away: [] }],
    [
      '2560, left, code beside',
      2560,
      { left: true, beside: true },
      'beside',
      { left: 300, views: [904, 1348], away: [] },
    ],
    [
      '2560, all',
      2560,
      { left: true, threads: true, beside: true },
      'beside',
      { left: 300, threads: 340, views: [904, 1008], away: [] },
    ],
  ] as const)('draws the layout table’s row: %s', (_row, width, open, asked, drawn) => {
    expect(fit(layout(open), width, asked, 'reading', sizes)).toMatchObject(drawn);
  });

  it('puts the view without focus away last, and never what was asked for last first', () => {
    const all = layout({ left: true, threads: true, beside: true });
    // Asked for the left panel last, the view without focus goes before it.
    expect(fit(all, 800, 'left', 'reading', sizes)).toMatchObject({
      left: 300,
      threads: undefined,
      views: [500],
      away: ['threads', 'code'],
    });
    expect(fit(all, 800, 'left', 'code', sizes).away).toEqual(['threads', 'reading']);
    // Still too narrow, what was asked for last goes too.
    expect(fit(all, 500, 'left', 'reading', sizes)).toMatchObject({
      left: undefined,
      views: [500],
      away: ['left', 'threads', 'code'],
    });
  });

  it('counts zoom: a 720 px window at 200 % is one view', () => {
    const all = layout({ left: true, threads: true, beside: true });
    expect(fit(all, 360, 'beside', 'code', sizes)).toMatchObject({
      left: undefined,
      threads: undefined,
      views: [360],
      away: ['left', 'threads', 'reading'],
    });
  });

  it('brings each back at its saved width once there’s room, shrinking the threads panel first', () => {
    const saved: Layout = {
      left: { open: true, width: 400 },
      threads: { open: true, width: 500 },
      beside: false,
    };
    expect(fit(saved, 800, 'threads', 'reading', sizes)).toMatchObject({
      left: undefined,
      threads: 460,
      views: [340],
      away: ['left'],
    });
    // Room for both at their minimum: the views keep theirs, the threads panel gives first.
    expect(fit(saved, 1000, 'threads', 'reading', sizes)).toMatchObject({
      left: 380,
      threads: 280,
      views: [340],
      away: [],
    });
    expect(fit(saved, 1300, 'threads', 'reading', sizes)).toMatchObject({
      left: 400,
      threads: 500,
      views: [400],
      away: [],
    });
  });

  it('keeps the reading view’s share of the middle once its edge is dragged', () => {
    const shared: Layout = { ...layout({ left: true, beside: true }), reading: 0.25 };
    // Each view keeps its minimum.
    expect(fit(shared, 1440, 'beside', 'reading', sizes).views).toEqual([340, 792]);
    expect(fit(shared, 2560, 'beside', 'reading', sizes).views).toEqual([563, 1689]);
  });

  it('says what can’t be drawn beside one view at its minimum', () => {
    const none = layout({});
    expect(fit(none, 600, undefined, 'reading', sizes).cramped).toEqual({
      left: false,
      threads: true,
      beside: true,
    });
    expect(fit(none, 680, undefined, 'reading', sizes).cramped).toEqual({
      left: false,
      threads: false,
      beside: true,
    });
  });
});

describe('fitWidths', () => {
  it('draws what’s open, a panel no narrower than its minimum, and the views under theirs past that', () => {
    const both = layout({ left: true, threads: true });
    expect(fitWidths(both, 720, sizes)).toMatchObject({
      left: 220,
      threads: 280,
      views: [220],
      away: [],
    });
  });

  it('takes a panel’s width within its limits', () => {
    const wide: Layout = { ...layout({}), left: { open: true, width: 900 } };
    expect(fitWidths(wide, 2560, sizes).left).toBe(480);
    const narrow: Layout = { ...layout({}), left: { open: true, width: 10 } };
    expect(fitWidths(narrow, 2560, sizes).left).toBe(220);
  });

  it('stops a panel’s edge where the views would go under their minimum', () => {
    expect(fitWidths(layout({ left: true }), 1440, sizes).edges.left).toEqual({
      min: 220,
      max: 480,
    });
    expect(fitWidths(layout({ left: true }), 720, sizes).edges.left).toEqual({
      min: 220,
      max: 380,
    });
    expect(fitWidths(layout({ left: true, threads: true }), 1000, sizes).edges).toEqual({
      left: { min: 220, max: 320 },
      threads: { min: 280, max: 360 },
      views: undefined,
    });
    expect(fitWidths(layout({ left: true, beside: true }), 1440, sizes).edges.views).toEqual({
      min: 340,
      max: 792,
    });
  });
});

/** Size token `name`'s value. */
const valueOf = (name: string) => tokens.size.tokens.find((each) => each.name === name)?.value;

describe('fitSides', () => {
  it('is the narrowest a side is drawn as the tokens have it', () => {
    expect(valueOf('lo-side-min-w')).toBe(`${SIDE_MIN}px`);
    expect(valueOf('lo-side-w')).toBe(`${SIDE_ROOM}px`);
  });

  it('has room for two sides from 900 px, and none under 480', () => {
    expect([1200, 900, 899, 480, 479].map(sideRoom)).toEqual([
      'full',
      'full',
      'tight',
      'tight',
      'none',
    ]);
  });

  it('gives the old side its share, half by default, each side keeping a quarter or 240', () => {
    expect(fitSides(undefined, 2260)).toEqual({ old: 1130, edge: { min: 565, max: 1695 } });
    expect(fitSides(0.3, 1000).old).toBe(300);
    expect(fitSides(0.1, 1000).old).toBe(250);
    expect(fitSides(0.9, 1000).old).toBe(750);
    // Under 960, 240 is more than a quarter.
    expect(fitSides(0.1, 800)).toEqual({ old: 240, edge: { min: 240, max: 560 } });
  });

  it('splits evenly with no edge at twice the narrowest side or less, where it couldn’t move', () => {
    expect(fitSides(0.8, 479)).toEqual({ old: 239.5 });
    expect(fitSides(0.8, 480)).toEqual({ old: 240 });
    expect(fitSides(0.8, 481)).toEqual({ old: 241, edge: { min: 240, max: 241 } });
  });
});

describe('shareOf', () => {
  it('is the old side’s share of the width, or none at even, within half a pixel', () => {
    expect(shareOf(300, 1000)).toBe(0.3);
    expect(shareOf(500, 1000)).toBeUndefined();
    expect(shareOf(500.4, 1000)).toBeUndefined();
    expect(shareOf(500.6, 1000)).toBeCloseTo(0.5006, 6);
  });

  it('is none for a width that isn’t there or a width that isn’t a number, never NaN', () => {
    expect(shareOf(0, 0)).toBeUndefined();
    expect(shareOf(300, Number.NaN)).toBeUndefined();
    expect(shareOf(Number.NaN, 1000)).toBeUndefined();
    expect(shareOf(1200, 1000)).toBe(1);
  });
});
