import { describe, expect, it } from 'vitest';
import { HEADER_ZEROS, NEWEST_HEADER_OF_BODY, readFlaHeader, SCENE_CLASS, type FlaBodyVersion } from './header';

/** Um Contents sintético: versão, zeros, a classe das cenas e o byte do corpo. */
function contents(version: number, zeros: number, body: number): Uint8Array {
  return Uint8Array.from([version & 0xff, version >> 8, ...new Array<number>(zeros).fill(0), ...SCENE_CLASS, body, 1, 0x50, 0]);
}

describe('cabeçalho do Contents', () => {
  it('cabeçalho 0x0143 com 25 zeros e corpo 0x18 dá o formato (sceneListAt 27)', () => {
    expect(readFlaHeader(contents(0x0143, 25, 0x18))).toEqual({ ok: true, format: { version: 0x0143, zeros: 25, sceneListAt: 27, body: 0x18 } });
  });
  it('o cabeçalho mais velho (0x013f, 21 zeros, corpo 0x17) e o mais novo (0x0147, 29 zeros, corpo 0x19)', () => {
    expect(readFlaHeader(contents(0x013f, 21, 0x17))).toMatchObject({ ok: true, format: { zeros: 21, sceneListAt: 23, body: 0x17 } });
    expect(readFlaHeader(contents(0x0147, 29, 0x19))).toMatchObject({ ok: true, format: { zeros: 29, sceneListAt: 31, body: 0x19 } });
  });
  it('cabeçalho 0x0138 com 17 zeros e corpo 0x16 dá o formato (sceneListAt 19)', () => {
    expect(readFlaHeader(contents(0x0138, 17, 0x16))).toEqual({ ok: true, format: { version: 0x0138, zeros: 17, sceneListAt: 19, body: 0x16 } });
  });
  it('menos de 2 bytes é outra versão; sem classe de cena, formato inesperado', () => {
    expect(readFlaHeader(new Uint8Array(1))).toMatchObject({ ok: false, reason: 'other-version' });
    expect(readFlaHeader(contents(0x0147, 29, 0x19).subarray(0, 10))).toMatchObject({ ok: false, reason: 'unexpected-format', offset: 10 });
    const broken = contents(0x0147, 29, 0x19).slice();
    broken[10] = 1;
    expect(readFlaHeader(broken)).toMatchObject({ ok: false, reason: 'unexpected-format', offset: 10 });
  });
});

describe('zeros por faixa, corpo 0x16 a 0x19 e antes de 0x0136: outra versão', () => {
  const bodies = [0x15, 0x16, 0x17, 0x18, 0x19, 0x1a];
  for (let version = 0x0134; version <= 0x0148; version++) {
    for (const zeros of [17, 21, 25, 29]) {
      for (const body of bodies) {
        const band = HEADER_ZEROS.find((b) => version >= b.from && version <= b.to);
        const expected = !band
          ? 'other-version'
          : band.zeros !== zeros
            ? 'unexpected-format'
            : body < 0x16
              ? 'other-version'
              : body > 0x19 || version > NEWEST_HEADER_OF_BODY[body as FlaBodyVersion]
                ? 'unexpected-format'
                : 'ok';
        it(`0x${version.toString(16)} + ${zeros} zeros + corpo 0x${body.toString(16)}: ${expected}`, () => {
          const verdict = readFlaHeader(contents(version, zeros, body));
          expect(verdict.ok ? 'ok' : verdict.reason).toBe(expected);
        });
      }
    }
  }
  it('as faixas de versão: 17 de 0x0136 a 0x0139, 21 de 0x013a a 0x013f, 25, 29; a mais nova de cada corpo', () => {
    expect(HEADER_ZEROS.map((b) => [b.from, b.to, b.zeros])).toEqual([[0x0136, 0x0139, 17], [0x013a, 0x013f, 21], [0x0140, 0x0143, 25], [0x0144, 0x0147, 29]]);
    expect(NEWEST_HEADER_OF_BODY).toEqual({ 0x16: 0x0139, 0x17: 0x013f, 0x18: 0x0144, 0x19: 0x0147 });
  });
});

describe('ArchiveReader.version', () => {
  it('devolve o byte quando conhecido e falha com a posição quando não', async () => {
    const { ArchiveReader } = await import('./archive');
    const r = new ArchiveReader(new Uint8Array([0x17, 0x99]));
    expect(r.version('registro', [0x17, 0x18])).toBe(0x17);
    expect(() => r.version('registro', [0x17, 0x18])).toThrow(/registro: versão 0x99 desconhecida/);
  });
});
