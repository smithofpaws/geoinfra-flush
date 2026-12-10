import { describe, expect, it } from 'vitest';
import { MCP_NESTING_LIMIT, MCP_PROTOCOL_VERSIONS, MCP_SERVER_NAME, MCP_QUOTE_LIMIT, handleMcpPost, negotiateProtocolVersion, nestedDeeperThan, quoteText, type McpPostDeps, type McpToolDefinition } from './protocol';
import { APP_NAME } from '../packaging';

const tool = (name: string): McpToolDefinition => ({ name, title: name, description: `The ${name} tool.`, inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true } });
const deps = (over: Partial<McpPostDeps> = {}): McpPostDeps => ({
  info: { name: 'Flush', version: '9.9.9' },
  instructions: 'Use frames from 1.',
  tools: [tool('a'), tool('b'), tool('c'), tool('d'), tool('e'), tool('f'), tool('g'), tool('h')],
  callTool: async (name, args) => ({ content: [{ type: 'text', text: `${name}:${JSON.stringify(args)}` }] }),
  ...over,
});
const post = async (m: unknown, header: string | null = null, d = deps()) => {
  const r = await handleMcpPost(typeof m === 'string' ? m : JSON.stringify(m), header, d);
  return { status: r.status, json: r.body === null ? null : JSON.parse(r.body) };
};
const rpc = (method: string, params?: unknown, id: number | string = 1) => ({ jsonrpc: '2.0', id, method, params });

describe('MCP protocolo', () => {
  it('serverInfo.name é Flush', async () => {
    expect(MCP_SERVER_NAME).toBe(APP_NAME);
    expect(MCP_SERVER_NAME).toBe('Flush');
    const r = await post(rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'x', version: '1' } }));
    expect(r.json.result.serverInfo.name).toBe('Flush');
  });

  it('initialize responde Flush, a versão dada e o protocolo 2025-11-25', async () => {
    const r = await post(rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'x', version: '1' } }));
    expect(r.status).toBe(200);
    expect(r.json.id).toBe(1);
    expect(r.json.result.protocolVersion).toBe('2025-11-25');
    expect(r.json.result.serverInfo).toEqual({ name: 'Flush', version: '9.9.9' });
    expect(r.json.result.capabilities).toEqual({ tools: { listChanged: false } });
    expect(r.json.result.instructions).toBe('Use frames from 1.');
    expect((await post(rpc('initialize', { protocolVersion: '2025-03-26' }))).json.result.protocolVersion).toBe('2025-03-26');
  });

  it('versão desconhecida recebe a atual', async () => {
    expect(negotiateProtocolVersion('1999-01-01')).toBe(MCP_PROTOCOL_VERSIONS[0]);
    expect(negotiateProtocolVersion(7)).toBe('2025-11-25');
    expect((await post(rpc('initialize', { protocolVersion: '1999-01-01' }), '1999-01-01')).json.result.protocolVersion).toBe('2025-11-25');
  });

  it('tools/list devolve as 8 com descrição e inputSchema object', async () => {
    const r = await post(rpc('tools/list'));
    expect(r.json.result.tools).toHaveLength(8);
    for (const t of r.json.result.tools) {
      expect(t.description.length).toBeGreaterThan(0);
      expect(t.inputSchema.type).toBe('object');
    }
    expect((await post(rpc('ping', undefined, 'x'))).json).toEqual({ jsonrpc: '2.0', id: 'x', result: {} });
  });

  it('notificação responde 202 sem corpo', async () => {
    expect(await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).toEqual({ status: 202, json: null });
    expect(await post({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } })).toEqual({ status: 202, json: null });
    expect(await post({ jsonrpc: '2.0', id: 3, result: {} })).toEqual({ status: 202, json: null });
  });

  it('MCP-Protocol-Version desconhecida (400)', async () => {
    const r = await post(rpc('tools/list'), '1999-01-01');
    expect(r.status).toBe(400);
    expect(r.json.error).toEqual({ code: -32600, message: 'Unsupported protocol version' });
    expect((await post(rpc('tools/list'), '2025-06-18')).status).toBe(200);
  });

  it('tools/call: nome e argumentos chegam à ferramenta; arguments ausente = {}', async () => {
    expect((await post(rpc('tools/call', { name: 'a', arguments: { frame: 2 } }))).json.result.content[0].text).toBe('a:{"frame":2}');
    expect((await post(rpc('tools/call', { name: 'b' }))).json.result.content[0].text).toBe('b:{}');
    const bad = await post(rpc('tools/call', { name: 'b', arguments: [1] }));
    expect(bad.json.result).toEqual({ content: [{ type: 'text', text: 'Invalid arguments: arguments must be an object' }], isError: true });
  });

  it('erro de ferramenta volta isError e o pedido seguinte responde', async () => {
    const d = deps({ callTool: async () => ({ content: [{ type: 'text', text: 'No document is open.' }], isError: true }) });
    const r = await post(rpc('tools/call', { name: 'a' }), null, d);
    expect(r.status).toBe(200);
    expect(r.json.result.isError).toBe(true);
    expect((await post(rpc('ping'), null, d)).json.result).toEqual({});
  });

  it('ferramenta desconhecida é -32602', async () => {
    const r = await post(rpc('tools/call', { name: 'nope' }));
    expect(r.status).toBe(200);
    expect(r.json.error).toEqual({ code: -32602, message: 'Unknown tool: nope' });
    expect((await post(rpc('tools/call', {}))).json.error.code).toBe(-32602);
  });

  it('callTool que lança vira -32603 e o servidor segue', async () => {
    const d = deps({
      callTool: async () => {
        throw new Error('boom');
      },
    });
    expect((await post(rpc('tools/call', { name: 'a' }), null, d)).json.error).toEqual({ code: -32603, message: 'Internal error: boom' });
    expect((await post(rpc('ping'), null, d)).json.result).toEqual({});
  });

  it('JSON inválido -32700 e lote -32600', async () => {
    const bad = await post('{nope');
    expect(bad.status).toBe(400);
    expect(bad.json).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    expect((await post([rpc('ping')])).json.error.code).toBe(-32600);
    expect((await post({ id: 1, method: 'ping' })).json.error.code).toBe(-32600);
    expect((await post(rpc('resources/list'))).json.error).toEqual({ code: -32601, message: 'Method not found: resources/list' });
  });
});

