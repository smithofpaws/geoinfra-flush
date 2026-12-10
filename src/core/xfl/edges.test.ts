import { describe, expect, it } from 'vitest';
import { parseXflEdges, xflNumber, type XflSegment } from './edges';

const T = 256;
const seg = (fx: number, fy: number, tx: number, ty: number, control: [number, number] | null = null): XflSegment => ({
  from: [fx * T, fy * T],
  control: control ? [control[0] * T, control[1] * T] : null,
  to: [tx * T, ty * T],
});

describe('parseXflEdges: um caso por comando', () => {
  it('! e |', () => {
    expect(parseXflEdges('!400 400|1600 400|1600 1200')).toEqual({ segments: [seg(400, 400, 1600, 400), seg(1600, 400, 1600, 1200)], unknown: false });
  });
  it('/ é reta como |', () => {
    expect(parseXflEdges('!0 0/100 0').segments).toEqual([seg(0, 0, 100, 0)]);
  });
  it('[ e ] são curvas (controle, ponto)', () => {
    expect(parseXflEdges('!0 0[50 -50 100 0').segments).toEqual([seg(0, 0, 100, 0, [50, -50])]);
    expect(parseXflEdges('!0 0]50 -50 100 0').segments).toEqual([seg(0, 0, 100, 0, [50, -50])]);
  });
  it('retas e curvas encadeiam sem ! entre elas', () => {
    expect(parseXflEdges('!0 0|10 0[20 5 30 0|30 10').segments).toEqual([seg(0, 0, 10, 0), seg(10, 0, 30, 0, [20, 5]), seg(30, 0, 30, 10)]);
  });
  it('! no meio começa outro trecho em qualquer ponto', () => {
    expect(parseXflEdges('!0 0|10 0!50 50|60 50').segments).toEqual([seg(0, 0, 10, 0), seg(50, 50, 60, 50)]);
  });
  it('! sem nada depois é ponto solto, sem trecho', () => {
    expect(parseXflEdges('!5 5')).toEqual({ segments: [], unknown: false });
    expect(parseXflEdges('')).toEqual({ segments: [], unknown: false });
  });
  it('S<n> ignorado', () => {
    expect(parseXflEdges('!0 0|10 0S1|20 0S4 |30 0S7').segments).toEqual([seg(0, 0, 10, 0), seg(10, 0, 20, 0), seg(20, 0, 30, 0)]);
    expect(parseXflEdges('!0 0S6|10 0').unknown).toBe(false);
  });
  it('espaços, tabulação e quebra de linha', () => {
    const r = parseXflEdges('!0 \t 0\n|10\n\n0  |  10   10\r\n');
    expect(r).toEqual({ segments: [seg(0, 0, 10, 0), seg(10, 0, 10, 10)], unknown: false });
  });
  it('#- e caractere estranho: o resto cai, unknown', () => {
    expect(parseXflEdges('!0 0|10 0X|20 0')).toEqual({ segments: [seg(0, 0, 10, 0)], unknown: true });
    expect(parseXflEdges('!0 0|10 0|#-7D0 5|30 0')).toEqual({ segments: [seg(0, 0, 10, 0)], unknown: true });
    expect(parseXflEdges('|10 0').unknown).toBe(true);
    expect(parseXflEdges('!0 0|10')).toEqual({ segments: [], unknown: true });
    expect(parseXflEdges('!0 0|99999999999 0').unknown).toBe(true);
    expect(parseXflEdges('!0 0|1 2 3').unknown).toBe(true);
  });
});

describe('xflNumber', () => {
  it('decimal: 1/256 cortado (2000,05 → +12; 2000,999 → +255; +2000; -0.5)', () => {
    expect(xflNumber('2000')).toBe(2000 * T);
    expect(xflNumber('2000.05')).toBe(2000 * T + 12);
    expect(xflNumber('2000.999')).toBe(2000 * T + 255);
    expect(xflNumber('2000.0001')).toBe(2000 * T);
    expect(xflNumber('+2000')).toBe(2000 * T);
    expect(xflNumber('-0.5')).toBe(-128);
    expect(xflNumber('.5')).toBe(128);
    expect(xflNumber('5.')).toBe(5 * T);
    expect(xflNumber('-480')).toBe(-480 * T);
  });
  it('hexadecimal posicional (#7D0.8, #7D0.08, #7D0.FF, #7D0.4C, minúsculas, #FFFFF)', () => {
    expect(xflNumber('#7D0')).toBe(2000 * T);
    expect(xflNumber('#7D0.8')).toBe(2000 * T + 128);
    expect(xflNumber('#7D0.80')).toBe(2000 * T + 128);
    expect(xflNumber('#7D0.08')).toBe(2000 * T + 8);
    expect(xflNumber('#7D0.FF')).toBe(2000 * T + 255);
    expect(xflNumber('#7D0.4C')).toBe(2000 * T + 76);
    expect(xflNumber('#7d0.4c')).toBe(2000 * T + 76);
    expect(xflNumber('#FFFFF')).toBe(1048575 * T);
    expect(xflNumber('#11.3')).toBe(17 * T + 48);
  });
  it('inválidos', () => {
    for (const t of ['#-7D0', '#', '', 'abc', '--1', '1.2.3', '1e5', '+', '#G1']) expect(xflNumber(t), t).toBeNull();
  });
});
