import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SoundItem } from '../core/document';
import type { PanelId } from '../core/workspaceLayout';
import { fakeContext } from './audio.fixtures';
import { createSoundEngine } from './soundEngine';
import { createPreviewPlayer, type PreviewPlaying } from './soundPreview';

const PANEL: PanelId = 'library';
const OTHER: PanelId = 'library-2';
/** Os dois passos medidos no relógio da saída (blocos de 128 amostras a 44,1 kHz), em ms. */
const STEPS = [(1792 / 44100) * 1000, (1920 / 44100) * 1000];

const sound = (seconds: number, id = 'a'): SoundItem => ({
  kind: 'sound', id, name: id, rate: 2, bits: 16, stereo: false, sampleCount: Math.round(22050 * seconds), samples: new Uint8Array(0),
});

interface Clock {
  /** O passo do relógio (ms); 0 = contínuo. */
  step?: number;
  /** Onde dentro do passo o teste começa (ms). */
  phase?: number;
  /** A saída fica parada neste começo (ms). */
  opening?: number;
}

/** O relógio do contexto anda em degraus, como o de uma saída de verdade. */
function setup({ step = 0, phase = 0, opening = 0 }: Clock = {}) {
  const audio = fakeContext();
  const t0 = performance.now();
  let frozen: number | null = null;
  const read = (): number => {
    if (frozen !== null) return frozen;
    const ms = Math.max(0, performance.now() - t0 - opening) + phase;
    return 10 + (step ? Math.floor(ms / step) * step : ms) / 1000;
  };
  Object.defineProperty(audio.ctx, 'currentTime', { get: read });
  Object.assign(audio.ctx, { getOutputTimestamp: () => ({ contextTime: read(), performanceTime: performance.now() }) });
  const engine = createSoundEngine(audio.open);
  const shown: (PreviewPlaying | null)[] = [];
  const player = createPreviewPlayer(() => engine, (p) => void shown.push(p));
  return {
    ...audio,
    engine,
    player,
    shown,
    playing: () => shown.at(-1) ?? null,
    now: read,
    freeze: () => void (frozen = read()),
    /** As amostras que saíram dos nós a partir de `first`: cada um vai até o menor entre o fim do trecho e o último stop. */
    heard: (first = 0) => audio.nodes.slice(first).reduce((sum, n) => sum + Math.max(0, Math.min(n.stops[0]!, n.stops.at(-1)!) - n.start) * n.rate, 0),
  };
}

