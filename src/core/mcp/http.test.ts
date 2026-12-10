import { describe, expect, it } from 'vitest';
import { MCP_MAX_BODY_BYTES, gateMcpRequest, type McpHttpRequest } from './http';

const ok: McpHttpRequest = { method: 'POST', url: '/mcp', host: '127.0.0.1:7450', origin: null, remoteAddress: '127.0.0.1', contentType: 'application/json', contentLength: 10 };
const gate = (c: Partial<McpHttpRequest>, port = 7450) => gateMcpRequest({ ...ok, ...c }, port);

describe('MCP http', () => {
  it('aceita 127.0.0.1 e localhost na porta certa, com e sem Origin', () => {
    expect(gate({})).toEqual({ ok: true });
    expect(gate({ host: 'localhost:7450' })).toEqual({ ok: true });
    expect(gate({ host: 'LocalHost:7450', origin: 'http://localhost:7450' })).toEqual({ ok: true });
    expect(gate({ origin: 'http://127.0.0.1:7450' })).toEqual({ ok: true });
    expect(gate({ remoteAddress: '::ffff:127.0.0.1', url: '/mcp?x=1', contentType: 'application/json; charset=utf-8' })).toEqual({ ok: true });
  });

  it('recusa Host de outro lugar ou de outra porta (403)', () => {
    for (const host of ['evil.example', 'evil.example:7450', '127.0.0.1:7451', 'localhost', '127.0.0.1', null]) expect(gate({ host })).toMatchObject({ ok: false, status: 403, message: 'Forbidden host' });
  });

  it('recusa Origin de página da web e Origin null (403)', () => {
    for (const origin of ['http://evil.example', 'null', 'https://127.0.0.1:7450', 'http://localhost:9']) expect(gate({ origin })).toMatchObject({ ok: false, status: 403, message: 'Forbidden origin' });
  });

  it('recusa endereço que não é loopback (403)', () => {
    for (const remoteAddress of ['192.168.0.5', '::1x', null]) expect(gate({ remoteAddress })).toMatchObject({ ok: false, status: 403, message: 'Forbidden' });
  });

  it('caminho, método, tipo e tamanho (404, 405, 415, 413)', () => {
    expect(gate({ url: '/other' })).toMatchObject({ ok: false, status: 404 });
    expect(gate({ method: 'GET' })).toEqual({ ok: false, status: 405, message: 'Method not allowed', allow: 'POST' });
    expect(gate({ contentType: 'text/plain' })).toMatchObject({ ok: false, status: 415 });
    expect(gate({ contentType: null })).toMatchObject({ ok: false, status: 415 });
    expect(gate({ contentLength: MCP_MAX_BODY_BYTES + 1 })).toMatchObject({ ok: false, status: 413 });
    expect(gate({ contentLength: MCP_MAX_BODY_BYTES })).toEqual({ ok: true });
  });
});
