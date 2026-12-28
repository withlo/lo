// The settings feature in main: the settings file, which main reads, watches and writes, and the
// two settings this feature applies itself: the theme, and how much room the local copies may
// take.

import { app, nativeTheme, shell } from 'electron';

import { launch, query } from '../../../main/editor.ts';
import { keymapEditor, settingsFile } from '../../../main/environment.ts';
import { defineFeature } from '../../../main/features.ts';
import { provides } from '../../../main/services.ts';
import { IpcError } from '../../../ipc/contract.ts';
import { github } from '../../accounts/service.ts';
import { contract } from '../contract.ts';
import { motion } from '../settings.ts';
import { clearing, settings as service } from '../service.ts';
import { applySettings } from './apply.ts';
import { clear, measure } from './cache.ts';
import { written } from './file.ts';
import { openSettingsFile } from './open.ts';
import { createSettings, forWindow, type Settings } from './store.ts';

/** The settings file's path, in the folder Lo keeps the files people edit in. */
function settingsPath(): string {
  return settingsFile({
    packaged: app.isPackaged,
    platform: process.platform,
    home: app.getPath('home'),
    appData: app.getPath('appData'),
    env: process.env,
  });
}

let kept: Settings | undefined;

/** What other features clear with the cache, and how much room that takes, for those that say. */
const others = new Set<{
  readonly clear: () => void | Promise<void>;
  readonly room: (() => Promise<number>) | undefined;
}>();

function settings(): Settings {
  if (!kept) throw new IpcError('unavailable', 'settings.json isn’t read yet.');
  return kept;
}

export default defineFeature(contract, {
  // Clearing the cache clears the answers the accounts keep, too.
  uses: [github],
  provide({ publish }) {
    const path = settingsPath();
    kept = createSettings({
      path,
      shown: written(path, app.getPath('home')),
      changed: (state) => publish('state', state),
      log: (message, error) => console.error(message, error),
    });
    return [
      provides(service, kept),
      provides(clearing, {
        onClear(clearOther, room) {
          const added = { clear: clearOther, room };
          others.add(added);
          return () => {
            others.delete(added);
          };
        },
      }),
    ];
  },
  handlers: {
    read: () => settings().state(),
    set: async ({ key, value }) => {
      try {
        await settings().set(key, value);
      } catch (error) {
        throw forWindow(error);
      }
    },
    async openFile() {
      // The only file it opens is the settings file. It is checked and opened as text, never run.
      const result = await openSettingsFile(settingsPath(), {
        platform: process.platform,
        launch,
        linux: { query, env: process.env, home: app.getPath('home') },
        editor: keymapEditor({ packaged: app.isPackaged, env: process.env }),
      });
      // Why, as the code; what the system said, if anything, behind Details.
      if (!result.ok) throw new IpcError(result.why, result.said ?? '');
    },
    cacheUsage: (_input, { git }) =>
      measure(
        git,
        [...others].flatMap(({ room }) => room ?? []),
      ),
    clearCache: (_input, { git, use }) =>
      clear(
        git,
        use(github),
        [...others].map((other) => other.clear),
      ),
    showCache(_input, { git }) {
      // Lo's own folder, shown in its folder and never opened, so nothing in it runs.
      const root = git.cache?.root;
      if (root === undefined) throw new IpcError('noCache', 'The cache isn’t open.');
      shell.showItemInFolder(root);
    },
  },
  start({ git }) {
    // The window applies motion itself, so main only declares it, for Settings to change.
    settings().declare(motion);
    // The window follows the system's appearance, which this sets: the app feature reports it.
    applySettings(settings(), {
      appearance: nativeTheme,
      git,
      log: (message, error) => console.error(message, error),
    });
  },
  async stop() {
    await kept?.stop();
  },
});
