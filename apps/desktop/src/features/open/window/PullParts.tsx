// A pull request's parts in a list, drawn the same in the open box and in the Recent list: its
// state's icon, how many of its files are viewed, and the account it opens as.

import { Icon, STATE_ICONS, type PullRequestState } from '@lo/ui';

import type { ListedPull } from './pulls.ts';

const STATES: Readonly<Record<PullRequestState, { word: string; color: string }>> = {
  open: { word: 'Open', color: 'text-state-open' },
  draft: { word: 'Draft', color: 'text-state-draft' },
  merged: { word: 'Merged', color: 'text-state-merged' },
  closed: { word: 'Closed', color: 'text-state-closed' },
};

/** A pull request's state as its icon, in the state's color, or a plain one until it's known. */
export function StateIcon({ state }: Pick<ListedPull, 'state'>) {
  if (state === null) return <Icon name="git-pull-request" size={14} className="text-icon-muted" />;
  const { word, color } = STATES[state];
  return <Icon name={STATE_ICONS[state]} size={14} label={word} className={color} />;
}

/** How many of a pull request's files are viewed, while it's open: "12 / 40". */
export function Viewed({ pull: { state, viewed } }: { pull: ListedPull }) {
  if (!viewed || (state !== 'open' && state !== 'draft')) return null;
  const count = `${viewed.viewed} / ${viewed.files}`;
  return (
    <span role="img" aria-label={`${count} files viewed`} className="lo-num whitespace-nowrap">
      {count}
    </span>
  );
}

/** An account, as a list draws one beside its name. */
export const PERSON = <Icon name="user-round" size={14} className="text-fg-muted" />;

/** An account beside its icon, which tells it from a pull request's author. */
export function Account({ login }: { login: string }) {
  return (
    <span className="flex items-center gap-4">
      {PERSON}
      {login}
    </span>
  );
}
