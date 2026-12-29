/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import viteTsConfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  root: __dirname,
  build: {
    outDir: '../../dist/apps/arrows-ts',
    reportCompressedSize: true,
    commonjsOptions: {
      transformMixedEsModules: true,
    },
  },
  cacheDir: '../../node_modules/.vite/arrows-ts',

  server: {
    port: 4200,
    host: '0.0.0.0',
    fs: { allow: ['../../node_modules/semantic-ui-css/themes/default/assets'] },
    allowedHosts: [
      'helix.biodata.di.unimi.it',
      'schemalink.biodata.di.unimi.it',
      'schemalink.anacleto.di.unimi.it',
      'localhost',
    ],
  },

  preview: {
    port: 4300,
    host: 'localhost',
  },

  plugins: [
    react(),
    viteTsConfigPaths({
      root: '../../',
      // The paths are relative to this file, not to the ones that extend it
      projects: ['tsconfig.base.json'],
      // Resolve the imports of JavaScript files too
      loose: true,
    }),
  ],

  // Uncomment this if you are using workers.
  // worker: {
  //  plugins: [
  //    viteTsConfigPaths({
  //      root: '../../',
  //    }),
  //  ],
  // },

  test: {
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../coverage/apps/arrows-ts',
      provider: 'v8',
    },
    globals: true,
    cache: {
      dir: '../../node_modules/.vitest',
    },
    environment: 'jsdom',
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
  },
});
