// Which terms' rows each tab has expanded, in an overview's Glossary section or the repo's
// glossary's tab, by the keys they're named by there: kept while the tab is open, across revisions.

import { tabState } from '../../tab/window/shared.ts';

/** Each tab's terms whose rows are expanded, by the keys its overviews name them by. */
export const expandedRows = tabState<ReadonlySet<string>>(() => new Set());
