import { redrawPictures } from '@lo/ui';
import type { ImageSize } from '@lo/ui/markdown';
import { describe, expect, it, vi } from 'vitest';

import { avatarImage, imageSizes, knowSizes, loginImage, onSized, redrawBot } from './images.ts';

vi.mock('@lo/ui', () => ({
  redrawPictures: vi.fn<(change: (address: string) => string | undefined) => void>(),
}));

describe('avatarImage', () => {
  it("asks for a person's or an organization's avatar at twice the size it's drawn", () => {
    expect(avatarImage({ login: 'tess-okafor', type: 'User' }, 'lg')).toBe(
      'lo-image://avatar/tess-okafor?s=56',
    );
    expect(avatarImage({ login: 'rozed-dev', type: 'Organization' }, 'sm')).toBe(
      'lo-image://avatar/rozed-dev?s=40',
    );
  });

  it("asks for a bot's avatar by its app's slug, which main finds the picture of", () => {
    expect(avatarImage({ login: 'cursor', type: 'Bot' }, 'lg')).toBe('lo-image://bot/cursor?s=56');
    expect(avatarImage({ login: 'github-actions[bot]', type: 'Bot' }, 'sm')).toBe(
      'lo-image://bot/github-actions?s=40',
    );
  });

  it('leaves a team and any other account to its initials', () => {
    for (const type of ['Team', 'EnterpriseTeam', 'Mannequin', 'EnterpriseUserAccount', '']) {
      expect(avatarImage({ login: 'dependabot', type }, 'lg')).toBeUndefined();
    }
    expect(avatarImage({ login: 'not a login', type: 'User' }, 'lg')).toBeUndefined();
    expect(avatarImage({ login: 'not a login', type: 'Bot' }, 'lg')).toBeUndefined();
  });
});

describe('loginImage', () => {
  it('asks for an account’s avatar by its login alone, and an app’s bot’s by its app’s slug', () => {
    expect(loginImage('tess-okafor', 'lg')).toBe('lo-image://avatar/tess-okafor?s=56');
    expect(loginImage('github-actions[bot]', 'sm')).toBe('lo-image://bot/github-actions?s=40');
    expect(loginImage('not a login', 'sm')).toBeUndefined();
  });

  it('asks for one picture for an avatar beside small text and one inside it', () => {
    expect(loginImage('tess-okafor', 'xs')).toBe(loginImage('tess-okafor', 'sm'));
  });
});

describe('redrawBot', () => {
  it("draws a bot's avatars again at every size, at a new address each time, and no one else's", () => {
    redrawBot('cursor');
    const [first] = vi.mocked(redrawPictures).mock.calls[0] ?? [];
    expect(first?.('lo-image://bot/cursor?s=56')).toBe('lo-image://bot/cursor?s=56&r=1');
    expect(first?.('lo-image://bot/Cursor?s=40')).toBe('lo-image://bot/Cursor?s=40&r=1');
    expect(first?.('lo-image://bot/cursor-two?s=56')).toBeUndefined();
    // A person may have the bot's slug as their login.
    expect(first?.('lo-image://avatar/cursor?s=56')).toBeUndefined();
    expect(first?.('not an address')).toBeUndefined();
    // An avatar drawn after has the new address too.
    expect(avatarImage({ login: 'cursor[bot]', type: 'Bot' }, 'sm')).toBe(
      'lo-image://bot/cursor?s=40&r=1',
    );
    redrawBot('cursor');
    const [second] = vi.mocked(redrawPictures).mock.calls[1] ?? [];
    expect(second?.('lo-image://bot/cursor?s=56&r=1')).toBe('lo-image://bot/cursor?s=56&r=2');
  });
});

describe('imageSizes', () => {
  it('knows how big each image turned out, and tells of one that turns out another size', () => {
    const told: [string, ImageSize][] = [];
    onSized((address, size) => told.push([address, size]));
    const badge = 'https://camo.githubusercontent.com/a';
    const screenshot =
      'https://github.com/user-attachments/assets/08c730b3-f0b0-4c7d-93a2-95f8d167d0d9';
    // A badge's place is found as it comes. An attachment's is taken to be a screenshot's.
    expect(imageSizes.of(badge)).toBeUndefined();
    expect(imageSizes.of(screenshot)).toEqual({ width: 853, height: 480 });
    imageSizes.keep(badge, { width: 90, height: 20 });
    imageSizes.keep(badge, { width: 90, height: 20 });
    // What an earlier run kept, but for what this one has measured since.
    knowSizes([
      [badge, { width: 1, height: 1 }],
      [screenshot, { width: 100, height: 50 }],
    ]);
    expect(imageSizes.of(badge)).toEqual({ width: 90, height: 20 });
    expect(imageSizes.of(screenshot)).toEqual({ width: 100, height: 50 });
    imageSizes.keep(screenshot, { width: 100, height: 50 });
    imageSizes.keep(badge, { width: 120, height: 20 });
    expect(told).toEqual([
      [badge, { width: 90, height: 20 }],
      [badge, { width: 120, height: 20 }],
    ]);
  });
});
