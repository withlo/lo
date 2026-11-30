// The overview feature in the window: each pull request's tab's overview, checked as main reads
// it, shown as the first of the tab's middle views, with its mark in the view switch and what it
// says in the status bar; its markers in the diff; copying from its blocks' code, as in the diff;
// its sections, folded by hand and by the setting; the prompt `ya` copies; the overview skill's
// rows, with the command that installs it from a terminal, which `yc` copies; and the setting that
// turns overviews off, which takes every one of these away, and on again, with the reader's rows
// for writing them automatically, for the sections that start collapsed and for the glossary terms
// ignored. A repo's glossary's tab is drawn here too, and Delete term, which only it offers.

import { handlers, type Target } from '@lo/ui/commands';
import type { OverviewSection } from '@lo/ui/overview';
import { createElement } from 'react';

import { registry } from '../../../window/commands/registry.ts';
import type { WindowFeature } from '../../../window/features.ts';
import { client } from '../../../window/ipc.ts';
import { defineView } from '../../../window/slots.tsx';
import { setCodeElsewhere } from '../../diff/window/shared.ts';
import { contract as revisionsContract } from '../../revisions/contract.ts';
import { settingRow } from '../../settings/window/shared.ts';
import { viewIds } from '../../tab/contract.ts';
import {
  activeTab,
  dialogs,
  kinds,
  middle,
  onActiveTab,
  onSwitch,
  onTabSwitch,
  runOf,
  showingMiddle,
  status,
  type PullTab,
} from '../../tab/window/shared.ts';
import { overviewRows, setup } from '../../welcome/window/shared.ts';
import keys from '../keys.ts';
import { auto, on } from '../settings.ts';
import { CollapsedRow, IgnoredRow } from './Lists.tsx';
import { copyPrompt, promptNow } from './copy.ts';
import { DeleteTermDialog } from './DeleteTerm.tsx';
import { leaveChanges } from './changes.ts';
import { leaveEdit, termDraftsIn } from './edit.ts';
import { leaveDelete } from './remove.ts';
import { EditTermDialog } from './EditTerm.tsx';
import { UnlockTermDialog } from './UnlockTerm.tsx';
import { blockCode } from './copying.ts';
import { OVERVIEW_VIEW } from './labels.ts';
import { main, tabs } from './main.ts';
import { standingOf } from './facts.ts';
import { followMarkers, keepMarkersOnly } from './markers.ts';
import { OverviewMark } from './Mark.tsx';
import { choosing } from './opening.ts';
import { GlossaryTabView } from './GlossaryTab.tsx';
import { OverviewView } from './Overview.tsx';
import { InstallCommandRow, OverviewsRow, SkillRow, SkillStep } from './Rows.tsx';
import {
  foldAll,
  foldIn,
  foldSection,
  inEveryRepo,
  inThisRepo,
  isCollapsed,
  glossaryBlock,
  isHeading,
  openGlossary,
  openShown,
  sectionFor,
} from './sections.ts';
import { followOverviews, overviews, showStackOverview } from './shared.ts';
import {
  blockAt,
  codeIn,
  drawnIn,
  focusBlock,
  focusLink,
  follow,
  followName,
  followOf,
  goToGlossary,
  keepPlaces,
  loadNewer,
  looseControl,
  nextBlock,
  nextLink,
  scroll,
  setOpener,
  step,
  stepName,
  stepsIn,
  type DrawnOverview,
  type Scroll,
} from './follow.ts';
import { copyInstallCommand, followSkill, installable, installSkill } from './skill.ts';
import { keepSinceOnly } from './since.ts';
import {
  checkingStack,
  followStackOf,
  hasStackOverview,
  keepStacksOnly,
  LAYERS_AGAIN_MS,
  layersSaid,
  readLayersAgain,
  takeStackOverviews,
  takeStackState,
} from './stack.ts';
import { askForStack, onStackViews, stackViewOf } from './stacked.ts';
import { OverviewStatus } from './Status.tsx';
import {
  catchUp,
  keepOnly,
  readAgain,
  checked,
  states,
  takeOverviews,
  takeRevisions,
  takeState,
} from './store.ts';
import { takeStore } from './terms.ts';

/** Every command of the overview's, which Settings takes out of the app with overviews. */
const COMMANDS = Object.keys(keys.commands).map((name) => `${keys.feature}.${name}`);

/**
 * Closes what's asked of a term in tab `tab`, whose repository is switched to another account, and
 * what failed of one.
 */
