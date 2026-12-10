// O servidor MCP local: `node:http` só em 127.0.0.1, uma porta, só POST /mcp. Aqui só se faz E/S de rede: quem decide se o pedido
// vale (src/core/mcp/http.ts), o protocolo (protocol.ts) e a leitura do documento (read.ts, no renderer) são do core.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { MCP_MAX_BODY_BYTES, gateMcpRequest } from '../core/mcp/http';
import { MCP_SERVER_NAME, handleMcpPost, type McpToolResult } from '../core/mcp/protocol';
import { MCP_HOST, type McpServerStatus } from '../core/mcp/settings';
import { MCP_INSTRUCTIONS } from '../core/mcp/tools';
import { MCP_TOOLS } from '../core/mcp/editTools';

export interface McpServerHost {
  /** app.getVersion() (a versão do package.json). */
  readonly version: string;
  /** Leva tools/call ao renderer; o main põe o prazo de 30 s e o "not ready". */
  callTool(name: string, args: Readonly<Record<string, unknown>>): Promise<McpToolResult>;
  onStatus(status: McpServerStatus): void;
}

export interface McpServerControl {
  /** null = fechar. Mesma porta já ouvindo = nada. Outra = fecha (closeAllConnections) e abre a nova. Nunca rejeita: erro de listen vira status 'error'. */
  configure(config: { readonly port: number } | null): Promise<McpServerStatus>;
  status(): McpServerStatus;
  /** No before-quit. */
  close(): void;
}

const header = (req: IncomingMessage, name: string): string | null => {
  const v = req.headers[name];
  return typeof v === 'string' ? v : null;
};

function refuse(res: ServerResponse, status: number, message: string, allow?: string): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...(allow ? { Allow: allow } : {}) });
  res.end(message);
}

/** Lê o corpo até MCP_MAX_BODY_BYTES (o pedido sem Content-Length também é cortado); null = passou do limite. */
function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MCP_MAX_BODY_BYTES) {
        chunks.length = 0;
        resolve(null);
        req.removeAllListeners('data');
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(null));
  });
}

export function createMcpServer(host: McpServerHost): McpServerControl {
  let server: Server | null = null;
  let current: McpServerStatus = { state: 'off' };
  let queue: Promise<unknown> = Promise.resolve();

  const setStatus = (s: McpServerStatus): McpServerStatus => {
    current = s;
    host.onStatus(s);
    return s;
  };

  const handle = async (port: number, req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const contentLength = header(req, 'content-length');
    const gate = gateMcpRequest(
      {
        method: req.method ?? '',
        url: req.url ?? '/',
        host: header(req, 'host'),
        origin: header(req, 'origin'),
        remoteAddress: req.socket.remoteAddress ?? null,
        contentType: header(req, 'content-type'),
        contentLength: contentLength === null || !/^\d+$/.test(contentLength) ? null : Number(contentLength),
      },
      port,
    );
    if (!gate.ok) {
      req.resume();
      return refuse(res, gate.status, gate.message, gate.allow);
    }
    const body = await readBody(req);
    if (body === null) return refuse(res, 413, 'Request body too large');
    const reply = await handleMcpPost(body, header(req, 'mcp-protocol-version'), {
      info: { name: MCP_SERVER_NAME, version: host.version },
      instructions: MCP_INSTRUCTIONS,
      tools: MCP_TOOLS,
      callTool: (name, args) => host.callTool(name, args),
    });
    if (reply.body === null) {
      res.writeHead(reply.status, { 'Cache-Control': 'no-store' });
      return void res.end();
    }
    res.writeHead(reply.status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(reply.body);
  };

  const closeServer = (): Promise<void> => {
    const old = server;
    server = null;
    if (!old) return Promise.resolve();
    return new Promise((done) => {
      old.close(() => done());
      old.closeAllConnections();
    });
  };

  const open = (port: number): Promise<McpServerStatus> =>
    new Promise((done) => {
      const created = createServer((req, res) => {
        handle(port, req, res).catch(() => {
          if (!res.headersSent) refuse(res, 500, 'Internal error');
          else res.end();
        });
      });
      created.on('error', (err: NodeJS.ErrnoException) => {
        server = null;
        done(setStatus({ state: 'error', port, inUse: err.code === 'EADDRINUSE', message: err.message }));
      });
      created.listen(port, MCP_HOST, () => {
        created.unref();
        server = created;
        done(setStatus({ state: 'listening', port }));
      });
    });

  const apply = async (config: { readonly port: number } | null): Promise<McpServerStatus> => {
    if (config === null) {
      await closeServer();
      return setStatus({ state: 'off' });
    }
    if (server && current.state === 'listening' && current.port === config.port) return current;
    await closeServer();
    setStatus({ state: 'starting', port: config.port });
    return open(config.port);
  };

  return {
    // Um configure por vez: a troca de porta fecha a antiga antes de abrir a nova.
    configure: (config) => {
      const next = queue.then(() => apply(config));
      queue = next.catch(() => undefined);
      return next;
    },
    status: () => current,
    close: () => void closeServer(),
  };
}
