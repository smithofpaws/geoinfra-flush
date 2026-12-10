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
});