describe('protocolo contra pedidos hostis', () => {
  it('Unknown tool e Method not found citam no máximo 100 caracteres', async () => {
    const long = 'W'.repeat(1_000_000);
    const tool = await post(rpc('tools/call', { name: long }));
    expect(tool.json.error.code).toBe(-32602);
    expect(tool.json.error.message).toBe(`Unknown tool: ${'W'.repeat(100)}…`);
    const method = await post(rpc(long));
    expect(method.json.error).toEqual({ code: -32601, message: `Method not found: ${'W'.repeat(100)}…` });
    // 100 caracteres cabem inteiros; 101 são cortados.
    expect((await post(rpc('tools/call', { name: 'W'.repeat(100) }))).json.error.message).toBe(`Unknown tool: ${'W'.repeat(100)}`);
    expect((await post(rpc('tools/call', { name: 'W'.repeat(101) }))).json.error.message).toBe(`Unknown tool: ${'W'.repeat(100)}…`);
    expect(quoteText('abc')).toBe('abc');
    expect(quoteText('W'.repeat(100))).toBe('W'.repeat(100));
    expect(quoteText('W'.repeat(101))).toBe(`${'W'.repeat(100)}…`);
    expect(MCP_QUOTE_LIMIT).toBe(100);
    // O corte não parte um par substituto no meio (o texto continuaria bem formado).
    const cut = quoteText(`a${'😀'.repeat(60)}`);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut.slice(0, -1)).toBe(`a${'😀'.repeat(49)}`);
    expect(JSON.stringify(cut)).not.toMatch(/\\ud8/i);
    // O nome que não é texto não é percorrido (um array fundo estouraria a pilha no String()).
    const deep = `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":${'['.repeat(100_000)}${']'.repeat(100_000)}}}`;
    expect((await post(deep)).json.error).toEqual({ code: -32602, message: 'Unknown tool: array' });
    expect((await post(rpc('tools/call', { name: { a: 1 } }))).json.error.message).toBe('Unknown tool: object');
    expect((await post(rpc('tools/call', { name: null }))).json.error.message).toBe('Unknown tool: null');
    expect((await post(rpc('tools/call', { name: 7 }))).json.error.message).toBe('Unknown tool: 7');
    expect((await post(rpc('tools/call', {}))).json.error.message).toBe('Unknown tool: undefined');
  });

  it('arguments com 17 níveis (e com 100.000) voltam isError sem chamar a ferramenta; 16 níveis chegam a ela', async () => {
    let calls = 0;
    const d = deps({
      callTool: async (name) => {
        calls++;
        return { content: [{ type: 'text', text: `${name} chegou` }] };
      },
    });
    // O objeto `arguments` é o nível 1; `fill` leva uma cadeia de listas com o resto dos níveis.
    const nest = (levels: number): unknown => {
      let inner: unknown = 1;
      for (let i = 1; i < levels; i++) inner = [inner];
      return levels === 1 ? {} : { fill: inner };
    };
    const refused = { content: [{ type: 'text', text: 'Invalid arguments: arguments must not be nested more than 16 levels deep.' }], isError: true };
    // 16 níveis: arguments (1) + 15 de listas.
    const ok16 = await post(rpc('tools/call', { name: 'a', arguments: nest(16) }), null, d);
    expect(ok16.json.result.content[0].text).toBe('a chegou');
    expect(calls).toBe(1);
    const no17 = await post(rpc('tools/call', { name: 'a', arguments: nest(17) }), null, d);
    expect(no17.status).toBe(200);
    expect(no17.json.result).toEqual(refused);
    expect(calls).toBe(1);
    // 100.000 níveis, como o corpo cru que o e2e manda: o JSON.parse aceita, o servidor recusa sem recursão.
    const body = `{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"a","arguments":{"fill":${'['.repeat(100_000)}${']'.repeat(100_000)}}}}`;
    const huge = await post(body, null, d);
    expect(huge.json.result).toEqual(refused);
    expect(calls).toBe(1);
    // O objeto aninhado em objeto conta igual, e o servidor segue respondendo.
    let objects: unknown = {};
    for (let i = 0; i < 20; i++) objects = { a: objects };
    expect((await post(rpc('tools/call', { name: 'a', arguments: objects }), null, d)).json.result).toEqual(refused);
    expect((await post(rpc('ping'), null, d)).json.result).toEqual({});
  });

  it('nestedDeeperThan é iterativo (1.000.000 de níveis sem estourar a pilha)', () => {
    let deep: unknown = 1;
    for (let i = 0; i < 1_000_000; i++) deep = [deep];
    expect(nestedDeeperThan(deep, 16)).toBe(true);
    expect(nestedDeeperThan(deep, 1_000_000)).toBe(false);
    expect(nestedDeeperThan(deep, 999_999)).toBe(true);
    // O próprio valor é o nível 1; o que não é objeto nem lista não conta.
    expect(nestedDeeperThan(1, 0)).toBe(false);
    expect(nestedDeeperThan('texto', 0)).toBe(false);
    expect(nestedDeeperThan(null, 0)).toBe(false);
    expect(nestedDeeperThan({}, 1)).toBe(false);
    expect(nestedDeeperThan({}, 0)).toBe(true);
    expect(nestedDeeperThan([[1]], 2)).toBe(false);
    expect(nestedDeeperThan([[1]], 1)).toBe(true);
    // Largo não é fundo: um milhão de itens num nível só.
    expect(nestedDeeperThan({ list: Array.from({ length: 1_000_000 }, () => 1) }, 2)).toBe(false);
    expect(nestedDeeperThan({ a: { b: 1 }, c: [{ d: [1] }] }, 4)).toBe(false);
    expect(nestedDeeperThan({ a: { b: 1 }, c: [{ d: [1] }] }, 3)).toBe(true);
    expect(MCP_NESTING_LIMIT).toBe(16);
  });
});
