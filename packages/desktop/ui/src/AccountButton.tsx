import { cva } from 'class-variance-authority';
import { useRef, type MouseEvent, type Ref } from 'react';

import { Avatar } from './Avatar.tsx';
import { Swap } from './Collapse.tsx';
import { givenUp } from './cut.ts';
import { Icon } from './Icon.tsx';
import { keyAria } from './Key.tsx';
import { Spinner } from './Spinner.tsx';
import { Tooltip } from './Tooltip.tsx';

export interface AccountButtonProps {
  /** The account, or `null` for nobody, as for a public repository read without signing in. */
  account: string | null;
  /** The address of the account's picture, which is loaded only once it shows. */
  image: string | undefined;
  /** Its tooltip: "Choose account…". */
  label: string;
  /** Its key, as the system shows each key of it: `['g', 'a']`. */
  keys?: readonly string[] | undefined;
  /** That key as `aria-keyshortcuts` says it. */
  shortcut?: string | undefined;
  /** The account is being changed: it takes no press, and a ring turns in its chevron's place. */
  working?: boolean | undefined;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  /** The button, for its menu to open under. */
  ref?: Ref<HTMLButtonElement> | undefined;
}

/** No fill at rest, so it's a line of the row like the rest, until the pointer is on it. */
const FACE =
  'inline-flex h-control-h flex-none items-center justify-center rounded-sm px-6 whitespace-nowrap text-fg move-tint text-small hover:bg-hover focus-visible:shadow-ring active:bg-press aria-expanded:bg-press';

/** What ends it, in one place: its chevron, or the ring while it works. */
const end = cva('col-start-1 row-start-1 inline-flex', {
  variants: { shown: { true: '', false: 'invisible' } },
});

/**
 * Who a tab acts as, "as rozed-bot", the one place a tab says it, and the button that changes it.
 * In a row that gives up what it draws (`useGiveUp`), it gives up its "as" (`as`), then its name
 * (`account`), whole, which leaves the small control's square with the account's picture, and the
 * name in its tooltip. The name changes in one Swap.
 */
export function AccountButton({
  account,
  image,
  label,
  keys,
  shortcut,
  working = false,
  onClick,
  ref,
}: AccountButtonProps) {
  const name = useRef<HTMLSpanElement>(null);
  const says = account === null ? 'Not signed in' : `as ${account}`;
  return (
    <Tooltip label={<AccountTip says={says} label={label} name={name} />} keys={keys}>
      <button
        ref={ref}
        type="button"
        aria-haspopup="menu"
        aria-label={says}
        {...keyAria(keys, shortcut, label)}
        {...(working ? { 'aria-busy': true, 'aria-disabled': true } : {})}
        data-squares="account"
        className={FACE}
        // A press leaves focus where it was, which is where its menu gives it back.
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          if (!working) onClick(event);
        }}
      >
        <span data-takes="account" className="inline-flex text-fg-muted">
          {working ? (
            <Spinner />
          ) : account === null ? (
            <Icon name="user-round" size={14} />
          ) : (
            <Avatar login={account} size="xs" image={image} lazy />
          )}
        </span>
        <span ref={name} data-gives="account" data-fit className="inline-flex items-center gap-6">
          {account !== null && (
            <span data-gives="as" className="text-fg-muted">
              as
            </span>
          )}
          <Swap id={account ?? ''} className={account === null ? 'text-fg-muted' : ''}>
            {account ?? says}
          </Swap>
        </span>
        <span data-gives="account" className="ms-4 inline-grid items-center text-fg-subtle">
          <span className={end({ shown: !working })}>
            <Icon name="chevron-down" size={12} />
          </span>
          <span className={end({ shown: working })}>
            {working ? <Spinner /> : <span className="size-12" />}
          </span>
        </span>
      </button>
    </Tooltip>
  );
}

/** Its tooltip, read as it opens: what it does, or, given up, who the tab acts as. */
function AccountTip({
  says,
  label,
  name,
}: {
  says: string;
  label: string;
  name: { readonly current: HTMLSpanElement | null };
}) {
  return <span>{name.current !== null && givenUp(name.current) ? says : label}</span>;
}
