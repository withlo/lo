// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { missingRules } from '../test/classes.ts';
import { cleanUp, click, render, rerender, tipOf } from '../test/dom.ts';
import { AccountButton } from './AccountButton.tsx';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  cleanUp();
});

function draw(props: Partial<Parameters<typeof AccountButton>[0]> = {}) {
  const onClick = vi.fn<() => void>();
  const node = (more: typeof props = {}) => (
    <AccountButton
      account="rozed-bot"
      image={undefined}
      label="Choose account…"
      keys={['g', 'a']}
      onClick={onClick}
      {...props}
      {...more}
    />
  );
  const host = render(node());
  const button = () => host.querySelector('button')!;
  return { host, button, onClick, again: (more: typeof props) => rerender(host, node(more)) };
}

describe('AccountButton', () => {
  it('says who the tab acts as, and names what it does and its key in its tooltip', async () => {
    const { host, button, onClick } = draw();
    expect(button().textContent).toContain('asrozed-bot');
    expect(button().getAttribute('aria-label')).toBe('as rozed-bot');
    expect(button().getAttribute('aria-haspopup')).toBe('menu');
    expect(button().getAttribute('aria-description')).toContain('Choose account…');
    click(button());
    expect(onClick).toHaveBeenCalledOnce();
    expect(tipOf(button())).toBe('Choose account…ga');
    expect(await missingRules(host)).toEqual([]);
  });

  it('says nobody is signed in, with no “as”', async () => {
    const { host, button } = draw({ account: null });
    expect(button().textContent).toContain('Not signed in');
    expect(button().querySelector('[data-gives="as"]')).toBeNull();
    expect(button().getAttribute('aria-label')).toBe('Not signed in');
    expect(await missingRules(host)).toEqual([]);
  });

  it('turns a ring in its chevron’s place while it works, and takes no press', async () => {
    const { host, button, onClick, again } = draw({ working: true });
    expect(button().getAttribute('aria-busy')).toBe('true');
    const end = button().querySelector('[data-gives="account"]:last-child')!;
    expect([...end.children].map((each) => each.className.includes('invisible'))).toEqual([
      true,
      false,
    ]);
    expect(end.querySelector('.spinner')).not.toBeNull();
    click(button());
    expect(onClick).not.toHaveBeenCalled();
    expect(await missingRules(host)).toEqual([]);
    again({ working: false });
    expect(button().querySelector('.spinner')).toBeNull();
    expect(button().getAttribute('aria-busy')).toBeNull();
  });

  it('leaves focus where it was as it’s pressed', () => {
    const { button } = draw();
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    button().dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
  });

  it('is the same button as the account changes, its name swapped', () => {
    const { button, again } = draw();
    const before = button();
    again({ account: 'elle-kzn' });
    expect(button()).toBe(before);
    expect(button().getAttribute('aria-label')).toBe('as elle-kzn');
    expect(button().querySelector('.move-swap')?.textContent).toBe('elle-kzn');
  });

  it('gives up “as”, then its name for its picture', () => {
    const { button } = draw();
    expect(button().getAttribute('data-squares')).toBe('account');
    expect(button().querySelector('[data-gives="as"]')?.textContent).toBe('as');
    expect(button().querySelector('[data-takes="account"]')?.textContent).toBe('RB');
  });

  it('loads its picture only as it comes into view, in its name’s place', () => {
    const { button } = draw({ image: 'lo-image://avatar/rozed-bot' });
    const picture = button().querySelector('[data-takes="account"] img');
    expect(picture?.getAttribute('src')).toBe('lo-image://avatar/rozed-bot');
    expect(picture?.getAttribute('loading')).toBe('lazy');
  });
});
