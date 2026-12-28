import { fileURLToPath } from 'node:url';

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, posix } from 'node:path';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import type { BuildEnvironmentOptions, Plugin } from 'vite';
import { z } from 'zod';

import { buildCommit } from './scripts/commit.ts';
import { bundledPackages } from './scripts/notices/packages.ts';

/**
 * The overview checker Lo builds in, as `@withlo/overview@<version>`: the skill Lo installs runs the
 * checker by that exact version, and Settings shows the command that installs the same skill from a
 * terminal. The package doesn't export its manifest, and exporting it would change the package,
 * which takes a release, so the manifest is found above the module the package does export.
 * vitest.config.ts defines it for the tests too.
 */
export const OVERVIEW_CHECKER = ((): string => {
  const name = '@withlo/overview';
  let folder = dirname(createRequire(import.meta.url).resolve(`${name}/install`));
  while (!existsSync(join(folder, 'package.json'))) {
    if (dirname(folder) === folder) throw new Error(`${name}'s package.json is missing.`);
    folder = dirname(folder);
  }
  const path = join(folder, 'package.json');
  const manifest = z
    .object({ name: z.string().optional(), version: z.string().optional() })
    .parse(JSON.parse(readFileSync(path, 'utf8')));
  // A manifest nested in the package, such as one that marks a folder's module type, isn't the
  // package's own: its version would be the wrong one to pin, so the build stops.
  if (manifest.name !== name) {
    throw new Error(`${path} isn't ${name}'s manifest: it names ${manifest.name ?? 'no package'}.`);
  }
  if (manifest.version === undefined) throw new Error(`${path} has no version.`);
  return `${name}@${manifest.version}`;
})();

/**
 * The licenses shipped beside the window's files: the fonts', as the SIL Open Font License asks,
 * and the icons'. Each is its package's own file, so the licenses file names the package whatever
 * of it the window draws.
 */
function shippedLicenses(): Plugin {
  const ui = createRequire(createRequire(import.meta.url).resolve('@lo/ui/styles.css'));
  const licenses = {
    'licenses/host-grotesk.txt': '@fontsource-variable/host-grotesk/LICENSE',
    'licenses/fragment-mono.txt': '@fontsource/fragment-mono/LICENSE',
    'licenses/lucide.txt': 'lucide/LICENSE',
  };
  return {
    name: 'lo:shipped-licenses',
    apply: 'build',
    generateBundle() {
      for (const [fileName, license] of Object.entries(licenses)) {
        const path = ui.resolve(license);
        this.emitFile({
          type: 'asset',
          fileName,
          originalFileName: path,
          source: readFileSync(path),
        });
      }
    },
  };
}

/**
 * The syntax package's grammars and queries, and tree-sitter's own WebAssembly, beside the
 * background process's script, which loads them from its own folder: `syntax/dist/grammars`,
 * `syntax/queries` and `web-tree-sitter.wasm`, as the package and tree-sitter lay them out.
 */
function syntaxFiles(): Plugin {
  const syntax = dirname(dirname(createRequire(import.meta.url).resolve('@lo/syntax')));
  const treeSitter = join(
    dirname(createRequire(join(syntax, 'package.json')).resolve('web-tree-sitter')),
    'web-tree-sitter.wasm',
  );
  const files = (folder: string): string[] =>
    readdirSync(join(syntax, folder), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) =>
        posix.join(folder, posix.relative(join(syntax, folder), entry.parentPath), entry.name),
      );
  return {
    name: 'lo:syntax-files',
    apply: 'build',
    generateBundle(_options, bundle) {
      const folders = new Set(
        Object.values(bundle).flatMap((output) =>
          output.type === 'chunk' && output.code.includes('web-tree-sitter.wasm')
            ? [posix.dirname(output.fileName)]
            : [],
        ),
      );
      for (const folder of folders) {
        const at = (name: string) => posix.join(folder, name);
        this.emitFile({
          type: 'asset',
          fileName: at('web-tree-sitter.wasm'),
          source: readFileSync(treeSitter),
        });
        for (const file of [...files('dist/grammars'), ...files('queries')]) {
          if (!/\.(?:wasm|scm)$/.test(file)) continue;
          this.emitFile({
            type: 'asset',
            fileName: at(posix.join('syntax', file)),
            source: readFileSync(join(syntax, file)),
          });
        }
      }
    },
  };
}

/** The commit Lo is built from, which the About panel shows. vitest.config.ts defines it as well. */
const COMMIT = buildCommit(process.env, dirname(fileURLToPath(import.meta.url)));

/**
 * Minifies a bundle, since a smaller one starts sooner, and keeps every name: the errors Lo prints
 * are read by its functions' names, and shortening names takes those of private methods too.
 */
const minified = {
  minify: true,
  rolldownOptions: { output: { minify: { compress: true, mangle: false, codegen: true } } },
} satisfies BuildEnvironmentOptions;

/** Where each bundle lists its packages, for scripts/notices.ts to make the licenses file from. */
const BUNDLED = 'bundled.json';

export default defineConfig({
  main: {
    plugins: [syntaxFiles(), bundledPackages(BUNDLED)],
    define: { LO_COMMIT: JSON.stringify(COMMIT) },
    build: {
      ...minified,
      outDir: 'dist/main',
      // Everything main imports is bundled, so the app never loads anything from node_modules.
      externalizeDeps: false,
    },
  },
  preload: {
    plugins: [bundledPackages(BUNDLED)],
    build: {
      outDir: 'dist/preload',
      // A sandboxed page's preload is one script with nothing to import, in CommonJS: it can't
      // load modules, as an ES module or otherwise.
      externalizeDeps: false,
      isolatedEntries: true,
      rolldownOptions: {
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: 'src/window',
    plugins: [react(), tailwindcss(), shippedLicenses(), bundledPackages(BUNDLED)],
    define: { LO_OVERVIEW_CHECKER: JSON.stringify(OVERVIEW_CHECKER) },
    build: {
      ...minified,
      outDir: 'dist/window',
      rolldownOptions: {
        ...minified.rolldownOptions,
        input: fileURLToPath(new URL('src/window/index.html', import.meta.url)),
      },
      // Fonts and images stay files, served from Lo's scheme. Inlined as data: addresses, the
      // content security policy would block them.
      assetsInlineLimit: 0,
    },
  },
});