function leaveTerms(tab: string): void {
  leaveEdit(tab);
  leaveChanges(tab);
  leaveDelete(tab);
}

/** The ids of the pull requests' tabs' views open now, as main lists them. */
function openViews(): Promise<string[]> {
  return tabs()
    .list()
    .then(({ tabs: open }) => viewIds(open.filter(({ kind }) => kind === 'pull')));
}

/** The prompt the overview of the pull request on screen offers, or why there's none. */
function promptOnScreen(): string | { why: string } {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return { why: 'Open a pull request first' };
  return promptNow(tab) ?? { why: 'This overview is up to date' };
}

/** The overview drawn in the tab on screen, or why a key for it can't run. */
function onScreen(): DrawnOverview | string {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return 'Open a pull request first';
  return drawnIn(tab.id) ?? 'Go to the overview first';
}

/**
 * A control with focus in the overview's view on screen, outside its blocks, which `⏎` presses:
 * with no overview drawn, such as one that couldn't be fetched, the view's own buttons.
 */
function looseOnScreen(): HTMLElement | undefined {
  const tab = activeTab();
  return tab?.kind === 'pull' ? looseControl(drawnIn(tab.id)) : undefined;
}

/** Whether there's an overview on screen for a key to act on, or why not. */
function overviewNow(): true | string {
  const overview = onScreen();
  return typeof overview === 'string' ? overview : true;
}

/** Runs `act` on the overview on screen. */
function withOverview(act: (overview: DrawnOverview) => void) {
  return (): void => {
    const overview = onScreen();
    if (typeof overview !== 'string') act(overview);
  };
}

/**
 * The block a key or menu acts on: the one its target names, a key's being the block that has
 * focus; or, for none, why there's none.
 */
function blockOf(target: Target): { overview: DrawnOverview; block: HTMLElement } | string {
  const overview = onScreen();
  if (typeof overview === 'string') return overview;
  if (target.kind === 'none') return 'Go to a block first';
  const block = blockAt(overview, target);
  if (block) return { overview, block };
  // An open section's heading isn't a block: what's under it is.
  return isHeading(overview, target) ? 'Go to a block first' : 'That block isn’t in this overview';
}

/** Whether a block's command can run on `target`, as `check` says of it. */
function onBlock(check: (overview: DrawnOverview, block: HTMLElement) => true | string) {
  return (target: Target): true | string => {
    const found = blockOf(target);
    return typeof found === 'string' ? found : check(found.overview, found.block);
  };
}

/** Runs `act` on the block `target` names. */
function withBlock(act: (overview: DrawnOverview, block: HTMLElement) => void) {
  return (target: Target): void => {
    const found = blockOf(target);
    if (typeof found !== 'string') act(found.overview, found.block);
  };
}

/** Whether the block `target` names points at code, which its menu lists going to. */
function hasCode(target: Target): boolean {
  const found = blockOf(target);
  return typeof found === 'string' || codeIn(found.overview, found.block) !== undefined;
}

/** Scrolls the overview on screen. */
function scrolling(how: Scroll) {
  return { run: withOverview((overview) => scroll(overview, how)), enabled: overviewNow };
}

/** Moves to the next or previous block. */
function moving(by: 1 | -1) {
  return {
    run: withOverview((overview) => {
      const next = nextBlock(overview, by);
      if (typeof next !== 'string') focusBlock(overview, next);
    }),
    enabled: () => {
      const overview = onScreen();
      if (typeof overview === 'string') return overview;
      const next = nextBlock(overview, by);
      return typeof next === 'string' ? next : true;
    },
  };
}

/** Moves to the next or previous link, part or control in the block that has focus. */
function linking(by: 1 | -1) {
  return {
    run: withOverview((overview) => {
      const next = nextLink(overview, by);
      if (typeof next === 'string') return;
      if (next instanceof HTMLElement && next.hasAttribute('data-lo-block')) {
        focusBlock(overview, next);
      } else {
        focusLink(overview, next);
      }
    }),
    enabled: () => {
      const overview = onScreen();
      if (typeof overview === 'string') return overview;
      const next = nextLink(overview, by);
      return typeof next === 'string' ? next : true;
    },
  };
}

/** Steps the walkthrough or tabs in the block that has focus. */
function stepping(by: 1 | -1) {
  return {
    run: withBlock((_overview, block) => step(block, by)),
    enabled: onBlock((_overview, block) => stepsIn(block)),
  };
}

