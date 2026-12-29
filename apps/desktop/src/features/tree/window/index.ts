import { handlers } from '@lo/ui/commands';
import { createElement } from 'react';

import { announce, fail } from '../../../window/commands/notices.tsx';
import type { WindowFeature } from '../../../window/features.ts';
import { client } from '../../../window/ipc.ts';
import { defineView } from '../../../window/slots.tsx';
import { changeSetting, settingNow, settingRow } from '../../settings/window/shared.ts';
import { contract as tabContract } from '../../tab/contract.ts';
import { dialogs, left } from '../../tab/window/shared.ts';
import keys from '../keys.ts';
import { mode } from '../settings.ts';
import {
  closeRow,
  focusedFile,
  githubPage,
  markable,
  markViewed,
  move,
  movePage,
  moveToEnd,
  openRow,
  pullOnScreen,
  setAll,
  show,
  showable,
  toggleRow,
  treeShown,
  wholeShowable,
} from './actions.ts';
import { Files } from './Files.tsx';
import { Finder } from './Finder.tsx';
import { findFile, openFinder, openWhole, toggleChangedOnly, wholeReady } from './finding.ts';
import { main } from './main.ts';
import { pathOfKey } from './paths.ts';
import { choices, showState } from './store.ts';
import { goToTree, onFindFile, pathOf, showFile } from './shared.ts';

/** Runs `act` on the pull request's tab on screen, with the count typed before the key, or 1. */
function onTab(
  act: (tab: string, count: number) => void,
): (target: unknown, count?: number) => void {
  return (_target, count = 1) => {
    const tab = pullOnScreen();
    if (typeof tab !== 'string') act(tab.id, count);
  };
}

/** Why a key for the tree can't run: there's no pull request on screen. */
function inPull(): true | string {
  const tab = pullOnScreen();
  return typeof tab === 'string' ? tab : true;
}

/** The file a command acts on: the one it was given, or the one the keyboard is on. */
function fileOf(target: { kind: 'file'; file: string } | { kind: 'none' }, tab: string) {
  return target.kind === 'file' ? target.file : focusedFile(tab);
}

const tabs = () => client(tabContract);

export default {
  commands: handlers(keys, {
    find: { run: openFinder, enabled: inPull },
    findChanged: { run: toggleChangedOnly },
    findWhole: { run: openWhole, enabled: wholeReady },
    focus: {
      run: onTab(goToTree),
      enabled: () => {
        const ready = inPull();
        return ready === true ? treeShown() : ready;
      },
    },
    asTree: {
      run: () => {
        void changeSetting(mode, 'tree');
      },
      enabled: inPull,
    },
    reviewOrder: {
      run: () => {
        void changeSetting(mode, settingNow(mode) === 'review' ? 'tree' : 'review');
      },
      enabled: inPull,
    },
    changedOnly: {
      run: onTab((tab) =>
        choices.update(tab, (current) => ({ ...current, changedOnly: !current.changedOnly })),
      ),
      enabled: inPull,
    },
    down: { run: onTab((tab, count) => move(tab, 1, count)), enabled: inPull },
    up: { run: onTab((tab, count) => move(tab, -1, count)), enabled: inPull },
    top: { run: onTab((tab) => moveToEnd(tab, 'first')), enabled: inPull },
    bottom: { run: onTab((tab) => moveToEnd(tab, 'last')), enabled: inPull },
    pageDown: { run: onTab((tab) => movePage(tab, 1)), enabled: inPull },
    pageUp: { run: onTab((tab) => movePage(tab, -1)), enabled: inPull },
    open: { run: onTab(openRow), enabled: inPull },
    enter: {
      run: (target) => {
        const tab = pullOnScreen();
        if (typeof tab !== 'string') show(tab.id, target.file, true);
      },
      enabled: (target) => {
        const tab = pullOnScreen();
        return typeof tab === 'string' ? tab : showable(tab.id, target.file);
      },
    },
    close: { run: onTab(closeRow), enabled: inPull },
    openAll: { run: onTab((tab) => setAll(tab, true)), enabled: inPull },
    closeAll: { run: onTab((tab) => setAll(tab, false)), enabled: inPull },
    show: {
      run: (target) => {
        const tab = pullOnScreen();
        if (typeof tab === 'string') return;
        const key = target.kind === 'file' ? target.file : undefined;
        const row = key ?? focusedFile(tab.id);
        // On a folder, as a click: it opens, or closes.
        if (row !== undefined) show(tab.id, row);
        else toggleRow(tab.id);
      },
      enabled: (target) => {
        const tab = pullOnScreen();
        if (typeof tab === 'string') return tab;
        const key = fileOf(target, tab.id);
        return key === undefined ? true : showable(tab.id, key);
      },
    },
    markViewed: {
      run: (target, count, asKey) => {
        const tab = pullOnScreen();
        if (typeof tab !== 'string') markViewed(tab.id, target.file, count, asKey);
      },
      enabled: (target) => {
        const tab = pullOnScreen();
        return typeof tab === 'string' ? tab : markable(tab.id, target.file);
      },
    },
    wholeFile: {
      run: (target) => {
        const tab = pullOnScreen();
        if (typeof tab !== 'string') showFile('whole', tab.id, target.file);
      },
      enabled: () => {
        const ready = inPull();
        return ready === true ? wholeShowable() : ready;
      },
    },
    copyPath: {
      // Said in a note, as no button in view says it.
      run: async (target) => {
        const tab = pullOnScreen();
        const path = typeof tab === 'string' ? pathOfKey(target.file) : pathOf(tab.id, target.file);
        try {
          await tabs().copy({ text: path.text });
        } catch (error) {
          console.error("Lo couldn't copy the path:", error);
          fail('Couldn’t copy the path', error instanceof Error ? error.message : undefined);
          return;
        }
        announce('Copied path');
      },
    },
    openOnGithub: {
      run: async (target) => {
        const tab = pullOnScreen();
        const link = typeof tab === 'string' ? undefined : githubPage(tab, target.file);
        if (link) await tabs().openExternal({ url: await link() });
      },
      enabled: (target) => {
        const tab = pullOnScreen();
        if (typeof tab === 'string') return tab;
        return githubPage(tab, target.file) !== undefined || 'No link to this file';
      },
    },
  }),
  views: [
    // After the accounts' dialogs and the open box.
    defineView(dialogs, { id: 'tree.finder', order: 20, render: () => createElement(Finder) }),
    // Settings › Pull requests, after how a pull request opens and the diff's rows.
    settingRow(mode, { order: 40, command: 'tree.reviewOrder' }),
    defineView(left, {
      id: 'tree.files',
      order: 20,
      render: ({ tab }) =>
        createElement(Files, {
          tab,
          // A click on a folder's row, its twisty or not, opens or closes it; on a file, shows it.
          onRow: (id, key) => show(id, key),
        }),
    }),
  ],
  start() {
    main().subscribe('state', showState);
    // A reference to a file that isn't there offers to find one of its name.
    onFindFile(findFile);
  },
} satisfies WindowFeature;
