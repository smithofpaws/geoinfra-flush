// Modo desenvolvimento: servidor Vite com recarga automática da interface + Electron.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { buildMain } from './electron-main.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

const server = await createServer({ configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)) });
await server.listen();
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error('O servidor Vite não informou uma URL local.');

await buildMain();

const app = spawn(electronPath, ['.'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RENDERER_URL: url },
});
app.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
