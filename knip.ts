import type { KnipConfig } from 'knip'

const sharedIgnore = ['dist/**', 'coverage/**', 'static-build/**', 'node_modules/**']
const alphalibIgnore = 'src/alphalib/**'

const config: KnipConfig = {
  rules: {
    // Binary resolution is unreliable with Yarn PnP; avoid false positives.
    binaries: 'off',
    exports: 'warn',
    types: 'warn',
    nsExports: 'warn',
    nsTypes: 'warn',
    duplicates: 'warn',
  },
  ignoreWorkspaces: ['.'],
  ignoreBinaries: ['biome', 'knip', 'npm-run-all', 'tsc', 'vitest'],
  ignoreExportsUsedInFile: {
    type: true,
    interface: true,
  },
  workspaces: {
    'packages/img': {
      entry: [
        'src/index.ts',
        'src/react.tsx',
        'src/server.ts',
        'src/server.browser.ts',
        'src/next/index.tsx',
        'src/next/server.tsx',
        'test/**/*.{ts,tsx}',
      ],
      project: ['{src,test}/**/*.{ts,tsx}'],
      ignore: [...sharedIgnore],
      // The Viewer build generates this browser module after the clean-checkout dependency check.
      ignoreUnresolved: ['#pdfjs'],
      ignoreDependencies: [
        // Knip cannot infer the Vitest environment dependency from its file pragma.
        'happy-dom',
        // Tooling lives at the repo root in this monorepo.
        'vitest',
      ],
    },
    'packages/node': {
      entry: [
        'src/Transloadit.ts',
        'src/cli.ts',
        'src/onboarding.ts',
        'test/**/*.{ts,tsx,js,jsx}',
        'vitest.config.ts',
      ],
      project: ['{src,test}/**/*.{ts,tsx,js,jsx}'],
      ignore: [...sharedIgnore, alphalibIgnore],
      ignoreDependencies: [
        // Used in src/alphalib/** which is excluded from Knip's dependency graph.
        '@transloadit/sev-logger',
        // Tooling lives at the repo root in this monorepo.
        'vitest',
        'vitest/config',
      ],
    },
    'packages/mcp-server': {
      entry: ['src/**/*.ts', 'test/**/*.{ts,tsx,js,jsx}'],
      project: ['{src,test}/**/*.{ts,tsx,js,jsx}'],
      ignore: [...sharedIgnore],
      ignoreDependencies: [
        // Tooling lives at the repo root in this monorepo.
        'vitest',
      ],
    },
    'packages/notify-url-relay': {
      entry: ['src/**/*.ts', 'test/**/*.ts', 'vitest.config.ts'],
      project: ['{src,test}/**/*.ts'],
      ignore: [...sharedIgnore],
      ignoreDependencies: [
        // Tooling lives at the repo root in this monorepo.
        'vitest',
        'vitest/config',
      ],
    },
    'packages/transloadit': {
      entry: [
        'src/Transloadit.ts',
        'src/cli.ts',
        'src/cli/commands/**/*.ts',
        'src/cli/types.ts',
        'src/onboarding.ts',
        'src/tus.ts',
      ],
      project: ['src/**/*.{ts,tsx,js,jsx}'],
      ignore: [...sharedIgnore, alphalibIgnore],
      ignoreDependencies: [
        // Used by generated compatibility package sources that are absent in fresh CI checkouts.
        '@transloadit/sev-logger',
        '@transloadit/utils',
        'cacheable-lookup',
        'clipanion',
        'debug',
        'dotenv',
        'execa',
        'form-data',
        'got',
        'into-stream',
        'is-stream',
        'json-to-ast',
        'lodash-es',
        'node-watch',
        'p-map',
        'p-queue',
        'recursive-readdir',
        'tus-js-client',
        'typanion',
        'zod',
        '@types/debug',
        '@types/recursive-readdir',
      ],
    },
    'packages/types': {
      entry: ['src/index.ts', 'scripts/emit-types.ts', 'scripts/emit-types.test.ts'],
      project: ['{src,scripts}/**/*.ts'],
      ignore: ['dist/**', 'node_modules/**'],
    },
    'packages/utils': {
      entry: ['src/**/*.ts', 'test/**/*.ts'],
      project: ['{src,test}/**/*.ts'],
      ignore: ['dist/**', 'node_modules/**'],
      ignoreDependencies: [
        // Tooling lives at the repo root in this monorepo.
        'vitest',
      ],
    },
    'packages/zod': {
      entry: ['src/**/*.{ts,tsx,js,jsx}', 'scripts/**/*.ts', 'test/**/*.ts'],
      project: ['{src,scripts,test}/**/*.ts'],
      ignore: ['dist/**', 'node_modules/**'],
    },
  },
}

export default config