/** What `act` calls a block's command on the block `target` names, as its chip and menu say it. */
function naming(act: (overview: DrawnOverview, block: HTMLElement) => string | undefined) {
  return (target: Target): string | undefined => {
    const found = blockOf(target);
    return typeof found === 'string' ? undefined : act(found.overview, found.block);
  };
}

/** Whether `target` is a section's heading, whose menu lists only what folds sections. */
function onHeading(target: Target): boolean {
  const overview = onScreen();
  return typeof overview !== 'string' && isHeading(overview, target);
}

/** Whether a block's menu, not a heading's, lists a command, as `listed` says otherwise. */
function onBlockMenu(listed: (target: Target) => boolean = () => true) {
  return (target: Target): boolean => !onHeading(target) && listed(target);
}

/** What a section's command acts on: the overview on screen, its tab and the section. */
interface SectionAt {
  tab: PullTab;
  overview: DrawnOverview;
  section: OverviewSection;
}

/**
 * The section a command acts on in the overview on screen (`sectionFor`), or why there's none: in
 * the tl;dr, or before any section, nothing folds, so its keys do nothing and say nothing.
 */
function sectionNow(target: Target): SectionAt | string {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return 'Open a pull request first';
  const overview = drawnIn(tab.id);
  if (!overview) return 'Go to the overview first';
  const section = sectionFor(overview, target);
  return section?.folds ? { tab, overview, section } : '';
}

/** Whether a section's command can run on `target`, or why not. */
function sectionReady(target: Target): true | string {
  const found = sectionNow(target);
  return typeof found === 'string' ? found : true;
}

/** Runs `act` on the section `target` names. */
function withSection(act: (at: SectionAt) => void) {
  return (target: Target): void => {
    const found = sectionNow(target);
    if (typeof found !== 'string') act(found);
  };
}

/** What a section's fold is called on `target` now: "Expand section" on one collapsed. */
function foldName(target: Target): string | undefined {
  const found = sectionNow(target);
  if (typeof found === 'string') return undefined;
  return isCollapsed(found.tab, found.overview.tree, found.section) ? 'Expand section' : undefined;
}

/** Folds every section of the overview on screen, or unfolds every one. */
function folding(collapse: boolean) {
  return {
    run: () => {
      const tab = activeTab();
      const overview = tab?.kind === 'pull' ? drawnIn(tab.id) : undefined;
      if (tab && overview) foldAll(tab.id, overview, collapse);
    },
    enabled: overviewNow,
    listed: onHeading,
  };
}

/** What main last said of the overview on screen, if it's said anything. */
function stateNow() {
  const tab = activeTab();
  return tab?.kind === 'pull' ? states.get(tab.id) : undefined;
}

/** Why the stack overview can't be shown in the tab on screen, if it can't. */
function stackOverviewNow(): true | string {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return 'Open a pull request first';
  if (hasStackOverview(tab.id)) return true;
  return checkingStack(tab.id, stackViewOf(tab.id)) ? 'Checking stack…' : 'No stack overview yet';
}

/**
 * Follows the overview of the stack the pull request's view on screen is a layer of, as its stack,
 * its own overview and what its layers' overviews say name it. A run of layers has none.
 */
function followOnScreen(): void {
  const tab = activeTab();
  if (tab?.kind !== 'pull' || runOf(tab.id) !== undefined) return;
  askForStack(tab.id);
  followStackOf(tab.id, stackViewOf(tab.id));
}

/** Reads the layers' overviews of the pull request's view on screen again, for any pushed since. */
function readOnScreenAgain(): void {
  const tab = activeTab();
  if (tab?.kind !== 'pull' || runOf(tab.id) !== undefined) return;
  readLayersAgain(tab.id, stackViewOf(tab.id));
}

/** Whether reading the ref again could find more: its last read failed, or it's read only once. */
function lookAgain(state: ReturnType<typeof stateNow>): boolean {
  return Boolean(state?.problem) || state?.watching === false;
}

