import { describe, expect, it } from 'vitest';
import {
  disproportionate,
  envDifferences,
  frameTimeStats,
  median,
  medianRun,
  packageSlowdowns,
  perfTable,
  phaseCost,
  playbackStats,
  scaleSimulationProblem,
  type FrameTrace,
  type PerfEnv,
  type PerfPhase,
  type PerfRun,
} from './perf';

const env = (over: Partial<PerfEnv> = {}): PerfEnv => ({
  packaged: false,
  execPath: 'electron.exe',
  electron: '44.7.0',
  chrome: '140.0.0.0',
  arch: 'x64',
  scaleFactor: 1,
  devicePixelRatio: 1,
  stagePixels: 1000,
  window: [1440, 900],
  switches: [],
  gpu: { gpu_compositing: 'enabled' },
  gpuDevices: ['8086:0166 active'],
  ...over,
});
const run = (kind: 'dev' | 'package', scale: number, launchMs: number, phases: PerfPhase[], e: Partial<PerfEnv> = {}): PerfRun => ({
  kind,
  scale,
  launchMs,
  env: env({ packaged: kind === 'package', scaleFactor: scale, devicePixelRatio: scale, stagePixels: 1000 * scale * scale, ...e }),
  phases,
});
const frames = (p95: number): PerfPhase['frames'] => ({ frames: 100, mean: 10, p50: 8, p95, max: p95 * 2, over50: 0 });

/** Rastro de uma reprodução a `fps` com os quadros `from`..`to`, pulando os de `skip` e atrasando os de `delay` em ms. */
function trace(fps: number, from: number, to: number, skip: number[] = [], delay: Record<number, number> = {}): FrameTrace {
  const out: [number, number][] = [];
  for (let f = from; f <= to; f++) if (!skip.includes(f)) out.push([1000 + ((f - from) * 1000) / fps + (delay[f] ?? 0), f]);
  return out;
}

describe('playbackStats', () => {
  it('playbackStats: 35 quadros a 10 fps sem falta', () => {
    const s = playbackStats(trace(10, 1, 35), 10, 1, 35);
    expect(s.expected).toBe(35);
    expect(s.shown).toBe(35);
    expect(s.skipped).toEqual([]);
    expect(s.late).toEqual([]);
    expect(s.meanFps).toBeCloseTo(10, 5);
  });

  it('playbackStats: quadro que nunca aparece entra em skipped', () => {
    const s = playbackStats(trace(10, 1, 35, [7, 20]), 10, 1, 35);
    expect(s.skipped).toEqual([7, 20]);
    expect(s.shown).toBe(33);
  });

  it('playbackStats: quadro além de meio período entra em late', () => {
    // 60 ms de atraso cabe na folga padrão (50 ms)? Não: 60 > 50. 40 ms cabe.
    const s = playbackStats(trace(10, 1, 35, [], { 5: 60, 9: 40 }), 10, 1, 35);
    expect(s.late).toEqual([5]);
    expect(playbackStats(trace(10, 1, 35, [], { 5: 60 }), 10, 1, 35, 100).late).toEqual([]);
  });

  it('playbackStats: quadro fora da faixa e repetição do laço não contam', () => {
    const t: FrameTrace = [...trace(10, 1, 35), [5000, 1], [5100, 40]];
    const s = playbackStats(t, 10, 1, 35);
    expect(s.shown).toBe(35);
    expect(s.skipped).toEqual([]);
  });

  it('playbackStats: rastro vazio perde a faixa inteira', () => {
    const s = playbackStats([], 10, 1, 3);
    expect(s.skipped).toEqual([1, 2, 3]);
    expect(s.meanFps).toBe(0);
  });
});

describe('frameTimeStats', () => {
  it('frameTimeStats: média, p50, p95, máximo e acima de 50 ms', () => {
    const stamps = [0];
    for (let i = 1; i <= 20; i++) stamps.push(stamps[i - 1]! + (i === 20 ? 120 : i === 10 ? 60 : 16));
    const t = frameTimeStats(stamps);
    expect(t.frames).toBe(20);
    expect(t.p50).toBe(16);
    expect(t.p95).toBe(60);
    expect(t.max).toBe(120);
    expect(t.over50).toBe(2);
    // 18 intervalos de 16, um de 60 e um de 120: (18 × 16 + 60 + 120) / 20.
    expect(t.mean).toBeCloseTo(23.4, 5);
  });

  it('frameTimeStats: menos de 2 carimbos dá tudo 0', () => {
    expect(frameTimeStats([])).toEqual({ frames: 0, mean: 0, p50: 0, p95: 0, max: 0, over50: 0 });
    expect(frameTimeStats([5])).toEqual({ frames: 0, mean: 0, p50: 0, p95: 0, max: 0, over50: 0 });
  });
});

