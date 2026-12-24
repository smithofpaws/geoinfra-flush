import { describe, expect, it } from 'vitest';
import { ArchiveReader, FlaReadError, LONG_INDEX_MARK, rawObjectTag } from './archive';

const u32 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

describe('rawObjectTag', () => {
  it('nulo, classe nova, classe e referência de 16 bits', () => {
    expect(rawObjectTag(Uint8Array.of(0, 0), 0)).toEqual({ kind: 'null', size: 2 });
    expect(rawObjectTag(Uint8Array.of(0xff, 0xff), 0)).toEqual({ kind: 'newClass', size: 2 });
    expect(rawObjectTag(Uint8Array.of(0x03, 0x80), 0)).toEqual({ kind: 'class', classIndex: 3, size: 2 });
    expect(rawObjectTag(Uint8Array.of(0xfe, 0xff), 0)).toEqual({ kind: 'class', classIndex: 0x7ffe, size: 2 });
    expect(rawObjectTag(Uint8Array.of(0xfe, 0x7f), 0)).toEqual({ kind: 'ref', index: 0x7ffe, size: 2 });
    expect(rawObjectTag(Uint8Array.of(0x09, 0x00), 0)).toEqual({ kind: 'ref', index: 9, size: 2 });
  });
  it('0x7FFF + u32: referência; com o bit 31, objeto de classe já vista; ff ff nunca é a classe 0x7FFF', () => {
    expect(LONG_INDEX_MARK).toBe(0x7fff);
    expect(rawObjectTag(Uint8Array.of(0xff, 0x7f, ...u32(0xb96a)), 0)).toEqual({ kind: 'ref', index: 0xb96a, size: 6 });
    expect(rawObjectTag(Uint8Array.of(0xff, 0x7f, ...u32(0x7fff)), 0)).toEqual({ kind: 'ref', index: 0x7fff, size: 6 });
    expect(rawObjectTag(Uint8Array.of(0xff, 0x7f, ...u32(0x80000000 + 0x7fff)), 0)).toEqual({ kind: 'class', classIndex: 0x7fff, size: 6 });
    expect(rawObjectTag(Uint8Array.of(0xff, 0x7f, ...u32(0x80000000 + 40000)), 0)).toEqual({ kind: 'class', classIndex: 40000, size: 6 });
    expect(rawObjectTag(Uint8Array.of(0xff, 0xff, 0, 0, 0, 0), 0)).toEqual({ kind: 'newClass', size: 2 });
  });
  it('lê no deslocamento pedido e devolve null quando os bytes acabam antes da marca inteira', () => {
    expect(rawObjectTag(Uint8Array.of(9, 9, 0x05, 0x00), 2)).toEqual({ kind: 'ref', index: 5, size: 2 });
    expect(rawObjectTag(Uint8Array.of(0x05), 0)).toBeNull();
    expect(rawObjectTag(Uint8Array.of(0xff, 0x7f, 1, 0, 0), 0)).toBeNull();
    expect(rawObjectTag(Uint8Array.of(0xff, 0x7f), 0)).toBeNull();
  });
});

describe('ArchiveReader.objectTag e o índice grande', () => {
  it('0x7FFF + u32 é referência; com o bit 31, objeto de classe já vista; 0x7FFE ainda em 16 bits; ff ff nunca é a classe 0x7FFF', () => {
    // 0x3FFF classes novas ocupam os índices 1..0x7FFE (cada uma, classe e objeto, gasta dois); o último objeto é 0x7FFE.
    const r = new ArchiveReader(Uint8Array.from([0xfe, 0x7f, 0xff, 0x7f, ...u32(0x7ffe)]));
    for (let i = 0; i < 0x3fff; i++) r.registerClass(`C${i}`);
    expect(r.classIndex('C0')).toBe(1);
    expect(r.classIndex('C16382')).toBe(0x7ffd);
    r.bind(0x7ffe, 'alvo');
    // Referência de 16 bits ao último índice curto; a de 32 bits ao mesmo objeto.
    const curta = r.objectTag();
    expect(curta).toEqual({ kind: 'ref', index: 0x7ffe, target: 'alvo' });
    const longa = r.objectTag();
    expect(longa).toEqual({ kind: 'ref', index: 0x7ffe, target: 'alvo' });
    expect(r.pos).toBe(8);
  });
  it('objeto de classe já vista cujo índice é 0x7FFF vem como 7fff + u32 e conta no contador', () => {
    const bytes = [0xff, 0x7f, ...u32(0x80000000 + 0x7fff), 0xff, 0x7f, ...u32(0x80000000 + 0x7fff)];
    const r = new ArchiveReader(Uint8Array.from(bytes));
    // 0x7FFF é ímpar: a classe fica no índice 0x7FFF se o contador estiver ali antes de registrá-la.
    for (let i = 0; i < 0x3fff; i++) r.registerClass(`C${i}`);
    r.registerClass('CLonga');
    expect(r.classIndex('CLonga')).toBe(0x7fff);
    const a = r.objectTag();
    expect(a).toMatchObject({ kind: 'new', className: 'CLonga', index: 0x8001 });
    const b = r.objectTag();
    expect(b).toMatchObject({ kind: 'new', className: 'CLonga', index: 0x8002 });
    expect(r.pos).toBe(12);
  });
  it('classe curta de 16 bits continua depois da fronteira', () => {
    const r = new ArchiveReader(Uint8Array.of(0x01, 0x80));
    r.registerClass('CPrimeira');
    for (let i = 0; i < 0x4000; i++) r.registerClass(`C${i}`);
    expect(r.objectTag()).toMatchObject({ kind: 'new', className: 'CPrimeira' });
  });
});

describe('ArchiveReader.objectTag: marcas inválidas', () => {
  it('marca longa cortada no fim da stream lança FlaReadError no byte da marca', () => {
    const r = new ArchiveReader(Uint8Array.of(0, 0, 0xff, 0x7f, 1, 0));
    r.objectTag();
    expect(() => r.objectTag()).toThrow(FlaReadError);
    expect(r.pos).toBe(2);
    try {
      r.objectTag();
    } catch (e) {
      expect((e as FlaReadError).offset).toBe(2);
      expect((e as Error).message).toContain('Fim da stream');
    }
  });
  it('referência longa a objeto não lido e classe longa não vista lançam FlaReadError', () => {
    expect(() => new ArchiveReader(Uint8Array.of(0xff, 0x7f, ...u32(0xb96a))).objectTag()).toThrow(/Referência 47466 a objeto não lido/);
    expect(() => new ArchiveReader(Uint8Array.of(0xff, 0x7f, ...u32(0x80000000 + 40000))).objectTag()).toThrow(/fora das classes vistas/);
    expect(() => new ArchiveReader(Uint8Array.of(0x05, 0x00)).objectTag()).toThrow(FlaReadError);
    expect(() => new ArchiveReader(Uint8Array.of(0x05, 0x80)).objectTag()).toThrow(FlaReadError);
  });
});
