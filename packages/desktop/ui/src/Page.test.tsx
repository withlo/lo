// @vitest-environment jsdom
// A page, as a glossary's and a merge queue's: its head, whose account and title show whatever its
// body does; its wait; and the start of its status bar, which says when it was last checked and, in
// one red item after it, that the last check failed.

import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { cleanUp, click, render, rerender } from '../test/dom.ts';
import { Page, PageStatus, type PageProps } from './Page.tsx';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(cleanUp);

const page = (props: Partial<PageProps> = {}) => (
  <Page
    title="Glossary"
    account={<span>as rozed-bot</span>}
    facts="rozed-dev/e2e · 214 terms"
    tools={<input aria-label="Filter terms" />}
    shows="list"
    {...props}
  >
    {props.children ?? <p>bucket</p>}
  </Page>
);

const part = (host: HTMLElement, name: 'header' | '[data-lo-page-body]') => {
  const found = host.querySelector(name);
  if (!found) throw new Error(`No ${name}.`);
  return found;
};

describe('a page', () => {
  it('is a head that doesn’t scroll over a body that does, each with room for a scrollbar, and no sheet', () => {
    const host = render(page());
    const [head, body] = [part(host, 'header'), part(host, '[data-lo-page-body]')];
    expect(head.querySelector('h1')?.textContent).toBe('Glossary');
    expect(head.textContent).toBe('Glossaryas rozed-botrozed-dev/e2e · 214 terms');
    expect(head.querySelector('input')).not.toBeNull();
    for (const box of [head, body]) {
      expect(box.className).toContain('gutter-stable');
      expect(box.className).toContain('page-inset');
    }
    expect(body.className).toContain('overflow-auto');
    expect(host.innerHTML).not.toMatch(/\bsheet\b|rounded-t|bg-bg-chrome/);
  });

  it('holds its facts’ place and cuts its skeletons off while it waits, then shows both in a Swap', () => {
    const host = render(page({ waiting: true, shows: 'reading', children: <p>skeletons</p> }));
    const body = () => part(host, '[data-lo-page-body]');
    expect(part(host, 'header').textContent).toBe('Glossaryas rozed-bot');
    expect(part(host, 'header').querySelector('.skeleton')).not.toBeNull();
    expect(body().getAttribute('aria-busy')).toBe('true');
    expect(body().className).toContain('overflow-hidden');
    rerender(host, page());
    expect(part(host, 'header').textContent).toContain('214 terms');
    expect(body().hasAttribute('aria-busy')).toBe(false);
    expect(host.querySelectorAll('.move-swap')).toHaveLength(2);
  });

  it('keeps its head where something fills its body in its content’s place', () => {
    const host = render(page({ fills: true, tools: undefined, shows: 'failed' }));
    expect(part(host, 'header').textContent).toContain('as rozed-bot');
    expect(part(host, '[data-lo-page-body]').firstElementChild?.className).toContain('h-full');
  });

  it('shows how it stands with GitHub before the account, only when it isn’t as usual', () => {
    const host = render(page({ connection: { kind: 'offline', tone: 'warn', label: 'Offline' } }));
    expect(part(host, 'header').textContent).toContain('Offlineas rozed-bot');
  });
});

describe('a page’s status', () => {
  const now = Date.UTC(2026, 10, 29, 12);

  it('says when it was last checked, from the first check on, with no ball', () => {
    expect(renderToStaticMarkup(<PageStatus checkedAt={null} now={now} />)).not.toContain(
      'Checked',
    );
    const host = render(<PageStatus checkedAt={now - 4 * 60_000} now={now} />);
    expect(host.textContent).toBe('Checked 4 min ago');
    expect(host.querySelector('button, [data-ball]')).toBeNull();
  });

  it('has one red item after it while the last check failed, which opens why', () => {
    const host = render(
      <PageStatus
        checkedAt={now}
        now={now}
        failed={{ label: 'Glossary', details: <p>Can’t check the glossary</p> }}
      />,
    );
    expect(host.textContent).toBe('Checked just nowGlossary');
    const item = host.querySelector('button');
    if (!item) throw new Error('No item.');
    expect(item.querySelector('[data-ball]')?.getAttribute('data-ball')).toBe('failed');
    click(item);
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain(
      'Can’t check the glossary',
    );
  });
});
