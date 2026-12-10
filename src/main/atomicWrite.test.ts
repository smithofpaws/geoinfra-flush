import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync, lstatSync } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BUSY_RETRY_DELAYS_MS, NODE_ATOMIC_FS, NODE_ATOMIC_FS_SYNC, openChunkWriter, replaceFileAtomic, replaceFileAtomicSync, writeAtomic, writeAtomicStream, writeAtomicSync, writeFailure, type AtomicFs, type AtomicFsSync } from './atomicWrite';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'flush-atomic-'));
});
afterEach(() => {
  try {
    chmodSync(dir, 0o755);
  } catch {
    // já sumiu
  }
  rmSync(dir, { recursive: true, force: true });
});

const names = (): string[] => readdirSync(dir).sort();
const err = (code: string, message = code): Error => Object.assign(new Error(message), { code });
const isRoot = process.platform !== 'win32' && process.getuid?.() === 0;

/** Os dois executores com a mesma interface: `run` devolve a promessa (o síncrono lança dentro dela), `ops` troca operações do fs. */
interface Runner {
  readonly name: string;
  run(path: string, data: Uint8Array | string, over?: Partial<AtomicFsSync>, platform?: NodeJS.Platform): Promise<void>;
}
const asyncRunner: Runner = {
  name: 'writeAtomic',
  run: (path, data, over = {}, platform) => {
    const fs = { ...NODE_ATOMIC_FS } as Record<string, unknown>;
    for (const [k, f] of Object.entries(over)) fs[k] = async (...a: unknown[]) => (f as (...x: unknown[]) => unknown)(...a);
    // Operações que a injeção não troca continuam as reais; as trocadas podem chamar `real` por fora.
    return writeAtomic(path, data, fs as unknown as AtomicFs, platform);
  },
};
const syncRunner: Runner = {
  name: 'writeAtomicSync',
  run: async (path, data, over = {}, platform) => writeAtomicSync(path, data, { ...NODE_ATOMIC_FS_SYNC, ...over }, platform),
};

