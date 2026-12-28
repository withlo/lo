// Who a tab acts as, at the end of its header's first row, or of its page's title: the button that
// says so and opens the menu of its repository's accounts, the menu, and under the button, why it
// couldn't open, or a switch came to nothing.

import { AccountButton, Avatar, ContextMenu, Popover, Problem, useControl } from '@lo/ui';
import { findScope, scopesOver, takeKeys } from '@lo/ui/commands';
import { useCallback, useEffect, useRef } from 'react';
import { useStore } from 'zustand';

import { loginImage } from '../../../window/images.ts';
import {
  accountsOf,
  accountsOpener,
  closeAccounts,
  fixAccount,
  menus,
  notePress,
  openAgain,
  pressAccounts,
  refusals,
  repoKey,
  runChosen,
  setAccountButton,
  switchesStore,
  switchTo,
} from './accounts.ts';
import { chosenOf, menuOf, type SwitchRefused } from './accountWords.ts';
import { useKept } from './kept.ts';

/** The command that opens the menu of accounts. */
export const CHOOSE = 'tab.chooseAccount';

/** Where a tab's menu and what's under its button are put in the page: inside `.lo-app`. */
function container(): HTMLElement | null {
  return document.getElementById('root');
}

export interface AccountProps {
  /** The tab, or its view on screen. */
  readonly id: string;
  readonly owner: string;
  readonly repo: string;
  /** Who it acts as, once it's known: `null` for nobody. */
  readonly account: string | null | undefined;
  /** The accounts the tab asks which of it opens with, while it does, and what choosing one does. */
  readonly asked?:
    { readonly logins: readonly string[]; readonly choose: (login: string) => void } | undefined;
}

/** Who a tab acts as, and the menu that changes it. */
export function Account({ id, owner, repo, account, asked }: AccountProps) {
  const control = useControl(CHOOSE);
  const switching = useStore(switchesStore, (all) => all.has(repoKey({ owner, repo })));
  const refused = useKept(refusals, id);
  const keep = useCallback(
    (element: HTMLButtonElement | null) => setAccountButton(id, element),
    [id],
  );
  return (
    <>
      {account !== undefined && (
        <AccountButton
          ref={keep}
          account={account}
          image={account === null ? undefined : loginImage(account, 'xs')}
          label={control?.label ?? 'Choose account…'}
          keys={control?.keys}
          shortcut={control?.shortcut}
          working={switching}
          onClick={(event) => pressAccounts(id, event)}
        />
      )}
      <AccountsMenu id={id} owner={owner} repo={repo} asked={asked} />
      <Refused
        id={id}
        refused={refused}
        again={(login) => {
          if (login === undefined) openAgain(id);
          else void switchTo(id, { owner, repo }, login);
        }}
      />
    </>
  );
}

/** The menu of the accounts a tab's repository may act as, under what opened it. */
function AccountsMenu({ id, owner, repo, asked }: Omit<AccountProps, 'account'>) {
  const open = useKept(menus, id);
  const accounts = useKept(accountsOf, id);
  // As it was, for what it does as it closes.
  const held = useRef(open);
  if (open) held.current = open;
  const menu = held.current;
  const box = open?.opener.getBoundingClientRect();
  // One left open as its tab goes off screen doesn't come back with it.
  useEffect(() => () => closeAccounts(id), [id]);
  return (
    <ContextMenu
      open={open !== undefined && accounts !== undefined}
      onOpenChange={(next) => {
        if (!next) closeAccounts(id);
      }}
      label="Accounts"
      caption={`Account for ${owner}/${repo}`}
      align="end"
      anchor={box && { x: box.left, y: box.top, width: box.width, height: box.height }}
      sections={
        menu && accounts
          ? menuOf(menu.rows, accounts).map((section) =>
              section.map((row) =>
                row.chosen === undefined
                  ? row
                  : {
                      ...row,
                      picture: (
                        <Avatar login={row.label} size="xs" image={loginImage(row.label, 'xs')} />
                      ),
                    },
              ),
            )
          : []
      }
      finalFocus={menu?.from}
      opener={menu?.opener}
      highlightFirst={menu?.keyed}
      onClosed={(chosen) => {
        const row = chosen === undefined || !menu ? undefined : chosenOf(menu.rows, chosen);
        if (row === undefined) return;
        if (row.kind !== 'account') runChosen(row);
        else if (asked?.logins.includes(row.login)) asked.choose(row.login);
        else if (accounts?.using !== row.login) void switchTo(id, { owner, repo }, row.login);
      }}
      container={container()}
    />
  );
}

/** The scopes `Esc` closes something of its own in. */
const OWN_ESCAPE: ReadonlySet<string> = new Set(['menu', 'dialog', 'palette', 'box']);

/** Whether `Esc` closes something of its own where focus is: in one of those, or a scope inside one. */
function hasOwnEscape(): boolean {
  const scope = findScope(document.activeElement);
  return [scope.name, ...scopesOver(scope)].some((name) => OWN_ESCAPE.has(name));
}

/**
 * Why the last switch came to nothing, or the menu didn't open, under the button, which keeps the
 * account it had.
 */
function Refused({
  id,
  refused,
  again,
}: {
  id: string;
  refused: SwitchRefused | undefined;
  again: (login: string | undefined) => void;
}) {
  const open = refused !== undefined;
  // Found once it's drawn, which may be in the same frame.
  const anchor = useCallback(() => accountsOpener(id) ?? null, [id]);
  // It takes no focus, so `Esc` is heard wherever focus is, ahead of what it does there.
  useEffect(() => {
    if (!open) return undefined;
    return takeKeys((event) => {
      if (event.key !== 'Escape' || event.isComposing) return false;
      if (hasOwnEscape()) return false;
      refusals.set(id, undefined);
      return true;
    });
  }, [open, id]);
  const action = refused?.action;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) refusals.set(id, undefined);
      }}
      anchor={anchor}
      align="end"
      label={refused?.title}
      scope="dialog"
      takeFocus={false}
      container={container()}
      className="flex status-details flex-col gap-8 p-12"
    >
      {refused && (
        <div className="contents" onClickCapture={notePress}>
          <Problem
            layout="details"
            tone="danger"
            title={refused.title}
            reason={refused.reason}
            details={refused.details}
            action={
              action && {
                label: action.label,
                onClick: () => {
                  refusals.set(id, undefined);
                  if (action.kind === 'again') again(refused.login);
                  else fixAccount(action);
                },
              }
            }
          />
        </div>
      )}
    </Popover>
  );
}
