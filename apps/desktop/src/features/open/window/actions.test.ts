// @vitest-environment jsdom
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import { followLink } from './actions.ts';

const said = { copies: true };
const bridge = installBridge({
  'open.open': () => ({ kind: 'browser' }),
  'tab.copy': () => {
    if (!said.copies) throw new Error('The clipboard is busy.');
  },
});

afterEach(() => {
  bridge.calls.length = 0;
  said.copies = true;
});

describe('followLink', () => {
  it('opens a page through main, a plain http one over https, and has nothing to say of it', async () => {
    expect(followLink('https://example.com/a')).toBeUndefined();
    expect(followLink('http://www.example.com/submit-pr')).toBeUndefined();
    expect(followLink('javascript:alert(1)')).toBeUndefined();
    await vi.waitFor(() =>
      expect(bridge.calls).toEqual([
        ['open.open', { text: 'https://example.com/a' }],
        ['open.open', { text: 'https://www.example.com/submit-pr' }],
      ]),
    );
  });

  it('copies any other http address through main, and says how that went', async () => {
    await expect(followLink('http://localhost:3000/')).resolves.toBe('copied');
    expect(bridge.calls).toEqual([['tab.copy', { text: 'http://localhost:3000' }]]);

    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    onTestFinished(() => quiet.mockRestore());
    said.copies = false;
    await expect(followLink('http://localhost:3000/')).resolves.toBe('failed');
    expect(quiet).toHaveBeenCalledOnce();
  });
});
