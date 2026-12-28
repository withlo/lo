// @vitest-environment jsdom
// A root a feature makes for itself, as in a code view: what's drawn there copies as the rest of the
// window does.

import { CopyButton, useCopy } from '@lo/ui';
import { act } from 'react';
import { expect, test } from 'vitest';

import { rootIn } from './root.tsx';
import { installBridge } from './test/bridge.ts';

function Copier() {
  const copy = useCopy();
  return <CopyButton onCopy={() => copy('const a = 1;')} />;
}

test('what’s drawn in a root of a feature’s own copies through main, and goes with it', async () => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const bridge = installBridge({ 'tab.copy': () => undefined });
  const host = document.createElement('div');
  const root = rootIn(host);
  act(() => root.render(<Copier />));
  await act(async () => host.querySelector('button')!.click());
  expect(bridge.calls).toEqual([['tab.copy', { text: 'const a = 1;' }]]);
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Copied');
  await act(async () => root.remove());
  expect(host.childElementCount).toBe(0);
});
