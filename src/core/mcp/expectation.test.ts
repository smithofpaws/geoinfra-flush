import { describe, expect, it } from 'vitest';
import { MCP_TOOLS } from './editTools';
import { mcpExpectation } from './expectation';
import { handleMcpPost, MCP_SERVER_NAME, type McpPostDeps } from './protocol';

describe('o que o cliente de teste do MCP espera', () => {
  it('o que o cliente de teste espera é o que o servidor responde a initialize e tools/list', async () => {
    const deps: McpPostDeps = { info: { name: MCP_SERVER_NAME, version: '9.9.9' }, instructions: '', tools: MCP_TOOLS, callTool: async () => ({ content: [] }) };
    const ask = async (method: string) => JSON.parse((await handleMcpPost(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: {} }), null, deps)).body!).result;
    const expected = mcpExpectation('9.9.9');
    const { serverInfo } = await ask('initialize');
    const { tools } = await ask('tools/list');
    expect(expected.name).toBe(serverInfo.name);
    expect(expected.version).toBe(serverInfo.version);
    expect(expected.tools).toEqual(tools.map((t: { name: string }) => t.name));
  });
});
