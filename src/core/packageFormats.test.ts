import { describe, expect, it } from 'vitest';
import { asarFileList, elfEnd, elfInfo, peIconGroup, peInfo, readZipDirectory, zipCentralEntries, zipEndRecord, zipEntryData, zipLocalDataStart } from './packageFormats';

const w16 = (b: Uint8Array, at: number, v: number) => {
  b[at] = v & 255;
  b[at + 1] = (v >> 8) & 255;
};
const w32 = (b: Uint8Array, at: number, v: number) => {
  w16(b, at, v & 0xffff);
  w16(b, at + 2, Math.floor(v / 65536));
};

/** Zip montado à mão: os bytes dados valem como comprimidos; `method` só marca o que o diretório diz. */
function makeZip(items: { name: string; data: Uint8Array; method?: number; utf8?: boolean }[]): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const it of items) {
    const name = it.utf8 === false ? Uint8Array.from([...it.name].map((c) => c.charCodeAt(0))) : enc.encode(it.name);
    const local = new Uint8Array(30 + name.length + 4 + it.data.length);
    w32(local, 0, 0x04034b50);
    w16(local, 26, name.length);
    w16(local, 28, 4); // extra de 4 bytes: o leitor tem de pulá-lo
    local.set(name, 30);
    local.set(it.data, 30 + name.length + 4);
    const central = new Uint8Array(46 + name.length);
    w32(central, 0, 0x02014b50);
    w16(central, 8, it.utf8 === false ? 0 : 0x800);
    w16(central, 10, it.method ?? 0);
    w32(central, 20, it.data.length);
    w32(central, 24, it.data.length + 5);
    w16(central, 28, name.length);
    w32(central, 42, offset);
    central.set(name, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const cdSize = centrals.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array(22);
  w32(eocd, 0, 0x06054b50);
  w16(eocd, 10, items.length);
  w32(eocd, 12, cdSize);
  w32(eocd, 16, offset);
  const out = new Uint8Array(offset + cdSize + 22);
  let at = 0;
  for (const part of [...locals, ...centrals, eocd]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function makePe(machine: number, subsystem: number): Uint8Array {
  const b = new Uint8Array(512);
  b[0] = 0x4d;
  b[1] = 0x5a;
  w32(b, 0x3c, 0x80);
  b.set([0x50, 0x45, 0, 0], 0x80);
  w16(b, 0x84, machine);
  w16(b, 0x80 + 24, 0x20b);
  w16(b, 0x80 + 24 + 68, subsystem);
  return b;
}

function makeElf(machine: number, shoff: number, shentsize: number, shnum: number): Uint8Array {
  const b = new Uint8Array(64);
  b.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1], 0);
  w16(b, 18, machine);
  w32(b, 0x28, shoff);
  w16(b, 0x3a, shentsize);
  w16(b, 0x3c, shnum);
  return b;
}

function makeAsar(tree: object): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(tree));
  const b = new Uint8Array(16 + json.length);
  w32(b, 0, 4);
  w32(b, 4, json.length + 8);
  w32(b, 8, json.length + 4);
  w32(b, 12, json.length);
  b.set(json, 16);
  return b;
}

describe('readZipDirectory', () => {
  it('lê nomes UTF-8 com acento, tamanhos e o método de cada entrada', () => {
    const zip = makeZip([
      { name: 'Área de Trabalho/', data: new Uint8Array(0) },
      { name: 'resources/app.asar', data: Uint8Array.from([1, 2, 3]), method: 8 },
      { name: 'ação.txt', data: Uint8Array.from([9]), method: 0 },
    ]);
    const entries = readZipDirectory(zip);
    expect(entries.map((e) => e.name)).toEqual(['Área de Trabalho/', 'resources/app.asar', 'ação.txt']);
    expect(entries.map((e) => e.directory)).toEqual([true, false, false]);
    expect(entries[1]).toMatchObject({ method: 8, compressedSize: 3, size: 8 });
    expect(entries[2]!.method).toBe(0);
  });
  it('sem o bit de UTF-8 lê o nome como latin1', () => {
    const zip = makeZip([{ name: 'ação.txt', data: new Uint8Array(0), utf8: false }]);
    expect(readZipDirectory(zip)[0]!.name).toBe('ação.txt');
  });
  it('lança erro com zip inválido', () => {
    expect(() => readZipDirectory(new Uint8Array(40))).toThrow(/zip inválido/);
  });
});

describe('zipEntryData', () => {
  it('devolve os bytes depois do cabeçalho local', () => {
    const zip = makeZip([
      { name: 'a', data: Uint8Array.from([1, 2, 3]) },
      { name: 'b.bin', data: Uint8Array.from([7, 8, 9, 10]) },
    ]);
    const entries = readZipDirectory(zip);
    expect([...zipEntryData(zip, entries[0]!)]).toEqual([1, 2, 3]);
    expect([...zipEntryData(zip, entries[1]!)]).toEqual([7, 8, 9, 10]);
  });
});

