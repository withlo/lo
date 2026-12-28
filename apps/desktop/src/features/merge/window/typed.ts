// The squash commit's title and message as the reader types them in the merge panel: main keeps them for
// the pull request as they're typed, and gives them back in a tab opened later, until it merges.

import type { TypedText } from '../contract.ts';
import { main } from './main.ts';
import { panels } from './store.ts';

/** Takes `change` as typed in view `id`'s merge panel, and has main keep it. */
export function typeCommit(id: string, change: Partial<TypedText>): void {
  panels.update(id, (panel) => ({ ...panel, ...change }));
  const { title, message } = panels.get(id);
  main()
    .keepTyped({ id, title, message })
    .catch((error: unknown) => console.error('Lo couldn’t keep the commit message:', error));
}

/**
 * Fills view `id`'s commit with what `login` typed for its pull request before, unless it's been read,
 * or something has been typed since.
 */
export function readTyped(id: string, login: string): void {
  const { typedAs } = panels.get(id);
  if (typedAs === login) return;
  // What another account typed is that account's.
  panels.update(id, (panel) => ({
    ...panel,
    typedAs: login,
    ...(typedAs === undefined ? {} : { title: '', message: '' }),
  }));
  main()
    .typed({ id })
    .then((typed) => {
      if (!typed) return;
      panels.update(id, (panel) =>
        panel.typedAs === login && panel.title === '' && panel.message === ''
          ? { ...panel, ...typed }
          : panel,
      );
    })
    .catch((error: unknown) => console.error('Lo couldn’t read the commit message:', error));
}
