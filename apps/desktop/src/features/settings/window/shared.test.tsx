// @vitest-environment jsdom
import { act, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, onTestFinished } from 'vitest';

import { notice, notices } from '../../../window/commands/notices.tsx';
import { Slots, useViews } from '../../../window/slots.tsx';
import { IpcError } from '../../../ipc/contract.ts';
import { contract, defineSetting, type SettingsState } from '../contract.ts';
import { z } from 'zod';
import {
  changeSetting,
  choiceOf,
  defineRow,
  rows,
  settingRow,
  shownAtOnce,
  type ShownAtOnce,
  unopened,
  useChoice,
  useProblems,
  useKnownSetting,
  useSetting,
  useSettingsFile,
  watchSetting,
} from './shared.ts';
import { settingsStore, showSettings } from './store.ts';
import { installBridge } from '../../../window/test/bridge.ts';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

const layout = defineSetting(
  'diff.layout',
  z.enum(['split', 'inline']),
  'split',
  'split or inline',
  {
    group: 'pullRequests',
    label: 'Diff layout',
    description: 'How a diff shows its old and new sides.',
    options: { split: 'Side by side', inline: 'Inline' },
  },
);

/** How many states main has said, each newer than the last. */
let version = 0;

const state = (values: SettingsState['values'], problems: SettingsState['problems'] = []) =>
  ({
    version: (version += 1),
    file: '~/.config/lo/settings.json',
    values,
    inFile: Object.keys(values),
    problems,
  }) satisfies SettingsState;

/** Main as it changes a setting, by `set`, with the settings as the window has them to read. */
const changingMain = (set: () => unknown) =>
  installBridge({
    'settings.set': set,
    'settings.read': () => settingsStore.getState().settings,
  });

afterEach(() => {
  // Back to before main said anything.
  showSettings(state({}));
});

/** Renders `element` into a fresh root, and what it shows. */
function render(element: ReactNode): { text: () => string } {
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(element));
  onTestFinished(() => act(() => root.unmount()));
  return { text: () => container.textContent };
}

function Layout() {
  return useSetting(layout);
}

describe('useSetting', () => {
  it('is the setting’s value as main last said, and re-renders when it changes', () => {
    showSettings(state({ 'diff.layout': 'inline' }));
    const shown = render(<Layout />);
    expect(shown.text()).toBe('inline');
    act(() => showSettings(state({ 'diff.layout': 'split' })));
    expect(shown.text()).toBe('split');
  });

  it('is the default until main has said, and when what it said is not a value the schema takes', () => {
    const shown = render(<Layout />);
    expect(shown.text()).toBe('split');
    act(() => showSettings(state({ 'diff.layout': 'wrapped' })));
    expect(shown.text()).toBe('split');
    act(() => showSettings(state({ 'diff.layout': 4 })));
    expect(shown.text()).toBe('split');
  });
});

function KnownLayout() {
  return useKnownSetting(layout) ?? 'not known';
}

describe('useKnownSetting', () => {
  it('is nothing until main has said, then the value, or the default for one the schema refuses', () => {
    settingsStore.setState({ settings: undefined });
    const shown = render(<KnownLayout />);
    expect(shown.text()).toBe('not known');
    act(() => showSettings(state({ 'diff.layout': 'inline' })));
    expect(shown.text()).toBe('inline');
    act(() => showSettings(state({ 'diff.layout': 'wrapped' })));
    expect(shown.text()).toBe('split');
  });
});

/** What is wrong in the file, and which file it is, as a string. */
function Problems() {
  const problems = useProblems();
  return `${useSettingsFile() ?? 'no file'}: ${problems.map(({ message }) => message).join(', ')}`;
}

/** The ids of the views in the sections slot. */
function Names() {
  return useViews(rows)
    .map(({ id, group, label }) => `${id}:${group}:${label}`)
    .join(' ');
}