export default {
  commands: handlers(keys, {
    show: showingMiddle(OVERVIEW_VIEW),
    showStack: {
      run: () => {
        const tab = activeTab();
        if (tab?.kind === 'pull') showStackOverview(tab);
      },
      enabled: stackOverviewNow,
      // The palette lists it only where there's one to show.
      listed: () => stackOverviewNow() === true,
    },
    nextBlock: moving(1),
    previousBlock: moving(-1),
    nextLink: linking(1),
    previousLink: linking(-1),
    nextStep: { ...stepping(1), named: naming((_overview, block) => stepName(block)) },
    previousStep: stepping(-1),
    follow: {
      // A control outside the blocks with focus, an open heading's chevron or `⋯` among them,
      // takes `⏎` as a click.
      run: (target) => {
        const loose = target.kind === 'none' || onHeading(target) ? looseOnScreen() : undefined;
        if (loose) loose.click();
        else withBlock(follow)(target);
      },
      enabled: (target) => {
        if ((target.kind === 'none' || onHeading(target)) && looseOnScreen()) return true;
        return onBlock((overview, block) => {
          const found = followOf(overview, block);
          return typeof found === 'string' ? found : true;
        })(target);
      },
      listed: onBlockMenu(hasCode),
      named: naming(followName),
    },
    scrollDown: scrolling('down'),
    scrollUp: scrolling('up'),
    top: scrolling('top'),
    bottom: scrolling('bottom'),
    pageDown: scrolling('pageDown'),
    pageUp: scrolling('pageUp'),
    goGlossary: {
      // A collapsed Glossary expands first, at once, as anything going into a section does. Run
      // from the palette, inside React's commit, it's drawn only once that's done: it's gone to
      // then.
      run: withOverview((overview) => {
        const tab = activeTab();
        if (tab?.kind === 'pull' && openGlossary(tab, overview)) {
          queueMicrotask(() => goToGlossary(overview));
        } else {
          goToGlossary(overview);
        }
      }),
      // By the overview's own blocks, which a collapsed Glossary still has.
      enabled: () => {
        const overview = onScreen();
        if (typeof overview === 'string') return overview;
        return glossaryBlock(overview.tree) === undefined ? 'This overview has no glossary' : true;
      },
    },
    loadNewer: {
      run: () => {
        const tab = activeTab();
        if (tab?.kind === 'pull') loadNewer(tab.id);
      },
      enabled: () => (stateNow()?.newer ? true : 'This is the latest overview'),
      listed: onBlockMenu(() => Boolean(stateNow()?.newer)),
    },
    retry: {
      run: () => {
        const tab = activeTab();
        if (tab?.kind === 'pull') readAgain(tab.id);
      },
      // After a failed read, or where main reads the ref once and doesn't watch it: a look again.
      enabled: () => (lookAgain(stateNow()) ? true : 'Nothing to try again'),
      listed: onBlockMenu(() => lookAgain(stateNow())),
    },
    copyPrompt: {
      run: async () => {
        const tab = activeTab();
        const prompt = promptOnScreen();
        if (tab?.kind === 'pull' && typeof prompt === 'string') await copyPrompt(tab.id, prompt);
      },
      enabled: () => {
        const prompt = promptOnScreen();
        return typeof prompt === 'string' || prompt.why;
      },
      listed: onBlockMenu(),
    },
    foldSection: {
      run: withSection(({ tab, overview, section }) =>
        foldSection(tab.id, overview, section, !isCollapsed(tab, overview.tree, section)),
      ),
      enabled: sectionReady,
      listed: onHeading,
      named: foldName,
      labelled: foldName,
    },
    foldHere: {
      run: withSection(({ tab, overview, section }) => foldIn(tab, overview, section, 'repo')),
      enabled: sectionReady,
      listed: onHeading,
      checked: (target) => {
        const found = sectionNow(target);
        return typeof found !== 'string' && inThisRepo(found.tab, found.section);
      },
    },
    foldEverywhere: {
      run: withSection(({ tab, overview, section }) => foldIn(tab, overview, section, 'every')),
      enabled: sectionReady,
      listed: onHeading,
      checked: (target) => {
        const found = sectionNow(target);
        return typeof found !== 'string' && inEveryRepo(found.section);
      },
    },
    unfoldAll: folding(false),
    foldAll: folding(true),
    installSkill: {
      run: async () => {
        await installSkill();
      },
      enabled: installable,
    },
    copyInstallCommand: { run: () => copyInstallCommand() },
  }),
  views: [
    // The first middle view, before the diff (20).
    defineView(middle, {
      id: OVERVIEW_VIEW,
      order: 10,
      label: 'Overview',
      kind: 'reading',
      // A pull request with no overview, or a run of layers, which has none, has nothing to read
      // beside the code: the timeline is.
      empty: (tab) =>
        runOf(tab) !== undefined || standingOf(states.get(tab), checked.get(tab)).kind === 'none',
      choosing,
      mark: OverviewMark,
      render: ({ tab, shown }) => createElement(OverviewView, { tab, shown }),
      present: overviews,
    }),
    defineView(status, {
      id: 'overview.status',
      order: 30,
      render: ({ tab }) => createElement(OverviewStatus, { tab }),
      present: overviews,
    }),
    // Settings › Pull requests, first, before what a tab opens on (10). It stays while they're off,
    // to turn them on again.
    settingRow(on, { order: 5 }),
    // After it: whether agents write them, which stays with overviews off, since it's about what
    // agents do, not what Lo shows; then the sections that start collapsed and the terms ignored,
    // which go with them.
    settingRow(auto, { order: 6 }),
    CollapsedRow,
    IgnoredRow,
    // The welcome's step that says what an overview is: first, before what a tab opens on (20).
    defineView(overviewRows, {
      id: 'overview.onRow',
      order: 10,
      render: () => createElement(OverviewsRow),
    }),
    // After the welcome screen's `lo` command (10) and its PR links (20).
    defineView(setup, {
      id: 'overview.skillStep',
      order: 30,
      render: () => createElement(SkillStep),
      present: overviews,
    }),
    // Settings › Integrations, after the `lo` command (10).
    SkillRow,
    InstallCommandRow,
    defineView(dialogs, {
      id: 'overview.editTerm',
      order: 50,
      render: () => createElement(EditTermDialog),
      present: overviews,
    }),
    defineView(dialogs, {
      id: 'overview.deleteTerm',
      order: 51,
      render: () => createElement(DeleteTermDialog),
      present: overviews,
    }),
    defineView(dialogs, {
      id: 'overview.unlockTerm',
      order: 55,
      render: () => createElement(UnlockTermDialog),
      present: overviews,
    }),
    // A repo's glossary is drawn in its tab, and in no other. With overviews off, it says so.
    defineView(kinds, {
      id: 'overview.glossaryTab',
      order: 0,
      render: ({ tab }) =>
        tab.kind === 'glossary' ? createElement(GlossaryTabView, { tab }) : null,
    }),
  ],
  start() {
    followSkill();
    followMarkers();
    // An account's changes to terms are its own.
    onSwitch({
      leftInRepo: ({ owner, repo }, from) => ({
        drafts: termDraftsIn({ owner, name: repo }, from),
        pending: 0,
      }),
      leave: leaveTerms,
    });
    onTabSwitch(leaveTerms);
    // History and a note going into a collapsed section expand it first, drawn or not.
    setOpener(openShown);
    // `yy` in a block's code copies from it, as in the diff.
    setCodeElsewhere(blockCode);
    // Off, the overview's commands go with its views, and what main said of each tab's overview;
    // on again, each tab's comes back as main reads it.
    let taken = true;
    followOverviews((now) => {
      registry().setOff(COMMANDS, !now);
      if (now === taken) return;
      taken = now;
      takeStackOverviews(now);
      if (!now) {
        takeOverviews(false, []);
        return;
      }
      openViews()
        // Unless they were turned off again meanwhile.
        .then((open) => {
          if (taken) takeOverviews(true, open);
        })
        .catch((error: unknown) => console.error("Lo couldn't list the tabs:", error));
    });
    main().subscribe('state', takeState);
    main().subscribe('stackState', takeStackState);
    // The stack's overview the view on screen follows changes with its stack, its own overview and
    // what its layers' overviews say.
    onStackViews(followOnScreen);
    states.subscribe(followOnScreen);
    checked.subscribe(followOnScreen);
    layersSaid.subscribe(followOnScreen);
    onActiveTab(followOnScreen);
    setInterval(readOnScreenAgain, LAYERS_AGAIN_MS);
    main().subscribe('store', takeStore);
    client(revisionsContract).subscribe('comparison', takeRevisions);
    // Each view of a pull request's tab keeps its overview until the tab closes.
    tabs().subscribe('tabs', ({ tabs: open }) => {
      const ids = new Set(viewIds(open));
      keepOnly(ids);
      keepPlaces(ids);
      keepSinceOnly(ids);
      keepMarkersOnly(ids);
      keepStacksOnly(ids);
    });
    openViews()
      .then(catchUp)
      .catch((error: unknown) => console.error("Lo couldn't list the tabs:", error));
  },
} satisfies WindowFeature;
