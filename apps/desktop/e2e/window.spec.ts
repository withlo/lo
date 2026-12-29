import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import {
  appEnvironment,
  appFolder,
  dataFolder,
  electronBinary,
  expect,
  KEYCHAIN,
  test,
} from './app.ts';

test('the window opens on a fresh data folder, on Recent pull requests alone, in both of its fonts, with the strip’s row clear of the window’s controls and as designed, a second launch hands over to it, and it goes on once nothing reads its log', async ({
  app,
  page,
}) => {
  await test.step('the window opens on a fresh data folder', async () => {
    expect(page.url()).toBe('lo-app://app/index.html');
    expect(await page.title()).toBe('Lo');
    expect(app.windows()).toHaveLength(1);
    await expect(page.getByRole('tablist', { name: 'Tabs' })).toBeVisible();
    // Tests start Lo with every move off.
    await expect(page.locator('html')).toHaveAttribute('data-lo-motion', 'reduce');

    const paths = await app.evaluate((electron) => ({
      data: electron.app.getPath('userData'),
      window: electron.session.fromPartition('persist:window').getStoragePath(),
    }));
    expect(paths).toEqual({
      data: dataFolder(),
      window: join(dataFolder(), 'Partitions', 'window'),
    });
  });

  await test.step('the shell and the page put themselves back when a script scrolls them', async () => {
    // Something taller than the shell, past its edge, as a view that overflows would be.
    const scrolled = await page.evaluate(() => {
      const shell = document.querySelector('[data-lo-scope="window"]');
      if (!shell) throw new Error('The window has no shell.');
      const tall = document.createElement('div');
      tall.id = 'tall';
      tall.style.cssText = 'flex: none; height: 200vh';
      shell.append(tall);
      shell.scrollTop = 80;
      return shell.scrollTop;
    });
    expect(scrolled).toBe(80);
    await expect
      .poll(() =>
        page.evaluate(() => document.querySelector('[data-lo-scope="window"]')?.scrollTop),
      )
      .toBe(0);
    await page.evaluate(() => document.getElementById('tall')?.remove());

    // The page itself hides what overflows it too, and puts itself back the same way.
    const pageScrolled = await page.evaluate(() => {
      const root = document.scrollingElement;
      if (!root) throw new Error('The page has no scrolling element.');
      const tall = document.createElement('div');
      tall.id = 'tall-page';
      tall.style.cssText = 'height: 200vh';
      document.body.append(tall);
      root.scrollTop = 80;
      return root.scrollTop;
    });
    expect(pageScrolled).toBe(80);
    await expect.poll(() => page.evaluate(() => document.scrollingElement?.scrollTop)).toBe(0);
    await page.evaluate(() => document.getElementById('tall-page')?.remove());
  });

  await test.step("the tab strip's row clears the window's controls", async () => {
    // The strip's row, which holds the tab list between the window's insets.
    const strip = page.getByRole('tablist', { name: 'Tabs' }).locator('..');
    const layout = await strip.evaluate((element) => {
      const style = getComputedStyle(element);
      const overlay = (
        navigator as Navigator & {
          windowControlsOverlay?: { visible: boolean; getTitlebarAreaRect(): DOMRect };
        }
      ).windowControlsOverlay;
      const titlebar = overlay?.visible ? overlay.getTitlebarAreaRect() : undefined;
      return {
        platform: document.documentElement.dataset.loPlatform,
        frame: document.documentElement.dataset.loFrame,
        height: element.getBoundingClientRect().height,
        start: parseFloat(style.paddingInlineStart),
        end: parseFloat(style.paddingInlineEnd),
        drag: style.getPropertyValue('app-region'),
        controls: titlebar && window.innerWidth - titlebar.right,
      };
    });

    expect(layout.height).toBe(38);
    expect(layout.drag).toBe('drag');
    if (process.platform === 'darwin') {
      // The traffic lights sit at the start of the strip.
      expect(layout).toMatchObject({ platform: undefined, frame: undefined, start: 78, end: 0 });
    } else {
      // Frameless: the system's controls are drawn over the end of the strip.
      expect(layout).toMatchObject({ platform: 'linux', frame: 'custom', start: 0 });
      expect(layout.controls).toBeGreaterThan(0);
      expect(layout.end).toBeCloseTo(layout.controls ?? 0, 0);
    }
  });

  // Screenshots differ from system to system, so they're compared on Linux, where CI runs. Before
  // the box is opened over the strip.
  if (process.platform === 'linux') {
    await test.step('the strip with nothing open looks as designed', async () => {
      await app.evaluate(({ nativeTheme }) => {
        nativeTheme.themeSource = 'dark';
      });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
        .toBe('dark');
      await page.evaluate(() => document.fonts.ready);
      const strip = page.getByRole('tablist', { name: 'Tabs' });
      await expect(strip.getByRole('tab', { name: 'Recent pull requests' })).toBeVisible();
      await expect(strip.locator('..')).toHaveScreenshot('empty-strip.png');
    });
  }

  await test.step('the window opens on Recent pull requests alone, in both of its fonts', async () => {
    const strip = page.getByRole('tablist', { name: 'Tabs' });
    await expect(strip.getByRole('tab')).toHaveText(['Recent pull requests']);
    const open = strip.getByRole('button', { name: 'Open pull request…' });
    await expect(open).toBeVisible();
    // Its place on the strip is no part of the window's drag region.
    expect(
      await open.evaluate((button) =>
        getComputedStyle(button.parentElement ?? button).getPropertyValue('app-region'),
      ),
    ).toBe('no-drag');

    const fonts = await page.evaluate(async () => {
      // Asked for with no code on screen, so none is ever drawn without them.
      await document.fonts.ready;
      const italics = [...document.fonts].filter(
        ({ family, style }) => /Fragment Mono/.test(family) && style === 'italic',
      );
      const italic = italics.map((face) => face.status);
      const ui = await document.fonts.load('13px "Host Grotesk"');
      const mono = await document.fonts.load('12.5px "Fragment Mono"');
      const files = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .filter((name) => name.endsWith('.woff2'));
      return {
        ui: ui.map((face) => face.status),
        mono: mono.map((face) => face.status),
        italic,
        files: files.every((name) => name.startsWith('lo-app://app/assets/')),
        family: getComputedStyle(document.body.querySelector('.lo-app') ?? document.body)
          .fontFamily,
      };
    });
    expect(fonts.ui).toContain('loaded');
    expect(fonts.mono).toContain('loaded');
    expect(fonts.italic).toContain('loaded');
    expect(fonts.files).toBe(true);
    expect(fonts.family).toMatch(/^"Host Grotesk"/);
    // It opens the box to open a pull request with.
    await open.click();
    await expect(page.getByRole('dialog', { name: 'Open pull request' })).toBeVisible();
    // Their licenses ship with the window's files, and so does the icons'.
    for (const [name, license] of [
      ['host-grotesk', 'SIL Open Font License'],
      ['fragment-mono', 'SIL Open Font License'],
      ['lucide', 'ISC License'],
    ] as const) {
      expect(
        await readFile(join(appFolder, 'dist', 'window', 'licenses', `${name}.txt`), 'utf8'),
      ).toContain(license);
    }
  });

  await test.step('a second launch on the same data folder hands over to the first', async () => {
    const handedOver = await app.evaluateHandle((electron) => ({
      promise: new Promise<boolean>((resolve) => {
        electron.app.once('second-instance', () => resolve(true));
      }),
    }));

    // It exits cleanly, without opening a window; execFile rejects on any other exit.
    await promisify(execFile)(electronBinary, [appFolder, ...KEYCHAIN], {
      env: appEnvironment(dataFolder()),
      timeout: 20_000,
    });

    expect(await handedOver.evaluate(({ promise }) => promise)).toBe(true);
    expect(app.windows()).toEqual([page]);
  });

  await test.step('it goes on when what reads its log goes away', async () => {
    // Only the one: Playwright waits for the app's last words on the other.
    app.process().stdout?.destroy();
    // As a worker thread's log goes, which nothing but Lo's own listener hears an error of.
    await app.evaluate(() => {
      process.stdout.write('to nobody\n');
    });
    // An error of writing it comes once this is over.
    await app.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(await page.evaluate(() => window.lo.invoke('accounts.list'))).toMatchObject({
      ok: true,
    });
  });
});
