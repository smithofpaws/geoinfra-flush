import { describe, expect, it } from 'vitest';
import { readCfb } from '../cfb';
import { FlaWriteError } from './archiveWriter';
import { writeCfb } from './cfbWrite';

const bytesOf = (n: number, seed: number): Uint8Array => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);

function expectRoundTrip(streams: { name: string; bytes: Uint8Array }[]): void {
  const cfb = readCfb(writeCfb(streams));
  const names = cfb.entries.filter((e) => e.type === 'stream').map((e) => e.path).sort();
  expect(names).toEqual(streams.map((s) => s.name).sort());
  for (const s of streams) expect(Array.from(cfb.read(s.name))).toEqual(Array.from(s.bytes));
}

describe('writeCfb', () => {
  it('readCfb(writeCfb(s)): vazia', () => {
    expect(readCfb(writeCfb([])).entries).toEqual([{ path: '', type: 'root', size: 0 }]);
  });
  it('readCfb(writeCfb(s)): stream de 0 byte, de 1 byte e de 63, 64 e 65 bytes na mini stream', () => {
    expectRoundTrip([
      { name: 'Contents', bytes: new Uint8Array(0) },
      { name: 'a', bytes: bytesOf(1, 1) },
      { name: 'b', bytes: bytesOf(63, 2) },
      { name: 'c', bytes: bytesOf(64, 3) },
      { name: 'd', bytes: bytesOf(65, 4) },
    ]);
  });
  it('readCfb(writeCfb(s)): < 4096 e ≥ 4096 no mesmo arquivo, nos dois lados do corte', () => {
    expectRoundTrip([
      { name: 'Contents', bytes: bytesOf(25871, 5) },
      { name: 'P 1 1', bytes: bytesOf(4095, 6) },
      { name: 'S 1 1', bytes: bytesOf(4096, 7) },
      { name: 'S 2 2', bytes: bytesOf(279, 8) },
    ]);
  });
  it('readCfb(writeCfb(s)): 300 streams (vários setores de diretório, FAT e MiniFAT)', () => {
    const streams = Array.from({ length: 300 }, (_, i) => ({ name: `S ${i + 1} ${i + 1}`, bytes: bytesOf(10 + ((i * 97) % 6000), i) }));
    expectRoundTrip(streams);
  });
  it('readCfb(writeCfb(s)): arquivo com mais de 109 setores de FAT (DIFAT)', () => {
    expectRoundTrip([
      { name: 'Contents', bytes: bytesOf(8_000_000, 9) },
      { name: 'P 1 1', bytes: bytesOf(500, 10) },
    ]);
  });
  it('os mesmos bytes para o mesmo conjunto, em qualquer ordem de entrada', () => {
    const a = [
      { name: 'Contents', bytes: bytesOf(5000, 1) },
      { name: 'P 1 1', bytes: bytesOf(100, 2) },
    ];
    expect(Array.from(writeCfb(a))).toEqual(Array.from(writeCfb([...a].reverse())));
  });
  it('lança FlaWriteError com nome repetido, longo demais ou vazio', () => {
    const empty = new Uint8Array(1);
    expect(() => writeCfb([{ name: 'x', bytes: empty }, { name: 'X', bytes: empty }])).toThrow(FlaWriteError);
    expect(() => writeCfb([{ name: 'x'.repeat(32), bytes: empty }])).toThrow(FlaWriteError);
    expect(() => writeCfb([{ name: '', bytes: empty }])).toThrow(FlaWriteError);
  });
});
