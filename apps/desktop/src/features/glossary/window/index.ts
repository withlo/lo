// A repo's glossary in the window: `g l`, which shows it in a tab of its own, and in that tab, the
// keys that move between its terms, expand and collapse the one the keyboard is on, go to its
// filter and empty it, add a term, and go to the next term with a suggestion. Each through what the
// overview shares, which draws the tab; they go with overviews, as Settings turns them off, and
// come back.

import { handlers } from '@lo/ui/commands';

import { registry } from '../../../window/commands/registry.ts';
import type { WindowFeature } from '../../../window/features.ts';
import {
  clearGlossaryFilter,
  filterGlossary,
  followOverviews,
  glossaryClearReady,
  glossaryFilterReady,
  glossaryMoveReady,
  glossaryShowReady,
  glossaryTurnReady,
  goToNextSuggestion,
  moveInGlossary,
  moveToGlossaryEnd,
  newTerm,
  newTermReady,
  nextSuggestionReady,
  showGlossary,
  turnGlossaryRow,
} from '../../overview/window/shared.ts';
import keys from '../keys.ts';

/** Every command of the glossary's, which go with overviews. */
const COMMANDS = Object.keys(keys.commands).map((name) => `${keys.feature}.${name}`);

export default {
  commands: handlers(keys, {
    show: { run: showGlossary, enabled: glossaryShowReady },
    down: { run: () => moveInGlossary(1), enabled: glossaryMoveReady },
    up: { run: () => moveInGlossary(-1), enabled: glossaryMoveReady },
    top: { run: () => moveToGlossaryEnd('first'), enabled: glossaryMoveReady },
    bottom: { run: () => moveToGlossaryEnd('last'), enabled: glossaryMoveReady },
    pageDown: { run: () => moveInGlossary('pageDown'), enabled: glossaryMoveReady },
    pageUp: { run: () => moveInGlossary('pageUp'), enabled: glossaryMoveReady },
    open: {
      run: (target) => turnGlossaryRow(target, true),
      enabled: (target) => glossaryTurnReady(target, true),
    },
    close: {
      run: (target) => turnGlossaryRow(target, false),
      enabled: (target) => glossaryTurnReady(target, false),
    },
    filter: { run: filterGlossary, enabled: glossaryFilterReady },
    clearFilter: { run: clearGlossaryFilter, enabled: glossaryClearReady },
    new: { run: newTerm, enabled: newTermReady },
    nextSuggestion: { run: goToNextSuggestion, enabled: nextSuggestionReady },
  }),
  start() {
    followOverviews((on) => registry().setOff(COMMANDS, !on));
  },
} satisfies WindowFeature;
