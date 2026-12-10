// O servidor local de só leitura do roteiro e2e do Export HTML Canvas: serve uma pasta em http://127.0.0.1:<porta livre>/ para provar que a página abre de http como de file://.
// Só 127.0.0.1, só GET e HEAD, nada fora da pasta. Como o previewServer.ts, mas para qualquer arquivo da pasta do roteiro (nunca é ligado fora do e2e).
import { createServer, type Server } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';

const TYPES: Readonly<Record<string, string>> = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.json': 'application/json', '.js': 'text/javascript', '.png': 'image/png' };

const servers = new Map<string, Promise<{ port: number; server: Server }>>();

/** Liga o servidor da pasta `root` na primeira chamada (as outras devolvem o mesmo). */
export function htmlServer(root: string): Promise<{ port: number }> {
  const base = resolve(root);
  let started = servers.get(base);
  if (!started) {
    started = new Promise((done, fail) => {
      const server = createServer((req, res) => {
        void answer(req.method ?? '', req.url ?? '/', base).then(
          (r) => {
            res.writeHead(r.status, { 'Content-Type': r.type, 'Cache-Control': 'no-store', 'Content-Length': r.body.length });
            res.end(req.method === 'HEAD' ? undefined : r.body);
          },
          () => {
            res.writeHead(500);
            res.end();
          },
        );
      });
      server.on('error', (err) => {
        servers.delete(base);
        fail(err);
      });
      server.listen(0, '127.0.0.1', () => {
        server.unref();
        const address = server.address();
        done({ port: typeof address === 'object' && address ? address.port : 0, server });
      });
    });
    servers.set(base, started);
  }
  return started.then(({ port }) => ({ port }));
}

async function answer(method: string, url: string, root: string): Promise<{ status: number; type: string; body: Buffer }> {
  const missing = { status: 404, type: 'text/plain; charset=utf-8', body: Buffer.from('not found') };
  if (method !== 'GET' && method !== 'HEAD') return { ...missing, status: 405, body: Buffer.from('method not allowed') };
  const file = resolve(join(root, ...decodeURIComponent(new URL(url, 'http://127.0.0.1').pathname).split('/').filter((p) => p !== '')));
  if (!file.startsWith(root + sep)) return missing;
  try {
    if (!(await stat(file)).isFile()) return missing;
    return { status: 200, type: TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', body: await readFile(file) };
  } catch {
    return missing;
  }
}
