---
format: 1
stack: 399
commit: f0cd178647b6d35bafadbe91396c22aa12503d2e
---

## tl;dr

A repo's account was chosen once, as its first pull request opened, and couldn't be changed. These
layers let the reader change it, for every open tab of the repo at once, from a button in the header
and in the merge queue's and the glossary's tabs. Nothing is sent as an account other than the one on
screen, but for turning auto-merge off after a push, which goes as the account that turned it on.

## How the layers fit

Each layer needs the one below it:

- **Main's part comes first.** [`Switcher`](code:apps/desktop/src/features/tab/main/switch.ts) asks
  GitHub whether the account can see the repo, refuses while anything is being sent there, and then
  changes every tab. [`Sends`](code:packages/core/github/src/sends.ts) refuses a write as an account
  that none of the repo's open tabs acts as. Nothing in the window uses the switch in this layer alone.
- **The header's button is next.**
  [`Account.tsx`](code:apps/desktop/src/features/tab/window/Account.tsx) draws it and its menu.
  [`switched.ts`](code:apps/desktop/src/features/tab/window/switched.ts) has each feature let go of
  what was the old account's own. A toast says what stayed behind and offers the way back.
- **The two pages are last.** The merge queue's and the glossary's tabs get the button, and keep it
  when their page can't be read. The glossary's kept definitions now name the accounts GitHub gave
  them to, and
  [any other account lists none](code:apps/desktop/src/features/overview/main/terms.ts) until its own
  read goes through.
