// Servidor MCP local: configuração e texto da interface. Regra pura; o main só abre a porta.
// (criada pela fase Docs).
import { extraOption, type ExtraPrefs } from '../extraOptions';

export const MCP_PORT_RANGE = { min: 1024, max: 65535 } as const;
export const MCP_HOST = '127.0.0.1';
export const MCP_PATH = '/mcp';
export const MCP_LABELS = { heading: 'MCP server', enable: 'Enable MCP server', port: 'Port:', copy: 'Copy Command' } as const;
export const MCP_PORT_ALERT = 'Please enter a port number between 1024 and 65535.';

/** O campo da porta: inteiro na faixa → ok; vazio, texto, decimal ou fora → o aviso. Espaços nas pontas são ignorados. */
export function checkMcpPort(text: string): { ok: true; port: number } | { ok: false; alert: string } {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return { ok: false, alert: MCP_PORT_ALERT };
  const n = Number(t);
  return n >= MCP_PORT_RANGE.min && n <= MCP_PORT_RANGE.max ? { ok: true, port: n } : { ok: false, alert: MCP_PORT_ALERT };
}

/** A porta a abrir: null com a caixa do Flush desmarcada ou com "Enable MCP server" desmarcada. */
export function mcpListenConfig(p: ExtraPrefs): { readonly port: number } | null {
  const o = extraOption(p, 'mcp');
  return o !== null && o.enabled ? { port: o.port } : null;
}

export type McpServerStatus =
  | { readonly state: 'off' }
  | { readonly state: 'starting'; readonly port: number }
  | { readonly state: 'listening'; readonly port: number }
  | { readonly state: 'error'; readonly port: number; readonly inUse: boolean; readonly message: string };

export const mcpEndpointUrl = (port: number): string => `http://${MCP_HOST}:${port}${MCP_PATH}`;

/** O comando do botão Copy Command (Claude Code). */
export const mcpConnectCommand = (port: number): string => `claude mcp add --transport http flush ${mcpEndpointUrl(port)}`;

/** A linha de estado da página Flush. */
export function mcpStatusText(s: McpServerStatus): string {
  switch (s.state) {
    case 'off':
      return 'Not running';
    case 'starting':
      return `Starting on port ${s.port}...`;
    case 'listening':
      return `Listening on ${mcpEndpointUrl(s.port)}`;
    case 'error':
      return s.inUse ? `Port ${s.port} is in use` : `Could not open port ${s.port}: ${s.message}`;
  }
}
