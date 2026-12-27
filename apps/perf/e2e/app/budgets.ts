// What Lo is held to, and what the bench measures each against. A budget is judged by the middle of
// its readings, or by the worst but one in twenty where it says so, on this machine, with answers
// from the made GitHub, whose own time is taken off where the budget is GitHub's time and some more.

import { max, median, percentile, shown } from '../../bench/stats.ts';

export interface Budget {
  readonly id: string;
  readonly what: string;
  readonly limit: number;
  readonly unit: 'ms' | '%' | '';
  /** Judged by the 95th percentile rather than the median. */
  readonly p95?: boolean;
}

/** A reading that's reported and judged against nothing. */
const NONE = Number.POSITIVE_INFINITY;

function ms(id: string, what: string, limit: number, p95 = false): Budget {
  return { id, what, limit, unit: 'ms', p95 };
}

/** Every reading, in the report's order. `trip` is how long GitHub takes to answer. */
export function budgets(trip: number): readonly Budget[] {
  const opened = (size: 'small' | 'large'): Budget[] => [
    ms(`${size}.new.tab`, `New ${size} pull request, from a link: its tab`, 50),
    ms(`${size}.new.title`, `New ${size} pull request: title`, trip + 100),
    ms(`${size}.new.timeline`, `New ${size} pull request: timeline`, 2 * trip + 100),
    ms(`${size}.new.diff`, `New ${size} pull request: first file's diff`, 2 * trip + 100),
    ms(`${size}.new.files`, `New ${size} pull request: file list`, 2 * trip + 100),
    ms(`${size}.new.merge`, `New ${size} pull request: whether it can merge`, 2 * trip + 100),
    ms(`${size}.new.all`, `New ${size} pull request: last request answered`, NONE),
    {
      id: `${size}.new.requests`,
      what: `New ${size} pull request: requests`,
      limit: NONE,
      unit: '',
    },
    {
      id: `${size}.new.trips`,
      what: `New ${size} pull request: one after another`,
      limit: 2,
      unit: '',
    },
    { id: `${size}.new.twice`, what: `New ${size} pull request: asked twice`, limit: 0, unit: '' },
    ms(`${size}.known.tab`, `Known ${size} pull request: its tab`, 50),
    ms(`${size}.known.timeline`, `Known ${size} pull request: timeline`, 100),
    ms(`${size}.known.diff`, `Known ${size} pull request: first file's diff`, 100),
    ms(`${size}.view.diff`, `${size}: Timeline to Diff`, 50, true),
    ms(`${size}.view.timeline`, `${size}: Diff to Timeline`, 50, true),
    ms(`${size}.nextFile`, `${size}: next file`, 50, true),
    ms(`${size}.line`, `${size}: next line`, 50, true),
    ms(`${size}.palette`, `${size}: palette opens`, 50, true),
    ms(`${size}.palette.key`, `${size}: a key in the palette`, 16, true),
    ms(`${size}.finder`, `${size}: finder opens`, 50, true),
    ms(`${size}.finder.key`, `${size}: a key in the finder`, 16, true),
    ms(`${size}.review`, `${size}: review dialog opens`, 50, true),
    ms(`${size}.merge`, `${size}: merge panel opens`, 50, true),
    ms(`${size}.box`, `${size}: comment box opens`, 50, true),
    ms(`${size}.box.key`, `${size}: a key in the comment box`, 16, true),
    ms(`${size}.longest`, `${size}: longest task while opening`, 50),
    ms(`${size}.frame.p99`, `${size}: scrolling the diff, 99th percentile frame`, 16.7),
    ms(`${size}.frame.max`, `${size}: scrolling the diff, longest frame`, 50),
    { id: `${size}.memory`, what: `${size}: memory of every process, MB`, limit: NONE, unit: '' },
  ];
  return [
    ms('press.first', 'Any press to the first change', 50, true),
    ms('launch.first', 'First launch: Recent', NONE),
    ms('launch.recent', 'Launch: Recent', 500),
    ms('launch.title', 'Launch with ten tabs: title', 500),
    ms('launch.tab', 'Launch with ten tabs: the tab readable', 1000),
    ...opened('small'),
    ...opened('large'),
    ms('tabs.switch', 'Ten tabs: switch tab', 50, true),
    ms('tabs.first', 'Ten tabs: first switch to a tab after launch', 100, true),
    ms('busy.tab', 'A link while a large one opens: its tab', 50),
    ms('busy.timeline', 'A link while a large one opens: timeline', 3 * trip + 100),
    { id: 'tabs.memory', what: 'Ten tabs: memory of every process, MB', limit: NONE, unit: '' },
    ms('fresh', 'A comment on GitHub shows', 5000, true),
    { id: 'idle.cpu', what: 'Idle in front: CPU of every process', limit: 1, unit: '%' },
    { id: 'idle.scripts', what: 'Idle in front: window scripts, ms a minute', limit: 0, unit: '' },
    { id: 'idle.layouts', what: 'Idle in front: layouts a minute', limit: 0, unit: '' },
    { id: 'idle.requests', what: 'Idle in front: requests a minute', limit: NONE, unit: '' },
  ];
}

/** Each budget's readings, by its ID. */
export type Readings = Record<string, number[]>;

/** What the report judges of `readings`, or nothing where there are none. */
export function judged(budget: Budget, readings: Readings): number | undefined {
  const values = readings[budget.id] ?? [];
  return budget.p95 ? percentile(values, 95) : median(values);
}

/** The report's table: each budget, what's measured now, and before where there's another run. */
export function table(trip: number, now: Readings, before?: Readings): string {
  const lines = [
    `| What | Budget | ${before ? 'Before | ' : ''}Now | Worst | Readings | Over |`,
    `| ---- | -----: | ${before ? '-----: | ' : ''}-----: | -----: | -----: | -----: |`,
  ];
  for (const budget of budgets(trip)) {
    const value = judged(budget, now);
    if (value === undefined) continue;
    const digits = Math.abs(value) < 20 && budget.unit !== '' ? 1 : 0;
    const said = (each: number | undefined) =>
      each === undefined ? '–' : `${shown(each, digits)}${budget.unit && ` ${budget.unit}`}`;
    const over = value - budget.limit;
    lines.push(
      `| ${[
        budget.what + (budget.p95 ? ' (p95)' : ''),
        budget.limit === NONE ? '–' : said(budget.limit),
        ...(before ? [said(judged(budget, before))] : []),
        said(value),
        said(max(now[budget.id]!)),
        String(now[budget.id]!.length),
        budget.limit === NONE ? '' : over > 0 ? `**+${said(over)}**` : 'ok',
      ].join(' | ')} |`,
    );
  }
  return `${lines.join('\n')}\n`;
}
