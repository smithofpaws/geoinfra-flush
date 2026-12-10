// O servidor local da prévia HTML: só 127.0.0.1, porta livre, só leitura. O Ruffle não roda de `file://` (o navegador recusa o fetch do .wasm),
// então a cópia da prévia sai por http. A regra de qual pedido vale e de que tipo é cada arquivo é de src/core/publishPreview.ts.
import { createServer, type Server } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { previewContentType, previewRequest } from '../core/publishPreview';

let started: Promise<{ port: number }> | null = null;

/** Liga o servidor na primeira chamada; as outras devolvem o mesmo. `previewRoot` = <temp>/flush-preview, `ruffleRoot` = a pasta do Ruffle do programa. */
export function previewServer(previewRoot: string, ruffleRoot: string): Promise<{ port: number }> {
  started ??= new Promise((done, fail) => {
    const server: Server = createServer((req, res) => {
      void answer(req.method ?? '', req.url ?? '/', previewRoot, ruffleRoot).then(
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
      started = null;
      fail(err);
    });
    server.listen(0, '127.0.0.1', () => {
      server.unref();
      const address = server.address();
      done({ port: typeof address === 'object' && address ? address.port : 0 });
    });
  });
  return started;
}

async function answer(method: string, url: string, previewRoot: string, ruffleRoot: string): Promise<{ status: number; type: string; body: Buffer }> {
  const missing = { status: 404, type: 'text/plain; charset=utf-8', body: Buffer.from('not found') };
  if (method !== 'GET' && method !== 'HEAD') return { ...missing, status: 405, body: Buffer.from('method not allowed') };
  const request = previewRequest(new URL(url, 'http://127.0.0.1').pathname);
  if (!request) return missing;
  const root = resolve(request.root === 'ruffle' ? ruffleRoot : previewRoot);
  const file = resolve(join(root, ...request.parts));
  if (!file.startsWith(root + sep)) return missing;
  try {
    if (!(await stat(file)).isFile()) return missing;
    return { status: 200, type: previewContentType(file), body: await readFile(file) };
  } catch {
    return missing;
  }
}
