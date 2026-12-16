import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cliSessionDir, cliSessionRoot, CLI_SESSION_FOLDER, staleCliSessions } from './cliSession';

const temp = mkdtempSync(join(tmpdir(), 'flush-cli-session-'));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

describe('a sessão da linha de comando', () => {
  it('a pasta de sessão é por processo e as de processos mortos são apagadas', async () => {
    expect(CLI_SESSION_FOLDER).toBe('flush-cli');
    expect(cliSessionRoot('T')).toBe(join('T', 'flush-cli'));
    expect(cliSessionDir('T', 4242)).toBe(join('T', 'flush-cli', '4242'));
    expect(cliSessionDir('T', 1)).not.toBe(cliSessionDir('T', 2));

    const root = cliSessionRoot(temp);
    for (const pid of [100, 200, 300]) {
      mkdirSync(join(cliSessionDir(temp, pid), 'Cache'), { recursive: true });
      writeFileSync(join(cliSessionDir(temp, pid), 'Cache', 'dado'), 'x');
    }
    // Não é pasta de pid: fica, mesmo sem dono.
    mkdirSync(join(root, 'outra-coisa'));
    writeFileSync(join(root, '500'), 'arquivo, não pasta');

    const removed = await staleCliSessions(root, (pid) => pid === 200);
    expect(removed).toEqual([cliSessionDir(temp, 100), cliSessionDir(temp, 300)]);
    expect(readdirSync(root).sort()).toEqual(['200', '500', 'outra-coisa']);
    // Uma segunda passada não acha mais nada.
    expect(await staleCliSessions(root, (pid) => pid === 200)).toEqual([]);
  });

  it('sem a pasta raiz não há o que apagar e nada lança', async () => {
    expect(await staleCliSessions(join(temp, 'nao-existe'), () => false)).toEqual([]);
  });
});