describe('useProblems and useSettingsFile', () => {
  it('say what is wrong in the file, and where it is', () => {
    const shown = render(<Problems />);
    expect(shown.text()).toBe('~/.config/lo/settings.json: ');
    act(() =>
      showSettings(state({}, [{ message: 'Not JSON.' }, { key: 'theme', message: 'Bad.' }])),
    );
    expect(shown.text()).toBe('~/.config/lo/settings.json: Not JSON., Bad.');
  });
});

describe('changeSetting', () => {
  it('asks main to change the setting, with the value the schema made of it', async () => {
    const bridge = changingMain(() => undefined);
    expect(await changeSetting(layout, 'inline')).toBe(true);
    expect(bridge.calls[0]).toEqual(['settings.set', { key: 'diff.layout', value: 'inline' }]);
    expect(notice()).toBeUndefined();
  });

  it('says why nothing happened in a toast when main refuses, and resolves false', async () => {
    changingMain(() => {
      // No reason of main's, only what failed, on the line after it.
      throw new IpcError('settingsFile', '\nsomething');
    });
    expect(await changeSetting(layout, 'inline')).toBe(false);
    expect(notice()).toEqual({ title: 'settings.json has an error', body: '' });
    changingMain(() => {
      throw new IpcError('unsaved', '\nEIO');
    });
    expect(await changeSetting(layout, 'split')).toBe(false);
    expect(notice()).toEqual({ title: 'settings.json couldn’t be saved', body: '' });
    // Main's reason, when it gives one, in plain words.
    changingMain(() => {
      throw new IpcError('settingsFile', '`settings.json` isn’t valid JSON.\nValueExpected');
    });
    expect(await changeSetting(layout, 'split')).toBe(false);
    expect(notice()).toEqual({ title: 'settings.json isn’t valid JSON', body: '' });
  });

  it('says what couldn’t change when something else went wrong', async () => {
    changingMain(() => {
      throw new IpcError('internal', 'settings.set failed.');
    });
    expect(await changeSetting(layout, 'inline')).toBe(false);
    expect(notice()).toEqual({ title: 'Couldn’t change the diff layout', body: '' });
  });
});

/** Defining the row test.version with `description` as its line. */
const versionRow = (description?: string) => () =>
  defineRow({
    id: 'test.version',
    group: 'about',
    order: 1,
    label: 'Lo',
    ...(description === undefined ? {} : { description }),
    render: () => 'a',
  });

describe('settingRow and defineRow', () => {
  it('make views of the slot, in their order, with what search reads of each', () => {
    const cache = defineRow({
      id: 'test.cache',
      group: 'storage',
      order: 20,
      label: 'Cache',
      description: 'Local copies.',
      render: () => 'a',
    });
    const row = settingRow(layout, { order: 10 });
    expect(row).toMatchObject({
      slot: rows,
      id: 'diff.layout',
      order: 10,
      group: 'pullRequests',
      settingKey: 'diff.layout',
    });
    const shown = render(
      <Slots views={[cache, row]}>
        <Names />
      </Slots>,
    );
    expect(shown.text()).toBe('diff.layout:pullRequests:Diff layout test.cache:storage:Cache');
  });

  it('refuse a setting only in the file, and one with no control to draw', () => {
    const gpu = defineSetting('app.gpu', z.boolean(), true, 'true or false', {
      group: 'file',
      label: 'Hardware acceleration',
      description: 'Draws with the graphics card.',
    });
    expect(() => settingRow(gpu, { order: 1 })).toThrow('only in the settings file');
    const name = defineSetting('test.name', z.string(), '', 'text', {
      group: 'about',
      label: 'Name',
      description: 'A name.',
    });
    expect(() => settingRow(name, { order: 1 })).toThrow('needs a control of its own');
  });

  it('refuse an empty line, one past 90 characters, or one without a full stop, and take none', () => {
    const said = 'The description of the row test.version is one line of 90 characters at most';
    expect(versionRow('')).toThrow(said);
    expect(versionRow(`${'x'.repeat(90)}.`)).toThrow(said);
    expect(versionRow('No full stop')).toThrow(said);
    expect(versionRow('The version in use.')).not.toThrow();
    // A row whose label and control say it all has no line.
    expect(versionRow()).not.toThrow();
  });
});

