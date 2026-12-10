import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NODE_ATOMIC_FS, type AtomicFs } from './atomicWrite';
import { writeFileChecked } from './checkedWrite';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'flush-checked-'));
});
afterEach(() => {
  // O diretório pode ter ficado só leitura (teste de permissão).
  try {
    chmodSync(dir, 0o755);
  } catch {
    // já sumiu
  }
  rmSync(dir, { recursive: true, force: true });
});

const names = (): string[] => readdirSync(dir).sort();
const real: AtomicFs = { ...NODE_ATOMIC_FS, sleep: async () => undefined };

describe('writeFileChecked', () => {
  it('caminho relativo é recusado sem tocar o disco', async () => {
    const calls: string[] = [];
    const spy = Object.fromEntries(Object.entries(real).map(([k, f]) => [k, (...a: unknown[]) => (calls.push(k), (f as (...x: unknown[]) => unknown)(...a))])) as unknown as AtomicFs;
    const r = await writeFileChecked('out/a.png', new Uint8Array([1]), { overwrite: true }, spy);
    expect(r).toMatchObject({ ok: false, code: 'relative' });
    expect(calls).toEqual([]);
  });

  it('pasta que não existe: noFolder e nada é criado', async () => {
    const target = join(dir, 'nao-existe', 'a.png');
    const r = await writeFileChecked(target, new Uint8Array([1, 2]), { overwrite: false });
    expect(r).toMatchObject({ ok: false, code: 'noFolder' });
    expect(names()).toEqual([]);
    // O "pai" que é um arquivo também não é pasta.
    writeFileSync(join(dir, 'arquivo'), 'x');
    expect(await writeFileChecked(join(dir, 'arquivo', 'a.png'), new Uint8Array([1]), { overwrite: true })).toMatchObject({ ok: false, code: 'noFolder' });
    expect(names()).toEqual(['arquivo']);
  });

  it('caminho que é uma pasta: isFolder', async () => {
    mkdirSync(join(dir, 'sub'));
    expect(await writeFileChecked(join(dir, 'sub'), new Uint8Array([1]), { overwrite: true })).toMatchObject({ ok: false, code: 'isFolder' });
    expect(await writeFileChecked(join(dir, 'sub'), new Uint8Array([1]), { overwrite: false })).toMatchObject({ ok: false, code: 'isFolder' });
    expect(names()).toEqual(['sub']);
    expect(readdirSync(join(dir, 'sub'))).toEqual([]);
  });

  it('arquivo existente sem overwrite: exists e o arquivo fica igual', async () => {
    const target = join(dir, 'a.png');
    writeFileSync(target, 'antigo');
    const r = await writeFileChecked(target, new Uint8Array([9, 9, 9]), { overwrite: false });
    expect(r).toMatchObject({ ok: false, code: 'exists' });
    expect(readFileSync(target, 'utf8')).toBe('antigo');
    expect(names()).toEqual(['a.png']);
  });

  it('com overwrite troca o arquivo inteiro e não sobra temporário', async () => {
    const target = join(dir, 'a.png');
    writeFileSync(target, 'antigo e bem mais comprido que o novo');
    const r = await writeFileChecked(target, new Uint8Array([1, 2, 3]), { overwrite: true });
    expect(r).toEqual({ ok: true });
    expect(Array.from(readFileSync(target))).toEqual([1, 2, 3]);
    expect(names()).toEqual(['a.png']);
    // Arquivo novo, sem overwrite.
    const fresh = join(dir, 'b.png');
    expect(await writeFileChecked(fresh, new Uint8Array([4]), { overwrite: false })).toEqual({ ok: true });
    expect(names()).toEqual(['a.png', 'b.png']);
  });

  it('texto gravado em UTF-8 e bytes como vieram', async () => {
    const target = join(dir, 'a.nfl');
    expect(await writeFileChecked(target, '{"nome":"ação – ç"}', { overwrite: false })).toEqual({ ok: true });
    expect(readFileSync(target)).toEqual(Buffer.from('{"nome":"ação – ç"}', 'utf8'));
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    const bin = join(dir, 'a.bin');
    expect(await writeFileChecked(bin, bytes, { overwrite: false })).toEqual({ ok: true });
    expect(Array.from(readFileSync(bin))).toEqual(Array.from(bytes));
    expect(names()).toEqual(['a.bin', 'a.nfl']);
  });

  it('arquivo só leitura com overwrite: denied, o arquivo antigo fica igual e nenhum temporário sobra', async () => {
    if (process.platform !== 'win32' && process.getuid?.() === 0) return; // root ignora as permissões
    const target = join(dir, 'a.png');
    writeFileSync(target, 'antigo');
    // No Windows o atributo só leitura do arquivo recusa o rename por cima; no Linux e no macOS quem recusa é a pasta.
    chmodSync(process.platform === 'win32' ? target : dir, process.platform === 'win32' ? 0o444 : 0o555);
    const r = await writeFileChecked(target, new Uint8Array([1, 2, 3]), { overwrite: true });
    expect(r).toMatchObject({ ok: false, code: 'denied' });
    if (process.platform === 'win32') chmodSync(target, 0o666);
    else chmodSync(dir, 0o755);
    expect(readFileSync(target, 'utf8')).toBe('antigo');
    expect(names()).toEqual(['a.png']);
  });

  it('falha no meio da escrita (fs injetado): nem o arquivo nem o temporário ficam', async () => {
    const target = join(dir, 'a.png');
    writeFileSync(target, 'antigo');
    const halfWritten: AtomicFs = {
      ...real,
      // Grava a metade no temporário e cai: o disco encheu.
      write: async (fd, d) => {
        await real.write(fd, d.slice(0, 1));
        throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
      },
    };
    const r = await writeFileChecked(target, new Uint8Array([1, 2, 3, 4]), { overwrite: true }, halfWritten);
    expect(r).toEqual({ ok: false, code: 'other', message: 'no space left on device' });
    expect(readFileSync(target, 'utf8')).toBe('antigo');
    expect(names()).toEqual(['a.png']);
    // Arquivo que não existia: nada fica.
    const fresh = join(dir, 'b.png');
    expect(await writeFileChecked(fresh, new Uint8Array([1, 2]), { overwrite: false }, halfWritten)).toMatchObject({ ok: false, code: 'other' });
    expect(names()).toEqual(['a.png']);
    // O rename que falha também apaga o temporário.
    const noRename: AtomicFs = { ...real, rename: async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } };
    expect(await writeFileChecked(target, new Uint8Array([7]), { overwrite: true }, noRename)).toEqual({ ok: false, code: 'other', message: 'busy' });
    expect(readFileSync(target, 'utf8')).toBe('antigo');
    expect(names()).toEqual(['a.png']);
  });

  it('writeFileChecked faz fsync antes do rename', async () => {
    const target = join(dir, 'a.png');
    writeFileSync(target, 'antigo');
    const calls: string[] = [];
    const spy: AtomicFs = {
      ...real,
      fsync: async (fd) => (calls.push('fsync'), real.fsync(fd)),
      rename: async (a, b) => (calls.push('rename'), real.rename(a, b)),
    };
    expect(await writeFileChecked(target, new Uint8Array([1, 2]), { overwrite: true }, spy)).toEqual({ ok: true });
    expect(calls).toEqual(['fsync', 'rename']);
  });
});
