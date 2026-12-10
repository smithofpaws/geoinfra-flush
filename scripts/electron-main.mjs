// Compila o processo principal do Electron (src/main) para out/main.
import { build } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

export const bundle = (entry, format, file, emptyOutDir) =>
  build({
    configFile: false,
    root,
    logLevel: 'warn',
    build: {
      ssr: entry,
      outDir: 'out/main',
      emptyOutDir,
      target: 'node22',
      rollupOptions: {
        external: ['electron'],
        output: { format, entryFileNames: file },
      },
    },
  });

export async function buildMain() {
  await bundle('src/main/main.ts', 'es', 'main.js', true);
  // O preload de uma janela com sandbox precisa ser CommonJS.
  await bundle('src/main/preload.ts', 'cjs', 'preload.cjs', false);
}
