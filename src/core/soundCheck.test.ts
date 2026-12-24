import { describe, expect, it } from 'vitest';
import { compareRecording, mixExpected, placeBlocks, soundBursts, type ExpectedSound, type WavSource, audibleFrom, slideVisitSounds } from './soundCheck';

const RATE = 44100;
const tone = (hz: number, channels: 1 | 2): WavSource => {
  const samples = new Uint8Array(22050 * channels * 2);
  const view = new DataView(samples.buffer);
  for (let i = 0; i < 22050; i++) {
    for (let ch = 0; ch < channels; ch++) view.setInt16((i * channels + ch) * 2, Math.round(8000 * Math.sin((2 * Math.PI * hz * (ch + 1) * i * (1 + i / 30000)) / 22050)), true);
  }
  return { rateHz: 22050, bits: 16, channels, samples };
};
const files = new Map([['a', tone(300, 1)], ['b', tone(700, 2)]]);
const a: ExpectedSound = { file: 'a', at: 0, from: 0, seconds: 0.5 };
const b: ExpectedSound = { file: 'b', at: 0.7, from: 0.1, seconds: 0.4 };
const expected = mixExpected([a, b], files, RATE);
const edges = [0, 0.5, 0.7, 1.1];

/** A gravação começa antes do primeiro som e segue depois do último. */
const record = (mix: readonly [Float32Array, Float32Array], lead = 5000): [Float32Array, Float32Array] => {
  const out: [Float32Array, Float32Array] = [new Float32Array(mix[0].length + lead + 3000), new Float32Array(mix[0].length + lead + 3000)];
  out[0].set(mix[0], lead);
  out[1].set(mix[1], lead);
  return out;
};
const check = (sounds: ExpectedSound[]) => compareRecording(record(mixExpected(sounds, files, RATE)), expected, RATE, edges);

describe('a comparação da gravação', () => {
  it('aceita a própria mistura deslocada', () => {
    const r = compareRecording(record(expected), expected, RATE, edges);
    expect(r.problem).toBeNull();
    expect(r.offsetSamples).toBe(5000);
  });

  it('reprova um som 10 ms fora do tempo', () => {
    expect(check([a, { ...b, at: 0.71 }]).ok).toBe(false);
  });

  it('reprova um som a mais, a menos, do ponto errado e o canal trocado', () => {
    expect(check([a, b, { ...a, at: 0.6, seconds: 0.05 }]).ok).toBe(false);
    expect(check([a]).ok).toBe(false);
    expect(check([a, { ...b, from: 0.12 }]).ok).toBe(false);
    expect(compareRecording(record([expected[1], expected[0]]), expected, RATE, edges).ok).toBe(false);
  });

  it('o trecho ignorado não conta, o resto sim', () => {
    const cut = mixExpected([a, { ...b, seconds: 0.1 }], files, RATE);
    expect(compareRecording(record(expected), cut, RATE, edges).ok).toBe(false);
    expect(compareRecording(record(expected), cut, RATE, edges, [[0.79, 1.2]]).ok).toBe(true);
    expect(compareRecording(record(expected), cut, RATE, edges, [[0.9, 1.2]]).ok).toBe(false);
  });

  it('conta os trechos separados por silêncio', () => {
    expect(soundBursts(record(expected), RATE)).toBe(2);
    expect(soundBursts([new Float32Array(100), new Float32Array(100)], RATE)).toBe(0);
  });

  it('silêncio esperado', () => {
    const none = mixExpected([], files, RATE);
    expect(compareRecording([new Float32Array(100), new Float32Array(100)], none, RATE).ok).toBe(true);
    expect(compareRecording(record(expected), none, RATE).ok).toBe(false);
  });
});

describe('a mistura com trecho e volume', () => {
  it('a mistura esperada com trecho, repetição e volume', () => {
    // 10 amostras por segundo da taxa: a saída na mesma taxa lê amostra por amostra.
    const samples = new Uint8Array(new Int16Array(Array.from({ length: 22050 }, (_, i) => (i % 2 === 0 ? 8192 : 16384))).buffer);
    const one = new Map<string, WavSource>([['a', { rateHz: 22050, bits: 16, channels: 1, samples }]]);
    const clip: [number, number] = [1 / 22050, 3 / 22050];
    const [left, right] = mixExpected([{ file: 'a', at: 0, from: 0, seconds: 6 / 22050, clip, envelope: [[0, 1, 0], [2 / 22050, 0, 1]] }], one, 22050);
    // Trecho [amostra 1, amostra 3) três vezes; o volume não recomeça.
    expect([...left]).toEqual([0.5, 0.125, 0, 0, 0, 0]);
    expect([...right]).toEqual([0, 0.125, 0.5, 0.25, 0.5, 0.25]);
  });
});

