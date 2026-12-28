import { describe, expect, it } from 'vitest';
import { levelOf, OPEN_AFTER_MS, OPEN_LIMIT_MS, OPEN_READINGS, openingDifference, trackOutputOpening, type OutputOpening, awaitSoundEnd, checkSoundEnd, heardAt, heardNow, outputStep, SOUND_END_STALL_MS, SOUND_LEAD, SOUND_STALL_MS, soundLead, startSoundClock, trackOutputPace, trackSoundClock, UNKNOWN_STEP, type OutputPace } from './soundClock';

// Saída com 100 ms de atraso: o instante t do contexto se ouve em 1000 + t*1000 + 100.
const stamp = (t: number) => ({ contextTime: t, performanceTime: 1100 + t * 1000 });

describe('a imagem segue o som ouvido', () => {
  it('o instante ouvido vem da leitura de saída', () => {
    let c = startSoundClock(stamp(1), 2100);
    c = trackSoundClock(c, stamp(1.5), 2600);
    expect(heardAt(c, 1.5)).toBe(2600);
  });

  it('espera o primeiro som', () => {
    let c = startSoundClock({ contextTime: 0, performanceTime: 1000 }, 1000);
    c = trackSoundClock(c, { contextTime: 0, performanceTime: 1200 }, 1200);
    expect(1200 - heardAt(c, 0)).toBe(0);
    c = trackSoundClock(c, stamp(0.2), 1400);
    expect(heardAt(c, 0)).toBe(1100);
  });

  it('não anda para trás', () => {
    const c = startSoundClock(stamp(1), 2100);
    const later = trackSoundClock(c, { contextTime: 1.01, performanceTime: 2400 }, 2116);
    expect(2116 - later.offset).toBeGreaterThanOrEqual(2100 - c.offset);
  });

  it('a saída que parou não trava a imagem', () => {
    let c = startSoundClock(stamp(1), 2100);
    c = trackSoundClock(c, stamp(1), 2100 + SOUND_STALL_MS - 1);
    const held = 2100 + SOUND_STALL_MS - 1 - c.offset;
    expect(held).toBe(2100 - 1100);
    c = trackSoundClock(c, stamp(1), 2100 + SOUND_STALL_MS + 100);
    expect(2100 + SOUND_STALL_MS + 100 - c.offset).toBe(held + 101);
  });
});

describe('o instante ouvido agora', () => {
  it('leitura com o relógio da página zerado não vale', () => {
    // A primeira leitura depois de a saída abrir: somar os 833 ms da página dava um instante 10 quadros atrás do som.
    expect(heardNow({ contextTime: 0.000512, performanceTime: 0 }, 833.1)).toBeNull();
    expect(heardNow({ contextTime: 0, performanceTime: 833 }, 833.1)).toBeNull();
    expect(heardNow({ contextTime: 1.5, performanceTime: 2000 }, 2100)).toBeCloseTo(1.6, 9);
  });
});

describe('a espera pelo fim de um som', () => {
  it('o som só acaba quando o relógio do contexto chega ao fim dele', () => {
    const first = awaitSoundEnd(13.05, 10, 5000);
    expect(first.waitMs).toBeGreaterThanOrEqual(3050);
    expect(first.waitMs).toBeLessThanOrEqual(3051);
    // O temporizador disparou na hora e o relógio, que anda em passos, ainda está 19,8 ms antes do fim.
    const early = checkSoundEnd(first, 13.0302, 8050)!;
    expect(early.waitMs).toBe(20);
    // A menos de 10 ms do fim não se gira em falso dentro do passo.
    expect(checkSoundEnd(first, 13.049, 8050)!.waitMs).toBe(10);
    expect(checkSoundEnd(early, 13.05, 8070)).toBeNull();
    expect(checkSoundEnd(early, 13.07, 8070)).toBeNull();
  });

  it('relógio parado além do limite encerra a espera; parado há menos, não', () => {
    const e = awaitSoundEnd(20, 10, 0);
    // A releitura de um som longo não passa do limite.
    expect(checkSoundEnd(e, 11, 100)!.waitMs).toBe(SOUND_END_STALL_MS);
    const held = checkSoundEnd(e, 10, SOUND_END_STALL_MS - 1)!;
    expect(held).not.toBeNull();
    expect(checkSoundEnd(held, 10, SOUND_END_STALL_MS)).toBeNull();
    // Andou: a contagem recomeça.
    const moved = checkSoundEnd(held, 10.5, 3000)!;
    expect(checkSoundEnd(moved, 10.5, 3000 + SOUND_END_STALL_MS - 1)).not.toBeNull();
  });
});