describe('asarFileList', () => {
  it('lista os arquivos de pastas aninhadas e não as pastas', () => {
    const asar = makeAsar({ files: { 'package.json': { size: 1, offset: '0' }, out: { files: { main: { files: { 'main.js': { size: 1, offset: '1' } } }, renderer: { files: {} } } } } });
    expect(asarFileList(asar).sort()).toEqual(['out/main/main.js', 'package.json']);
  });
  it('lança erro se não é asar', () => {
    expect(() => asarFileList(new Uint8Array(32))).toThrow(/asar/);
  });
});

describe('peInfo', () => {
  it('x64 e arm64 de janela, x64 de console', () => {
    expect(peInfo(makePe(0x8664, 2))).toEqual({ format: 'pe', arch: 'x64', gui: true });
    expect(peInfo(makePe(0xaa64, 2))).toEqual({ format: 'pe', arch: 'arm64', gui: true });
    expect(peInfo(makePe(0x8664, 3))).toEqual({ format: 'pe', arch: 'x64', gui: false });
    expect(peInfo(makePe(0x14c, 2))!.arch).toBe('other');
  });
  it('null se não é PE', () => {
    expect(peInfo(new Uint8Array(512))).toBeNull();
    expect(peInfo(makeElf(0x3e, 0, 0, 0))).toBeNull();
  });
});

describe('elfInfo e elfEnd', () => {
  it('x86_64 e aarch64; elfEnd é o fim da tabela de seções', () => {
    expect(elfInfo(makeElf(0x3e, 1000, 64, 10))).toEqual({ format: 'elf', arch: 'x64', gui: null });
    expect(elfInfo(makeElf(0xb7, 1000, 64, 10))!.arch).toBe('arm64');
    expect(elfEnd(makeElf(0x3e, 1000, 64, 10))).toBe(1640);
    expect(elfInfo(makePe(0x8664, 2))).toBeNull();
  });
});

/**
 * Um PE32+ (ou PE32) mínimo com uma seção .rsrc: recursos do tipo 3 (RT_ICON, ids 1, 2 e 3) e 14 (RT_GROUP_ICON, ids 5 e 7; o 5 com
 * duas línguas). O grupo 5 aponta os ícones 1 (lado 16) e 2 (lado 256, gravado como 0); o 7 aponta o 3.
 */
function makeIconPe(opts: { plus?: boolean; noGroup?: boolean; badIcon?: boolean } = {}): Uint8Array {
  const plus = opts.plus ?? true;
  const RVA = 0x1000;
  const RAW = 0x400;
  const res = new Uint8Array(512);
  const rv = new DataView(res.buffer);
  const dir = (at: number, entries: { id: number; target: number; isDir: boolean }[]) => {
    rv.setUint16(at + 14, entries.length, true);
    entries.forEach((e, i) => {
      rv.setUint32(at + 16 + 8 * i, e.id, true);
      rv.setUint32(at + 20 + 8 * i, (e.isDir ? 0x80000000 : 0) | e.target, true);
    });
  };
  const leaf = (at: number, dataAt: number, size: number) => {
    rv.setUint32(at, RVA + dataAt, true);
    rv.setUint32(at + 4, size, true);
  };
  // diretórios
  dir(0, [{ id: 3, target: 32, isDir: true }, { id: 14, target: 144, isDir: true }]);
  dir(32, [1, 2, 3].map((id, i) => ({ id, target: 72 + 24 * i, isDir: true })));
  [1, 2, 3].forEach((_, i) => dir(72 + 24 * i, [{ id: 1033, target: 232 + 16 * i, isDir: false }]));
  dir(144, [{ id: 5, target: 176, isDir: true }, { id: 7, target: 208, isDir: true }]);
  dir(176, [{ id: 1033, target: 280, isDir: false }, { id: 1046, target: 296, isDir: false }]);
  dir(208, [{ id: 1033, target: 312, isDir: false }]);
  // dados
  const g5 = 328;
  const g5b = 362;
  const g7 = 396;
  const i1 = 416;
  const i2 = 420;
  const i3 = 428;
  leaf(232, i1, 4);
  leaf(248, i2, 8);
  leaf(264, i3, 3);
  leaf(280, g5, 34);
  leaf(296, g5b, 20);
  leaf(312, g7, 20);
  const group = (at: number, entries: { size: number; id: number }[]) => {
    rv.setUint16(at + 2, 1, true);
    rv.setUint16(at + 4, entries.length, true);
    entries.forEach((e, i) => {
      res[at + 6 + 14 * i] = e.size >= 256 ? 0 : e.size;
      res[at + 7 + 14 * i] = e.size >= 256 ? 0 : e.size;
      rv.setUint16(at + 10 + 14 * i, 32, true);
      rv.setUint16(at + 18 + 14 * i, e.id, true);
    });
  };
  group(g5, [{ size: 16, id: 1 }, { size: 256, id: 2 }]);
  group(g5b, [{ size: 48, id: 3 }]);
  group(g7, [{ size: 32, id: 3 }]);
  res.set([1, 2, 3, 4], i1);
  res.set([5, 6, 7, 8, 9, 10, 11, 12], i2);
  res.set([13, 14, 15], i3);
  if (opts.badIcon) rv.setUint32(248 + 4, 100000, true);
  const optionalSize = plus ? 240 : 224;
  const out = new Uint8Array(RAW + res.length);
  const v = new DataView(out.buffer);
  out[0] = 0x4d;
  out[1] = 0x5a;
  v.setUint32(0x3c, 0x80, true);
  out.set([0x50, 0x45, 0, 0], 0x80);
  v.setUint16(0x84, 0x8664, true);
  v.setUint16(0x86, 1, true);
  v.setUint16(0x94, optionalSize, true);
  const opt = 0x98;
  v.setUint16(opt, plus ? 0x20b : 0x10b, true);
  v.setUint32(opt + (plus ? 112 : 96) + 16, opts.noGroup ? 0 : RVA, true);
  const sec = opt + optionalSize;
  out.set([0x2e, 0x72, 0x73, 0x72, 0x63], sec);
  v.setUint32(sec + 8, res.length, true);
  v.setUint32(sec + 12, RVA, true);
  v.setUint32(sec + 16, res.length, true);
  v.setUint32(sec + 20, RAW, true);
  out.set(res, RAW);
  return out;
}

