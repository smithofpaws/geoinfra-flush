import { describe, expect, it } from 'vitest';
import { compareRecording, mixExpected, placeBlocks, soundBursts, type ExpectedSound, type VisitSound, type WavSource, audibleFrom, slideVisitSounds, arrivalCuts, CUT_CEILING, CUT_FLOOR, fromFirstTurn, shiftLateStart, pageOpening, type OpeningTurn } from './soundCheck';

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

describe('o corte entre a imagem da chegada e o som', () => {
  // Uma saída que atrasa 0,17 s: o som de cada chegada sai 0,17 a 0,24 s depois da imagem.
  const output = { latency: 0.173, lead: 0.05 };
  const arrivals = [
    { at: 0.5, from: 0.68 },
    { at: 1.6, from: 1.838 },
  ];
  const sounds: ExpectedSound[] = [
    { file: 'a', at: 0.68, from: 0, seconds: 0.4 },
    { file: 'b', at: 1.838, from: 0, seconds: 0.4 },
  ];
  const edgesOf = (list: readonly ExpectedSound[]) => list.flatMap((s) => [s.at, s.at + s.seconds]);
  const heard = (played: ExpectedSound[]) => compareRecording(record(mixExpected(played, files, RATE)), mixExpected(sounds, files, RATE), RATE, edgesOf(sounds), arrivalCuts(arrivals, 0, output).cuts);

  it('a própria mistura passa', () => expect(heard(sounds).problem).toBeNull());

  it('som que falta reprova', () => expect(heard([sounds[0]!]).ok).toBe(false));

  it('som a mais reprova', () => expect(heard([...sounds, { file: 'a', at: 1.2, from: 0, seconds: 0.1 }]).ok).toBe(false));

  it('som 10 ms fora do instante reprova', () => expect(heard([sounds[0]!, { ...sounds[1]!, at: 1.848 }]).ok).toBe(false));

  it('o corte acompanha o atraso medido e não desce de 0,2 s', () => {
    const slow = arrivalCuts(arrivals, 0, output);
    expect(slow.limit).toBeCloseTo(0.173 + 0.05 + 2 / 60, 9);
    expect(slow.cuts).toEqual([[0.5, 0.68], [1.6, 1.838]]);
    expect(slow.problem).toBeNull();
    expect(slow.slow).toBe(false);
    expect(arrivalCuts(arrivals, 0, { latency: 0.02, lead: 0.05 }).limit).toBe(CUT_FLOOR);
  });

  it('chegada acima do limite reprova e diz qual', () => {
    const r = arrivalCuts([...arrivals, { at: 3, from: 3.3 }], 0, output);
    expect(r.cuts).toHaveLength(2);
    expect(r.problem).toBe('o som da chegada 3 saiu 0.300 s depois da imagem (limite 0.256 s)');
  });

  it('acima do teto a saída é lenta', () => {
    const r = arrivalCuts(arrivals, 0, { latency: 0.25, lead: 0.05 });
    expect(r.limit).toBeGreaterThan(CUT_CEILING);
    expect(r.slow).toBe(true);
  });

  it('chegada antes de a saída abrir não conta', () => {
    const r = arrivalCuts([{ at: 0, from: 1.67 }, ...arrivals.map((v) => ({ at: v.at + 2, from: v.from + 2 }))], 1.67, output);
    expect(r.problem).toBeNull();
    expect(r.cuts).toHaveLength(2);
  });
});