const BLOCK = 128 / 44100;

/** As leituras de uma saída que anda em passos de `step` s (0 = contínua), a cada `every` ms de `from` a `to`. */
function read(p: OutputPace | null, step: number, from: number, to: number, every = 16): OutputPace | null {
  for (let ms = from; ms <= to; ms += every) {
    const t = ms / 1000;
    p = trackOutputPace(p, 5 + (step ? Math.floor(t / step) * step : t), ms);
  }
  return p;
}

describe('a antecedência de um som novo', () => {
  it('com passo de até 23 ms a antecedência é a de sempre', () => {
    for (const ms of [3, 10, 23]) expect(soundLead(outputStep(ms / 1000, null))).toBe(SOUND_LEAD);
    // 1882 amostras declaradas = 15 blocos; dois passos e um bloco.
    expect(soundLead(outputStep(1882 / 44100, null))).toBeCloseTo(31 * BLOCK, 12);
  });

  it('sem o que a saída declara vale o maior passo até a primeira medida', () => {
    for (const declared of [undefined, 0, BLOCK]) {
      expect(outputStep(declared, null)).toBe(UNKNOWN_STEP);
      expect(outputStep(declared, read(null, 0.01, 0, 2000))).toBe(UNKNOWN_STEP);
      expect(outputStep(declared, read(null, 0.01, 0, 2500, 3))).toBeCloseTo(0.01, 2);
    }
  });

  it('uma medida de até um bloco conta como sem medida', () => {
    // Uma janela com uma leitura só dá altura 0.
    let p = trackOutputPace(null, 1, 0);
    p = trackOutputPace(p, 6, 300);
    p = trackOutputPace(p, 9, 3000);
    expect(p.before).toBe(0);
    for (const declared of [undefined, 0, BLOCK]) expect(outputStep(declared, p)).toBe(UNKNOWN_STEP);
    expect(outputStep(0.01, p)).toBeCloseTo(4 * BLOCK, 12);
  });

  it('a saída trocada por uma lenta aumenta a antecedência, e a volta a desfaz', () => {
    const declared = 0.01;
    const fast = read(null, 0.008, 0, 5000, 3);
    expect(soundLead(outputStep(declared, fast))).toBe(SOUND_LEAD);
    const slow = read(fast, 0.043, 5003, 7500, 3);
    expect(outputStep(declared, slow)).toBeCloseTo(0.043, 2);
    expect(soundLead(outputStep(declared, slow))).toBeGreaterThan(0.08);
    expect(soundLead(outputStep(declared, read(slow, 0.008, 7503, 12000, 3)))).toBe(SOUND_LEAD);
  });

  it('abrir, parar e a oscilação da leitura não contam como passo', () => {
    // A saída se enche no começo: os primeiros 200 ms não entram.
    let p = trackOutputPace(null, 0.01, 0);
    p = trackOutputPace(p, 0.181, 9);
    expect(trackOutputPace(p, 0.2, 100)).toBe(p);
    // Parada: o relógio não anda e a medida recomeça sem a janela anterior.
    const running = read(null, 0, 0, 5000)!;
    expect(running.before).not.toBeNull();
    const stopped = trackOutputPace(running, running.low + 5.016, 5400);
    expect(stopped.before).toBeNull();
    // A oscilação de até um quarto do declarado não mexe.
    let q: OutputPace | null = null;
    for (let ms = 0; ms <= 5000; ms += 16) q = trackOutputPace(q, 5 + ms / 1000 + ((ms / 16) % 2 ? 0.001 : -0.001), ms);
    expect(outputStep(0.01, q)).toBeCloseTo(4 * BLOCK, 12);
  });
});

/** Aberturas de uma saída real, uma leitura por volta: [performance.now, contextTime, performanceTime], ms desde o gesto e s do contexto. */
type Turn = readonly [number, number, number];
// A firme é −0,093996 s: até o contexto andar a diferença desce em degraus de um passo.
const filling: readonly Turn[] = [
  [13.8, 0.000138, 8.8], [30.5, 0.000138, 8.8], [52.7, 0.00054, 51.9], [69.4, 0.00054, 51.9], [86.1, 0.00054, 51.9], [102.8, 0.000488, 94.5], [119.4, 0.000488, 94.5],
  [130.4, 0.000488, 94.5], [147.1, 0.043299, 137.3], [163.7, 0.043299, 137.3], [180.5, 0.085838, 180], [197.1, 0.085838, 180], [213.8, 0.085838, 180], [230.5, 0.128496, 222.5],
];
// A firme é −0,116630 s.
const steady: readonly Turn[] = [
  [44.6, 0.000078, 31.3], [61.3, 0.000078, 31.3], [83, 0.000535, 74.5], [99.6, 0.000535, 74.5], [116.4, 0.000461, 117.1], [133, 0.000461, 117.1], [149.7, 0.000461, 117.1], [174, 0.043267, 159.8],
];

