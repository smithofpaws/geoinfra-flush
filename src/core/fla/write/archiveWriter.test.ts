import { describe, expect, it } from 'vitest';
import { ArchiveReader } from '../archive';
import { ArchiveWriter, FlaWriteError } from './archiveWriter';

describe('ArchiveWriter', () => {
  it('primitivos, CString (curta, de u16 e de u32) e cor voltam como o ArchiveReader lê', () => {
    const w = new ArchiveWriter();
    w.u8(7);
    w.u16(0xabcd);
    w.i16(-5);
    w.u32(0xdeadbeef);
    w.i32(-123456);
    w.f64(1.5);
    w.cstring('Camada ação');
    w.cstring('x'.repeat(300));
    w.cstring('y'.repeat(70000));
    w.color('#336699');
    w.color('#33669980');
    const r = new ArchiveReader(w.finish());
    expect([r.u8(), r.u16(), r.i16(), r.u32(), r.i32(), r.f64()]).toEqual([7, 0xabcd, -5, 0xdeadbeef, -123456, 1.5]);
    expect(r.cstring()).toBe('Camada ação');
    expect(r.cstring()).toBe('x'.repeat(300));
    expect(r.cstring()).toBe('y'.repeat(70000));
    expect(r.color()).toBe('#336699');
    expect(r.color()).toBe('#33669980');
    expect(r.remaining).toBe(0);
  });
  it('matriz: a..d a 1/65536 e tx, ty ao twip', () => {
    const w = new ArchiveWriter();
    w.matrix([0.5, -0.25, 1 / 3, 2, 100.4, -7.6]);
    const m = new ArchiveReader(w.finish()).matrix();
    expect(m[0]).toBe(0.5);
    expect(m[1]).toBe(-0.25);
    expect(m[2]).toBeCloseTo(1 / 3, 4);
    expect(m.slice(4)).toEqual([100, -8]);
    expect(() => new ArchiveWriter().matrix([1, 0, 0, 1, 3e9, 0])).toThrow(FlaWriteError);
  });
  it('marcas, referências e CString no mesmo contador do ArchiveReader', () => {
    const w = new ArchiveWriter();
    const a = w.newObject('CPicLayer');
    w.u8(5);
    const b = w.newObject('CPicFrame');
    const c = w.newObject('CPicFrame');
    w.ref(a);
    w.nullObject();
    expect([a, b, c]).toEqual([2, 4, 5]);
    const r = new ArchiveReader(w.finish());
    expect(r.objectTag()).toEqual({ kind: 'new', className: 'CPicLayer', index: 2 });
    r.u8();
    r.bind(2, 'camada');
    expect(r.objectTag()).toEqual({ kind: 'new', className: 'CPicFrame', index: 4 });
    expect(r.objectTag()).toEqual({ kind: 'new', className: 'CPicFrame', index: 5 });
    expect(r.objectTag()).toEqual({ kind: 'ref', index: 2, target: 'camada' });
    expect(r.objectTag()).toEqual({ kind: 'null' });
  });
  it('streamName: u8 tamanho e UTF-16, sem o prefixo da CString', () => {
    const w = new ArchiveWriter();
    w.streamName('P 1 1');
    expect(Array.from(w.finish())).toEqual([5, 0x50, 0, 0x20, 0, 0x31, 0, 0x20, 0, 0x31, 0]);
  });
  it('valores fora do campo e cor mal escrita lançam FlaWriteError', () => {
    expect(() => new ArchiveWriter().i16(40000)).toThrow(FlaWriteError);
    expect(() => new ArchiveWriter().i32(2 ** 31)).toThrow(FlaWriteError);
    expect(() => new ArchiveWriter().color('red')).toThrow(FlaWriteError);
  });

  /** Escritor com a classe CA no índice 1 e o contador em `until` (objetos de CA de 16 bits no meio). */
  const filled = (until: number): ArchiveWriter => {
    const w = new ArchiveWriter();
    w.newObject('CA'); // classe 1, objeto 2: o contador fica em 3
    for (let i = 3; i < until; i++) w.newObject('CA');
    return w;
  };
  it('índice grande: classe já vista e referência a partir de 0x7FFF saem como 7fff + u32, até 0x7FFE em 16 bits, e o ArchiveReader relê no mesmo contador', () => {
    const tail = (w: ArchiveWriter, from: number): number[] => Array.from(w.finish().subarray(from));
    // Classe no índice 0x7FFE: ainda 16 bits (fe ff), o objeto de classe nova fica no 0x7FFF.
    const a = filled(0x7ffe);
    expect(a.newObject('CB')).toBe(0x7fff);
    const aAt = a.size;
    expect(a.newObject('CB')).toBe(0x8000);
    expect(tail(a, aAt)).toEqual([0xfe, 0xff]);
    // Classe no índice 0x7FFF: marca longa 7fff + (0x80000000 | índice).
    const b = filled(0x7fff);
    expect(b.newObject('CLonga')).toBe(0x8000);
    const bAt = b.size;
    expect(b.newObject('CLonga')).toBe(0x8001);
    expect(tail(b, bAt)).toEqual([0xff, 0x7f, 0xff, 0x7f, 0x00, 0x80]);
    // Referências: 0x7FFE em 16 bits, 0x7FFF e 0x8000 em 32.
    const refAt = b.size;
    b.ref(0x7ffe);
    b.ref(0x7fff);
    b.ref(0x8000);
    expect(tail(b, refAt)).toEqual([0xfe, 0x7f, 0xff, 0x7f, 0xff, 0x7f, 0x00, 0x00, 0xff, 0x7f, 0x00, 0x80, 0x00, 0x00]);
    // O leitor relê tudo com o mesmo contador.
    const r = new ArchiveReader(b.finish());
    for (let i = 0; i < 0x7ffd; i++) r.objectTag();
    expect(r.objectTag()).toMatchObject({ kind: 'new', className: 'CLonga', index: 0x8000 });
    expect(r.objectTag()).toMatchObject({ kind: 'new', className: 'CLonga', index: 0x8001 });
    r.bind(0x7ffe, 'x');
    r.bind(0x7fff, 'y');
    r.bind(0x8000, 'z');
    expect(r.objectTag()).toMatchObject({ kind: 'ref', index: 0x7ffe, target: 'x' });
    expect(r.objectTag()).toMatchObject({ kind: 'ref', index: 0x7fff, target: 'y' });
    expect(r.objectTag()).toMatchObject({ kind: 'ref', index: 0x8000, target: 'z' });
    expect(r.remaining).toBe(0);
  });
  it('ref a índice não escrito ou fora de 1..0x7FFFFFFF lança FlaWriteError', () => {
    const w = new ArchiveWriter();
    w.newObject('CPicLayer'); // índices 1 e 2
    expect(() => w.ref(3)).toThrow(FlaWriteError);
    expect(() => w.ref(0)).toThrow(FlaWriteError);
    expect(() => w.ref(1.5)).toThrow(FlaWriteError);
    expect(() => w.ref(0x80000000)).toThrow(FlaWriteError);
    expect(() => w.ref(2)).not.toThrow();
  });
});
