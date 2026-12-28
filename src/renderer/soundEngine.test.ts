import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SoundItem } from '../core/document';
import type { SoundCue } from '../core/soundPlay';
import { fakeContext, steppedOutput, type SteppedNode } from './audio.fixtures';
import { createSoundEngine, SOUND_AHEAD } from './soundEngine';

const item: SoundItem = { kind: 'sound', id: 'a', name: 'a', rate: 2, bits: 16, stereo: false, sampleCount: 22050 * 10, samples: new Uint8Array(0) };
const cue = (extra: Partial<SoundCue> = {}): SoundCue => ({ id: 1, owner: 1, item, kind: 'event', at: 10, from: 0, end: 20, ...extra });

describe('o motor do som', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('cada trecho começa onde o anterior acaba', () => {
    const { nodes, open } = fakeContext();
    createSoundEngine(open).apply('stage', [cue()]);
    expect(nodes.length).toBeGreaterThan(1);
    for (let i = 1; i < nodes.length; i++) expect(nodes[i]!.start).toBeCloseTo(nodes[i - 1]!.start + (nodes[i - 1]!.samples - 1) / nodes[i - 1]!.rate, 4);
  });

  it('o cue que sai da lista para no instante', () => {
    const { ctx, nodes, open } = fakeContext();
    const engine = createSoundEngine(open);
    engine.apply('stage', [cue()]);
    ctx.currentTime = 10.5;
    engine.apply('stage', []);
    expect(nodes.every((n) => n.stops.at(-1) === 10.5)).toBe(true);
  });

  it('o corte de um Stop para no instante e não nascem trechos depois dele; desfeito, o trecho vai ao fim', () => {
    const { nodes, open } = fakeContext();
    const engine = createSoundEngine(open);
    engine.apply('stage', [cue()]);
    const made = nodes.length;
    engine.apply('stage', [cue({ cut: 10.5 })]);
    expect(nodes[0]!.stops.at(-1)).toBe(10.5);
    expect(nodes).toHaveLength(made);
    engine.apply('stage', [cue()]);
    expect(nodes[0]!.stops.at(-1)).toBeCloseTo(11, 4);
  });

  it('só cria nós dos próximos segundos', () => {
    const { ctx, nodes, open } = fakeContext();
    createSoundEngine(open).apply('stage', [cue()]);
    expect(nodes.every((n) => n.start < 10 + SOUND_AHEAD)).toBe(true);
    const before = nodes.length;
    ctx.currentTime = 12;
    vi.advanceTimersByTime(300);
    expect(nodes.length).toBeGreaterThan(before);
  });

  it('trecho atrasado começa adiantado no arquivo', () => {
    const { nodes, open } = fakeContext();
    createSoundEngine(open).apply('stage', [cue({ at: 9.5 })]);
    expect(nodes[0]).toMatchObject({ start: 10, offset: 0.5 });
  });

  it('o trecho e o volume do cue chegam à saída', () => {
    const { buffers, open } = fakeContext();
    // Amostras 0.5, 0.25 e -0.5 em 16 bits; o trecho começa na segunda e o direito está calado.
    const samples = new Uint8Array(new Int16Array([16384, 8192, -16384]).buffer);
    const short: SoundItem = { ...item, rate: 3, sampleCount: 3, samples };
    createSoundEngine(open).apply('envelope', [cue({ item: short, end: 10 + 2 / 44100, shape: { in: 1, out: 3, points: [{ at: 0, left: 32768, right: 0 }] } })]);
    expect(buffers[0]!.map((c) => [...c])).toEqual([[0.25, -0.5, 0.25], [0, -0, 0]]);
  });

  it('sem saída de áudio nada quebra', () => {
    const engine = createSoundEngine(() => {
      throw new Error('sem saída');
    });
    expect(engine.start()).toBe(0);
    expect(engine.stamp()).toBeNull();
    expect(() => engine.apply('stage', [cue()])).not.toThrow();
    expect(engine.tap()).toBeNull();
    engine.dispose();
  });
});

const BLOCK = 128 / 44100;
/** O que a saída daquele passo declara: a média dos saltos, em amostras. */
const DECLARED = 1882 / 44100;