describe('watchSetting', () => {
  it('hears the value once main has said, then each change, and nothing that changes nothing', () => {
    act(() => settingsStore.setState({ settings: undefined }));
    const heard: string[] = [];
    const stop = watchSetting(layout, (value) => heard.push(value));
    expect(heard).toEqual([]);
    act(() => showSettings(state({ 'diff.layout': 'split' })));
    act(() => showSettings(state({ 'diff.layout': 'split', theme: 'dark' })));
    act(() => showSettings(state({ 'diff.layout': 'inline' })));
    stop();
    act(() => showSettings(state({})));
    expect(heard).toEqual(['split', 'inline']);
  });
});

describe('shownAtOnce', () => {
  it('shows two quick changes at once, and their values said back after the second change nothing', async () => {
    showSettings(state({ 'diff.layout': 'split' }));
    // Main's answers, held until the test lets them go.
    const answers: (() => void)[] = [];
    changingMain(() => new Promise<void>((answer) => answers.push(answer)));
    const view = viewOf(shownAtOnce(layout));
    const saved: Promise<boolean>[] = [];
    act(() => void saved.push(view.press('inline')));
    act(() => void saved.push(view.press('split')));
    // Main saves each in turn, and says it back before the window hears its answers.
    act(() => showSettings(state({ 'diff.layout': 'inline' })));
    act(() => showSettings(state({ 'diff.layout': 'split' })));
    await act(async () => {
      for (const answer of answers) answer();
      expect(await Promise.all(saved)).toEqual([true, true]);
    });
    expect(view.changes).toEqual(['split', 'inline', 'split']);
    // Changed elsewhere, in Settings or the file, while none of the window's changes is saving.
    act(() => showSettings(state({ 'diff.layout': 'inline' })));
    expect(view.changes).toEqual(['split', 'inline', 'split', 'inline']);
  });

  it('stays as asked when main’s answer comes before what main said of the change', async () => {
    showSettings(state({ 'diff.layout': 'split' }));
    // What main says of each change on its way, which the window hears after both answers.
    const late: SettingsState[] = [];
    installBridge({
      'settings.set': (input) => {
        late.push(state({ 'diff.layout': contract.requests.set.input.parse(input).value }));
      },
      'settings.read': () => late.at(-1),
    });
    const view = viewOf(shownAtOnce(layout));
    await act(async () => void (await view.press('inline')));
    await act(async () => void (await view.press('split')));
    expect(view.changes).toEqual(['split', 'inline', 'split']);
    for (const each of late) act(() => showSettings(each));
    expect(view.changes).toEqual(['split', 'inline', 'split']);
  });

  it('goes back to main’s value when main refuses the change, and a toast says why', async () => {
    showSettings(state({ 'diff.layout': 'split' }));
    let refuse: (() => void) | undefined;
    changingMain(
      () =>
        new Promise<void>((_, reject) => {
          refuse = () => reject(new IpcError('unsaved', '\nEIO'));
        }),
    );
    const shown = shownAtOnce(layout);
    const view = viewOf(shown);
    let changed: Promise<boolean> | undefined;
    act(() => {
      changed = view.press('inline');
    });
    expect(shown.shownNow()).toBe('inline');
    await act(async () => {
      refuse?.();
      expect(await changed).toBe(false);
    });
    expect(view.changes).toEqual(['split', 'inline', 'split']);
    expect(shown.shownNow()).toBe('split');
    expect(notice()?.title).toMatch(/\bsaved\b/);
  });
});

/**
 * A view of the diff's layout, as the diff lays itself out: in the layout `shown` says, and at once
 * in the one `press` asks for, as `gi` does, before it changes the setting. `changes` is each layout
 * it changed to, in order.
 */