describe('a gravação com amostra perdida', () => {
  /** A gravação com os trechos `lost` zerados. */
  const holed = (lost: readonly (readonly [number, number])[], lead = 5000): [Float32Array, Float32Array] => {
    const out = record(expected, lead);
    for (const [from, to] of lost) for (const ch of out) ch.fill(0, from, to);
    return out;
  };

  it('a janela com amostra perdida não conta', () => {
    // Um bloco no meio e os três primeiros blocos do som.
    for (const lost of [[[12000, 12128]], [[5000, 5384]]] as const) {
      expect(compareRecording(holed(lost), expected, RATE, edges).ok).toBe(false);
      const r = compareRecording(holed(lost), expected, RATE, edges, [], lost);
      expect(r.problem).toBeNull();
      expect(r.offsetSamples).toBe(5000);
    }
  });

  it('gravação com muita perda reprova', () => {
    const lost = [[12000, 15000]] as const;
    expect(compareRecording(holed(lost), expected, RATE, edges, [], lost).problem).toContain('perdeu');
  });
});

it('o que se ouve quando a saída abre no meio: o que acabou sai e o que soa entra no ponto', () => {
  const sounds = [
    { file: 'a', at: 0, from: 0, seconds: 1 },
    { file: 'b', at: 0, from: 0.5, seconds: 3 },
    { file: 'c', at: 2, from: 0, seconds: 1 },
  ];
  expect(audibleFrom(sounds, 1.25)).toEqual([
    { file: 'b', at: 1.25, from: 1.75, seconds: 1.75 },
    { file: 'c', at: 2, from: 0, seconds: 1 },
  ]);
  expect(audibleFrom(sounds, -1)).toEqual(sounds);
});

describe('o lugar dos blocos gravados', () => {
  it('um bloco com o número do anterior entra depois dele, sem buraco', () => {
    // Medido na página exportada: 1071, 1071, 1073, com o contador do gravador inteiro.
    expect(placeBlocks([1070, 1071, 1071, 1073].map((n) => n * 128), 128)).toEqual({ starts: [0, 128, 256, 384], length: 512, lost: [] });
  });

  it('um salto de verdade fica como trecho perdido', () => {
    expect(placeBlocks([0, 8, 9].map((n) => n * 128), 128)).toEqual({ starts: [0, 1024, 1152], length: 1280, lost: [[128, 1024]] });
  });

  it('nada gravado', () => {
    expect(placeBlocks([], 128)).toEqual({ starts: [], length: 0, lost: [] });
  });
});

describe('os sons de uma apresentação por chegada', () => {
  const visits = [{ at: 0, from: 0.2 }, { at: 2, from: 2.05 }, { at: 4, from: 4 }];
  const sound = (more: object) => ({ file: 'a.wav', at: 0, from: 0, seconds: 3, ...more });

  it('contam do começo da chegada e são cortados na chegada seguinte, na pedida ou em nenhuma', () => {
    expect(slideVisitSounds([sound({ visit: 1 }), sound({ visit: 2, at: 0.5, until: false }), sound({ visit: 1, until: 3 }), sound({})], visits)).toEqual([
      { file: 'a.wav', at: 0.2, from: 0, seconds: 1.8 },
      { file: 'a.wav', at: 2.55, from: 0, seconds: 3 },
      { file: 'a.wav', at: 0.2, from: 0, seconds: 3 },
      { file: 'a.wav', at: 0, from: 0, seconds: 3 },
    ]);
    expect(slideVisitSounds([sound({ visit: 3, at: -0.5 })], visits)[0]!.at).toBe(3.5);
    // Um quadro alcançado depois da chegada conta da imagem.
    expect(slideVisitSounds([sound({ visit: 2, at: 0.5, image: true })], visits)[0]!.at).toBe(2.5);
  });
});
