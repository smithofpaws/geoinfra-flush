// O JSON-RPC do MCP: initialize, ping, tools/list, tools/call e as notificações, à mão (o SDK trazia express, hono, zod e ajv
import { APP_NAME } from '../packaging';
// para o bundle do main). Transporte Streamable HTTP sem sessão e sem stream. Puro: o main lê o corpo e chama handleMcpPost.

/** A mais nova primeiro: é a que o servidor responde a um pedido de versão desconhecida. */
export const MCP_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;
export const MCP_SERVER_NAME = APP_NAME;

/**
 * Os níveis de objeto e lista que os `arguments` de um tools/call podem ter (o próprio objeto é o nível 1; o mais fundo de hoje é `segments[i].controls[j]`, o 5).
 * O JSON.parse aceita um milhão de níveis, mas o clone do IPC do Electron (v8.serialize) e o JSON.stringify estouram a pilha a partir de ~10.000. Limite do MCP, não conferido
 * no original.
 */
export const MCP_NESTING_LIMIT = 16;
/** Quantos caracteres do nome da ferramenta ou do método desconhecido a mensagem cita (o resto vira "…"). */
export const MCP_QUOTE_LIMIT = 100;

export type JsonSchemaType = 'integer' | 'number' | 'string' | 'boolean' | 'array' | 'object' | 'null';
export interface JsonSchemaProperty {
  readonly type: JsonSchemaType | readonly JsonSchemaType[];
  readonly description?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly enum?: readonly string[];
  /** type 'string': o maior texto aceito, em caracteres; ausente = MCP_TEXT_LIMIT (o texto de um SVG passa dele). */
  readonly maxLength?: number;
  /** type 'array'. */
  readonly items?: JsonSchemaProperty;
  readonly minItems?: number;
  readonly maxItems?: number;
  /** type 'object' (aninhado: conferido pelo parser da ferramenta, não por checkToolArguments). */
  readonly properties?: Readonly<Record<string, JsonSchemaProperty>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: false;
}
export interface JsonSchemaObject {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, JsonSchemaProperty>>;
  readonly required?: readonly string[];
  readonly additionalProperties: false;
}

export interface McpServerInfo {
  readonly name: string;
  readonly version: string;
}
export interface McpToolAnnotations {
  readonly readOnlyHint: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
}
export interface McpToolDefinition {
  readonly name: string;
  readonly title: string;
  /** Em inglês. */
  readonly description: string;
  readonly inputSchema: JsonSchemaObject;
  readonly annotations: McpToolAnnotations;
}
export type McpContent = { readonly type: 'text'; readonly text: string } | { readonly type: 'image'; readonly data: string; readonly mimeType: 'image/png' };
export interface McpToolResult {
  readonly content: readonly McpContent[];
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  readonly isError?: true;
}
export interface McpPostDeps {
  readonly info: McpServerInfo;
  readonly instructions: string;
  readonly tools: readonly McpToolDefinition[];
  /** Só se garante que `name` está em `tools`; os argumentos ainda não foram conferidos. */
  callTool(name: string, args: Readonly<Record<string, unknown>>): Promise<McpToolResult>;
}
export interface McpHttpReply {
  readonly status: 200 | 202 | 400;
  readonly body: string | null;
}

/** A versão que o servidor responde: a pedida se está na lista, senão a atual. */
export function negotiateProtocolVersion(requested: unknown): string {
  return typeof requested === 'string' && (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested) ? requested : MCP_PROTOCOL_VERSIONS[0];
}

/**
 * true se `value` tem mais de `limit` níveis de objeto ou array (o próprio valor é o nível 1; o que não é objeto nem lista não conta). Iterativo (pilha própria: o valor pode
 * vir de um JSON com um milhão de níveis), para no 1º excesso.
 */
export function nestedDeeperThan(value: unknown, limit: number): boolean {
  const stack: { readonly value: object; readonly depth: number }[] = [];
  if (typeof value === 'object' && value !== null) stack.push({ value, depth: 1 });
  while (stack.length > 0) {
    const { value: node, depth } = stack.pop()!;
    if (depth > limit) return true;
    for (const child of Object.values(node)) if (typeof child === 'object' && child !== null) stack.push({ value: child, depth: depth + 1 });
  }
  return false;
}

