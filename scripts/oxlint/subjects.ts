// The strings the reader may see that still make Lo their subject, each as its file, then its first
// line, which `lo/no-lo-subject` lets through. This list only shrinks: a string comes off it in the
// change that rewrites it, and the plugin's test fails on a listing that's out of date. A new one
// is refused, never listed.

export const LO_SUBJECTS: readonly string[] = [
  "apps/desktop/src/features/accounts/main/gh.ts: 'Lo is quitting.'",
  "apps/desktop/src/features/accounts/main/gh.ts: 'Lo needs a newer gh to list its accounts.'",
  'apps/desktop/src/features/accounts/main/gh.ts: `Lo couldn’t run gh at ${program}.`',
  "apps/desktop/src/features/accounts/main/importing.ts: 'Lo can’t find gh, GitHub’s command-line tool.'",
  'apps/desktop/src/features/accounts/main/importing.ts: `Lo found gh at ${found.program}, but ${distrust}, so Lo won’t run it.`',
  "apps/desktop/src/features/accounts/main/signin.ts: 'Lo is quitting.'",
  "apps/desktop/src/features/app/main/about.ts: 'Lo is free software. You can redistribute it and modify it under the terms of the GNU General Public License, version 3. Lo comes with no warranty. Its source is at github.com/withlo/lo.'",
  "apps/desktop/src/features/code/main/index.ts: 'Lo is starting, or quitting.'",
  "apps/desktop/src/features/code/main/servers.ts: 'Lo is quitting'",
  'apps/desktop/src/features/code/main/toolchains.ts: `Lo has no toolchain ${id}`',
  "apps/desktop/src/features/code/main/views.ts: 'Lo couldn’t check with GitHub that this is the repo you trusted. It tries again by itself.'",
  "apps/desktop/src/features/comments/main/uploads.ts: 'Lo is quitting'",
  "apps/desktop/src/features/comments/main/uploads.ts: 'Lo is quitting.'",
  "apps/desktop/src/features/comments/main/writer.ts: 'Lo can’t tell what the comment’s read says.'",
  'apps/desktop/src/features/comments/window/writing.ts: `Lo doesn’t know why a comment goes elsewhere: ${String(why)}`',
  "apps/desktop/src/features/merge/main/chains.ts: 'Lo is quitting.'",
  "apps/desktop/src/features/queue/main/index.ts: 'Lo is quitting.'",
  "apps/desktop/src/features/queue/main/index.ts: 'Lo is still starting.'",
  "apps/desktop/src/features/review/main/index.ts: 'Lo is quitting.'",
  "apps/desktop/src/features/review/main/submitter.ts: 'Lo is quitting.'",
  "apps/desktop/src/features/stacks/main/conversion.ts: 'Lo is quitting.'",
  "apps/desktop/src/features/stacks/main/index.ts: 'Lo is quitting.'",
  'apps/desktop/src/features/tab/main/local.ts: `Lo doesn’t know what git is doing: ${JSON.stringify(activity)}.`',
  "apps/desktop/src/features/updates/main/updates.ts: 'Lo is quitting.'",
  "apps/desktop/src/main/background.ts: 'Lo background'",
  "apps/desktop/src/main/git.ts: 'Lo has stopped running git, as it quits.'",
  'apps/desktop/src/main/git.ts: `Lo keeps its cache in the folder macOS keeps for this user’s caches${where}, but won’t use it: ${refusal.why}${said}`',
  "packages/desktop/lsp/src/requests.ts: 'Lo doesn’t answer this request.'",
  "packages/desktop/lsp/src/requests.ts: 'Lo never edits files.'",
  "packages/desktop/lsp/src/requests.ts: 'Lo shows nothing a language server asks it to.'",
  'packages/desktop/lsp/src/server.ts: `Lo doesn’t ask servers ${method}`',
  'packages/desktop/lsp/src/toolchains.ts: `Lo has no toolchain ${id}`',
];