describe('a prévia do som na Library', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('deixada tocar, a prévia sai com todas as amostras em qualquer fase do passo do relógio', () => {
    // A duração varia dentro de um passo: é o que muda quanto o relógio está atrás quando o temporizador dispara.
    const items = Array.from({ length: 9 }, (_, i) => sound(3 + i * 0.005));
    const short: string[] = [];
    for (const [step, item] of STEPS.flatMap((s) => items.map((i) => [s, i] as const))) {
      for (let phase = 0; phase < step; phase++) {
        const t = setup({ step, phase });
        t.player.toggle(PANEL, 1, item);
        vi.advanceTimersByTime(4000);
        const missing = item.sampleCount - Math.round(t.heard());
        if (missing !== 0) short.push(`passo ${step.toFixed(1)} fase ${phase}, ${item.sampleCount} amostras: faltam ${missing}`);
        expect(t.playing()).toBeNull();
        t.engine.dispose();
      }
    }
    expect(short).toEqual([]);
  });

  it('som mais curto que um passo do relógio sai inteiro e o botão volta', () => {
    const item = sound(0.02);
    for (let phase = 0; phase < STEPS[0]!; phase++) {
      const t = setup({ step: STEPS[0], phase });
      t.player.toggle(PANEL, 1, item);
      vi.advanceTimersByTime(500);
      expect(Math.round(t.heard())).toBe(item.sampleCount);
      expect(t.playing()).toBeNull();
      t.engine.dispose();
    }
  });

  it('a saída que demora a abrir não encurta a prévia', () => {
    const item = sound(0.1);
    const t = setup({ step: STEPS[0], opening: 300 });
    t.player.toggle(PANEL, 1, item);
    vi.advanceTimersByTime(300);
    expect(t.playing()).not.toBeNull();
    vi.advanceTimersByTime(500);
    expect(Math.round(t.heard())).toBe(item.sampleCount);
    expect(t.playing()).toBeNull();
  });

  it.each([
    ['o ■', (p: ReturnType<typeof setup>['player']) => p.toggle(PANEL, 1, sound(3))],
    ['a troca de item', (p: ReturnType<typeof setup>['player']) => p.shown(PANEL, 'b')],
    ['o Esc', (p: ReturnType<typeof setup>['player']) => p.stop()],
    ['fechar o documento', (p: ReturnType<typeof setup>['player']) => p.closeDocument(1)],
  ])('%s cala no instante', (_name, gesture) => {
    const t = setup({ step: STEPS[0] });
    t.player.toggle(PANEL, 1, sound(3));
    vi.advanceTimersByTime(800);
    const at = t.now();
    gesture(t.player);
    expect(t.nodes.every((n) => n.stops.at(-1) === at)).toBe(true);
    expect(t.playing()).toBeNull();
  });

  it('fechar outro documento e trocar o item de outro painel não calam', () => {
    const t = setup({ step: STEPS[0] });
    t.player.toggle(PANEL, 1, sound(3));
    const calls = t.shown.length;
    t.player.closeDocument(2);
    t.player.shown(OTHER, 'b');
    t.player.shown(PANEL, 'a');
    expect(t.shown).toHaveLength(calls);
    vi.advanceTimersByTime(4000);
    expect(Math.round(t.heard())).toBe(sound(3).sampleCount);
  });

  it('no fim natural o botão volta uma vez só', () => {
    const t = setup({ step: STEPS[1] });
    t.player.toggle(PANEL, 1, sound(1));
    vi.advanceTimersByTime(10000);
    expect(t.shown).toEqual([{ panel: PANEL, itemId: 'a' }, null]);
  });

  it.each([
    ['do fim', 1200],
    ['do ■', 500],
  ])('tocar de novo logo depois %s toca inteiro', (name, wait) => {
    const item = sound(1);
    const t = setup({ step: STEPS[0] });
    t.player.toggle(PANEL, 1, item);
    vi.advanceTimersByTime(wait);
    if (name === 'do ■') t.player.toggle(PANEL, 1, item);
    expect(t.playing()).toBeNull();
    const first = t.nodes.length;
    t.player.toggle(PANEL, 1, item);
    vi.advanceTimersByTime(2000);
    expect(Math.round(t.heard(first))).toBe(item.sampleCount);
    expect(t.playing()).toBeNull();
  });

  it('com dois painéis só o que toca muda', () => {
    const t = setup({ step: STEPS[0] });
    t.player.toggle(PANEL, 1, sound(3));
    vi.advanceTimersByTime(500);
    const at = t.now();
    const first = t.nodes.length;
    t.player.toggle(OTHER, 1, sound(3));
    expect(t.playing()).toEqual({ panel: OTHER, itemId: 'a' });
    expect(t.nodes.slice(0, first).every((n) => n.stops.at(-1) === at)).toBe(true);
    vi.advanceTimersByTime(4000);
    expect(Math.round(t.heard(first))).toBe(sound(3).sampleCount);
    expect(t.playing()).toBeNull();
  });

  it('sem saída de áudio, ou com ela sumida no meio, o botão volta', () => {
    const mute = createSoundEngine(() => {
      throw new Error('sem saída');
    });
    const shown: (PreviewPlaying | null)[] = [];
    createPreviewPlayer(() => mute, (p) => void shown.push(p)).toggle(PANEL, 1, sound(1));
    vi.advanceTimersByTime(1100);
    expect(shown.at(-1)).toBeNull();

    const t = setup({ step: STEPS[0] });
    t.player.toggle(PANEL, 1, sound(10));
    vi.advanceTimersByTime(1000);
    t.freeze();
    // Uma releitura ainda no fim previsto do som, e daí o limite de saída parada.
    vi.advanceTimersByTime(14000);
    expect(t.playing()).toBeNull();
  });
});