describe('phaseCost', () => {
  it('phaseCost usa o p95 nas fases com quadros', () => {
    expect(phaseCost({ name: 'tocar', ms: 3500, frames: frames(20) })).toBe(20);
    expect(phaseCost({ name: 'abrir', ms: 900 })).toBe(900);
    expect(phaseCost({ name: 'x', ms: 900, frames: { frames: 0, mean: 0, p50: 0, p95: 0, max: 0, over50: 0 } })).toBe(900);
  });
});

describe('medianRun', () => {
  it('medianRun junta três execuções pela mediana', () => {
    const mk = (launch: number, ms: number, p95: number, skipped: number[]): PerfRun =>
      run('dev', 1, launch, [
        { name: 'abrir', ms },
        { name: 'tocar', ms: 3500, frames: frames(p95), playback: { expected: 35, shown: 35 - skipped.length, skipped, late: [], meanFps: 10 - skipped.length } },
      ]);
    const m = medianRun([mk(900, 300, 30, []), mk(1500, 100, 10, [4]), mk(1000, 200, 20, [4, 5])]);
    expect(m.launchMs).toBe(1000);
    expect(m.phases[0]!.ms).toBe(200);
    expect(m.phases[1]!.frames!.p95).toBe(20);
    expect(m.phases[1]!.playback!.skipped).toEqual([4]);
    expect(m.phases[1]!.playback!.meanFps).toBe(9);
  });

  it('medianRun leva o exportMs da fase pela mediana (e não inventa um onde nenhuma execução o trouxe)', () => {
    const mk = (exportMs: number | undefined): PerfRun => run('dev', 1, 1, [{ name: 'exportar-swf', ms: 5000, ...(exportMs !== undefined ? { exportMs } : {}) }, { name: 'abrir', ms: 100 }]);
    const m = medianRun([mk(1500), mk(1200), mk(1800)]);
    expect(m.phases[0]!.exportMs).toBe(1500);
    expect(m.phases[1]!.exportMs).toBeUndefined();
    expect(medianRun([mk(undefined), mk(undefined)]).phases[0]!.exportMs).toBeUndefined();
  });

  it('median: par faz a média do meio, vazio dá 0', () => {
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBe(0);
  });
});

describe('packageSlowdowns', () => {
  const dev = run('dev', 1, 1000, [{ name: 'abrir', ms: 500 }, { name: 'exportar', ms: 50 }, { name: 'tocar', ms: 3500, frames: frames(17) }]);

  it('packageSlowdowns acusa só acima de 20% e de 100 ms', () => {
    const pkg = run('package', 1, 1000, [
      { name: 'abrir', ms: 640 }, // +28% e +140 ms: acusa
      { name: 'exportar', ms: 90 }, // +80%, mas só +40 ms: não
      { name: 'tocar', ms: 3500, frames: frames(18) }, // quase igual
    ]);
    expect(packageSlowdowns(dev, pkg)).toEqual(['abrir']);
    const slightly = run('package', 1, 1000, [{ name: 'abrir', ms: 580 }, { name: 'exportar', ms: 50 }, { name: 'tocar', ms: 3500, frames: frames(17) }]);
    expect(packageSlowdowns(dev, slightly)).toEqual([]); // +16% e +80 ms
  });

  it('packageSlowdowns compara a partida pelo launchMs', () => {
    const slow = run('package', 1, 1400, dev.phases);
    expect(packageSlowdowns(dev, slow)).toEqual(['partida']);
    expect(packageSlowdowns(dev, run('package', 1, 1100, dev.phases))).toEqual([]);
  });

  it('packageSlowdowns compara o p95 nas fases com quadros', () => {
    const pkg = run('package', 1, 1000, [{ name: 'abrir', ms: 500 }, { name: 'exportar', ms: 50 }, { name: 'tocar', ms: 3500, frames: frames(140) }]);
    expect(packageSlowdowns(dev, pkg)).toEqual(['tocar']);
  });
});

