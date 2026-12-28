// What the page's main thread did while a spec did something, from Chromium's trace of it.

import type { Page } from '@playwright/test';

/** A trace event, as Chromium writes it: times in microseconds. */
interface TraceEvent {
  name?: string;
  ph?: string;
  pid?: number;
  tid?: number;
  ts?: number;
  dur?: number;
  tdur?: number;
  args?: { beginData?: { dirtyObjects?: number } };
}

/** What a trace of the page's main thread has. */
export interface Trace {
  readonly events: readonly TraceEvent[];
  /** What the trace's clock is ahead of the page's by, in milliseconds. */
  readonly offset: number;
}

/**
 * Traces the page's main thread from now until the returned function is called, which gives its
 * events of `categories`. A mark the page makes as the trace starts sets the trace's clock against
 * the page's, and names the page's main thread. A trace that lost some of its events fails, since
 * what it lost would read as no work.
 */
export async function startTrace(
  page: Page,
  categories: readonly string[],
): Promise<() => Promise<Trace>> {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Tracing.start', {
    transferMode: 'ReturnAsStream',
    traceConfig: { includedCategories: [...categories, 'blink.user_timing'] },
  });
  const mark = await page.evaluate(() => performance.mark('lo-main-thread').startTime);
  return async () => {
    const complete = new Promise<{ stream?: string; dataLossOccurred: boolean }>((resolve) =>
      devtools.once('Tracing.tracingComplete', resolve),
    );
    await devtools.send('Tracing.end');
    const { stream, dataLossOccurred } = await complete;
    if (dataLossOccurred) throw new Error('the trace lost some of its events');
    if (!stream) throw new Error('the trace came without its stream');
    let text = '';
    for (;;) {
      const chunk = await devtools.send('IO.read', { handle: stream });
      text += chunk.base64Encoded ? Buffer.from(chunk.data, 'base64').toString() : chunk.data;
      if (chunk.eof) break;
    }
    await devtools.send('IO.close', { handle: stream });
    await devtools.detach();
    const parsed: unknown = JSON.parse(text);
    const listed: unknown = Array.isArray(parsed)
      ? parsed
      : Reflect.get(Object(parsed), 'traceEvents');
    const events: TraceEvent[] = Array.isArray(listed) ? listed : [];
    const marked = events.find((event) => event.name === 'lo-main-thread');
    if (marked?.ts === undefined) throw new Error('the trace has no mark from the page');
    const { pid, tid, ts } = marked;
    return {
      events: events.filter((event) => event.pid === pid && event.tid === tid),
      offset: ts / 1000 - mark,
    };
  };
}

/**
 * How many styles the page works out while it does `act`: one for each element whose style it works
 * out, and one more for each part of it a rule styles, such as its `::before`.
 */
export async function styled(page: Page, act: () => Promise<unknown>): Promise<number> {
  const stop = await startTrace(page, [
    'disabled-by-default-devtools.timeline.invalidationTracking',
  ]);
  await act();
  const { events } = await stop();
  return events.filter(({ name }) => name === 'StyleResolver::ResolveStyle').length;
}
