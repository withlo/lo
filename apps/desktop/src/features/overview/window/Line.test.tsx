// @vitest-environment jsdom
// The line under an overview's byline that counts what it suggests and what waits: where "Go to
// glossary" goes, to the overview's Glossary section, or with none, as on a merged pull request
// whose terms have joined, to the glossary's tab.

import { commandsOf, holdRegistry, Registry, type Command } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, onTestFinished } from 'vitest';

import glossaryKeys from '../../glossary/keys.ts';
import keys from '../keys.ts';
import { definitionsOf } from './definitions.ts';
import { DefinitionsLine } from './Glossary.tsx';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

it.each([
  [true, 'overview.goGlossary'],
  [false, 'glossary.show'],
])(
  'goes to the overview’s Glossary section, or with none, to the glossary’s tab',
  (section, id) => {
    const ran: string[] = [];
    const commands: Command[] = [...commandsOf(keys), ...commandsOf(glossaryKeys)].map(
      (command) => ({
        ...command,
        handler: { run: () => void ran.push(command.id) },
      }),
    );
    onTestFinished(holdRegistry(new Registry({ system: 'mac', commands })));
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    onTestFinished(() => {
      act(() => root.unmount());
      host.remove();
    });
    const known = { kind: 'reading' } as const;
    const none = definitionsOf([], [], known, { kind: 'pull', number: 80, state: 'merged' });
    act(() =>
      root.render(<DefinitionsLine definitions={{ ...none, joined: 1 }} section={section} />),
    );
    expect(host.textContent).toContain('1 term joined at merge');
    const button = [...host.querySelectorAll('button')].find(({ textContent }) =>
      textContent?.startsWith('Go to glossary'),
    );
    act(() => button?.click());
    expect(ran).toEqual([id]);
  },
);
