// @vitest-environment jsdom
// What a merge can be given: its method, of those the repository allows, and a squash's text.

import { createRef, useState } from 'react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';

import { missingRules } from '../test/classes.ts';
import { cleanUp, click, focus, press, render } from '../test/dom.ts';
import { CommitText, MergeMethods } from './MergeForm.tsx';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(cleanUp);

function Methods() {
  const [method, setMethod] = useState<'squash' | 'rebase'>('squash');
  return (
    <MergeMethods
      methods={[
        { value: 'squash', label: 'Squash' },
        { value: 'rebase', label: 'Rebase' },
      ]}
      value={method}
      onChange={setMethod}
      note="Merge commit is off in this repo."
      keys={['Tab']}
    />
  );
}

it('offers the methods the repo allows, and says which it doesn’t', () => {
  const host = render(<Methods />);
  const group = host.querySelector('[role="radiogroup"]');
  expect(group?.getAttribute('aria-label')).toBe('Method');
  const choices = [...host.querySelectorAll('[role="radio"]')];
  const checked = () => choices.map((each) => each.getAttribute('aria-checked'));
  expect(choices.map((each) => each.textContent)).toEqual(['Squash', 'Rebase']);
  expect(checked()).toEqual(['true', 'false']);
  expect(host.textContent).toContain('Merge commit is off in this repo.');
  click(choices[1]!);
  expect(checked()).toEqual(['false', 'true']);
});

it('names the squash’s title and message, which GitHub’s text stands in until they’re typed', () => {
  const host = render(
    <CommitText
      title={{ value: '', onChange: () => undefined, placeholder: 'Fix the timeline (#4797)' }}
      message={{ value: '', onChange: () => undefined, placeholder: '* Batch label lookups' }}
    />,
  );
  const title = host.querySelector('input')!;
  const message = host.querySelector('textarea')!;
  expect(host.querySelector(`label[for="${title.id}"]`)?.textContent).toBe('Commit title');
  expect(host.querySelector(`label[for="${message.id}"]`)?.textContent).toBe('Message');
  expect([title.value, title.placeholder]).toEqual(['', 'Fix the timeline (#4797)']);
  expect(message.placeholder).toBe('* Batch label lookups');
});

it('lets a key focus the commit’s fields, and hands on the keys pressed in them', () => {
  const title = createRef<HTMLInputElement>();
  const message = createRef<HTMLTextAreaElement>();
  const onKeyDown = vi.fn<(event: { key: string }) => void>();
  render(
    <CommitText
      titleRef={title}
      messageRef={message}
      title={{ value: 'A title', onChange: () => undefined, onKeyDown }}
      message={{ value: 'A message', onChange: () => undefined, onKeyDown }}
    />,
  );
  for (const field of [title.current!, message.current!]) {
    focus(field);
    expect(document.activeElement).toBe(field);
    press(field, 'Escape');
  }
  expect(onKeyDown.mock.calls.map(([event]) => event.key)).toEqual(['Escape', 'Escape']);
});

it('keeps what it was pressed with: another method can’t be chosen, nor its text changed', () => {
  const change = vi.fn<(method: string) => void>();
  const host = render(
    <>
      <MergeMethods
        methods={[
          { value: 'squash', label: 'Squash' },
          { value: 'rebase', label: 'Rebase' },
        ]}
        value="squash"
        onChange={change}
        disabled
      />
      <CommitText
        title={{ value: 'A title', onChange: () => undefined }}
        message={{ value: 'A message', onChange: () => undefined }}
        readOnly
      />
    </>,
  );
  const [squash, rebase] = host.querySelectorAll('[role="radio"]');
  click(rebase!);
  expect(change).not.toHaveBeenCalled();
  expect(squash?.getAttribute('aria-checked')).toBe('true');
  expect(host.querySelector('input')?.readOnly).toBe(true);
  expect(host.querySelector('textarea')?.readOnly).toBe(true);
});

it("only uses utilities that Lo's stylesheet has", async () => {
  render(
    <>
      <Methods />
      <CommitText
        title={{ value: '', onChange: () => undefined }}
        message={{ value: '', onChange: () => undefined }}
        readOnly
      />
    </>,
  );
  expect(await missingRules(document.body)).toEqual([]);
});
