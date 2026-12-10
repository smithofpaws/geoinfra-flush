// O porteiro do pedido HTTP do servidor MCP: só 127.0.0.1, Host e Origin conferidos (anti DNS rebinding e página da web
// falando com a porta), caminho, método, tipo e tamanho. Puro: o main entrega os cabeçalhos já lidos.

export const MCP_MAX_BODY_BYTES = 4 * 1024 * 1024;

export interface McpHttpRequest {
  readonly method: string;
  /** req.url (com query; só o pathname conta). */
  readonly url: string;
  readonly host: string | null;
  readonly origin: string | null;
  /** req.socket.remoteAddress. */
  readonly remoteAddress: string | null;
  readonly contentType: string | null;
  readonly contentLength: number | null;
}

export type McpGate =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: 403 | 404 | 405 | 413 | 415; readonly message: string; readonly allow?: 'POST' };

const deny = (status: 403 | 404 | 405 | 413 | 415, message: string, allow?: 'POST'): McpGate => (allow ? { ok: false, status, message, allow } : { ok: false, status, message });

/**
 * Na ordem: endereço que não é loopback → 403; Host fora de `127.0.0.1:<porta>` e `localhost:<porta>` → 403; Origin presente fora de
 * `http://127.0.0.1:<porta>` e `http://localhost:<porta>` (inclui "null") → 403; caminho ≠ /mcp → 404; método ≠ POST → 405;
 * Content-Type sem application/json → 415; Content-Length acima do limite → 413. Origin ausente é aceito (cliente que não é navegador).
 */
export function gateMcpRequest(req: McpHttpRequest, port: number): McpGate {
  if (req.remoteAddress !== '127.0.0.1' && req.remoteAddress !== '::ffff:127.0.0.1') return deny(403, 'Forbidden');
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (req.host === null || !hosts.includes(req.host.toLowerCase())) return deny(403, 'Forbidden host');
  if (req.origin !== null && !hosts.some((h) => `http://${h}` === req.origin!.toLowerCase())) return deny(403, 'Forbidden origin');
  let pathname: string;
  try {
    pathname = new URL(req.url, 'http://x').pathname;
  } catch {
    pathname = '';
  }
  if (pathname !== '/mcp') return deny(404, 'Not found');
  if (req.method !== 'POST') return deny(405, 'Method not allowed', 'POST');
  const type = (req.contentType ?? '').split(';')[0]!.trim().toLowerCase();
  if (type !== 'application/json') return deny(415, 'Content-Type must be application/json');
  if (req.contentLength !== null && req.contentLength > MCP_MAX_BODY_BYTES) return deny(413, 'Request body too large');
  return { ok: true };
}