/** A volta em que o som abre e a diferença dela; null = não abriu. */
function opens(turns: readonly Turn[]): { now: number; difference: number; opening: OutputOpening } | null {
  let o: OutputOpening | null = null;
  for (const [now, contextTime, performanceTime] of turns) {
    o = trackOutputOpening(o, { contextTime, performanceTime }, now);
    const difference = openingDifference(o, now);
    if (difference !== null) return { now, difference, opening: o };
  }
  return null;
}

describe('a abertura do som numa saída que ainda se enche', () => {
  it('a saída que se enche em degraus abre com a leitura mais nova, não com a mediana', () => {
    const got = opens(filling)!;
    expect(Math.abs(got.difference - -0.093996)).toBeLessThan(0.0002);
  });

  it('o instante do contexto que anda liga a leitura firme e descarta as anteriores', () => {
    let o: OutputOpening | null = null;
    for (const [now, contextTime, performanceTime] of filling.slice(0, 9)) {
      o = trackOutputOpening(o, { contextTime, performanceTime }, now);
      expect(o.firm).toBe(now >= 147);
    }
    expect(o!.level).toHaveLength(1);
    expect(levelOf(o!)).toBeCloseTo(-0.094001, 6);
  });

  it('quem firma em 100 ms abre na mesma volta', () => {
    expect(opens(filling)!.now).toBe(119.4);
    expect(opens(steady)!.now).toBe(149.7);
    const step = (14 * 128) / 44100;
    const bad: string[] = [];
    let seed = 1;
    const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const run = (name: string, latency: number, phase: number, turn: () => number, read: () => number): void => {
      let o: OutputOpening | null = null;
      let count = 0;
      for (let frame = 0; frame < 3000; frame += turn()) {
        const now = frame + read();
        const jumps = Math.floor((now / 1000 + phase) / step);
        const stamp = { contextTime: Math.max(0.0001, (jumps + 1 - latency) * step), performanceTime: (jumps * step - phase) * 1000 };
        o = trackOutputOpening(o, stamp, frame);
        count++;
        const difference = openingDifference(o, frame);
        const expected = count >= OPEN_READINGS && frame - o.since >= OPEN_AFTER_MS;
        if ((difference !== null) !== expected) return void bad.push(`${name}: volta ${count} aos ${frame.toFixed(0)} ms`);
        if (expected) return;
      }
      bad.push(`${name}: não abriu`);
    };
    for (let latency = 1; latency <= 3; latency++) {
      for (let phase = 0; phase < step; phase += 0.005) {
        for (let turn = 7; turn <= 100; turn += 3) run(`${latency}/${phase.toFixed(3)}/${turn}`, latency, phase, () => turn, () => 0);
        for (let k = 0; k < 20; k++) run(`${latency}/${phase.toFixed(3)}/irregular ${k}`, latency, phase, () => 5 + random() * 80, () => random() * 60);
      }
    }
    expect(bad).toEqual([]);
  });

  it('a saída parada há mais de 100 ms do relógio dela faz o som esperar a confirmação', () => {
    let o: OutputOpening | null = null;
    for (let now = 0; now <= 400; now += 25) {
      o = trackOutputOpening(o, { contextTime: 0.0001, performanceTime: Math.floor(now / 40) * 40 }, now);
      if (now > 150) expect(openingDifference(o, now)).toBeNull();
    }
    o = trackOutputOpening(o, { contextTime: 0.04, performanceTime: 440 }, 425);
    expect(openingDifference(o, 425)).toBeCloseTo(0.04 - 0.44, 9);
  });

  it('a saída que nunca firma abre em 1 s com a última leitura', () => {
    const turns = Array.from({ length: 30 }, (_, k): Turn => [k * 60, 0.0001, k * 60]);
    const got = opens(turns)!;
    expect(got.now).toBeGreaterThanOrEqual(OPEN_LIMIT_MS);
    expect(got.now).toBeLessThan(OPEN_LIMIT_MS + 60);
    expect(got.difference).toBeCloseTo(0.0001 - got.now / 1000, 9);
  });
});
