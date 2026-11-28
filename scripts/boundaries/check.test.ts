import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { describe, expect, onTestFinished, test } from 'vitest';

import { checkBoundaries, isTest, type Edge, type Project, type Violation } from './check.ts';

function project(root: string, ...tags: string[]): Project {
  const name = root.split('/').at(-1) ?? root;
  return { name, root, tags, packageName: `@lo/${name}` };
}

const github = project('packages/core/github', 'platform:core');
const review = project('packages/core/review', 'platform:core');
const markdown = project('packages/core/markdown', 'platform:core', 'license:mit');
const artifact = project('packages/core/artifact', 'platform:core', 'license:mit');
const git = project('packages/desktop/git', 'platform:desktop');
const ui = project('packages/desktop/ui', 'platform:desktop');
const desktop = project('apps/desktop');
const skill = project('skill', 'license:mit');
const checker = project('skill/checker', 'license:mit');
const testing = project('testing');

const everyProject = [
  github,
  review,
  markdown,
  artifact,
  git,
  ui,
  desktop,
  skill,
  checker,
  testing,
];

/** MIT projects carry their own license. */
const licenses = {
  'packages/core/markdown/LICENSE': 'MIT License',
  'packages/core/artifact/LICENSE': 'MIT License',
  'skill/LICENSE': 'MIT License',
  'skill/checker/LICENSE': 'MIT License',
};

interface Workspace {
  files?: Record<string, string>;
  /** Symlinks to make, from their path to their target. */
  links?: Record<string, string>;
  projects?: Project[];
  edges?: Edge[];
  licenses?: boolean;
  /** A `.gitignore` for the workspace, which makes it a git repository. */
  gitignore?: string;
}

