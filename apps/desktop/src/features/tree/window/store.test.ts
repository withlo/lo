// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Bridge } from '../../../ipc/bridge.ts';
import { contract, FOLDERS_LIMIT, type TreePath, type TreeState } from '../contract.ts';
import { askFolders, folders, outdated, setOpen, showState, states } from './store.ts';

/** The folders asked for in each request. */
const asked: number[] = [];

beforeAll(() => {
  const bridge: Bridge = {
    invoke: vi.fn<Bridge['invoke']>((channel, input) => {
      const parsed = contract.requests.folder.input.safeParse(input);
      // A request the contract refuses counts as none.
      asked.push(parsed.success ? parsed.data.paths.length : 0);
      if (channel !== 'tree.folder' || !parsed.success) {
        return Promise.resolve({ ok: false, error: { code: 'invalid', message: 'refused' } });
      }
      return Promise.resolve({
        ok: true,
        value: parsed.data.paths.map((path) => ({ path, entries: [] })),
      });
    }),
    subscribe: vi.fn<Bridge['subscribe']>(() => () => undefined),
  };
  Reflect.set(window, 'lo', bridge);
});

afterEach(() => {
  asked.length = 0;
});

const AT = 'a'.repeat(40);

/** Tab `id`'s tree at `at`, sent folder by folder, with a change to `changed`. */
function byFolder(id: string, at: string, changed: string): TreeState {
  return {
    id,
    at,
    listing: { kind: 'folders', root: [{ path: { text: 'src' }, kind: 'folder' }] },
    from: 'local',
    changes: [{ path: { text: changed }, change: 'modified', previous: null, generated: null }],
    changesFrom: 'local',
    partial: false,
    problem: null,
    omitted: 0,
    compared: null,
    start: null,
  };
}

describe('asking main for folders', () => {
  it('asks in batches main takes, so more than it takes at once all load', async () => {
    showState({ ...byFolder('t1', AT, ''), changes: [] });
    const paths: TreePath[] = Array.from({ length: 600 }, (_, index) => ({ text: `d${index}` }));
    askFolders('t1', AT, paths);
    // Asked again while waiting: nothing more goes.
    askFolders('t1', AT, paths);
    await vi.waitFor(() => expect(folders.get('t1').entries.size).toBe(600));
    expect(asked).toEqual([FOLDERS_LIMIT, 100]);
  });
});

describe('a tree that comes', () => {
  it('shows once the folders open in it are here, and the last one goes on until then', async () => {
    showState({ ...byFolder('t2', AT, ''), listing: { kind: 'loading' }, changes: null });
    showState(byFolder('t2', AT, 'src/api/a.ts'));
    expect(states.get('t2')?.changes).toBeNull();
    await vi.waitFor(() => expect(states.get('t2')?.changes).not.toBeNull());
    expect([...folders.get('t2').entries.keys()]).toEqual(['src', 'src/api']);
    expect(asked).toEqual([2]);
    // A push: nothing of it is read yet, then its files, folder by folder too, one closed by hand.
    const next = 'b'.repeat(40);
    showState({ ...byFolder('t2', next, ''), listing: { kind: 'loading' }, changes: null });
    expect(states.get('t2')?.at).toBe(AT);
    expect(outdated.get('t2')).toBe(true);
    setOpen('t2', 'src/api', false);
    setOpen('t2', 'docs', true);
    showState(byFolder('t2', next, 'src/api/b.ts'));
    // What it says meanwhile, as of what couldn't be read, is what shows.
    showState({ ...byFolder('t2', next, 'src/api/b.ts'), omitted: 3 });
    expect(states.get('t2')?.at).toBe(AT);
    await vi.waitFor(() => expect(states.get('t2')).toMatchObject({ at: next, omitted: 3 }));
    expect([...folders.get('t2').entries.keys()]).toEqual(['src', 'docs']);
    expect(outdated.get('t2')).toBe(false);
  });
});
