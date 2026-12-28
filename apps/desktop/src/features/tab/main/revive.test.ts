import { EventEmitter } from 'node:events';

import type { MessageBoxOptions } from 'electron';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { Returns } from './crashes.ts';
import { CRASHING, HUNG, revive } from './revive.ts';

/** A question asked of the reader, and the button that answers it. */
interface Asked {
  readonly question: MessageBoxOptions;
  readonly press: (button: number) => void;
}

/** A window that `revive` watches, with everything it did, in order. */
function start(returns: Returns = 'whole') {
  const did: string[] = [];
  const questions: Asked[] = [];
  const page = new EventEmitter();
  const frame = new EventEmitter();
  const state = { returns, focused: true, destroyed: false };
  const contents = Object.assign(page, {
    reload: () => void did.push('reload'),
    focus: () => void did.push('focus'),
    forcefullyCrashRenderer: () => {
      did.push('stop');
      page.emit('render-process-gone', {}, { reason: 'killed', exitCode: 9 });
    },
  });
  const window = Object.assign(frame, {
    webContents: contents,
    isDestroyed: () => state.destroyed,
    isFocused: () => state.focused,
  });
  const stop = revive(window, {
    stopped: () => state.returns,
    ask: (question) =>
      new Promise((resolve) => {
        questions.push({ question, press: resolve });
        question.signal?.addEventListener('abort', () => resolve(question.cancelId ?? -1));
      }),
    asked: () => void did.push('asked'),
    back: () => void did.push('back'),
    quit: () => void did.push('quit'),
    log: () => {},
  });
  onTestFinished(stop);
  return {
    did,
    questions,
    state,
    stop,
    crash: () => page.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 5 }),
    loaded: () => page.emit('did-finish-load'),
    hang: () => frame.emit('unresponsive'),
    answers: () => frame.emit('responsive'),
  };
}

/** Lets what was queued run, and what that queues in turn. */
async function settled(): Promise<void> {
  for (let turn = 0; turn < 2; turn++) await new Promise((resolve) => setImmediate(resolve));
}

describe('a window whose page crashes', () => {
  it('loads again by itself, has the keyboard back, and says so once', async () => {
    const { did, crash, loaded, questions } = start();
    loaded();
    expect(did).toEqual([]);
    crash();
    await settled();
    expect(did).toEqual(['reload']);
    loaded();
    loaded();
    expect(did).toEqual(['reload', 'focus', 'back']);
    expect(questions).toEqual([]);
  });

  it('says nothing itself where the tab says what it’s without, and takes no focus behind another app', async () => {
    const { did, crash, loaded, state } = start('less');
    state.focused = false;
    crash();
    await settled();
    loaded();
    expect(did).toEqual(['reload']);
  });

  it('waits for the reader once it keeps crashing', async () => {
    const { did, crash, questions } = start('ask');
    crash();
    await settled();
    expect(did).toEqual([]);
    expect(questions[0]?.question).toMatchObject(CRASHING);
    questions[0]?.press(0);
    await settled();
    expect(did).toEqual(['asked', 'reload']);
    crash();
    questions[1]?.press(1);
    await settled();
    expect(did).toEqual(['asked', 'reload', 'quit']);
  });

  it('stays down as Lo quits, and once it’s closed', async () => {
    const quitting = start();
    quitting.crash();
    quitting.stop();
    const closed = start();
    closed.state.destroyed = true;
    closed.crash();
    await settled();
    expect([quitting.did, closed.did]).toEqual([[], []]);
  });
});

describe('a window whose page hangs', () => {
  it('is reloaded only as the reader says, without a word of it after', async () => {
    const { did, hang, loaded, questions } = start();
    hang();
    hang();
    await settled();
    expect(questions).toHaveLength(1);
    expect(questions[0]?.question).toMatchObject(HUNG);
    questions[0]?.press(0);
    await settled();
    expect(did).toEqual([]);
    // Still hung, it asks again.
    hang();
    questions[1]?.press(1);
    await settled();
    expect(did).toEqual(['stop', 'reload']);
    loaded();
    expect(did).toEqual(['stop', 'reload', 'focus']);
  });

  it('takes its question down as it answers, or crashes', async () => {
    const { did, hang, answers, crash, questions } = start();
    hang();
    answers();
    await settled();
    expect(questions[0]?.question.signal?.aborted).toBe(true);
    expect(did).toEqual([]);
    hang();
    crash();
    await settled();
    expect(questions[1]?.question.signal?.aborted).toBe(true);
    expect(did).toEqual(['reload']);
  });
});
