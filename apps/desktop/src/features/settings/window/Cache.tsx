// Settings' Storage rows: how much room the cache takes against its limit, with "Clear cache" and
// the button that shows its folder, and the limit itself.

import { Button, bytes, EmptyState, Input, Meter, Problem, Setting, SettingsCommand } from '@lo/ui';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';

import { systemOf } from '../../../window/commands/registry.ts';
import { client } from '../../../window/ipc.ts';
import { contract, type CacheUsage } from '../contract.ts';
import { cacheCap, CACHE_CAP_MAX, GB } from '../settings.ts';
import { wholeNumber } from './format.ts';
import { defineRow, type RowWords, settingRow, useSetting, type ControlProps } from './shared.ts';
import { cacheStore, measureCache } from './storage.ts';

/** The size limit, in GB, as a field: what's typed counts when the field is left or `⏎` is pressed. */
function SizeLimit({ value, change, note, noteId }: ControlProps<number>) {
  const [draft, setDraft] = useState<string>();
  const [invalid, setInvalid] = useState(false);

  const commit = () => {
    if (draft === undefined) return;
    const gb = wholeNumber(draft);
    const wrong = gb === undefined || gb < 1 || gb > CACHE_CAP_MAX;
    setInvalid(wrong);
    note(
      wrong ? `Use a whole number from 1 to ${CACHE_CAP_MAX.toLocaleString('en-US')}.` : undefined,
    );
    if (wrong) return;
    setDraft(undefined);
    if (gb !== value) change(gb);
  };

  return (
    <>
      <div className="w-64">
        <Input
          mono
          inputMode="numeric"
          aria-label="Size limit in GB"
          aria-describedby={noteId}
          invalid={invalid}
          value={draft ?? String(value)}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit();
          }}
        />
      </div>
      <span className="text-fg-muted text-ui" aria-hidden="true">
        GB
      </span>
    </>
  );
}

/** How many times, a second apart, Settings asks again while Lo is still opening the cache. */
const OPENING_TRIES = 30;

/** The room the comments and images Lo keeps take, which the limit doesn't count. */
const commentsTake = (room: number) => `${bytes(room)} of comments and images`;

/** How full the cache is, under its row: a meter and its numbers, or why there's none. */
function Usage({
  usage,
  cap,
  gaveUp,
  again,
}: {
  usage: CacheUsage | undefined;
  cap: number;
  gaveUp: boolean;
  again: () => void;
}) {
  if (usage === undefined) return <span className="text-fg-muted text-small">Measuring…</span>;
  if (usage.status === 'checking') {
    return gaveUp ? (
      <Problem
        title="Can’t use the cache folder"
        action={{ label: 'Check again', onClick: again }}
      />
    ) : (
      <span className="text-fg-muted text-small">Looking for Git…</span>
    );
  }
  if (usage.status === 'unavailable') {
    // In the place the list of local copies would have, boxed as Settings' lists are.
    return (
      <>
        <div className="rounded-md border border-border-subtle">
          <EmptyState fit="list" icon="hard-drive" title="No local copies" />
        </div>
        {usage.comments > 0 && (
          <span className="text-fg-muted tabular-nums text-small">
            {commentsTake(usage.comments)}
          </span>
        )}
      </>
    );
  }
  const limit = cap * GB;
  return (
    <div className="flex items-center gap-12">
      <div className="min-w-0 flex-1">
        <Meter value={usage.used} max={limit} label="Room the local copies take" />
      </div>
      <span className="flex-none text-fg-muted tabular-nums text-small">
        {bytes(usage.used)} of {bytes(limit)}
        {usage.comments > 0 && ` · ${commentsTake(usage.comments)}`}
      </span>
    </div>
  );
}

/** The cache's row: what it holds, how full it is, "Clear cache", and its folder in Finder. */
function Cache({ label, description }: RowWords) {
  const cap = useSetting(cacheCap);
  const usage = useStore(cacheStore, (state) => state.usage);
  const [tries, setTries] = useState(0);
  const [clearing, setClearing] = useState(false);
  const [kept, setKept] = useState(0);
  const [failed, setFailed] = useState(false);
  const refresh = measureCache;
  useEffect(refresh, [refresh]);
  // Lo looks for git once its window is up and opens the cache after, so Settings may be first.
  useEffect(() => {
    if (usage?.status !== 'checking' || tries >= OPENING_TRIES) return undefined;
    const timer = setTimeout(() => {
      setTries(tries + 1);
      refresh();
    }, 1000);
    return () => clearTimeout(timer);
  }, [usage, tries, refresh]);

  const clear = async () => {
    setClearing(true);
    setFailed(false);
    try {
      setKept((await client(contract).clearCache()).kept);
    } catch (error) {
      console.error("Lo couldn't clear the cache:", error);
      setFailed(true);
    } finally {
      setClearing(false);
      refresh();
    }
  };

  return (
    <Setting
      label={label}
      description={description}
      below={
        <div className="flex flex-col gap-8">
          <Usage
            usage={usage}
            cap={cap}
            gaveUp={tries >= OPENING_TRIES}
            again={() => {
              setTries(0);
              refresh();
            }}
          />
          {kept > 0 && !failed && (
            <span role="status" className="text-fg-muted text-small">
              {kept === 1
                ? '1 local copy is in use and wasn’t cleared.'
                : `${kept} local copies are in use and weren’t cleared.`}
            </span>
          )}
          {failed && (
            <Problem
              title="Couldn’t clear the cache"
              action={{ label: 'Try again', onClick: () => void clear() }}
            />
          )}
        </div>
      }
    >
      <SettingsCommand command="settings.showCache">
        {systemOf(navigator.platform) === 'mac' ? 'Show in Finder' : 'Show in file manager'}
      </SettingsCommand>
      <Button busy={clearing} working="Clearing…" align="end" onClick={() => void clear()}>
        Clear cache
      </Button>
    </Setting>
  );
}

export default [
  defineRow({
    id: 'settings.cache',
    group: 'storage',
    order: 10,
    label: 'Cache',
    description: 'Local copies of repos and data saved from GitHub.',
    words: () => ['clear', 'local copies', 'git', 'folder', 'Finder', 'file manager'],
    render: Cache,
  }),
  settingRow(cacheCap, { order: 20, id: 'settings.cacheCap', control: SizeLimit }),
];
