// Abre o app já compilado, salva um PNG da janela e fecha.
// Uso: npm run build && npm run screenshot -- [arquivo.png]
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import electronPath from 'electron';

const root = fileURLToPath(new URL('..', import.meta.url));
const target = resolve(root, process.argv[2] ?? 'screenshots/app.png');

const app = spawn(electronPath, ['.'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, FLUSH_SCREENSHOT: target },
});
app.on('exit', (code) => {
  if (code === 0) console.log(`Captura salva em ${target}`);
  process.exit(code ?? 1);
});