/** A saída em passos com o performance.now no relógio dela e os temporizadores falsos junto. */
function stepped(o: Omit<Parameters<typeof steppedOutput>[0], 'timers'>) {
  const out = steppedOutput({ ...o, timers: (ms) => void vi.advanceTimersByTime(ms) });
  vi.spyOn(performance, 'now').mockImplementation(out.now);
  return out;
}

/** O que faz o som de `at` não sair inteiro: trecho fora do instante, começado adiante no arquivo ou pedido com menos de um passo de folga. */
function faults(nodes: readonly SteppedNode[], at: number, step: number): string[] {
  const out: string[] = [];
  if (nodes.length === 0) return ['nada tocou'];
  nodes.forEach((n, i) => {
    if (Math.abs(n.heard - (at + i)) > 2 / 44100) out.push(`trecho ${i} ${((n.heard - at - i) * 1000).toFixed(1)} ms fora`);
    if (n.offset > 1e-9) out.push(`trecho ${i} perde ${(n.offset * 1000).toFixed(1)} ms`);
    if (n.slack < step - 1e-6) out.push(`trecho ${i} com folga de ${(n.slack * 1000).toFixed(1)} ms`);
  });
  return out;
}

describe('o motor numa saída em passos', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('numa saída em passos o som pedido em qualquer ponto do passo sai inteiro, no instante anunciado, com a emenda exata e um passo de folga', () => {
    const bad: string[] = [];
    for (const blocks of [14, 15]) {
      const step = blocks * BLOCK;
      for (let phase = 0; phase < step; phase += 0.001) {
        for (const delay of [0, 5, 20, 38]) {
          const out = stepped({ step, phase, declared: DECLARED, cost: 1 });
          const engine = createSoundEngine(out.open);
          const at = engine.start();
          out.advance(delay);
          engine.apply('stage', [cue({ at, end: at + 3 })]);
          out.advance(3000);
          expect(out.nodes).toHaveLength(3);
          const found = faults(out.nodes, at, step);
          if (found.length) bad.push(`passo ${blocks} fase ${(phase * 1000).toFixed(0)} espera ${delay}: ${found.join(', ')}`);
          engine.dispose();
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('trinta e dois sons no mesmo instante começam todos nele', () => {
    const step = 15 * BLOCK;
    const bad: string[] = [];
    for (let phase = 0; phase < step; phase += 0.001) {
      const out = stepped({ step, phase, declared: DECLARED, cost: 1 });
      const engine = createSoundEngine(out.open);
      const at = engine.start();
      engine.apply('stage', Array.from({ length: 32 }, (_, i) => cue({ id: i + 1, at, end: at + 3 })));
      const first = out.nodes.filter((n) => n.when < at + 0.5);
      expect(first).toHaveLength(32);
      const wrong = first.filter((n) => faults([n], at, step).length);
      if (wrong.length) bad.push(`fase ${(phase * 1000).toFixed(0)}: ${wrong.length} errados`);
      engine.dispose();
    }
    expect(bad).toEqual([]);
  });

  it('um pedido a 22 ms, com a saída andando durante o preparo, não salta na emenda', () => {
    const step = 14 * BLOCK;
    const out = stepped({ step, phase: step - 0.0005, declared: DECLARED, cost: 1 });
    const engine = createSoundEngine(out.open);
    engine.start();
    const at = engine.now() + 0.0222;
    engine.apply('stage', [cue({ at, end: at + 3 })]);
    out.advance(3000);
    const [first, second] = out.nodes;
    // Entra atrasado, no ponto certo: o que perde é o começo, e o trecho seguinte continua dele.
    expect(first!.offset).toBeCloseTo(step - 0.0222, 3);
    expect(first!.heard - first!.offset).toBeCloseTo(at, 4);
    expect(second!.heard).toBeCloseTo(at + 1, 4);
    engine.dispose();
  });

  it('start() menos lead() é o relógio da saída, na rápida e na lenta', () => {
    for (const [declared, step, lead] of [[0.003, BLOCK, 0.05], [DECLARED, 15 * BLOCK, 31 * BLOCK]] as const) {
      const out = stepped({ step, declared });
      const engine = createSoundEngine(out.open);
      const at = engine.start();
      expect(engine.lead()).toBeCloseTo(lead, 9);
      expect(at - engine.lead()).toBeCloseTo(engine.now(), 4);
      engine.dispose();
    }
  });
});