describe.each([asyncRunner, syncRunner])('$name', ({ run }) => {
  const sleeps: number[] = [];
  beforeEach(() => {
    sleeps.length = 0;
  });
  const sleep = (ms: number): void => void sleeps.push(ms);

  it('destino novo: grava os bytes e nenhum temporário sobra', async () => {
    const target = join(dir, 'a.nfl');
    await run(target, new Uint8Array([1, 2, 3]));
    expect(Array.from(readFileSync(target))).toEqual([1, 2, 3]);
    expect(names()).toEqual(['a.nfl']);
  });

  it('destino existente (mais comprido que o novo): troca o conteúdo inteiro', async () => {
    const target = join(dir, 'a.nfl');
    writeFileSync(target, 'antigo e bem mais comprido que o novo');
    await run(target, 'novo');
    expect(readFileSync(target, 'utf8')).toBe('novo');
    expect(names()).toEqual(['a.nfl']);
  });

  it('ordem: temporário na pasta do destino, write, fsync, close e só então rename', async () => {
    const target = join(dir, 'a.nfl');
    writeFileSync(target, 'x');
    const calls: string[] = [];
    const spy = (op: string, real: (...a: never[]) => unknown) => (...a: never[]) => (calls.push(op === 'open' || op === 'rename' ? `${op} ${String((a as unknown[])[0]).startsWith(dir) ? 'dir' : 'fora'}` : op), real(...a));
    const real = NODE_ATOMIC_FS_SYNC;
    await run(target, 'novo', {
      open: spy('open', real.open) as AtomicFsSync['open'],
      write: spy('write', real.write) as AtomicFsSync['write'],
      fsync: spy('fsync', real.fsync) as AtomicFsSync['fsync'],
      close: spy('close', real.close) as AtomicFsSync['close'],
      rename: spy('rename', real.rename) as AtomicFsSync['rename'],
    });
    // O espião usa o fs síncrono real mesmo no executor assíncrono (o descritor vem do `open` trocado, e as demais operações trocadas usam o mesmo fs).
    const tail = calls.filter((c) => c !== 'open dir').slice(-5);
    expect(calls[0]).toBe('open dir');
    expect(calls.indexOf('write')).toBeLessThan(calls.indexOf('fsync'));
    expect(calls.indexOf('fsync')).toBeLessThan(calls.lastIndexOf('close'));
    expect(calls.indexOf('rename dir')).toBeGreaterThan(calls.lastIndexOf('close'));
    expect(tail).toContain('rename dir');
    expect(readFileSync(target, 'utf8')).toBe('novo');
  });

  it.each([
    ['write', 'ENOSPC'],
    ['fsync', 'EIO'],
    ['rename', 'EIO'],
  ] as const)('falha em %s (%s): o antigo fica com os mesmos bytes e nenhum temporário sobra', async (op, code) => {
    const target = join(dir, 'a.nfl');
    writeFileSync(target, 'antigo');
    const boom = { [op]: () => { throw err(code, `${code}: falha`); } } as Partial<AtomicFsSync>;
    // No write, uma metade já foi para o temporário antes de cair.
    if (op === 'write') boom.write = (fd, d) => { NODE_ATOMIC_FS_SYNC.write(fd, d.slice(0, 1)); throw err(code, 'ENOSPC: no space left on device, write'); };
    await expect(run(target, 'novo e comprido', { ...boom, sleep })).rejects.toMatchObject({ code });
    expect(readFileSync(target, 'utf8')).toBe('antigo');
    expect(names()).toEqual(['a.nfl']);
    // Destino que não existia continua não existindo.
    const fresh = join(dir, 'b.nfl');
    await expect(run(fresh, 'novo', { ...boom, sleep })).rejects.toMatchObject({ code });
    expect(names()).toEqual(['a.nfl']);
  });

  it('link simbólico: o link continua link e o alvo recebe o conteúdo', async (ctx) => {
    mkdirSync(join(dir, 'real'));
    const alvo = join(dir, 'real', 'alvo.nfl');
    const link = join(dir, 'link.nfl');
    writeFileSync(alvo, 'antigo');
    try {
      symlinkSync(alvo, link);
    } catch {
      ctx.skip(); // Windows sem permissão para criar link
      return;
    }
    await run(link, 'novo');
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(alvo, 'utf8')).toBe('novo');
    expect(readdirSync(join(dir, 'real')).sort()).toEqual(['alvo.nfl']);
    expect(names()).toEqual(['link.nfl', 'real']);
  });

  it('colisão do temporário (EEXIST): outro nome, o arquivo que já existia fica', async () => {
    const target = join(dir, 'a.nfl');
    let first = '';
    // As operações de descritor trocadas juntas (o descritor do `open` sync não existe no fs assíncrono).
    const { write, fchmod, fsync, close } = NODE_ATOMIC_FS_SYNC;
    await run(target, 'novo', {
      write,
      fchmod,
      fsync,
      close,
      open: (p, flags, mode) => {
        if (flags === 'wx' && first === '') {
          first = p;
          writeFileSync(p, 'de outro');
          throw err('EEXIST', `EEXIST: file already exists, open '${p}'`);
        }
        return NODE_ATOMIC_FS_SYNC.open(p, flags, mode);
      },
    });
    expect(readFileSync(target, 'utf8')).toBe('novo');
    expect(readFileSync(first, 'utf8')).toBe('de outro');
    expect(names()).toHaveLength(2);
  });

  it('string vai em UTF-8 e o modo do arquivo antigo fica (fora do Windows)', async () => {
    const target = join(dir, 'a.nfl');
    writeFileSync(target, 'x');
    if (process.platform !== 'win32') chmodSync(target, 0o640);
    await run(target, 'ação – ç');
    expect(readFileSync(target)).toEqual(Buffer.from('ação – ç', 'utf8'));
    if (process.platform !== 'win32') expect(statSync(target).mode & 0o777).toBe(0o640);
  });

  it('rename preso (EBUSY, EPERM, EACCES) duas vezes e depois livre: grava, com as esperas de BUSY_RETRY_DELAYS_MS', async () => {
    for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
      sleeps.length = 0;
      const target = join(dir, `${code}.nfl`);
      writeFileSync(target, 'antigo');
      let n = 0;
      await run(target, 'novo', {
        sleep,
        rename: (a, b) => {
          if (n++ < 2) throw err(code, `${code}: preso, rename '${a}' -> '${b}'`);
          NODE_ATOMIC_FS_SYNC.rename(a, b);
        },
      });
      expect(readFileSync(target, 'utf8')).toBe('novo');
      expect(sleeps).toEqual(BUSY_RETRY_DELAYS_MS.slice(0, 2));
    }
    expect(names().filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('rename sempre EPERM: desiste depois de 1 + 5 tentativas, o antigo fica e nenhum temporário sobra', async () => {
    const target = join(dir, 'a.nfl');
    writeFileSync(target, 'antigo');
    let n = 0;
    await expect(
      run(target, 'novo', { sleep, rename: () => { n++; throw err('EPERM', 'EPERM: operation not permitted'); } }),
    ).rejects.toMatchObject({ code: 'EPERM' });
    expect(n).toBe(1 + BUSY_RETRY_DELAYS_MS.length);
    expect(sleeps).toEqual([...BUSY_RETRY_DELAYS_MS]);
    expect(readFileSync(target, 'utf8')).toBe('antigo');
    expect(names()).toEqual(['a.nfl']);
  });

  it("o aviso de quem desistiu é o de hoje: writeFailure dá `EPERM: operation not permitted, open '<destino>'`, sem o nome do temporário", async () => {
    const target = join(dir, 'a.nfl');
    writeFileSync(target, 'antigo');
    const rejected = await run(target, 'novo', {
      sleep,
      rename: (a, b) => {
        throw err('EPERM', `EPERM: operation not permitted, rename '${a}' -> '${b}'`);
      },
    }).then(
      () => null,
      (e: unknown) => e,
    );
    const r = writeFailure(target, rejected);
    expect(r).toMatchObject({ ok: false, message: `EPERM: operation not permitted, open '${target}'` });
    expect(r).not.toHaveProperty('readOnly'); // o arquivo continua gravável
  });

  it('rename que falha (EBUSY/EPERM com o arquivo gravável) deixa o arquivo de antes e devolve inUse', async () => {
    const target = join(dir, 'a.fla');
    writeFileSync(target, 'antigo');
    for (const code of ['EBUSY', 'EPERM']) {
      const rejected = await run(target, 'novo', {
        sleep,
        rename: (a, b) => {
          throw err(code, `${code}: rename '${a}' -> '${b}'`);
        },
      }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(writeFailure(target, rejected)).toMatchObject({ ok: false, inUse: true });
      expect(writeFailure(target, rejected)).not.toHaveProperty('readOnly');
    }
    expect(readFileSync(target, 'utf8')).toBe('antigo');
    expect(names()).toEqual(['a.fla']);
  });

  it('destino aberto sem compartilhar (sonda EBUSY): tenta de novo e desiste sem criar temporário', async () => {
    const target = join(dir, 'a.nfl');
    writeFileSync(target, 'antigo');
    let opens = 0;
    await expect(
      run(target, 'novo', {
        sleep,
        open: (p, flags) => {
          if (flags !== 'wx') {
            opens++;
            throw err('EBUSY', `EBUSY: resource busy or locked, open '${p}'`);
          }
          throw new Error('não devia criar temporário');
        },
      }),
    ).rejects.toMatchObject({ code: 'EBUSY' });
    expect(opens).toBe(1 + BUSY_RETRY_DELAYS_MS.length);
    expect(sleeps).toEqual([...BUSY_RETRY_DELAYS_MS]);
    expect(names()).toEqual(['a.nfl']);
  });

  it('arquivo só leitura: o mesmo writeFailure que o writeFile direto dá (message e readOnly), antigo intacto, sem temporário', async (ctx) => {
    if (isRoot) return ctx.skip();
    const target = join(dir, 'a.nfl');
    writeFileSync(target, 'antigo');
    chmodSync(target, 0o444);
    const hoje = await nodeFs.writeFile(target, 'novo').then(
      () => null,
      (e: unknown) => writeFailure(target, e),
    );
    expect(hoje).toMatchObject({ ok: false, readOnly: true });
    const rejected = await run(target, 'novo').then(
      () => null,
      (e: unknown) => e,
    );
    expect(writeFailure(target, rejected)).toEqual(hoje);
    chmodSync(target, 0o666);
    expect(readFileSync(target, 'utf8')).toBe('antigo');
    expect(names()).toEqual(['a.nfl']);
  });

  it('pasta sem permissão: mesmo aviso, sem temporário', async (ctx) => {
    if (isRoot) return ctx.skip();
    const target = join(dir, 'a.nfl');
    if (process.platform === 'win32') {
      // O Windows não tem pasta só leitura que valha para a criação: o open do temporário recusa por injeção.
      const rejected = await run(target, 'novo', {
        open: (p) => {
          throw err('EACCES', `EACCES: permission denied, open '${p}'`);
        },
      }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(writeFailure(target, rejected)).toEqual({ ok: false, message: `EACCES: permission denied, open '${target}'` });
    } else {
      chmodSync(dir, 0o555);
      const hoje = await nodeFs.writeFile(target, 'novo').then(
        () => null,
        (e: unknown) => writeFailure(target, e),
      );
      const rejected = await run(target, 'novo').then(
        () => null,
        (e: unknown) => e,
      );
      expect(writeFailure(target, rejected)).toEqual(hoje);
    }
    expect(names()).toEqual([]);
  });
});

describe('writeAtomic (só assíncrono)', () => {
  it('dois writeAtomic ao mesmo tempo no mesmo destino: o final é um dos dois inteiro e nenhum temporário sobra', async () => {
    const target = join(dir, 'a.nfl');
    writeFileSync(target, 'antigo');
    const a = 'A'.repeat(50000);
    const b = 'B'.repeat(30000);
    await Promise.all([writeAtomic(target, a), writeAtomic(target, b)]);
    const final = readFileSync(target, 'utf8');
    expect([a, b]).toContain(final);
    expect(names()).toEqual(['a.nfl']);
  });
});

async function* pieces(...parts: Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const p of parts) yield p;
}
const bytes = (...n: number[]) => Uint8Array.from(n);

describe('gravações do atualizador', () => {
  it('openChunkWriter continua do offset; writeAtomicStream apaga o temporário acima do limite', async () => {
    const part = join(dir, 'pacote.part');
    const w = await openChunkWriter(part, 0);
    await w.write(bytes(1, 2, 3));
    await w.write(bytes(4, 5));
    expect(w.written).toBe(5);
    await w.close();
    await w.close(); // fechar de novo não faz nada
    expect([...readFileSync(part)]).toEqual([1, 2, 3, 4, 5]);
    // Retoma do byte 3: o que passou dali (queda no meio de um pedaço) é cortado.
    const r = await openChunkWriter(part, 3);
    expect(r.written).toBe(0);
    await r.write(bytes(9, 9, 9, 9));
    expect(r.written).toBe(4);
    await r.close();
    expect([...readFileSync(part)]).toEqual([1, 2, 3, 9, 9, 9, 9]);
    // Offset maior que o arquivo: recusa (não inventa bytes) e o arquivo fica como estava.
    await expect(openChunkWriter(part, 100)).rejects.toThrow(/menor/);
    expect(statSync(part).size).toBe(7);
    await expect(openChunkWriter(part, -1)).rejects.toThrow();
    // Offset 0 começa o arquivo do zero.
    const z = await openChunkWriter(part, 0);
    await z.close();
    expect(statSync(part).size).toBe(0);

    const out = join(dir, 'cheio.bin');
    expect(await writeAtomicStream(out, pieces(bytes(1, 2), bytes(3)), 10)).toBe(3);
    expect([...readFileSync(out)]).toEqual([1, 2, 3]);
    await expect(writeAtomicStream(out, pieces(bytes(7, 7, 7, 7)), 3)).rejects.toThrow(/passa de/);
    expect([...readFileSync(out)]).toEqual([1, 2, 3]); // o arquivo de antes fica
    expect(names().filter((n) => n.endsWith('.tmp'))).toEqual([]);
    // Fluxo que falha no meio: nenhum temporário.
    async function* broken(): AsyncGenerator<Uint8Array> {
      yield bytes(1);
      throw new Error('rede caiu');
    }
    await expect(writeAtomicStream(join(dir, 'novo.bin'), broken(), 10)).rejects.toThrow(/rede caiu/);
    expect(names().filter((n) => n.endsWith('.tmp') || n === 'novo.bin')).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('writeAtomicStream aplica o modo pedido (0755)', async () => {
    const out = join(dir, 'app.AppImage');
    await writeAtomicStream(out, pieces(bytes(1)), 10, 0o755);
    expect(statSync(out).mode & 0o777).toBe(0o755);
  });

  it('replaceFileAtomic troca o arquivo de uma vez e mantém o modo', async () => {
    const a = join(dir, 'novo');
    const b = join(dir, 'velho');
    writeFileSync(a, 'novo');
    writeFileSync(b, 'velho');
    if (process.platform !== 'win32') chmodSync(a, 0o755);
    await replaceFileAtomic(a, b);
    expect(readFileSync(b, 'utf8')).toBe('novo');
    expect(names()).toEqual(['velho']);
    if (process.platform !== 'win32') expect(statSync(b).mode & 0o777).toBe(0o755);
    writeFileSync(a, 'outro');
    replaceFileAtomicSync(a, b);
    expect(readFileSync(b, 'utf8')).toBe('outro');
    expect(names()).toEqual(['velho']);
    await expect(replaceFileAtomic(join(dir, 'nao-existe'), b)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(() => replaceFileAtomicSync(join(dir, 'nao-existe'), b)).toThrow();
  });
});
