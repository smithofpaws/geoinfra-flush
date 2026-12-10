// O prazo da rede do atualizador: servidor que aceita a conexão e não responde não pode pendurar a conferência.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';

const requests: (EventEmitter & { abort: ReturnType<typeof vi.fn>; setHeader: () => void; end: () => void })[] = [];
vi.mock('electron', () => ({
  session: { fromPartition: () => ({}) },
  net: {
    request: () => {
      const r = Object.assign(new EventEmitter(), { abort: vi.fn(), setHeader: () => {}, end: () => {} });
      requests.push(r);
      return r;
    },
  },
}));

import { createUpdateNet } from './updateNet';

describe('createUpdateNet: prazo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    requests.length = 0;
  });
  afterEach(() => vi.useRealTimers());
  const endpoint = { apiBase: 'https://api.github.com', testOrigin: null } as never;

  it('sem resposta: aborta e rejeita como offline', async () => {
    const n = createUpdateNet(endpoint, '1.0.0', () => {});
    const p = n.getText('https://api.github.com/repos/x/y/releases/latest', 1000);
    const caught = p.catch((e: { code: string }) => e.code);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await caught).toBe('offline');
    expect(requests[0]!.abort).toHaveBeenCalled();
  });

  it('corpo que para de chegar: aborta e rejeita como offline', async () => {
    const n = createUpdateNet(endpoint, '1.0.0', () => {});
    const caught = n.getText('https://api.github.com/repos/x/y/releases/latest', 1000).catch((e: { code: string }) => e.code);
    const response = Object.assign(new EventEmitter(), { statusCode: 200, headers: {} });
    requests[0]!.emit('response', response);
    await vi.advanceTimersByTimeAsync(10_000);
    response.emit('data', Buffer.from('{'));
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await caught).toBe('offline');
    expect(requests[0]!.abort).toHaveBeenCalled();
  });
});