describe('peIconGroup', () => {
  it('peIconGroup lê o primeiro grupo de ícones de um PE32+ montado no teste (duas línguas, dois grupos, 256 gravado como 0)', () => {
    for (const plus of [true, false]) {
      const images = peIconGroup(makeIconPe({ plus }))!;
      expect(images.map((i) => i.size)).toEqual([16, 256]);
      expect([...images[0]!.bytes]).toEqual([1, 2, 3, 4]);
      expect([...images[1]!.bytes]).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
    }
  });
  it('peIconGroup devolve null sem recursos, sem grupo e com ponteiro fora do arquivo', () => {
    expect(peIconGroup(new Uint8Array(512))).toBeNull();
    expect(peIconGroup(makeIconPe({ noGroup: true }))).toBeNull();
    expect(peIconGroup(makePe(0x8664, 2))).toBeNull();
    expect(peIconGroup(makeIconPe().subarray(0, 0x300))).toBeNull();
    expect(peIconGroup(makeIconPe().subarray(0, 0x90))).toBeNull();
  });
  it('peIconGroup: o ícone com tamanho que passa do fim torna o grupo ilegível', () => {
    expect(peIconGroup(makeIconPe({ badIcon: true }))).toBeNull();
  });
});

describe('zipEndRecord, zipCentralEntries e zipLocalDataStart (o zip lido pelo fim, sem ele inteiro na memória)', () => {
  const zip = makeZip([
    { name: 'Flush.exe', data: Uint8Array.from([1, 2, 3]) },
    { name: 'ação.txt', data: Uint8Array.from([9, 8]) },
  ]);

  it('o EOCD do fim dá o diretório central e as entradas saem dos bytes dele', () => {
    const tail = zip.subarray(Math.max(0, zip.length - 65557));
    const end = zipEndRecord(tail)!;
    expect(end.count).toBe(2);
    const entries = zipCentralEntries(zip.subarray(end.cdOffset, end.cdOffset + end.cdSize), end.count);
    expect(entries).toEqual(readZipDirectory(zip));
    expect(entries.map((e) => e.name)).toEqual(['Flush.exe', 'ação.txt']);
  });

  it('sem EOCD, ou com zip64 (0xFFFF/0xFFFFFFFF), devolve null', () => {
    expect(zipEndRecord(new Uint8Array(40))).toBeNull();
    const z64 = Uint8Array.from(zip);
    w16(z64, z64.length - 22 + 10, 0xffff);
    expect(zipEndRecord(z64)).toBeNull();
    const z64b = Uint8Array.from(zip);
    w32(z64b, z64b.length - 22 + 16, 0xffffffff);
    expect(zipEndRecord(z64b)).toBeNull();
  });

  it('zipCentralEntries lança com diretório danificado ou cortado', () => {
    expect(() => zipCentralEntries(new Uint8Array(10), 1)).toThrow(/zip inválido/);
    const end = zipEndRecord(zip)!;
    const cd = Uint8Array.from(zip.subarray(end.cdOffset, end.cdOffset + end.cdSize));
    expect(() => zipCentralEntries(cd.subarray(0, 50), 2)).toThrow(/zip inválido/);
    w32(cd, 0, 0);
    expect(() => zipCentralEntries(cd, 2)).toThrow(/zip inválido/);
  });

  it('zipLocalDataStart acha onde começam os dados pelos 30 bytes do cabeçalho local', () => {
    const entries = readZipDirectory(zip);
    for (const e of entries) {
      const start = zipLocalDataStart(zip.subarray(e.localOffset, e.localOffset + 30), e);
      expect([...zip.subarray(start, start + e.compressedSize)]).toEqual([...zipEntryData(zip, e)]);
    }
    expect(() => zipLocalDataStart(new Uint8Array(30), entries[0]!)).toThrow(/cabeçalho local/);
  });
});