/** O texto com no máximo MCP_QUOTE_LIMIT caracteres; o cortado termina em '…' (e o corte não parte um par substituto ao meio). */
export function quoteText(text: string): string {
  if (text.length <= MCP_QUOTE_LIMIT) return text;
  let end = MCP_QUOTE_LIMIT;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return `${text.slice(0, end)}…`;
}

/** O nome do pedido para a mensagem: o texto citado (cortado), o tipo de objeto ou lista (nada é percorrido: um array fundo estouraria a pilha no String()) ou o valor simples. */
const quotedName = (name: unknown): string => (typeof name === 'string' ? quoteText(name) : Array.isArray(name) ? 'array' : typeof name === 'object' && name !== null ? 'object' : String(name));

type Id = string | number | null;
const errorReply = (status: 200 | 400, id: Id, code: number, message: string): McpHttpReply => ({
  status,
  body: JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }),
});
const okReply = (id: Id, result: unknown): McpHttpReply => ({ status: 200, body: JSON.stringify({ jsonrpc: '2.0', id, result }) });

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Um POST /mcp já aprovado por gateMcpRequest. `protocolHeader` = MCP-Protocol-Version (null = ausente). Nunca rejeita: erro de
 * JSON-RPC por método sai com HTTP 200; só o corpo ilegível ou a versão recusada saem com 400.
 */
export async function handleMcpPost(bodyText: string, protocolHeader: string | null, deps: McpPostDeps): Promise<McpHttpReply> {
  let msg: unknown;
  try {
    msg = JSON.parse(bodyText);
  } catch {
    return errorReply(400, null, -32700, 'Parse error');
  }
  if (!isObject(msg) || msg.jsonrpc !== '2.0') return errorReply(400, null, -32600, 'Invalid Request');
  const hasId = typeof msg.id === 'string' || typeof msg.id === 'number';
  const method = msg.method;
  // Resposta do cliente (sem method, com id e result/error) ou notificação (sem id): aceitas sem corpo.
  if (typeof method !== 'string') {
    if (hasId && ('result' in msg || 'error' in msg)) return { status: 202, body: null };
    return errorReply(400, null, -32600, 'Invalid Request');
  }
  if (!hasId) return { status: 202, body: null };
  const id = msg.id as Id;
  if (method !== 'initialize' && protocolHeader !== null && !(MCP_PROTOCOL_VERSIONS as readonly string[]).includes(protocolHeader)) {
    return errorReply(400, id, -32600, 'Unsupported protocol version');
  }
  const params = isObject(msg.params) ? msg.params : {};
  switch (method) {
    case 'initialize':
      return okReply(id, {
        protocolVersion: negotiateProtocolVersion(params.protocolVersion),
        capabilities: { tools: { listChanged: false } },
        serverInfo: deps.info,
        instructions: deps.instructions,
      });
    case 'ping':
      return okReply(id, {});
    case 'tools/list':
      return okReply(id, { tools: deps.tools });
    case 'tools/call': {
      const name = params.name;
      if (typeof name !== 'string' || !deps.tools.some((t) => t.name === name)) return errorReply(200, id, -32602, `Unknown tool: ${quotedName(name)}`);
      const args = params.arguments === undefined ? {} : params.arguments;
      if (!isObject(args)) return okReply(id, { content: [{ type: 'text', text: 'Invalid arguments: arguments must be an object' }], isError: true });
      // Antes de qualquer clone (IPC) ou stringify; o resultado de ferramenta com HTTP 200, como o "arguments must be an object" de cima.
      if (nestedDeeperThan(args, MCP_NESTING_LIMIT)) {
        return okReply(id, { content: [{ type: 'text', text: `Invalid arguments: arguments must not be nested more than ${MCP_NESTING_LIMIT} levels deep.` }], isError: true });
      }
      try {
        return okReply(id, await deps.callTool(name, args));
      } catch (e) {
        return errorReply(200, id, -32603, `Internal error: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    default:
      return errorReply(200, id, -32601, `Method not found: ${quoteText(method)}`);
  }
}
