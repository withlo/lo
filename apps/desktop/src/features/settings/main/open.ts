// Opening the settings file in an editor, as text, so the person can fix what keeps Lo from
// reading or writing it. Like the keymap file, it's resolved, following dotfile links, and opened
// only as a plain file within the size limit, without its executable bit, which opening could run,
// with the system's app for text (`main/editor.ts`). Nothing here calls Electron, so it runs under
// unit tests.

import { realpath, stat } from 'node:fs/promises';

import { textEditorCommand, type Launch, type Linux } from '../../../main/editor.ts';
import { SETTINGS_SIZE_LIMIT } from '../contract.ts';
import { errorCode } from './file.ts';

/**
 * What opening the settings file came to: it opened, or why not: there's none yet (`missing`),
 * its path couldn't be followed (`unresolved`), it isn't a plain file (`notFile`), it could run
 * (`executable`) or is over the size limit (`tooLarge`), there's no app for text (`noApp`, on
 * Linux) or no way to open one on this system (`unsupported`), or the app didn't start
 * (`launch`). `said` is what the system said, as it came.
 */
export type SettingsOpened =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly why: SettingsUnopened;
      readonly said?: string | undefined;
    };

/** Why the settings file didn't open, as {@link SettingsOpened} says. */
export type SettingsUnopened =
  | 'missing'
  | 'unresolved'
  | 'notFile'
  | 'executable'
  | 'tooLarge'
  | 'noApp'
  | 'unsupported'
  | 'launch';

function said(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Opens the settings file at `path` as text, or says why it didn't. A file that isn't there yet is
 * left so: Lo writes one only with a setting in it.
 */
export async function openSettingsFile(
  path: string,
  options: { platform: NodeJS.Platform; launch: Launch; linux: Linux; editor?: string | undefined },
): Promise<SettingsOpened> {
  let resolved: string;
  try {
    resolved = await realpath(path);
  } catch (error) {
    return errorCode(error) === 'ENOENT'
      ? { ok: false, why: 'missing' }
      : { ok: false, why: 'unresolved', said: said(error) };
  }
  const info = await stat(resolved).catch(() => undefined);
  if (!info?.isFile()) {
    return { ok: false, why: 'notFile' };
  }
  // Opening it could run it.
  if ((info.mode & 0o111) !== 0) return { ok: false, why: 'executable' };
  if (info.size > SETTINGS_SIZE_LIMIT) return { ok: false, why: 'tooLarge' };
  const opener = await textEditorCommand(options.platform, resolved, options);
  if (!opener) return { ok: false, why: options.platform === 'linux' ? 'noApp' : 'unsupported' };
  try {
    await options.launch(opener.command, opener.args);
  } catch (error) {
    return { ok: false, why: 'launch', said: said(error) };
  }
  return { ok: true };
}
