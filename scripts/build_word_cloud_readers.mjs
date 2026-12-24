/**
 * Build public/word-cloud-readers.js: the PDF and Word readers for the Word
 * cloud's Discovery (SC-1149), as a file of their own so that
 * public/builder-bundle.js does not carry them. The panel adds this file to the
 * page the first time a document is read.
 */
import { build } from 'esbuild';
import { PORTABLE_BUILD_OPTIONS } from './esbuild-common.mjs';

await build({
  entryPoints: ['lib/builder-client/word-cloud-readers-entry.ts'],
  outfile: 'public/word-cloud-readers.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  minify: true,
  legalComments: 'none',
  ...PORTABLE_BUILD_OPTIONS,
});

console.log('Built public/word-cloud-readers.js');
