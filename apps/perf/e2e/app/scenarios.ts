// What the bench does in the app, as a person would, and what it reads as it does.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { MadePull, MadeServer } from '@lo/testing/github';

import type { Readings } from './budgets.ts';
import { timeLaunch } from './launch.ts';
import { type Lo, type Setup, startLo } from './lo.ts';
import { probeSource, SEEN, type Sight } from './probe.ts';
import type { Bench } from './pulls.ts';
import { askedTwice, oneAfterAnother, reads, waterfall } from './requests.ts';

export interface Run {
  readonly bench: Bench;
  readonly github: MadeServer;
  /** How long GitHub takes to answer, in milliseconds. */
  readonly latency: number;
  /** How many times each thing is done. */
  readonly runs: number;
  readonly readings: Readings;
  /** Pictures of the requests, by what they were for. */
  readonly pictures: Record<string, string>;
  log(line: string): void;
}

/** How long something the bench waits for may take before it's read as never coming. */
const LIMIT = 60_000;

function record({ readings }: Run, id: string, value: number | null | undefined): void {
  if (typeof value === 'number') (readings[id] ??= []).push(value);
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs `work` on a data folder of its own, which goes when it's done. */
async function onOwnData(
  { bench, github, latency }: Run,
  settings: Setup['settings'],
  work: (setup: Setup) => Promise<void>,
): Promise<void> {
  const data = mkdtempSync(join(tmpdir(), 'lo-bench-'));
  try {
    await work({
      data,
      origin: github.origin,
      remote: bench.remote,
      // As long as one of the API's answers: what a fetch with nothing new takes from GitHub.
      fetchDelay: latency,
      settings,
    });
  } finally {
    rmSync(data, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Starts Lo on `setup`, with the bench's readings in its page. */
async function started(setup: Setup): Promise<Lo> {
  const lo = await startLo(setup);
  await lo.page.evaluate(probeSource());
  return lo;
}

/** When `sight` is first on screen, in milliseconds since the Unix epoch. */
const seen = (lo: Lo, sight: Sight): Promise<number | null> =>
  lo.page.evaluate(([source, limit]) => window.loBench!.seen(source, limit), [
    SEEN[sight],
    LIMIT,
  ] as const);

/** Opens `pull` as a link from another app does, and gives its tab's ID. */
async function follow(lo: Lo, { owner, repo, number }: MadePull): Promise<string> {
  const reply = await lo.page.evaluate(
    (text) => window.lo.invoke('open.open', { text }),
    `https://github.com/${owner}/${repo}/pull/${number}`,
  );
  const id: unknown = reply.ok ? Reflect.get(Object(reply.value), 'id') : undefined;
  if (typeof id !== 'string') {
    throw new Error(`Lo couldn't open #${number}: ${JSON.stringify(reply)}`);
  }
  return id;
}

/** Opens `pull`'s tab at once, and gives the tab's ID. */
async function open(lo: Lo, { owner, repo, number }: MadePull): Promise<string> {
  const reply = await lo.page.evaluate(
    (input) => window.lo.invoke('tab.open', { kind: 'pull', ...input }),
    { owner, repo, number },
  );
  if (!reply.ok) throw new Error(`Lo couldn't open #${number}: ${JSON.stringify(reply)}`);
  return String(reply.value);
}

/**
 * Waits until Lo has nothing left to do: no request for a while longer than GitHub takes, and no
 * more code to index.
 */
async function quiet({ github, latency }: Run, lo: Lo): Promise<void> {
  const still = Math.max(1500, latency * 2);
  const until = Date.now() + LIMIT;
  for (;;) {
    const last = github.requests.at(-1);
    const since = last === undefined ? 0 : (last.ended ?? Date.now());
    const working = await lo.page.evaluate(() =>
      /Indexing code|Fetching local copy/.test(document.body.innerText),
    );
    if (Date.now() - since > still && !working) break;
    if (Date.now() > until) throw new Error('Lo never settled.');
    await pause(100);
  }
  await pause(500);
}

/** How long the page has to begin watching before what it watches for is asked for. */
const ARMING = 50;

/**
 * Does `act`, and reads how long until `source` was there because of it, and anything at all. Gives
 * when it was done.
 */
async function timed(
  run: Run,
  lo: Lo,
  id: string,
  source: string,
  act: () => Promise<void>,
): Promise<number> {
  // What an earlier press still changes isn't this one's.
  await lo.page.evaluate(() => window.loBench!.calm());
  const answer = lo.page.evaluate(([test, limit]) => window.loBench!.answer(test, limit), [
    source,
    10_000,
  ] as const);
  await pause(ARMING);
  const pressed = Date.now();
  await act();
  const { first, done } = await answer;
  if (done === null) run.log(`  ${id} was never answered`);
  record(run, id, done === null ? null : done - pressed);
  record(run, 'press.first', first === null ? null : first - pressed);
  return pressed;
}

/** Presses `key`, `times` over, each answered once `source` is true, and `after` puts it back. */
async function press(
  run: Run,
  lo: Lo,
  id: string,
  key: string,
  source: string,
  times: number,
  after?: () => Promise<void>,
): Promise<void> {
  const keys = key.split(' ');
  for (let index = 0; index < times; index++) {
    // A sequence is timed from its last key.
    for (const each of keys.slice(0, -1)) await lo.page.keyboard.press(each);
    await timed(run, lo, id, source, () => lo.page.keyboard.press(keys.at(-1)!));
    await after?.();
    await pause(150);
  }
}

/** Reads the memory of every process Lo runs, in MB. */
async function memoryOf(lo: Lo): Promise<number> {
  const metrics = await lo.app.evaluate(({ app }) =>
    app
      .getAppMetrics()
      .map(({ type, name, memory }) => [name ?? type, memory.workingSetSize] as const),
  );
  return metrics.reduce((total, [, kilobytes]) => total + kilobytes, 0) / 1000;
}

type Size = 'small' | 'large';
const pullOf = ({ bench }: Run, size: Size): MadePull =>
  size === 'large' ? bench.large : bench.small[0]!;

/**
 * Opens a pull request Lo has never seen, on its timeline and on its diff, then opens it again
 * once it has, then once more after Lo was quit.
 */
export async function opening(run: Run, size: Size): Promise<void> {
  const pull = pullOf(run, size);
  for (let index = 0; index < run.runs; index++) {
    for (const view of ['timeline', 'diff'] as const) {
      await onOwnData(run, { 'tab.open': view }, async (setup) => {
        const lo = await started(setup);
        await quiet(run, lo);
        const at = run.github.requests.length;
        const from = Date.now();
        const note = async (id: string, sight: Sight) => {
          const time = await seen(lo, sight);
          record(run, id, time === null ? null : time - from);
        };
        const watched = [
          note(`${size}.new.${view}`, view),
          ...(view === 'timeline'
            ? [
                note(`${size}.new.tab`, 'tab'),
                note(`${size}.new.title`, 'title'),
                note(`${size}.new.files`, 'files'),
                note(`${size}.new.merge`, 'merge'),
              ]
            : []),
        ];
        const tab = await follow(lo, pull);
        await Promise.all(watched);
        await quiet(run, lo);
        const requests = reads(run.github.requests.slice(at));
        if (view === 'timeline') {
          record(run, `${size}.new.requests`, requests.length);
          record(run, `${size}.new.trips`, oneAfterAnother(requests));
          record(run, `${size}.new.twice`, askedTwice(requests));
          record(
            run,
            `${size}.new.all`,
            Math.max(...requests.map((each) => each.ended ?? 0)) - from,
          );
        }
        run.pictures[`A new ${size} pull request, on its ${view}`] = waterfall(requests, from);
        const long = await lo.page.evaluate((since) => window.loBench!.longTasks(since), from);
        record(run, `${size}.longest`, Math.max(0, ...long.map((each) => each.duration)));
        for (const each of long.filter(({ duration }) => duration > 100)) {
          run.log(`  a task of ${Math.round(each.duration)} ms as ${size} opened: ${each.script}`);
        }

        // Known now: closed, and opened again from Recent, where it's first.
        await lo.page.evaluate((id) => window.lo.invoke('tab.close', { ids: [id] }), tab);
        if ((await seen(lo, 'recent')) === null) throw new Error('Recent never showed.');
        await pause(1000);
        const tabbed = seen(lo, 'tab');
        const again = await timed(run, lo, `${size}.known.${view}`, SEEN[view], () =>
          lo.page.keyboard.press('Enter'),
        );
        const shown = await tabbed;
        record(run, `${size}.known.tab`, shown === null ? null : shown - again);
        await lo.close();
      });
    }
    run.log(`opened ${size}, ${index + 1} of ${run.runs}`);
  }
}

/** Moves around an open pull request that has settled: its views, its files, and what opens over it. */
export async function reading(run: Run, size: Size): Promise<void> {
  const pull = pullOf(run, size);
  const times = run.runs * 4;
  await onOwnData(run, { 'tab.open': 'timeline' }, async (setup) => {
    const lo = await started(setup);
    const { page } = lo;
    await open(lo, pull);
    await seen(lo, 'timeline');
    await quiet(run, lo);
    // The first switch builds the diff, which isn't what a switch costs: it's measured as opening.
    await page.getByRole('tab', { name: 'Diff', exact: true }).click();
    await seen(lo, 'diff');
    await quiet(run, lo);
    const escape = async () => {
      await page.keyboard.press('Escape');
      await seen(lo, 'noDialog');
    };

    for (let index = 0; index < times; index++) {
      for (const [view, name] of [
        ['timeline', 'Timeline'],
        ['diff', 'Diff'],
      ] as const) {
        const box = await page.getByRole('tab', { name, exact: true }).boundingBox();
        if (!box) throw new Error(`There's no ${name} to click.`);
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
        await page.mouse.move(x, y);
        await pause(300);
        await timed(run, lo, `${size}.view.${view}`, SEEN[view], () => page.mouse.click(x, y));
      }
    }

    // A click leaves focus on the tab it chose; Esc gives it to the view.
    await page.keyboard.press('Escape');
    const changed = SEEN.anything;
    await press(run, lo, `${size}.nextFile`, '] f', changed, times);
    await press(run, lo, `${size}.line`, 'j', changed, times * 2);
    await press(run, lo, `${size}.palette`, 'Meta+k', SEEN.palette, times, escape);
    await page.keyboard.press('Meta+k');
    await seen(lo, 'palette');
    for (const key of 'timelin') await press(run, lo, `${size}.palette.key`, key, changed, 1);
    await escape();
    await press(run, lo, `${size}.finder`, 'Meta+p', SEEN.palette, times, escape);
    await page.keyboard.press('Meta+p');
    await seen(lo, 'palette');
    for (const key of 'modulet') await press(run, lo, `${size}.finder.key`, key, changed, 1);
    await escape();
    await press(run, lo, `${size}.review`, 'Meta+Enter', SEEN.dialog, times, escape);
    await press(run, lo, `${size}.merge`, 'm', SEEN.dialog, times, escape);
    await press(run, lo, `${size}.box`, 'c', SEEN.box, 1);
    for (const key of 'This reads well, but ') {
      await press(run, lo, `${size}.box.key`, key === ' ' ? 'Space' : key, changed, 1);
    }
    await page.keyboard.press('Escape');

    await scrolling(run, lo, size);
    record(run, `${size}.memory`, await memoryOf(lo));
    await lo.close();
  });
  run.log(`read ${size}`);
}

/** How fast the diff scrolls, in px a second, and how far. */
const SPEED = 8000;
const LENGTH = 40_000;

/** Scrolls the diff as a trackpad does, through Chromium's own gesture, and reads every frame. */
async function scrolling(run: Run, lo: Lo, size: Size): Promise<void> {
  const { page } = lo;
  const cdp = await page.context().newCDPSession(page);
  const box = await page.locator('.lo-diffview').first().boundingBox();
  if (!box) throw new Error('The diff has no box to scroll.');
  for (let index = 0; index < run.runs; index++) {
    for (const way of [-1, 1]) {
      const time = (LENGTH / SPEED) * 1000;
      const frames = page.evaluate((ms) => window.loBench!.frames(ms), time);
      await cdp.send('Input.synthesizeScrollGesture', {
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
        yDistance: way * LENGTH,
        speed: SPEED,
        gestureSourceType: 'mouse',
      });
      const times = (await frames).toSorted((a, b) => a - b);
      record(run, `${size}.frame.p99`, times[Math.ceil(times.length * 0.99) - 1]);
      record(run, `${size}.frame.max`, times.at(-1));
    }
  }
}

/** Opens Lo with nothing kept, then with ten tabs from last time, and moves between them. */
export async function tabs(run: Run): Promise<void> {
  await onOwnData(run, { 'tab.open': 'timeline' }, async (setup) => {
    record(run, 'launch.first', (await timeLaunch(setup)).first);
    for (let index = 0; index < run.runs; index++) {
      record(run, 'launch.recent', (await timeLaunch(setup)).first);
    }
    let lo = await started(setup);
    for (const pull of run.bench.small.slice(0, 10)) {
      await open(lo, pull);
      await seen(lo, 'timeline');
      await quiet(run, lo);
    }
    await lo.close();
    for (let index = 0; index < run.runs; index++) {
      const { title, readable } = await timeLaunch(setup);
      record(run, 'launch.title', title);
      record(run, 'launch.tab', readable);
    }
    run.log('launched');

    lo = await started(setup);
    await quiet(run, lo);
    for (const round of ['first', ...Array.from({ length: run.runs }, () => 'switch')]) {
      // The strip has room for eight, the last of them the last opened, and lists the rest in a menu.
      for (let place = 1; place <= 7; place++) {
        const title = JSON.stringify(run.bench.small[place - 1]!.title);
        const source = `[...document.querySelectorAll('[data-lo-pull] h1')].some((each) => shown(each) && each.textContent === ${title}) && ${SEEN.timeline}`;
        await lo.page.evaluate(probeSource([source]));
        await press(run, lo, `tabs.${round}`, `Meta+${place}`, source, 1);
        await pause(round === 'first' ? 1500 : 200);
      }
    }
    await quiet(run, lo);
    record(run, 'tabs.memory', await memoryOf(lo));
    await lo.close();
    run.log('switched tabs');
  });
}

/** Follows a link to a small pull request while a large one, just opened, still reads. */
export async function busy(run: Run): Promise<void> {
  for (let index = 0; index < run.runs; index++) {
    await onOwnData(run, { 'tab.open': 'timeline' }, async (setup) => {
      const lo = await started(setup);
      await quiet(run, lo);
      await follow(lo, run.bench.large);
      await seen(lo, 'title');
      await pause(1000);
      const { title } = run.bench.small[0]!;
      const titled = `[...document.querySelectorAll('[data-lo-strip] [role=tab][aria-selected=true]')].some((each) => each.textContent.includes('small'))`;
      const drawn = `[...document.querySelectorAll('[data-lo-pull] h1')].some((each) => shown(each) && each.textContent === ${JSON.stringify(title)}) && ${SEEN.timeline}`;
      await lo.page.evaluate(probeSource([titled, drawn]));
      const watch = (source: string) =>
        lo.page.evaluate(([test, limit]) => window.loBench!.seen(test, limit), [
          source,
          LIMIT,
        ] as const);
      const from = Date.now();
      const watched = [watch(titled), watch(drawn)] as const;
      await follow(lo, run.bench.small[0]!);
      const [tab, timeline] = await Promise.all(watched);
      record(run, 'busy.tab', tab === null ? null : tab - from);
      record(run, 'busy.timeline', timeline === null ? null : timeline - from);
      await lo.close();
    });
  }
  run.log('followed a link while busy');
}

/** How long Lo is watched doing nothing. */
const IDLE = 60_000;

/** Leaves a pull request open in front: what Lo spends, and how soon a change on GitHub shows. */
export async function waiting(run: Run): Promise<void> {
  const pull = pullOf(run, 'small');
  await onOwnData(run, { 'tab.open': 'timeline' }, async (setup) => {
    const lo = await started(setup);
    await open(lo, pull);
    await seen(lo, 'timeline');
    await quiet(run, lo);
    // Lo reads most often with its window in front, which a bench mustn't take from whoever is at
    // the computer, so the app is told that it is, and never that it isn't.
    await lo.app.evaluate(({ app }) => {
      app.removeAllListeners('browser-window-blur');
      app.emit('browser-window-focus');
    });
    await pause(5000);

    const cdp = await lo.page.context().newCDPSession(lo.page);
    await cdp.send('Performance.enable');
    const spent = async () => {
      const cpu = await lo.app.evaluate(({ app }) =>
        app.getAppMetrics().reduce((total, each) => total + (each.cpu.cumulativeCPUUsage ?? 0), 0),
      );
      const { metrics } = await cdp.send('Performance.getMetrics');
      const metric = (name: string) => metrics.find((each) => each.name === name)?.value ?? 0;
      return { cpu, scripts: metric('ScriptDuration'), layouts: metric('LayoutCount') };
    };
    const asked = run.github.requests.length;
    const before = await spent();
    await pause(IDLE);
    const after = await spent();
    const minutes = IDLE / 60_000;
    record(run, 'idle.cpu', ((after.cpu - before.cpu) / (IDLE / 1000)) * 100);
    record(run, 'idle.scripts', ((after.scripts - before.scripts) * 1000) / minutes);
    record(run, 'idle.layouts', (after.layouts - before.layouts) / minutes);
    record(run, 'idle.requests', (run.github.requests.length - asked) / minutes);

    for (let index = 0; index < run.runs * 2; index++) {
      // At no moment in particular of the wait between two reads.
      await pause(3000 + ((index * 3700) % 9000));
      const id = `fresh-${Date.now()}`;
      const source = `[...document.querySelectorAll('[data-lo-post="${id}"]')].length > 0`;
      await lo.page.evaluate(probeSource([source]));
      await lo.page.mouse.move(640, 500);
      const showing = lo.page.evaluate(([test, limit]) => window.loBench!.seen(test, limit), [
        source,
        LIMIT,
      ] as const);
      const from = Date.now();
      const at = new Date(from).toISOString();
      pull.comments.push({ id, author: 'ada', body: 'Something new.', createdAt: at });
      pull.updatedAt = at;
      // The timeline holds what comes while nobody touches it, so somebody does: the wheel moves a
      // pixel there and back.
      const scrolls = setInterval(() => {
        void lo.page.mouse.wheel(0, 1).then(() => lo.page.mouse.wheel(0, -1));
      }, 100);
      const shown = await showing;
      clearInterval(scrolls);
      record(run, 'fresh', shown === null ? null : shown - from);
    }
    await lo.close();
    run.log('waited');
  });
}