function viewOf(shown: ShownAtOnce<'split' | 'inline'>) {
  let now: string | undefined;
  const changes: string[] = [];
  const lay = (next: string) => {
    if (next === now) return;
    now = next;
    changes.push(next);
  };
  function View() {
    const value = shown.useShown();
    useLayoutEffect(() => lay(value), [value]);
    return value;
  }
  render(<View />);
  return {
    changes,
    press(next: 'split' | 'inline') {
      lay(next);
      return shown.change(next);
    },
  };
}

describe('choiceOf and useChoice', () => {
  const choice = choiceOf(layout);

  /** The choice as a screen shows it: its value, and its problem's words once there is one. */
  let changing: ((value: 'split' | 'inline') => Promise<void>) | undefined;
  function Offered() {
    const { value, onFile, change, problem } = useChoice(choice);
    changing = change;
    return (
      <>
        {value} on file: {onFile ?? 'nothing'}
        {problem}
      </>
    );
  }

  it('say what the setting says of itself: its key, label and options', () => {
    expect(choice).toMatchObject({
      key: 'diff.layout',
      label: 'Diff layout',
      options: [
        { value: 'split', label: 'Side by side' },
        { value: 'inline', label: 'Inline' },
      ],
    });
    const name = defineSetting('test.name', z.string(), '', 'text', {
      group: 'about',
      label: 'Name',
      description: 'A name.',
    });
    expect(() => choiceOf(name)).toThrow('isn’t a choice with a row in Settings');
    // A line for each option's card, where the feature gives one.
    expect(choiceOf(layout, { split: 'Two columns.', inline: 'One column.' }).options).toEqual([
      { value: 'split', label: 'Side by side', description: 'Two columns.' },
      { value: 'inline', label: 'Inline', description: 'One column.' },
    ]);
  });

  it('read the value on file, or the default until main has said or for one not an option', () => {
    act(() => settingsStore.setState({ settings: undefined }));
    const shown = render(<Offered />);
    // Nothing is on file before main has said, or with a value that isn't an option.
    expect(shown.text()).toBe('split on file: nothing');
    act(() => showSettings(state({ 'diff.layout': 'inline' })));
    expect(shown.text()).toBe('inline on file: inline');
    act(() => showSettings(state({ 'diff.layout': 'wrapped' })));
    expect(shown.text()).toBe('split on file: nothing');
    // With none in the file, the default is what it holds.
    act(() => showSettings(state({})));
    expect(shown.text()).toBe('split on file: split');
  });

  it('write a change, and say why the file refused one, with no toast, until the file changes', async () => {
    const bridge = changingMain(() => {
      throw new IpcError('settingsFile', '`settings.json` isn’t valid JSON.\nValueExpected');
    });
    const shown = render(<Offered />);
    const toasts = notices().length;
    await act(() => changing?.('inline'));
    expect(bridge.calls[0]).toEqual(['settings.set', { key: 'diff.layout', value: 'inline' }]);
    expect(shown.text()).toContain('Couldn’t change the diff layout');
    expect(shown.text()).toContain('settings.json isn’t valid JSON.');
    expect(shown.text()).toContain('Open settings.json');
    expect(notices()).toHaveLength(toasts);
    // The file changed: what it was about may be gone.
    act(() => showSettings(state({ theme: 'dark' }, [{ message: 'Fixed' }])));
    expect(shown.text()).toBe('split on file: split');
  });
});

describe('unopened', () => {
  it('says why the settings file didn’t open, with what the system said behind Details', () => {
    expect(unopened(new IpcError('missing', ''))).toEqual({
      reason: 'It doesn’t exist until a setting changes.',
      details: undefined,
    });
    expect(unopened(new IpcError('tooLarge', '')).reason).toBe('It’s over 1 MB.');
    expect(unopened(new IpcError('executable', '')).reason).toBe(
      'It’s executable. Clear its execute permission to open it from here.',
    );
    expect(unopened(new IpcError('noApp', ''))).toEqual({
      reason: 'No app is set for text files.',
      details: 'xdg-mime query default text/plain',
    });
    expect(unopened(new IpcError('launch', 'spawn ENOENT'))).toEqual({
      reason: '',
      details: 'spawn ENOENT',
    });
  });
});