describe('envDifferences', () => {
  it('envDifferences lista versões, chaves e GPU diferentes', () => {
    const a = env();
    const b = env({ packaged: true, electron: '44.7.1', switches: ['--x'], gpu: { gpu_compositing: 'disabled_software' }, gpuDevices: ['10de:1c82 active'] });
    expect(envDifferences(a, b)).toEqual([
      'packaged: false → true',
      'electron: 44.7.0 → 44.7.1',
      'switches: (nenhuma) → --x',
      'gpu.gpu_compositing: enabled → disabled_software',
      'gpuDevices: 8086:0166 active → 10de:1c82 active',
    ]);
  });

  it('envDifferences: iguais não listam nada (caminho do executável e escala ficam de fora)', () => {
    expect(envDifferences(env(), env({ execPath: 'Flush.exe', scaleFactor: 2 }))).toEqual([]);
  });
});

describe('disproportionate', () => {
  const base = run('dev', 1, 1000, [{ name: 'arrastar', ms: 2000, frames: frames(40) }, { name: 'abrir', ms: 500 }]);

  it('disproportionate acusa além da razão de pixels medida × 1,25', () => {
    // x2: 4 vezes os pixels. 40 × 4 × 1,25 = 200.
    const ok = run('dev', 2, 1000, [{ name: 'arrastar', ms: 2000, frames: frames(190) }, { name: 'abrir', ms: 2400 }]);
    expect(disproportionate(base, ok)).toEqual([]);
    const bad = run('dev', 2, 1000, [{ name: 'arrastar', ms: 2000, frames: frames(210) }, { name: 'abrir', ms: 2600 }]);
    expect(disproportionate(base, bad)).toEqual(['arrastar', 'abrir']);
  });

  it('disproportionate não acusa fase fluida (abaixo de 34 ms)', () => {
    const tiny = run('dev', 3, 1000, [{ name: 'arrastar', ms: 2000, frames: frames(30) }, { name: 'abrir', ms: 500 }], {});
    const b = run('dev', 1, 1000, [{ name: 'arrastar', ms: 2000, frames: frames(1) }, { name: 'abrir', ms: 500 }]);
    // 30 ms é mais que 1 × 9 × 1,25 só se o piso não existisse; fluida de qualquer modo.
    expect(disproportionate(b, tiny)).toEqual([]);
  });

  it('disproportionate: o piso impede custo-base minúsculo de acusar', () => {
    const b = run('dev', 1, 1000, [{ name: 'abrir', ms: 2 }]);
    const s = run('dev', 2, 1000, [{ name: 'abrir', ms: 60 }]);
    // piso 16 × 4 × 1,25 = 80 > 60
    expect(disproportionate(b, s)).toEqual([]);
  });
});

describe('scaleSimulationProblem', () => {
  it('scaleSimulationProblem acusa razão de pixels longe de fator²', () => {
    const base = run('dev', 1, 1, []);
    expect(scaleSimulationProblem(base, run('dev', 2, 1, []))).toBeNull();
    expect(scaleSimulationProblem(base, run('dev', 3, 1, [], { stagePixels: 9000 * 1.1 }))).toBeNull();
    const cut = scaleSimulationProblem(base, run('dev', 3, 1, [], { stagePixels: 5000 }));
    expect(cut).toMatch(/5\.00 vezes/);
    expect(cut).toMatch(/9\.00/);
  });
});

describe('perfTable', () => {
  it('perfTable monta a tabela do evidence', () => {
    const a = run('dev', 1, 1234.5, [{ name: 'abrir', ms: 500 }, { name: 'tocar', ms: 3500, frames: frames(17.04), playback: { expected: 35, shown: 35, skipped: [], late: [], meanFps: 10 } }]);
    const b = run('package', 2, 1500, [{ name: 'abrir', ms: 700 }]);
    expect(perfTable([a, b]).split('\n')).toEqual([
      '| fase | dev-x1 | package-x2 |',
      '| --- | --- | --- |',
      '| partida | 1234.5 ms | 1500 ms |',
      '| abrir | 500 ms | 700 ms |',
      '| tocar | p95 17 ms, perdidos 0 | - |',
    ]);
  });
});
