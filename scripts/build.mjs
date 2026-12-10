import { build } from 'vite';
import { fileURLToPath } from 'node:url';
import { buildMain } from './electron-main.mjs';

await build({ configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)) });
await buildMain();
console.log('Build concluído em out/.');
