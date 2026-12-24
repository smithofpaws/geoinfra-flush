import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SoundItem } from '../core/document';
import type { SoundCue } from '../core/soundPlay';
import { createSoundEngine, SOUND_AHEAD } from './soundEngine';

interface Node { start: number; offset: number; stops: number[]; samples: number; rate: number }

function fakeContext() {
  const nodes: Node[] = [];
  const buffers: Float32Array[][] = [];
  const ctx = {
    currentTime: 10,
    state: 'running',
    destination: {},
    createGain: () => ({ connect: () => undefined }),
    createBuffer: (channels: number, length: number, rate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      buffers.push(data);
      return { length, sampleRate: rate, getChannelData: (i: number) => data[i]! };
    },
    createBufferSource: () => {
      const node = { start: -1, offset: 0, stops: [] as number[], samples: 0, rate: 0 };
      const source = {
        buffer: null as null | { length: number; sampleRate: number },
        connect: () => undefined,
        disconnect: () => undefined,
        start: (at: number, offset: number) => {
          Object.assign(node, { start: at, offset, samples: source.buffer!.length, rate: source.buffer!.sampleRate });
          nodes.push(node);
        },
        stop: (at: number) => void node.stops.push(at),
      };
      return source;
    },
    resume: () => Promise.resolve(),
    suspend: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };
  return { ctx, nodes, buffers, open: () => ctx as unknown as AudioContext };
}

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
