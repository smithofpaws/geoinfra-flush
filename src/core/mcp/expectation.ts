// O que um cliente de teste deve encontrar no servidor MCP, tirado das mesmas tabelas de que o servidor responde. Puro.
import { MCP_TOOLS } from './editTools';
import { MCP_SERVER_NAME } from './protocol';

export interface McpExpectation {
  readonly name: string;
  readonly version: string;
  readonly tools: readonly string[];
}

export function mcpExpectation(version: string): McpExpectation {
  return { name: MCP_SERVER_NAME, version, tools: MCP_TOOLS.map((t) => t.name) };
}