/** Writes a made-up workspace to a temporary folder and checks it. */
function checkWorkspace({
  files = {},
  links = {},
  projects = everyProject,
  edges = [],
  licenses: withLicenses = true,
  gitignore,
}: Workspace): Violation[] {
  const root = mkdtempSync(join(tmpdir(), 'lo-boundaries-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  if (gitignore !== undefined) {
    execFileSync('git', ['init', '--quiet'], { cwd: root, stdio: 'ignore' });
    writeFileSync(join(root, '.gitignore'), gitignore);
  }
  for (const { root: folder } of projects) mkdirSync(join(root, folder), { recursive: true });
  for (const [path, source] of Object.entries({ ...(withLicenses ? licenses : {}), ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), source);
  }
  for (const [path, target] of Object.entries(links)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    symlinkSync(target, join(root, path));
  }
  return checkBoundaries(root, projects, edges);
}

function check(files: Record<string, string>, projects?: Project[]): Violation[] {
  return checkWorkspace(projects ? { files, projects } : { files });
}

/** A violation at `where` whose message contains `text`. */
function violation(where: string, text: string) {
  return { where, message: expect.stringContaining(text) };
}

const json = (value: unknown) => JSON.stringify(value, null, 2);

/** Where pnpm installs version 1.0.0 of a package. */
const store = (name: string) => `node_modules/.pnpm/${name}@1.0.0/node_modules/${name}`;

test('a workspace that keeps every rule passes', () => {
  expect(
    check({
      'packages/core/github/src/index.ts': `import { pr } from './pr.ts';\nexport { pr };`,
      'packages/core/github/src/pr.ts': `export const pr = 1;`,
      'packages/core/github/src/pr.test.ts': [
        `import { readFileSync } from 'node:fs';`,
        `import { replay } from '@lo/testing';`,
        `import { pr } from './pr.ts';`,
      ].join('\n'),
      'packages/core/github/test/polling.test.ts': `import { replay } from '@lo/testing';`,
      'packages/core/github/package.json': json({
        name: '@lo/github',
        exports: { '.': './src/index.ts' },
        imports: { '#pr': './src/pr.ts' },
        dependencies: { zod: '^4.0.0' },
        devDependencies: { '@lo/testing': 'workspace:*' },
      }),
      'packages/core/github/src/view.ts': `import { pr } from '#pr';`,
      'packages/core/review/src/index.ts': `import type { Pr } from '@lo/github';\nimport { z } from 'zod';\nimport { pr } from 'gh';`,
      'packages/core/review/package.json': json({
        name: '@lo/review',
        dependencies: { '@lo/github': 'workspace:*', gh: 'workspace:@lo/github@*' },
      }),
      'packages/core/markdown/src/index.ts': `import { unified } from 'unified';`,
      'packages/core/artifact/src/index.ts': `export * from '@lo/markdown';`,
      'packages/desktop/git/src/index.ts': [
        `import { execFile } from 'node:child_process';`,
        `import type { Pr } from '@lo/review';`,
        `const parser = await import(\`./parsers/\${'diff'}.ts\`);`,
      ].join('\n'),
      'packages/desktop/git/test/helpers.ts': `import { makeRepo } from '@lo/testing';`,
      'packages/desktop/ui/src/index.tsx': `import { tree } from '@lo/markdown';\nimport '@lo/design/css/index.css';`,
      'apps/desktop/src/main/index.ts': `import { app } from 'electron';\nimport { clone } from '@lo/git';\nimport { Tab } from '@lo/ui';`,
      'apps/desktop/e2e/smoke.ts': `import { serve } from '@lo/testing';`,
      'skill/checker/src/index.ts': `import { parse } from '@lo/artifact';\nimport { readFile } from 'node:fs/promises';`,
      'testing/src/index.ts': `import type { Pr } from '@lo/github';\nimport { mkdtemp } from 'node:fs/promises';`,
    }),
  ).toEqual([]);
});

describe('tags', () => {
  test('a project in packages/core or packages/desktop takes the matching platform tag', () => {
    const projects = [
      project('packages/core/github'),
      project('packages/core/review', 'platform:core', 'platform:desktop'),
      project('packages/desktop/git', 'platform:core'),
      project('packages/desktop/ui', 'platform:desktop'),
    ];
    expect(check({}, projects)).toEqual([
      violation('packages/core/github', 'takes the tag platform:core, and has none'),
      violation(
        'packages/core/review',
        'takes the tag platform:core, not platform:core, platform:desktop',
      ),
      violation('packages/desktop/git', 'takes the tag platform:desktop, not platform:core'),
    ]);
  });

  test('projects elsewhere take no platform tag', () => {
    expect(check({}, [project('testing', 'platform:core'), project('apps/desktop')])).toEqual([
      violation(
        'testing',
        'only projects in packages/core/ and packages/desktop/ take a platform tag',
      ),
    ]);
  });

  test('projects in the MIT folders are tagged license:mit', () => {
    const projects = [
      project('packages/core/markdown', 'platform:core'),
      project('packages/core/artifact', 'platform:core', 'license:mit'),
      project('skill', 'license:mit'),
      project('skill/checker'),
    ];
    expect(check({}, projects)).toEqual([
      violation('packages/core/markdown', 'which is MIT-licensed, so it takes the tag license:mit'),
      violation(
        'skill/checker',
        'is in skill, which is MIT-licensed, so it takes the tag license:mit',
      ),
    ]);
  });

  test('license:mit is the only license tag, and MIT projects have their own LICENSE', () => {
    const projects = [
      project('testing', 'license:apache'),
      project('scripts', 'license:mit'),
      project('skill/checker', 'license:mit'),
    ];
    expect(checkWorkspace({ projects, licenses: false })).toEqual([
      violation('scripts', 'needs the MIT license in its own LICENSE file'),
      violation('skill/checker', 'needs the MIT license in its own LICENSE file'),
      violation('testing', 'the only license tag is license:mit'),
    ]);
  });
});

describe('core projects', () => {
  test('use no Node built-in or Electron, however they refer to it', () => {
    expect(
      check({
        'packages/core/github/src/index.ts': [
          `import { readFile } from 'node:fs';`,
          `import os from 'os';`,
          `export * from 'node:path';`,
          `const { spawn } = await import('child_process');`,
          `const crypto = require('crypto');`,
          `import type { BrowserWindow } from 'electron';`,
          `type Port = import('electron').MessagePortMain;`,
          `/// <reference types="node" />`,
          `import { ipcRenderer } from 'electron/renderer';`,
          `const fs = await import(\`node:fs\`);`,
          `const { app } = require(\`electron\`);`,
        ].join('\n'),
      }),
    ).toEqual([
      violation('packages/core/github/src/index.ts:1', "imports node:fs: that's a Node built-in"),
      violation('packages/core/github/src/index.ts:2', "imports os: that's a Node built-in"),
      violation('packages/core/github/src/index.ts:3', "imports node:path: that's a Node built-in"),
      violation('packages/core/github/src/index.ts:4', "imports child_process: that's a Node"),
      violation('packages/core/github/src/index.ts:5', "imports crypto: that's a Node built-in"),
      violation(
        'packages/core/github/src/index.ts:6',
        "imports electron: core projects run anywhere, so they can't use Electron",
      ),
      violation('packages/core/github/src/index.ts:7', 'imports electron: core projects'),
      violation('packages/core/github/src/index.ts:8', "references node: that's a Node built-in"),
      violation('packages/core/github/src/index.ts:9', 'imports electron/renderer: core projects'),
      violation('packages/core/github/src/index.ts:10', "imports node:fs: that's a Node built-in"),
      violation('packages/core/github/src/index.ts:11', 'imports electron: core projects'),
    ]);
  });

  test('load no module chosen at run time, in their tests too', () => {
    expect(
      check({
        'packages/core/github/src/index.ts': [
          `const name = 'node:fs';`,
          `const fs = await import(name);`,
          `const os = require(['o', 's'].join(''));`,
          `const parser = await import(\`./parsers/\${name}.ts\`);`,
        ].join('\n'),
        'packages/core/github/src/index.test.ts': `const electron = await import(process.env.NAME);`,
      }),
    ).toEqual([
      violation(
        'packages/core/github/src/index.test.ts:1',
        'loads process.env.NAME: the module is chosen at run time',
      ),
      violation(
        'packages/core/github/src/index.ts:2',
        'loads name: the module is chosen at run time',
      ),
      violation(
        'packages/core/github/src/index.ts:3',
        "uses require(['o', 's'].join('')), but the check follows require only in a call that names its module",
      ),
      violation(
        'packages/core/github/src/index.ts:4',
        'loads `./parsers/${name}.ts`: the module is chosen',
      ),
    ]);
  });

  test('import only core projects, by name or by path', () => {
    expect(
      check({
        'packages/core/review/src/index.ts': [
          `import { clone } from '@lo/git';`,
          `import { read } from '../../../desktop/git/src/read.ts';`,
          `import { parse } from '@lo/checker/parse';`,
          `import { pr } from '@lo/github';`,
        ].join('\n'),
      }),
    ).toEqual([
      violation('packages/core/review/src/index.ts:1', "imports @lo/git: git isn't a core project"),
      violation(
        'packages/core/review/src/index.ts:2',
        "imports ../../../desktop/git/src/read.ts: that leaves review's folder for git",
      ),
      violation(
        'packages/core/review/src/index.ts:3',
        "imports @lo/checker/parse: checker isn't a core project",
      ),
    ]);
  });

  test('have tests that may use Node and testing, but not Electron or other projects', () => {
    expect(
      check({
        'packages/core/github/src/poll.test.ts': [
          `import { setTimeout } from 'node:timers/promises';`,
          `import { replay } from '@lo/testing';`,
          `import { app } from 'electron';`,
          `import { clone } from '@lo/git';`,
        ].join('\n'),
      }),
    ).toEqual([
      violation('packages/core/github/src/poll.test.ts:3', 'imports electron: core projects'),
      violation(
        'packages/core/github/src/poll.test.ts:4',
        "imports @lo/git: git isn't a core project",
      ),
    ]);
  });
});

describe('paths through node_modules', () => {
  test('resolve to the package they name, even before an install', () => {
    expect(
      check({
        'packages/core/review/src/index.ts': [
          `import { clone } from '../node_modules/@lo/git/src/index.ts';`,
          `import { app } from '../../../../node_modules/electron/index.js';`,
          `import { pr } from '../node_modules/@lo/github/src/index.ts';`,
        ].join('\n'),
      }),
    ).toEqual([
      violation(
        'packages/core/review/src/index.ts:1',
        "imports ../node_modules/@lo/git/src/index.ts: git isn't a core project",
      ),
      violation(
        'packages/core/review/src/index.ts:2',
        "imports ../../../../node_modules/electron/index.js: that leaves review's folder for Electron",
      ),
    ]);
  });
});

describe('symlinks', () => {
  test("a relative import can't follow one out of every project", () => {
    expect(
      checkWorkspace({
        files: {
          'shared/strings.ts': `export const title = 'Lo';`,
          'packages/desktop/ui/src/index.ts': `import { title } from './shared/strings.ts';`,
        },
        links: { 'packages/desktop/ui/src/shared': '../../../../shared' },
      }),
    ).toEqual([
      violation(
        'packages/desktop/ui/src/index.ts:1',
        "imports ./shared/strings.ts: through a symlink, that leaves ui's folder for files outside any project",
      ),
    ]);
  });

  test("a relative import can't follow one into another project, even one it may import", () => {
    expect(
      checkWorkspace({
        files: {
          'packages/desktop/git/src/clone.ts': `export const clone = 1;`,
          'packages/desktop/ui/src/index.ts': `import { clone } from './clone.ts';`,
          'packages/core/review/src/index.ts': `import { clone } from '../modules/git/src/clone.ts';`,
        },
        links: {
          'packages/desktop/ui/src/clone.ts': '../../git/src/clone.ts',
          'packages/core/review/modules/git': '../../../desktop/git',
        },
      }),
    ).toEqual([
      violation(
        'packages/core/review/src/index.ts:1',
        "imports ../modules/git/src/clone.ts: through a symlink, that leaves review's folder for git",
      ),
      violation(
        'packages/desktop/ui/src/index.ts:1',
        "imports ./clone.ts: through a symlink, that leaves ui's folder for git",
      ),
    ]);
  });

  test('a relative import may follow one into node_modules, where it reaches a package', () => {
    expect(
      checkWorkspace({
        files: {
          'node_modules/.pnpm/zod@4.0.0/node_modules/zod/index.js': `export const z = {};`,
          'node_modules/electron/index.js': `export const app = {};`,
          'packages/desktop/ui/src/index.ts': `import { z } from './zod/index.js';`,
          'packages/core/github/src/index.ts': `import { app } from './shell/index.js';`,
        },
        links: {
          'packages/desktop/ui/src/zod':
            '../../../../node_modules/.pnpm/zod@4.0.0/node_modules/zod',
          'packages/core/github/src/shell': '../../../../node_modules/electron',
        },
      }),
    ).toEqual([
      violation(
        'packages/core/github/src/index.ts:1',
        "imports ./shell/index.js: core projects run anywhere, so they can't use Electron",
      ),
    ]);
  });

  test("a node_modules folder pnpm doesn't install into holds plain files", () => {
    expect(
      checkWorkspace({
        files: {
          'shared/node_modules/strings/index.js': `export const title = 'Lo';`,
          'packages/desktop/ui/src/index.ts': `import { title } from './strings/index.js';`,
        },
        links: { 'packages/desktop/ui/src/strings': '../../../../shared/node_modules/strings' },
      }),
    ).toEqual([
      violation(
        'packages/desktop/ui/src/index.ts:1',
        "imports ./strings/index.js: through a symlink, that leaves ui's folder for files outside any project, and projects import only their own files and packages",
      ),
    ]);
  });

  /** ui maps `#lib/*` and `./*` to `./src/*`, where `s` is a symlink out of every project. */
  const mappedOut = {
    files: {
      'shared/strings.ts': `export const title = 'Lo';`,
      'shared/strings.d.ts': `export declare const title: string;`,
      'packages/desktop/ui/package.json': json({
        name: '@lo/ui',
        exports: { '.': './src/index.ts', './*': './src/*' },
        imports: { '#lib/*': './src/*' },
      }),
    },
    links: {
      'packages/desktop/ui/src/s': '../../../../shared',
      'packages/desktop/git/node_modules/@lo/ui': '../../../ui',
    },
  };

  test("a reference path can't follow one out", () => {
    expect(
      checkWorkspace({
        ...mappedOut,
        files: {
          ...mappedOut.files,
          'packages/desktop/ui/src/index.ts': `/// <reference path="./s/strings.d.ts" />`,
        },
      }),
    ).toEqual([
      violation(
        'packages/desktop/ui/src/index.ts:1',
        "references ./s/strings.d.ts: through a symlink, that leaves ui's folder for files outside any project",
      ),
    ]);
  });

  test("an import through package.json's imports can't follow one out", () => {
    expect(
      checkWorkspace({
        ...mappedOut,
        files: {
          ...mappedOut.files,
          'packages/desktop/ui/src/index.ts': `import { title } from '#lib/s/strings.ts';`,
        },
      }),
    ).toEqual([
      violation(
        'packages/desktop/ui/src/index.ts:1',
        "imports #lib/s/strings.ts: packages/desktop/ui/package.json maps it to ./src/s/strings.ts; through a symlink, that leaves ui's folder for files outside any project",
      ),
    ]);
  });

  test("an import through package.json's exports can't follow one out, installed or not", () => {
    expect(
      checkWorkspace({
        ...mappedOut,
        files: {
          ...mappedOut.files,
          'packages/desktop/git/src/index.ts': `import { title } from '@lo/ui/s/strings.ts';`,
          'packages/desktop/ui/src/index.ts': `import { title } from '@lo/ui/s/strings.ts';`,
        },
      }),
    ).toEqual([
      violation(
        'packages/desktop/git/src/index.ts:1',
        "imports @lo/ui/s/strings.ts: packages/desktop/ui/package.json maps it to ./src/s/strings.ts; through a symlink, that leaves ui's folder for files outside any project",
      ),
      violation(
        'packages/desktop/ui/src/index.ts:1',
        'imports @lo/ui/s/strings.ts: packages/desktop/ui/package.json maps it to ./src/s/strings.ts; through a symlink',
      ),
    ]);
  });

  test('percent escapes are refused, since Node decodes them and the check would not', () => {
    expect(
      checkWorkspace({
        ...mappedOut,
        files: {
          ...mappedOut.files,
          'packages/desktop/ui/package.json': json({
            name: '@lo/ui',
            imports: { '#lib/*': './src/*', '#hidden/*': './src/%73/*' },
          }),
          'packages/desktop/ui/src/index.ts': [
            `import { title } from './%73/strings.ts';`,
            `import { clone } from './%2e%2e/%2e%2e/git/src/clone.ts';`,
            `import { name } from '#lib/%73/strings.ts';`,
          ].join('\n'),
        },
      }),
    ).toEqual([
      violation(
        'packages/desktop/ui/package.json:5',
        `maps "#hidden/*" to "./src/%73/*" in imports: Node decodes the percent escapes in a module's path and this check doesn't`,
      ),
      violation('packages/desktop/ui/src/index.ts:1', 'imports ./%73/strings.ts: Node decodes'),
      violation(
        'packages/desktop/ui/src/index.ts:2',
        'imports ./%2e%2e/%2e%2e/git/src/clone.ts: Node decodes',
      ),
      violation('packages/desktop/ui/src/index.ts:3', 'imports #lib/%73/strings.ts: Node decodes'),
    ]);
  });
});

describe('package.json', () => {
  test('aliased dependencies are checked, and imports through them too', () => {
    expect(
      check({
        'packages/core/review/package.json': json({
          name: '@lo/review',
          dependencies: {
            vcs: 'workspace:@lo/git@*',
            shell: 'npm:electron@45.2.3',
            local: 'link:../../desktop/ui',
            remote: 'npm:@electron/remote@2.1.3',
          },
        }),
        'packages/core/review/src/index.ts': [
          `import { clone } from 'vcs';`,
          `import { app } from 'shell';`,
          `import { Tab } from 'local/src/tab.tsx';`,
        ].join('\n'),
      }),
    ).toEqual([
      violation(
        'packages/core/review/package.json:4',
        `lists "vcs": "workspace:@lo/git@*" in dependencies: git isn't a core project`,
      ),
      violation(
        'packages/core/review/package.json:5',
        'lists "shell": "npm:electron@45.2.3" in dependencies: core projects',
      ),
      violation(
        'packages/core/review/package.json:6',
        `lists "local": "link:../../desktop/ui" in dependencies: ui isn't a core project`,
      ),
      violation(
        'packages/core/review/package.json:7',
        'lists "remote": "npm:@electron/remote@2.1.3" in dependencies',
      ),
      violation('packages/core/review/src/index.ts:1', "imports vcs: git isn't a core project"),
      violation('packages/core/review/src/index.ts:2', 'imports shell: core projects'),
      violation(
        'packages/core/review/src/index.ts:3',
        "imports local/src/tab.tsx: ui isn't a core project",
      ),
    ]);
  });

  test('dependencies follow the same rules, and only devDependencies may list testing', () => {
    expect(
      check({
        'packages/core/markdown/package.json': json({
          name: '@lo/markdown',
          dependencies: { '@lo/github': 'workspace:*', '@lo/testing': 'workspace:*' },
          devDependencies: { '@lo/testing': 'workspace:*', electron: '45.2.3' },
        }),
        'packages/desktop/ui/package.json': json({
          name: '@lo/ui',
          peerDependencies: { '@lo/desktop': 'workspace:*' },
        }),
      }),
    ).toEqual([
      violation(
        'packages/core/markdown/package.json:4',
        `lists "@lo/github": "workspace:*" in dependencies: github isn't MIT-licensed`,
      ),
      violation(
        'packages/core/markdown/package.json:5',
        `lists "@lo/testing": "workspace:*" in dependencies: that's testing, which only tests use`,
      ),
      violation(
        'packages/core/markdown/package.json:9',
        'lists "electron": "45.2.3" in devDependencies: core projects',
      ),
      violation(
        'packages/desktop/ui/package.json:4',
        "in peerDependencies: that's the app desktop",
      ),
    ]);
  });

  test('imports and exports map only to what the project may import', () => {
    expect(
      check({
        'packages/core/review/package.json': json({
          name: '@lo/review',
          exports: { '.': './src/index.ts', './git': '../../desktop/git/src/index.ts' },
          imports: {
            '#git': '@lo/git',
            '#fs': { node: 'node:fs', default: './src/fs.ts' },
            '#internal/*': './src/internal/*.ts',
          },
        }),
        'packages/core/review/src/index.ts': [
          `import { clone } from '#git';`,
          `import { cache } from '#internal/cache';`,
          `import { missing } from '#missing';`,
        ].join('\n'),
      }),
    ).toEqual([
      violation(
        'packages/core/review/package.json:5',
        `maps "./git" to "../../desktop/git/src/index.ts" in exports: that leaves review's folder for git`,
      ),
      violation(
        'packages/core/review/package.json:8',
        `maps "#git" to "@lo/git" in imports: git isn't a core project`,
      ),
      violation(
        'packages/core/review/package.json:9',
        `maps "#fs" to "node:fs" in imports: that's a Node built-in`,
      ),
      violation(
        'packages/core/review/src/index.ts:1',
        "imports #git: packages/core/review/package.json maps it to @lo/git; git isn't a core project",
      ),
      violation(
        'packages/core/review/src/index.ts:3',
        "imports #missing: packages/core/review/package.json doesn't map it in imports, so where it goes can't be checked",
      ),
    ]);
  });

  test("a dependency can't link to files outside every project", () => {
    expect(
      check({
        'shared/strings.ts': `export const title = 'Lo';`,
        'packages/desktop/ui/package.json': json({
          name: '@lo/ui',
          dependencies: { shared: 'link:../../../shared' },
        }),
        'packages/desktop/ui/src/index.ts': `import { title } from 'shared/strings.ts';`,
      }),
    ).toEqual([
      violation(
        'packages/desktop/ui/package.json:4',
        `lists "shared": "link:../../../shared" in dependencies: that lands outside every project, and projects import only their own files and packages`,
      ),
      violation(
        'packages/desktop/ui/src/index.ts:1',
        'imports shared/strings.ts: that lands outside every project',
      ),
    ]);
  });
});

describe('resolution', () => {
  test("an alias in the root package.json can't carry an import across a boundary", () => {
    expect(
      checkWorkspace({
        files: {
          'package.json': json({
            name: 'lo',
            devDependencies: {
              gitroot: 'workspace:@lo/git@*',
              '@lo/github': 'workspace:*',
              shell: 'npm:electron@45.2.3',
              typescript: 'npm:@typescript/typescript6@6.0.2',
              '@typescript/native': 'npm:typescript@7.0.2',
              vitest: '5.1.0',
            },
          }),
          'packages/desktop/git/src/index.ts': `export const clone = 1;`,
          'packages/core/github/src/index.ts': `import { clone } from 'gitroot';`,
        },
        links: { 'node_modules/gitroot': '../packages/desktop/git' },
      }),
    ).toEqual([
      violation(
        'package.json:4',
        `lists "gitroot": "workspace:@lo/git@*" in devDependencies, but the root package.json holds the repo's tooling only`,
      ),
      violation(
        'package.json:5',
        `lists "@lo/github": "workspace:*" in devDependencies, but the root`,
      ),
      violation(
        'package.json:6',
        `lists "shell": "npm:electron@45.2.3" in devDependencies, but the root`,
      ),
      violation('packages/core/github/src/index.ts:1', "imports gitroot: git isn't a core project"),
    ]);
  });

  test("every edge in Nx's project graph keeps the same rules", () => {
    const edges = [
      { source: 'github', target: 'git' },
      { source: 'github', target: 'npm:electron' },
      { source: 'github', target: 'testing' },
      { source: 'github', target: 'npm:zod' },
      { source: 'review', target: 'github' },
      { source: 'markdown', target: 'npm:@electron/remote@2.1.3' },
      { source: 'ui', target: 'desktop' },
      { source: 'checker', target: 'git' },
    ];
    expect(checkWorkspace({ edges })).toEqual([
      violation(
        'packages/core/github',
        "depends on git in Nx's project graph: git isn't a core project",
      ),
      violation(
        'packages/core/github',
        "depends on npm:electron in Nx's project graph: core projects run anywhere",
      ),
      violation(
        'packages/core/markdown',
        "depends on npm:@electron/remote@2.1.3 in Nx's project graph: core projects",
      ),
      violation(
        'packages/desktop/ui',
        "depends on desktop in Nx's project graph: that's the app desktop",
      ),
      violation('skill/checker', "depends on git in Nx's project graph: git isn't MIT-licensed"),
    ]);
  });

  test('reference directives follow the same rules as imports', () => {
    expect(
      check({
        'packages/core/github/src/index.ts': [
          `/// <reference types="electron" />`,
          `/// <reference types="@lo/git" />`,
          `/// <reference path="../../../desktop/git/src/index.d.ts" />`,
          `/// <reference path="./local.d.ts" />`,
          `/// <reference types="@lo/review" />`,
        ].join('\n'),
      }),
    ).toEqual([
      violation(
        'packages/core/github/src/index.ts:1',
        'references electron: core projects run anywhere',
      ),
      violation(
        'packages/core/github/src/index.ts:2',
        "references @lo/git: git isn't a core project",
      ),
      violation(
        'packages/core/github/src/index.ts:3',
        "references ../../../desktop/git/src/index.d.ts: that leaves github's folder for git",
      ),
    ]);
  });

  test('relative imports stay inside their project, wherever they would land', () => {
    expect(
      check({
        'packages/core/github/src/index.ts': `import { pr } from '../../review/src/index.ts';`,
        'packages/desktop/git/src/index.ts': `import config from '../../../../vitest.config.ts';`,
        'skill/install.ts': `import { check } from './checker/src/index.ts';`,
        'skill/checker/src/index.ts': `import { parse } from './parse.ts';`,
      }),
    ).toEqual([
      violation('packages/core/github/src/index.ts:1', "that leaves github's folder for review"),
      violation(
        'packages/desktop/git/src/index.ts:1',
        "that leaves git's folder for files outside any project",
      ),
      violation('skill/install.ts:1', "that leaves skill's folder for checker"),
    ]);
  });

  test('no tsconfig sets paths, in a project or at the root', () => {
    expect(
      check({
        'packages/core/github/tsconfig.json': json({
          compilerOptions: { paths: { '@lo/git': ['../../desktop/git/src/index.ts'] } },
        }),
        'packages/core/github/tsconfig.lib.json': json({ compilerOptions: { outDir: '.tsbuild' } }),
        'tsconfig.base.json': json({ compilerOptions: { strict: true, paths: {} } }),
      }),
    ).toEqual([
      violation('packages/core/github/tsconfig.json:3', 'sets compilerOptions.paths'),
      violation('tsconfig.base.json:4', 'sets compilerOptions.paths'),
    ]);
  });

  test('nor does a tsconfig one extends or references, however it spells the key', () => {
    expect(
      check({
        'packages/core/review/tsconfig.json': json({ extends: './config/base' }),
        'packages/core/review/config/base.json': [
          `{`,
          `  // Spelled so that searching the text misses it.`,
          `  "compilerOptions": { "\\u0070aths" /* hidden */: {} },`,
          `}`,
        ].join('\n'),
        'packages/desktop/git/tsconfig.json': json({ extends: '@acme/tsconfig/base.json' }),
        'node_modules/@acme/tsconfig/base.json': json({ compilerOptions: { paths: {} } }),
        'packages/desktop/ui/tsconfig.json': `{ "compilerOptions": `,
        'tsconfig.json': json({ files: [], references: [{ path: './tools' }] }),
        'tools/tsconfig.json': json({ compilerOptions: { paths: {} } }),
      }),
    ).toEqual([
      violation('packages/core/review/config/base.json:1', 'sets compilerOptions.paths'),
      violation(
        'packages/desktop/git/tsconfig.json:2',
        'extends @acme/tsconfig/base.json, which sets compilerOptions.paths',
      ),
      violation('packages/desktop/ui/tsconfig.json:1', "doesn't parse"),
      violation('tools/tsconfig.json:3', 'sets compilerOptions.paths'),
    ]);
  });

  test("an extends that can't be followed is reported, since it could hide paths", () => {
    expect(
      check({
        'packages/core/review/tsconfig.json': json({ extends: '.\\config\\base.json' }),
        'packages/core/review/config/base.json': json({ compilerOptions: { paths: {} } }),
        'packages/desktop/git/tsconfig.json': json({ extends: ['./base.json', './missing.json'] }),
        'packages/desktop/git/base.json': json({ compilerOptions: { strict: true } }),
        'packages/desktop/ui/tsconfig.json': json({ extends: '@acme/tsconfig/base.json' }),
      }),
    ).toEqual([
      violation(
        'packages/core/review/tsconfig.json:2',
        String.raw`extends .\config\base.json, but TypeScript reads a backslash in a path as a slash and this check doesn't`,
      ),
      violation(
        'packages/desktop/git/tsconfig.json:2',
        `extends ./missing.json, which can't be found, so whether it sets compilerOptions.paths can't be checked`,
      ),
      violation(
        'packages/desktop/ui/tsconfig.json:2',
        "extends @acme/tsconfig/base.json, which can't be found",
      ),
    ]);
  });

  test("nothing imports a source file in a folder the check skips, since its imports aren't checked", () => {
    expect(
      check({
        'packages/desktop/ui/src/fixtures/editor.ts': `export { EditorView } from '@codemirror/view';`,
        'packages/desktop/ui/src/fixtures/pull.json': `{}`,
        'packages/desktop/ui/src/.cache/x.ts': `export const x = 1;`,
        'packages/desktop/ui/src/index.ts': [
          `export * from './fixtures/editor.ts';`,
          `import pull from './fixtures/pull.json';`,
          `import { x } from './.cache/x.ts';`,
        ].join('\n'),
        'packages/desktop/ui/test/fixtures/editor.ts': `export { EditorView } from '@codemirror/view';`,
        'packages/desktop/ui/test/view.test.ts': `import { EditorView } from './fixtures/editor.ts';`,
        'packages/desktop/git/src/index.ts': `import { clone } from '../dist/index.js';`,
      }),
    ).toEqual([
      violation(
        'packages/desktop/git/src/index.ts:1',
        "imports ../dist/index.js: that's in dist/, which the check skips",
      ),
      violation(
        'packages/desktop/ui/src/index.ts:1',
        "imports ./fixtures/editor.ts: that's in fixtures/, which the check skips, so what that file imports isn't checked",
      ),
      violation('packages/desktop/ui/src/index.ts:3', "imports ./.cache/x.ts: that's in .cache/"),
      violation(
        'packages/desktop/ui/test/view.test.ts:1',
        "imports ./fixtures/editor.ts: that's in fixtures/",
      ),
    ]);
  });

  test("nothing imports a source file git ignores, since the check skips it and its imports aren't checked", () => {
    expect(
      checkWorkspace({
        files: {
          'packages/desktop/ui/src/local.ts': `export const local = 1;`,
          'packages/desktop/ui/src/local.json': `{}`,
          'packages/desktop/ui/src/index.ts': [
            `import { local } from './local.ts';`,
            `import settings from './local.json';`,
          ].join('\n'),
        },
        gitignore: 'local.*\n',
      }),
    ).toEqual([
      violation(
        'packages/desktop/ui/src/index.ts:1',
        "imports ./local.ts: git ignores it, so the check skips it, and what that file imports isn't checked",
      ),
    ]);
  });

  test('a glob is checked as an import of each file it matches, and only one that can be followed passes', () => {
    expect(
      check({
        'packages/desktop/ui/src/code/index.ts': `export const views = import.meta.glob('./*.ts');`,
        'packages/desktop/ui/src/code/rows.ts': `export const rows = 1;`,
        'packages/desktop/ui/src/views.ts': `const views = import.meta.glob('./code/*.ts', { eager: true });`,
        'apps/desktop/src/window/migrations/001.sql': `create table x (y integer);`,
        'apps/desktop/src/window/views.ts': [
          `const views = import.meta.glob('../../../../packages/desktop/ui/src/code/*.ts');`,
          `const keys = import.meta.glob('/src/features/*/keys.ts');`,
          `const based = import.meta.glob('./*.ts', { base: folder });`,
          `const all = import.meta.glob('./*.ts', { exhaustive: true });`,
          `const sql = import.meta.glob(['./migrations/*.sql', '!./migrations/old.sql'], {`,
          `  query: '?raw',`,
          `  import: 'default',`,
          `});`,
        ].join('\n'),
      }),
    ).toEqual([
      violation(
        'apps/desktop/src/window/views.ts:1',
        "globs ../../../../packages/desktop/ui/src/code/*.ts, which matches ../../../../packages/desktop/ui/src/code/index.ts: that leaves desktop's folder for ui",
      ),
      violation(
        'apps/desktop/src/window/views.ts:2',
        "globs /src/features/*/keys.ts: a glob's patterns start with ./ or ../",
      ),
      violation(
        'apps/desktop/src/window/views.ts:3',
        "globs ./*.ts with options that aren't written out, or that change what it matches",
      ),
      violation(
        'apps/desktop/src/window/views.ts:4',
        "globs ./*.ts with options that aren't written out, or that change what it matches",
      ),
      violation(
        'packages/desktop/ui/src/views.ts:1',
        `globs ./code/*.ts, which matches code/rows.ts: that's rows.ts in packages/desktop/ui/src/code/`,
      ),
    ]);
  });

  test("a URL is refused, since the check can't follow it", () => {
    expect(
      check({
        'packages/core/github/src/index.ts': [
          `import 'data:text/javascript,export * from "node:fs"';`,
          `const strings = await import('file:///tmp/shared/strings.js');`,
        ].join('\n'),
        'packages/desktop/ui/src/index.ts': `import { title } from 'file:///tmp/shared/strings.js';`,
      }),
    ).toEqual([
      violation(
        'packages/core/github/src/index.ts:1',
        `imports data:text/javascript,export * from "node:fs": that's a URL`,
      ),
      violation(
        'packages/core/github/src/index.ts:2',
        `imports file:///tmp/shared/strings.js: that's a URL`,
      ),
      violation(
        'packages/desktop/ui/src/index.ts:1',
        `imports file:///tmp/shared/strings.js: that's a URL`,
      ),
    ]);
  });

  test("a backslash in a module's path is refused, since Node and TypeScript read it as a slash", () => {
    expect(
      check({
        'packages/desktop/ui/package.json': json({
          name: '@lo/ui',
          imports: { '#clone': '.\\src\\clone.ts' },
        }),
        'packages/desktop/ui/src/index.ts': String.raw`import { clone } from './a\\..\\..\\..\\git\\src\\clone.ts';`,
      }),
    ).toEqual([
      violation(
        'packages/desktop/ui/package.json:4',
        `maps "#clone" to ".\\src\\clone.ts" in imports: Node and TypeScript read a backslash`,
      ),
      violation(
        'packages/desktop/ui/src/index.ts:1',
        String.raw`imports ./a\..\..\..\git\src\clone.ts: Node and TypeScript read a backslash`,
      ),
    ]);
  });

  test('only the files check.ts lists use createRequire or getBuiltinModule, however they reach them', () => {
    expect(
      check({
        'packages/desktop/ui/src/index.ts': [
          `import * as m from 'node:module';`,
          `const cr = m.createRequire;`,
          `const { app } = cr(import.meta.url)('electron');`,
          `const builtin = process.getBuiltinModule('module');`,
          `const made = builtin.createRequire;`,
          `const other = m['createRequire'](base)('./strings.js');`,
        ].join('\n'),
        'apps/desktop/src/main/database.ts': `const sqlite = process.getBuiltinModule('node:sqlite');`,
        'apps/desktop/src/main/database.test.ts': `vi.spyOn(process, 'getBuiltinModule');`,
      }),
    ).toEqual([
      violation(
        'packages/desktop/ui/src/index.ts:2',
        "uses createRequire, which loads modules the check can't follow, so only the files listed in scripts/boundaries/check.ts may use it",
      ),
      violation('packages/desktop/ui/src/index.ts:4', 'uses getBuiltinModule, which loads modules'),
      violation('packages/desktop/ui/src/index.ts:5', 'uses createRequire, which loads modules'),
      violation('packages/desktop/ui/src/index.ts:6', 'uses createRequire, which loads modules'),
    ]);
  });

  test('a require that createRequire makes, in a file allowed it, is checked like require', () => {
    expect(
      check({
        'packages/desktop/ui/scripts/stylesheet.ts': [
          `import { createRequire, createRequire as make } from 'node:module';`,
          `const load = createRequire(import.meta.url);`,
          `const { start } = load('@lo/desktop');`,
          `const { main } = make(import.meta.url)('@lo/desktop/main');`,
          `const elsewhere = createRequire(base)('./strings.js');`,
          `register(load);`,
          `const path = load.resolve('@lo/git');`,
        ].join('\n'),
      }),
    ).toEqual([
      violation(
        'packages/desktop/ui/scripts/stylesheet.ts:3',
        "imports @lo/desktop: that's the app desktop",
      ),
      violation(
        'packages/desktop/ui/scripts/stylesheet.ts:4',
        "imports @lo/desktop/main: that's the app desktop",
      ),
    ]);
  });

  test('require is used only in a call that names its module', () => {
    expect(
      check({
        'packages/desktop/git/src/legacy.cjs': [
          `const load = require;`,
          `const fs = module.require('fs');`,
          `const os = require.call(null, 'os');`,
          `const cp = (0, require)('child_process');`,
          `const named = require(process.env.NAME);`,
          `const ok = require('./ok.cjs');`,
          `const checks = { require: typeof require };`,
        ].join('\n'),
      }),
    ).toEqual([
      violation(
        'packages/desktop/git/src/legacy.cjs:1',
        'uses require, but the check follows require only in a call that names its module',
      ),
      violation('packages/desktop/git/src/legacy.cjs:2', 'uses module.require, but the check'),
      violation('packages/desktop/git/src/legacy.cjs:3', 'uses require.call, but the check'),
      violation('packages/desktop/git/src/legacy.cjs:4', 'uses require, but the check'),
      violation(
        'packages/desktop/git/src/legacy.cjs:5',
        'uses require(process.env.NAME), but the check',
      ),
    ]);
  });

  test('overrides and package extensions point no dependency at a folder', () => {
    expect(
      check({
        'pnpm-workspace.yaml': [
          `packages:`,
          `  - packages/*`,
          `overrides:`,
          `  zod: link:./shared/zod`,
          `  '@lo/git': "file:./packages/desktop/ui"`,
          `  vite: 8.3.7`,
          `# A link: in a comment is only text.`,
        ].join('\n'),
        'package.json': json({
          name: 'lo',
          pnpm: { overrides: { electron: 'link:./shared/electron' } },
          resolutions: { vitest: 'file:./shared/vitest' },
        }),
      }),
    ).toEqual([
      violation(
        'package.json:5',
        'points "electron" at a folder (link:./shared/electron), but overrides and package extensions apply across the workspace',
      ),
      violation('package.json:9', 'points "vitest" at a folder (file:./shared/vitest)'),
      violation(
        'pnpm-workspace.yaml:4',
        'points a dependency at a folder (zod: link:./shared/zod)',
      ),
      violation('pnpm-workspace.yaml:5', 'points a dependency at a folder'),
    ]);
  });
});

describe('CodeMirror', () => {
  const code = 'packages/desktop/ui/src/code';

  /** Every way a file can refer to CodeMirror's packages, one per line. */
  const planted = [
    `/// <reference types="@codemirror/language" />`,
    `import { EditorView } from '@codemirror/view';`,
    `import type { Extension } from '@codemirror/state';`,
    `type Tree = import('@lezer/common').Tree;`,
    `export * from '@codemirror/commands';`,
    `export { vim } from '@replit/codemirror-vim';`,
    `const { basicSetup } = await import('codemirror');`,
    `declare module '@codemirror/view' { interface EditorView { lo: true } }`,
  ].join('\n');

  test('only the code views use it, however a file refers to it', () => {
    const outside = (file: string) => [
      violation(`${file}:1`, `references @codemirror/language: that's part of CodeMirror`),
      violation(
        `${file}:2`,
        `imports @codemirror/view: that's part of CodeMirror, which only ${code}/ uses; everything else reaches the code views through @lo/ui/code`,
      ),
      violation(`${file}:3`, `imports @codemirror/state: that's part of CodeMirror`),
      violation(`${file}:4`, `imports @lezer/common: that's part of CodeMirror`),
      violation(`${file}:5`, `imports @codemirror/commands: that's part of CodeMirror`),
      violation(`${file}:6`, `imports @replit/codemirror-vim: that's part of CodeMirror`),
      violation(`${file}:7`, `imports codemirror: that's part of CodeMirror`),
      violation(`${file}:8`, `declares module @codemirror/view: that's part of CodeMirror`),
    ];
    expect(
      check({
        [`${code}/view.ts`]: planted,
        [`${code}/view.test.ts`]: planted,
        [`${code}/widgets/thread.ts`]: planted,
        'packages/desktop/ui/src/Thread.tsx': planted,
        'packages/desktop/ui/test/view.ts': planted,
        'apps/desktop/src/window/diff.ts': planted,
      }),
    ).toEqual([
      ...outside('apps/desktop/src/window/diff.ts'),
      ...outside('packages/desktop/ui/src/Thread.tsx'),
      ...outside('packages/desktop/ui/test/view.ts'),
    ]);
  });

  test("only ui's package.json lists it, aliases included, and an alias carries the rule", () => {
    expect(
      check({
        'packages/desktop/ui/package.json': json({
          name: '@lo/ui',
          dependencies: { '@codemirror/view': '6.43.15', cmv: 'npm:@codemirror/view@6.43.15' },
          devDependencies: { '@lezer/highlight': '1.2.5' },
        }),
        [`${code}/view.ts`]: `import { EditorView } from 'cmv';`,
        'packages/desktop/ui/src/Thread.tsx': `import { EditorView } from 'cmv';`,
        'apps/desktop/package.json': json({
          name: '@lo/desktop',
          dependencies: { '@codemirror/view': '6.43.15', editor: 'npm:@codemirror/state@6.7.6' },
          devDependencies: { vim: 'npm:@replit/codemirror-vim@6.4.0' },
        }),
        'apps/desktop/src/window/diff.ts': `import { EditorState } from 'editor';`,
        'package.json': json({ name: 'lo', devDependencies: { '@codemirror/view': '6.43.15' } }),
      }),
    ).toEqual([
      violation(
        'apps/desktop/package.json:4',
        `lists "@codemirror/view": "6.43.15" in dependencies: that's part of CodeMirror, which only ${code}/ uses`,
      ),
      violation(
        'apps/desktop/package.json:5',
        `lists "editor": "npm:@codemirror/state@6.7.6" in dependencies: that's part of CodeMirror`,
      ),
      violation(
        'apps/desktop/package.json:8',
        `lists "vim": "npm:@replit/codemirror-vim@6.4.0" in devDependencies: that's part of CodeMirror`,
      ),
      violation('apps/desktop/src/window/diff.ts:1', `imports editor: that's part of CodeMirror`),
      violation(
        'package.json:4',
        `lists "@codemirror/view": "6.43.15" in devDependencies: that's part of CodeMirror`,
      ),
      violation('packages/desktop/ui/src/Thread.tsx:1', `imports cmv: that's part of CodeMirror`),
    ]);
  });

  test("an installed alias resolves to pnpm's copy of the package it names", () => {
    const view = 'node_modules/.pnpm/@codemirror+view@6.43.15/node_modules/@codemirror/view';
    expect(
      checkWorkspace({
        files: {
          [`${view}/package.json`]: json({ name: '@codemirror/view', main: 'dist/index.js' }),
          [`${view}/dist/index.js`]: `export class EditorView {}`,
          [`${code}/view.ts`]: `import { EditorView } from '@codemirror/view';`,
          'apps/desktop/src/window/diff.ts': `import { EditorView } from 'cm/dist/index.js';`,
        },
        links: {
          'packages/desktop/ui/node_modules/@codemirror/view': `../../../../../${view}`,
          'apps/desktop/node_modules/cm': `../../../${view}`,
        },
      }),
    ).toEqual([
      violation(
        'apps/desktop/src/window/diff.ts:1',
        `imports cm/dist/index.js: that's part of CodeMirror`,
      ),
    ]);
  });

  test('a package another project lists may not depend on it, as a wrapper around it does', () => {
    expect(
      checkWorkspace({
        files: {
          [`${store('react-codemirror')}/package.json`]: json({
            name: 'react-codemirror',
            dependencies: { '@codemirror/view': '^6.0.0' },
          }),
          [`${store('editor-kit')}/package.json`]: json({
            name: 'editor-kit',
            peerDependencies: { cm: 'npm:@codemirror/state@^6.0.0' },
          }),
          [`${store('zod')}/package.json`]: json({ name: 'zod', dependencies: {} }),
          'apps/desktop/package.json': json({
            name: '@lo/desktop',
            dependencies: {
              'react-codemirror': '1.0.0',
              zod: '1.0.0',
              'not-installed': '1.0.0',
              '@lo/ui': 'workspace:*',
            },
            devDependencies: { 'editor-kit': '1.0.0' },
          }),
          'packages/desktop/ui/package.json': json({
            name: '@lo/ui',
            dependencies: { 'react-codemirror': '1.0.0', '@codemirror/view': '6.43.15' },
          }),
        },
        links: {
          'apps/desktop/node_modules/react-codemirror': `../../../${store('react-codemirror')}`,
          'apps/desktop/node_modules/editor-kit': `../../../${store('editor-kit')}`,
          'apps/desktop/node_modules/zod': `../../../${store('zod')}`,
          'apps/desktop/node_modules/@lo/ui': '../../../../packages/desktop/ui',
          'packages/desktop/ui/node_modules/react-codemirror': `../../../../${store('react-codemirror')}`,
        },
      }),
    ).toEqual([
      violation(
        'apps/desktop/package.json:4',
        `lists "react-codemirror": "1.0.0" in dependencies: it depends on @codemirror/view, and that's part of CodeMirror, which only ${code}/ uses`,
      ),
      violation(
        'apps/desktop/package.json:10',
        `lists "editor-kit": "1.0.0" in devDependencies: it depends on @codemirror/state`,
      ),
    ]);
  });

  test("Nx's edges to it come only from ui", () => {
    const edges = [
      { source: 'ui', target: 'npm:@codemirror/view' },
      { source: 'ui', target: 'npm:@replit/codemirror-vim' },
      { source: 'desktop', target: 'npm:@codemirror/view' },
      { source: 'git', target: 'npm:@lezer/highlight@1.2.5' },
    ];
    expect(checkWorkspace({ edges })).toEqual([
      violation(
        'apps/desktop',
        `depends on npm:@codemirror/view in Nx's project graph: that's part of CodeMirror`,
      ),
      violation(
        'packages/desktop/git',
        `depends on npm:@lezer/highlight@1.2.5 in Nx's project graph: that's part of CodeMirror`,
      ),
    ]);
  });

  test('everything outside the folder reaches the code views through its index.ts', () => {
    expect(
      checkWorkspace({
        files: {
          'packages/desktop/ui/package.json': json({
            name: '@lo/ui',
            exports: {
              '.': './src/index.ts',
              './code': './src/code/index.ts',
              './code/view.css': './src/code/view.css',
              './code/*': './src/code/*',
              './src/*': './src/*',
            },
          }),
          [`${code}/index.ts`]: `export { createDiffView } from './view.ts';`,
          [`${code}/view.ts`]: `import { rows } from './rows.ts';\nexport const createDiffView = 1;`,
          [`${code}/rows.ts`]: `export const rows = 1;`,
          [`${code}/view.css`]: `.cm-editor {}`,
          'packages/desktop/ui/src/index.ts': [
            `export * from './code/index.ts';`,
            `export * from './code';`,
            `import { rows } from './code/rows.ts';`,
            `import { createDiffView } from './view.ts';`,
          ].join('\n'),
          'packages/desktop/ui/test/view.ts': `import { rows } from '../src/code/rows.ts';`,
          'apps/desktop/src/window/diff.ts': [
            `import { createDiffView } from '@lo/ui/code';`,
            `import '@lo/ui/code/view.css';`,
            `import { rows } from '@lo/ui/src/code/rows.ts';`,
          ].join('\n'),
        },
        links: { 'packages/desktop/ui/src/view.ts': './code/view.ts' },
      }),
    ).toEqual([
      violation(
        'apps/desktop/src/window/diff.ts:3',
        `imports @lo/ui/src/code/rows.ts: packages/desktop/ui/package.json maps it to ./src/code/rows.ts; that's rows.ts in ${code}/, and everything outside that folder reaches the code views through its index.ts, @lo/ui/code`,
      ),
      violation(
        'packages/desktop/ui/package.json:7',
        `maps "./code/*" to "./src/code/*" in exports: that's x in ${code}/`,
      ),
      violation(
        'packages/desktop/ui/src/index.ts:3',
        `imports ./code/rows.ts: that's rows.ts in ${code}/`,
      ),
      violation(
        'packages/desktop/ui/src/index.ts:4',
        `imports ./view.ts: that's view.ts in ${code}/`,
      ),
      violation(
        'packages/desktop/ui/test/view.ts:1',
        `imports ../src/code/rows.ts: that's rows.ts in ${code}/`,
      ),
    ]);
  });
});

test('MIT projects import only MIT projects, and their tests may import testing', () => {
  expect(
    check({
      'packages/core/markdown/src/index.ts': `import type { Pr } from '@lo/github';`,
      'packages/core/artifact/src/index.ts': `import { tree } from '@lo/markdown';`,
      'packages/core/artifact/src/parse.test.ts': `import { examples } from '@lo/testing';`,
      'skill/checker/src/index.ts': `import { clone } from '@lo/git';\nimport { parse } from '@lo/artifact';`,
    }),
  ).toEqual([
    violation(
      'packages/core/markdown/src/index.ts:1',
      "imports @lo/github: github isn't MIT-licensed",
    ),
    violation('skill/checker/src/index.ts:1', "imports @lo/git: git isn't MIT-licensed"),
  ]);
});

test('nothing imports an app', () => {
  expect(
    check({
      'packages/desktop/ui/src/index.ts': `import { contract } from '@lo/desktop';`,
      'testing/src/index.ts': `import { start } from '../../apps/desktop/src/main/index.ts';`,
      'apps/desktop/src/main/index.ts': `import { contract } from '../features/tab/contract.ts';`,
    }),
  ).toEqual([
    violation(
      'packages/desktop/ui/src/index.ts:1',
      "imports @lo/desktop: that's the app desktop, and nothing imports an app",
    ),
    violation(
      'testing/src/index.ts:1',
      "imports ../../apps/desktop/src/main/index.ts: that leaves testing's folder for desktop",
    ),
  ]);
});

test('only tests import testing', () => {
  expect(
    check({
      'packages/desktop/git/src/index.ts': `import { makeRepo } from '@lo/testing';`,
      'packages/desktop/git/src/clone.test.ts': `import { makeRepo } from '@lo/testing';`,
      'packages/desktop/git/test/fetch.ts': `import { makeRepo } from '@lo/testing';`,
      'apps/desktop/e2e/open.ts': `import { serve } from '@lo/testing/server';`,
      'apps/desktop/src/main/github.ts': `import { serve } from '@lo/testing/server';`,
    }),
  ).toEqual([
    violation(
      'apps/desktop/src/main/github.ts:1',
      "imports @lo/testing/server: that's testing, which only tests use",
    ),
    violation(
      'packages/desktop/git/src/index.ts:1',
      "imports @lo/testing: that's testing, which only tests use",
    ),
  ]);
});

test('a nested project owns its own files', () => {
  expect(
    check({
      'skill/checker/src/index.ts': `import { clone } from '@lo/git';`,
      'skill/install.ts': `import { parse } from '@lo/checker';`,
    }),
  ).toEqual([violation('skill/checker/src/index.ts:1', "imports @lo/git: git isn't MIT-licensed")]);
});

test('dependencies, build output, test data and hidden folders are skipped', () => {
  const nodeImport = `import { readFile } from 'node:fs';`;
  expect(
    check({
      'packages/core/github/node_modules/dep/index.js': nodeImport,
      'packages/core/github/dist/index.js': nodeImport,
      'packages/core/github/.tsbuild/index.d.ts': nodeImport,
      'packages/core/github/src/fixtures/hostile.ts': `import { app } from 'electron'; ((`,
    }),
  ).toEqual([]);
});

test("what git ignores is skipped, such as a test run's results", () => {
  const files = {
    'packages/desktop/ui/test-results/run/bundle.js': `const load = require(name);`,
    'packages/core/github/src/scratch.ts': `import { readFile } from 'node:fs';`,
  };
  expect(checkWorkspace({ files })).toEqual([
    violation('packages/core/github/src/scratch.ts:1', 'imports node:fs'),
    violation('packages/desktop/ui/test-results/run/bundle.js:1', 'require'),
  ]);
  expect(checkWorkspace({ files, gitignore: 'test-results/\nscratch.ts\n' })).toEqual([]);
});

test("a file that doesn't parse is reported, since its imports can't be checked", () => {
  expect(
    check({ 'packages/core/github/src/index.ts': `import fs from 'node:fs';\nconst = ;` }),
  ).toEqual([violation('packages/core/github/src/index.ts:2', "doesn't parse")]);
});

test.each([
  ['src/pr.test.ts', true],
  ['src/view.test.tsx', true],
  ['test/polling.ts', true],
  ['src/test/helpers.ts', true],
  ['e2e/smoke.spec.ts', true],
  ['src/pr.ts', false],
  ['src/testing.ts', false],
  ['src/latest/index.ts', false],
])('isTest(%s) is %s', (path, expected) => {
  expect(isTest(path)).toBe(expected);
});
