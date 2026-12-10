import { describe, expect, it } from 'vitest';
import { FACTORY_EXTRA_PREFS } from '../extraOptions';
import { MCP_PORT_ALERT, checkMcpPort, mcpConnectCommand, mcpEndpointUrl, mcpListenConfig, mcpStatusText } from './settings';

describe('MCP settings', () => {
  it('texto da linha de estado', () => {
    expect(mcpStatusText({ state: 'off' })).toBe('Not running');
    expect(mcpStatusText({ state: 'starting', port: 7450 })).toBe('Starting on port 7450...');
    expect(mcpStatusText({ state: 'listening', port: 7450 })).toBe('Listening on http://127.0.0.1:7450/mcp');
    expect(mcpStatusText({ state: 'error', port: 7450, inUse: true, message: 'EADDRINUSE' })).toBe('Port 7450 is in use');
    expect(mcpStatusText({ state: 'error', port: 7450, inUse: false, message: 'EACCES' })).toBe('Could not open port 7450: EACCES');
  });

  it('comando de conexão', () => {
    expect(mcpEndpointUrl(7460)).toBe('http://127.0.0.1:7460/mcp');
    expect(mcpConnectCommand(7460)).toBe('claude mcp add --transport http flush http://127.0.0.1:7460/mcp');
  });

  it('checkMcpPort', () => {
    expect(checkMcpPort('7450')).toEqual({ ok: true, port: 7450 });
    expect(checkMcpPort(' 1024 ')).toEqual({ ok: true, port: 1024 });
    expect(checkMcpPort('65535')).toEqual({ ok: true, port: 65535 });
    for (const bad of ['', 'abc', '1023', '65536', '74.5', '-7450', '7450x', '1e4']) expect(checkMcpPort(bad)).toEqual({ ok: false, alert: MCP_PORT_ALERT });
  });

  it('mcpListenConfig: desligado pela caixa do Flush ou pela do MCP', () => {
    expect(mcpListenConfig(FACTORY_EXTRA_PREFS)).toEqual({ port: 7450 });
    expect(mcpListenConfig({ ...FACTORY_EXTRA_PREFS, enabled: false })).toBeNull();
    const off = { ...FACTORY_EXTRA_PREFS, options: { ...FACTORY_EXTRA_PREFS.options, mcp: { enabled: false, port: 7460 } } };
    expect(mcpListenConfig(off)).toBeNull();
    expect(mcpListenConfig({ ...off, options: { ...off.options, mcp: { enabled: true, port: 7460 } } })).toEqual({ port: 7460 });
  });
});
