import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UPDATE_LIMITS } from '../core/packaging';
import { extractZip } from './updateZip';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'flush-zip-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const w16 = (b: Buffer, at: number, v: number) => b.writeUInt16LE(v, at);
const w32 = (b: Buffer, at: number, v: number) => b.writeUInt32LE(v >>> 0, at);

interface Item {
  name: string;
  data?: Buffer;
  /** O que o diretório central diz (o teste mente para provar a recusa). */
  declaredSize?: number;
  method?: 0 | 8 | 9;
}
/** Zip de verdade: deflate (método 8) ou sem compressão (0); `declaredSize` mente sobre o tamanho descomprimido. */
function makeZip(items: Item[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const it of items) {
    const raw = it.data ?? Buffer.alloc(0);
    const method = it.method ?? (it.name.endsWith('/') ? 0 : 8);
    const stored = method === 8 ? deflateRawSync(raw) : raw;
    const name = Buffer.from(it.name, 'utf8');
    const local = Buffer.alloc(30 + name.length + stored.length);
    w32(local, 0, 0x04034b50);
    w16(local, 26, name.length);
    name.copy(local, 30);
    stored.copy(local, 30 + name.length);
    const central = Buffer.alloc(46 + name.length);
    w32(central, 0, 0x02014b50);
    w16(central, 8, 0x800);
    w16(central, 10, method);
    w32(central, 20, stored.length);
    w32(central, 24, it.declaredSize ?? raw.length);
    w16(central, 28, name.length);
    w32(central, 42, offset);
    name.copy(central, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  w32(end, 0, 0x06054b50);
  w16(end, 8, items.length);
  w16(end, 10, items.length);
  w32(end, 12, cd.length);
  w32(end, 16, offset);
  return Buffer.concat([...locals, cd, end]);
}
const put = (name: string, items: Item[]) => {
  const p = join(dir, name);
  writeFileSync(p, makeZip(items));
  return p;
};

describe('updateZip', () => {
  it('extractZip grava as entradas (deflate e sem compressão, pastas, acento e espaço)', async () => {
    const big = Buffer.alloc(300_000, 7);
    const zip = put('ok.zip', [
      { name: 'Flush.exe', data: Buffer.from('MZ-exe') },
      { name: 'resources/', data: Buffer.alloc(0) },
      { name: 'resources/app.asar', data: big },
      { name: 'Área de Trabalho/ação.txt', data: Buffer.from('oi'), method: 0 },
      { name: 'vazio.txt', data: Buffer.alloc(0) },
    ]);
    const dest = join(dir, 'Flush 1.0.update');
    const r = await extractZip(zip, dest);
    expect(r.files.sort()).toEqual(['Flush.exe', 'resources/app.asar', 'vazio.txt', 'Área de Trabalho/ação.txt'].sort());
    expect(readFileSync(join(dest, 'Flush.exe'), 'utf8')).toBe('MZ-exe');
    expect(readFileSync(join(dest, 'resources', 'app.asar')).equals(big)).toBe(true);
    expect(readFileSync(join(dest, 'Área de Trabalho', 'ação.txt'), 'utf8')).toBe('oi');
    expect(statSync(join(dest, 'vazio.txt')).size).toBe(0);
    expect(readdirSync(dest).some((n) => n.endsWith('.tmp'))).toBe(false);
  });

  it('extractZip recusa zip-slip, soma acima do limite e entrada que descomprime além do declarado', async () => {
    for (const name of ['../fora.txt', 'a/../../fora.txt', '/abs.txt', 'C:/x.txt', 'a\\b.txt', 'CON', 'ok/nul.txt']) {
      const zip = put('slip.zip', [{ name: 'ok.txt', data: Buffer.from('x') }, { name, data: Buffer.from('mal') }]);
      const dest = join(dir, 'dest-slip');
      await expect(extractZip(zip, dest), name).rejects.toThrow(/recusada/);
      // A conferência vem antes de gravar qualquer arquivo.
      expect(existsSync(dest), name).toBe(false);
    }
    expect(existsSync(join(dir, '..', 'fora.txt'))).toBe(false);

    // Soma dos tamanhos declarados acima de unpackedBytes.
    const huge = put('huge.zip', [{ name: 'a.bin', data: Buffer.from('x'), declaredSize: UPDATE_LIMITS.unpackedBytes - 1 }, { name: 'b.bin', data: Buffer.from('y'), declaredSize: 5 }]);
    await expect(extractZip(huge, join(dir, 'dest-huge'))).rejects.toThrow(/limite/);

    // Descomprime além do declarado (zip bomba): para e não deixa o arquivo.
    const bomb = put('bomb.zip', [{ name: 'bomba.bin', data: Buffer.alloc(100_000, 1), declaredSize: 10 }]);
    await expect(extractZip(bomb, join(dir, 'dest-bomb'))).rejects.toThrow(/além do tamanho/);
    expect(existsSync(join(dir, 'dest-bomb', 'bomba.bin'))).toBe(false);
    expect(readdirSync(join(dir, 'dest-bomb')).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    // Declara mais do que há: também recusa.
    const short = put('short.zip', [{ name: 'curto.bin', data: Buffer.from('abc'), declaredSize: 50 }]);
    await expect(extractZip(short, join(dir, 'dest-short'))).rejects.toThrow(/diferente do declarado/);
    // Método desconhecido.
    const odd = put('odd.zip', [{ name: 'x.bin', data: Buffer.from('abc'), method: 9 }]);
    await expect(extractZip(odd, join(dir, 'dest-odd'))).rejects.toThrow(/método/);
  });

  it('extractZip recusa o que não é zip, zip cortado e entradas demais', async () => {
    writeFileSync(join(dir, 'lixo.zip'), Buffer.from('isto não é um zip'));
    await expect(extractZip(join(dir, 'lixo.zip'), join(dir, 'd1'))).rejects.toThrow(/zip inválido/);
    const whole = makeZip([{ name: 'a.txt', data: Buffer.from('abc') }]);
    writeFileSync(join(dir, 'cortado.zip'), whole.subarray(0, whole.length - 10));
    await expect(extractZip(join(dir, 'cortado.zip'), join(dir, 'd2'))).rejects.toThrow();
    const many = makeZip(Array.from({ length: 3 }, (_, i) => ({ name: `f${i}.txt`, data: Buffer.from('x') })));
    // Muda a contagem do EOCD para além do limite.
    many.writeUInt16LE(0xfffe, many.length - 22 + 10);
    writeFileSync(join(dir, 'muitos.zip'), many);
    await expect(extractZip(join(dir, 'muitos.zip'), join(dir, 'd3'))).rejects.toThrow(/entradas demais/);
  });
});