describe('o que a gravação não decide', () => {
  it('perda antes do primeiro som não conta; depois dele conta', () => {
    const recorded = record(expected);
    const size = Math.round(recorded[0].length * 0.03);
    const compare = (at: number) => compareRecording(recorded, expected, RATE, edges, [], [[at, at + size]]);
    expect(compare(100).problem).toBeNull();
    expect(compare(30000).problem).toMatch(/perdeu/);
  });

  const late: ExpectedSound = { file: 'a', at: 0.25, from: 0, seconds: 1.5, late: true };

  it('som atrasado aceita uma amostra do arquivo no primeiro trecho e reprova mais que isso', () => {
    // O motor o começa numa amostra inteira do arquivo: o primeiro segundo sai deslocado, o resto não.
    const played = record(mixExpected(shiftLateStart([late], 1, RATE), files, RATE));
    const nominal = mixExpected([late], files, RATE);
    const ends = [0.25, 1.75];
    expect(compareRecording(played, nominal, RATE, ends, [], [], 5000).ok).toBe(false);
    expect(compareRecording(played, mixExpected(shiftLateStart([late], 1, RATE), files, RATE), RATE, ends, [], [], 5000).problem).toBeNull();
    const far = record(mixExpected(shiftLateStart([late], 40, RATE), files, RATE));
    for (const d of [-1, 0, 1]) expect(compareRecording(far, mixExpected(shiftLateStart([late], d, RATE), files, RATE), RATE, ends, [], [], 5000).ok).toBe(false);
  });

  it('o primeiro trecho deslocado não deixa amostra errada na emenda', () => {
    const nominal = mixExpected([late], files, RATE)[0];
    const moved = mixExpected(shiftLateStart([late], 1, RATE), files, RATE)[0];
    const first = Math.round(0.25 * RATE);
    const seam = Math.round(1.25 * RATE);
    for (let n = first; n < seam - 1; n += 7) expect(moved[n - 1]).toBeCloseTo(nominal[n]!, 6);
    for (let n = seam; n < seam + 500; n++) expect(moved[n]).toBeCloseTo(nominal[n]!, 6);
    // As amostras até a emenda são as do som inteiro adiantado: não sobra buraco.
    const whole = mixExpected([{ ...late, at: 0.25 - 1 / RATE }], files, RATE)[0];
    for (let n = seam - 5; n < seam; n++) expect(moved[n]).toBeCloseTo(whole[n]!, 6);
    expect(shiftLateStart([{ ...late, late: undefined }], 1, RATE)).toEqual([{ ...late, late: undefined }]);
  });

  it('o som de um quadro alcançado antes de a saída aceitar som é esperado inteiro, à mesma distância da chegada', () => {
    const sound = (at: number): VisitSound => ({ file: 'a', at, from: 0, seconds: 1, visit: 1, image: true });
    const made = slideVisitSounds([sound(0), sound(0.1), sound(0.4)], [{ at: 1, from: 1.2 }], 0.09);
    expect(made.map((s) => +s.at.toFixed(9))).toEqual([1.2, 1.3, 1.4]);
    expect(made.map((s) => [s.from, s.seconds])).toEqual([[0, 1], [0, 1], [0, 1]]);
  });

  it('numa saída rápida o quadro seguinte é esperado no instante dele, marcado como atrasado', () => {
    const sound = (at: number): VisitSound => ({ file: 'a', at, from: 0, seconds: 1, visit: 1, image: true });
    const made = slideVisitSounds([sound(0), sound(0.1), sound(0.4)], [{ at: 1, from: 1.2 }], 0.05);
    expect(made.map((s) => [+s.at.toFixed(9), s.late])).toEqual([[1.2, undefined], [1.1, true], [1.4, undefined]]);
  });

  it('o som da primeira imagem começa na primeira volta', () => {
    const list: VisitSound[] = [
      { file: 'a', at: 0, from: 0, seconds: 30 },
      { file: 'a', at: 0, from: 0, seconds: 1, visit: 1, image: true },
      { file: 'a', at: 0, from: 0, seconds: 1, visit: 2 },
      { file: 'a', at: 0.5, from: 0, seconds: 1 },
    ];
    expect(fromFirstTurn(list, 0.003).map((s) => s.at)).toEqual([0.003, 0.003, 0, 0.5]);
    // O corte pela saída do slide fica onde estava.
    const [cut] = slideVisitSounds(fromFirstTurn([{ file: 'a', at: 0, from: 0, seconds: 30, visit: 1, image: true }], 0.003), [{ at: 0, from: 1 }, { at: 2, from: 2.2 }]);
    expect(cut!.at + cut!.seconds).toBeCloseTo(2, 9);
  });

  it('primeira volta fora da faixa não desloca', () => {
    const list: VisitSound[] = [{ file: 'a', at: 0, from: 0, seconds: 1 }];
    for (const delay of [-0.002, 0, 0.042]) expect(fromFirstTurn(list, delay)).toEqual(list);
  });
});

describe('a abertura do som da página medida', () => {
  /** A firme é −0,093996 s. O gesto aos 1000 ms; o som abre na volta 119,4 depois dele, com `error` s a mais e o começo em 0,2 s do contexto. */
  const FIRM = -0.093996;
  const turns = (error: number): OpeningTurn[] =>
    Array.from({ length: 90 }, (_, k) => {
      const now = 1000 + k * 16.7;
      // Até 130 ms o contexto fica parado; depois a leitura é a de verdade.
      const moving = now >= 1130;
      const stamp = moving ? { contextTime: now / 1000 - 1 + FIRM + 1, performanceTime: now } : { contextTime: 0.0001, performanceTime: 1008 };
      const open = now >= 1119;
      return { now, ...stamp, offset: open ? FIRM + error : null, since: open ? 1.2 : null };
    });

  it('a abertura medida diz quanto o som ficou fora e quanto esperou', () => {
    const got = pageOpening(1000, turns(0.04264))!;
    expect(got.off).toBeCloseTo(42.64, 6);
    // O começo (1,2 s do contexto) é ouvido quando performance.now + a diferença firme chega nele.
    expect(got.wait).toBeCloseTo((1.2 - FIRM) * 1000 - 1000, 6);
    expect(got.redone).toBe(0);
    expect(pageOpening(1000, turns(0))!.off).toBeCloseTo(0, 6);
  });

  it('conta a abertura desfeita e só o que se ouviu pesa no erro', () => {
    const redone = turns(0).map((t) => (t.offset !== null && t.now < 1150 ? { ...t, offset: FIRM + 0.04, since: 1.19 } : t));
    const got = pageOpening(1000, redone)!;
    expect(got.redone).toBe(1);
    expect(got.off).toBeCloseTo(0, 6);
  });

  it('a diferença trocada antes de o som ser ouvido não apaga o erro dos sons já marcados', () => {
    // Certa a partir de 1250 ms; o começo só é ouvido aos 1294.
    const swapped = turns(0.04264).map((t) => (t.offset !== null && t.now >= 1250 ? { ...t, offset: FIRM } : t));
    const got = pageOpening(1000, swapped)!;
    expect(got.off).toBeCloseTo(42.64, 6);
    expect(got.redone).toBe(0);
  });

  it('sem som aberto, ou sem leitura de 1 s depois do gesto, não há medida', () => {
    expect(pageOpening(1000, turns(0).map((t) => ({ ...t, offset: null, since: null })))).toBeNull();
    expect(pageOpening(1000, turns(0).filter((t) => t.now < 1900))).toBeNull();
  });
});
