import { MAX_IMAGE_SIZE } from '@lo/markdown';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { imageSizes } from '../../../window/images.ts';
import { contract, SIZES_A_MESSAGE, type MeasuredImage } from '../contract.ts';
import { followSizes } from './sizes.ts';

const { kept, measured } = vi.hoisted(() => ({
  kept: { current: [] as MeasuredImage[] },
  measured: vi.fn<(message: { images: MeasuredImage[] }) => Promise<void>>(() => Promise.resolve()),
}));

vi.mock('./main.ts', () => ({
  main: () => ({ sizes: () => Promise.resolve(kept.current), measured }),
}));

const address = (at: number) => `https://camo.githubusercontent.com/${at}`;

beforeEach(() => measured.mockClear());

describe('followSizes', () => {
  it('knows what main kept as the window starts, and tells it together of what’s measured', async () => {
    vi.useFakeTimers();
    try {
      kept.current = [{ address: address(0), width: 90, height: 20 }];
      followSizes();
      await vi.advanceTimersByTimeAsync(0);
      expect(imageSizes.of(address(0))).toEqual({ width: 90, height: 20 });
      const count = SIZES_A_MESSAGE + 1;
      for (let at = 1; at <= count; at += 1) imageSizes.keep(address(at), { width: at, height: 1 });
      // Neither one main refuses the size of, nor one whose address is too long, is told of.
      imageSizes.keep(address(-1), { width: MAX_IMAGE_SIZE + 1, height: 1 });
      imageSizes.keep(address(0).padEnd(1_001, '0'), { width: 1, height: 1 });
      expect(measured).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(10_000);
      const messages = measured.mock.calls.map(([message]) => message);
      expect(messages.map(({ images }) => images.length)).toEqual([SIZES_A_MESSAGE, 1]);
      const { input } = contract.requests.measured;
      expect(messages.map((message) => input.parse(message))).toEqual(messages);
      // What's measured after goes too.
      imageSizes.keep(address(1), { width: 7, height: 7 });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(measured).toHaveBeenLastCalledWith({
        images: [{ address: address(1), width: 7, height: 7 }],
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
