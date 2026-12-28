// The file finder's own keys: they work in it and in no other palette, where `⌥⏎` is the command
// palette's; and `⌘⏎`, which only ever sends, does nothing there.

import {
  Bindings,
  commandsOf,
  declaredBindings,
  match,
  parseKeys,
  systems,
  systemStrokes,
  type System,
} from '@lo/ui/commands';
import { expect, it } from 'vitest';

import registryKeys from '../keys/keys.ts';
import keys from './keys.ts';

const commands = [...commandsOf(keys), ...commandsOf(registryKeys)];

/** What a key typed in the field of a palette whose scope is `scope` runs, on `system`. */
function runs(key: string, scope: 'finder' | 'palette', system: System): string | undefined {
  const bindings = new Bindings(system, declaredBindings(commands, system));
  const [stroke] = systemStrokes(parseKeys(key), system);
  const { outcome } = match(
    bindings,
    undefined,
    { stroke: stroke!, repeat: false, composing: false, time: 0 },
    { scope, within: scope === 'finder' ? ['palette'] : [], text: true, editable: true },
  );
  return outcome.kind === 'run' ? outcome.command.id : undefined;
}

it('⌥⏎ opens a file whole and ⇥ lists the changed ones only, in the finder alone', () => {
  for (const system of systems) {
    expect(runs('alt+enter', 'finder', system)).toBe('tree.findWhole');
    expect(runs('tab', 'finder', system)).toBe('tree.findChanged');
    expect(runs('alt+enter', 'palette', system)).toBe('keys.showKey');
    expect(runs('tab', 'palette', system)).toBeUndefined();
    expect(runs('cmd+enter', 'finder', system)).toBeUndefined();
  }
});
