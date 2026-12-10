// As regras das medidas de desempenho (pacote contra `npm start`, escala de tela alta, reprodução sem perder quadro). Sem regra do original:
// recebe números e textos que o `main.ts` e o script de medição colhem e diz se algo está lento. Puro e sem estado entre chamadas.

/** [ms, quadro] a cada mudança do quadro na tela (quadro 1-based, como o campo da barra da Timeline). */
export type FrameTrace = readonly (readonly [ms: number, frame: number])[];

export interface PlaybackStats {
  /** last - first + 1 */
  expected: number;
  /** Quadros distintos da faixa que apareceram. */
  shown: number;
  /** Quadros da faixa que nunca apareceram (perdidos). */
  skipped: number[];
  /** Quadros que apareceram depois do horário + `slackMs`. */
  late: number[];
  /** (shown - 1) / (t do último - t do primeiro) × 1000. */
  meanFps: number;
}

/**
 * Como a reprodução do original, cada quadro dura 1/fps pelo relógio e a tela salta para o quadro do tempo: "perder quadro" é um
 * quadro da faixa que nunca aparece. O relógio começa na 1ª aparição de `first`; o quadro k deve aparecer até (k - first) × 1000/fps + slackMs (meio período por padrão).
 */
export function playbackStats(trace: FrameTrace, fps: number, first: number, last: number, slackMs = 500 / fps): PlaybackStats {
  const expected = Math.max(0, last - first + 1);
  // Só a 1ª aparição de cada quadro conta (o laço da reprodução repete quadros).
  const seen = new Map<number, number>();
  for (const [ms, frame] of trace) if (frame >= first && frame <= last && !seen.has(frame)) seen.set(frame, ms);
  const skipped: number[] = [];
  for (let f = first; f <= last; f++) if (!seen.has(f)) skipped.push(f);
  const t0 = seen.get(first) ?? (trace.length > 0 ? trace[0]![0] : 0);
  const late: number[] = [];
  for (const [frame, ms] of seen) if (ms > t0 + ((frame - first) * 1000) / fps + slackMs) late.push(frame);
  late.sort((a, b) => a - b);
  const times = [...seen.values()];
  const span = times.length > 1 ? Math.max(...times) - Math.min(...times) : 0;
  const meanFps = span > 0 ? ((times.length - 1) / span) * 1000 : 0;
  return { expected, shown: seen.size, skipped, late, meanFps };
}

export interface FrameTimes {
  frames: number;
  /** Média dos intervalos (0 com menos de 2 carimbos). */
  mean: number;
  p50: number;
  p95: number;
  max: number;
  /** Intervalos acima de 50 ms. */
  over50: number;
}

/** Posto de ordem mais próximo (nearest-rank) de uma lista já ordenada. */
function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;
}

/** Intervalos entre carimbos de quadro de animação da página consecutivos (ms). Menos de 2 carimbos: tudo 0. */
export function frameTimeStats(stamps: readonly number[]): FrameTimes {
  if (stamps.length < 2) return { frames: 0, mean: 0, p50: 0, p95: 0, max: 0, over50: 0 };
  const gaps: number[] = [];
  for (let i = 1; i < stamps.length; i++) gaps.push(stamps[i]! - stamps[i - 1]!);
  const sorted = [...gaps].sort((a, b) => a - b);
  return { frames: gaps.length, mean: gaps.reduce((sum, g) => sum + g, 0) / gaps.length, p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), max: sorted[sorted.length - 1]!, over50: gaps.filter((g) => g > 50).length };
}

/** Os long-animation-frames da fase: quantos, quanto tempo somam, quanto foi de renderização e os scripts mais longos (sourceURL:charPosition). */
export interface LongFrames {
  count: number;
  totalMs: number;
  renderMs: number;
  top: { source: string; ms: number }[];
}

export interface PerfPhase {
  name: string;
  ms: number;
  frames?: FrameTimes;
  playback?: PlaybackStats;
  longFrames?: LongFrames;
  /** O tempo total das exportações registradas na fase (a soma de done − start da sonda): o gesto leva também a janela de arquivo e o OK, que não são da exportação. */
  exportMs?: number;
  /** Os tempos de desenho do palco com documento novo na fase (a edição e o que a seguiu). */
  paint?: { readonly count: number; readonly mean: number; readonly max: number; readonly decisions: Readonly<Record<string, number>> };
}

export interface PerfEnv {
  packaged: boolean;
  execPath: string;
  electron: string;
  chrome: string;
  arch: string;
  /** screen.getPrimaryDisplay().scaleFactor */
  scaleFactor: number;
  devicePixelRatio: number;
  /** Largura × altura da .stage-paint em pixels de dispositivo, medida. */
  stagePixels: number;
  /** innerWidth, innerHeight (px CSS). */
  window: [number, number];
  /** Chaves de linha de comando (as que começam com --). */
  switches: string[];
  /** app.getGPUFeatureStatus() */
  gpu: Record<string, string>;
  /** De app.getGPUInfo('basic'): "vendor:device active?" de cada GPU. */
  gpuDevices: string[];
}

export type PerfKind = 'dev' | 'package';
export interface PerfRun {
  kind: PerfKind;
  scale: number;
  launchMs: number;
  env: PerfEnv;
  phases: PerfPhase[];
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A execução do meio pela contagem de perdidos: de lá vêm os números dos quadros (a mediana de listas não existe). */
function middleBySkipped(playbacks: readonly PlaybackStats[]): PlaybackStats {
  const ordered = [...playbacks].sort((a, b) => a.skipped.length - b.skipped.length);
  return ordered[ordered.length >> 1]!;
}

/** Junta execuções da mesma configuração: mediana de launchMs, de cada fase (ms, p50/p95/max) e da contagem de perdidos; env da primeira. */
export function medianRun(runs: readonly PerfRun[]): PerfRun {
  const head = runs[0];
  if (!head) throw new Error('medianRun: nenhuma execução');
  const phases = head.phases.map((phase): PerfPhase => {
    const same = runs.map((r) => r.phases.find((p) => p.name === phase.name)).filter((p): p is PerfPhase => !!p);
    const out: PerfPhase = { name: phase.name, ms: median(same.map((p) => p.ms)) };
    const withExport = same.filter((p) => p.exportMs !== undefined).map((p) => p.exportMs!);
    if (withExport.length > 0) out.exportMs = median(withExport);
    const withFrames = same.filter((p) => p.frames).map((p) => p.frames!);
    if (withFrames.length > 0) {
      out.frames = {
        frames: median(withFrames.map((f) => f.frames)),
        mean: median(withFrames.map((f) => f.mean)),
        p50: median(withFrames.map((f) => f.p50)),
        p95: median(withFrames.map((f) => f.p95)),
        max: median(withFrames.map((f) => f.max)),
        over50: median(withFrames.map((f) => f.over50)),
      };
    }
    const withPlayback = same.filter((p) => p.playback).map((p) => p.playback!);
    if (withPlayback.length > 0) {
      const pick = middleBySkipped(withPlayback);
      out.playback = { ...pick, meanFps: median(withPlayback.map((p) => p.meanFps)) };
    }
    const withLong = same.filter((p) => p.longFrames).map((p) => p.longFrames!);
    if (withLong.length > 0) {
      const mid = [...withLong].sort((a, b) => a.totalMs - b.totalMs)[withLong.length >> 1]!;
      out.longFrames = mid;
    }
    const withPaint = same.filter((p) => p.paint).map((p) => p.paint!);
    if (withPaint.length > 0) {
      const mid = [...withPaint].sort((a, b) => a.max - b.max)[withPaint.length >> 1]!;
      out.paint = { ...mid, max: median(withPaint.map((q) => q.max)), mean: median(withPaint.map((q) => q.mean)) };
    }
    return out;
  });
  return { kind: head.kind, scale: head.scale, launchMs: median(runs.map((r) => r.launchMs)), env: head.env, phases };
}

/** O custo comparável de uma fase: p95 dos intervalos de quadro se a fase tem `frames` (gesto, reprodução), senão `ms`. */
export function phaseCost(phase: PerfPhase): number {
  return phase.frames && phase.frames.frames > 0 ? phase.frames.p95 : phase.ms;
}

export const PACKAGE_TOLERANCE = { ratio: 1.2, ms: 100 };

/** Fases (e "partida", de launchMs) em que o pacote passa de dev × ratio **e** de dev + ms, pelo phaseCost (ms para a partida). */
export function packageSlowdowns(dev: PerfRun, pkg: PerfRun, tol: { ratio: number; ms: number } = PACKAGE_TOLERANCE): string[] {
  const slower = (a: number, b: number) => b > a * tol.ratio && b > a + tol.ms;
  const out: string[] = [];
  if (slower(dev.launchMs, pkg.launchMs)) out.push('partida');
  for (const phase of pkg.phases) {
    const other = dev.phases.find((p) => p.name === phase.name);
    if (other && slower(phaseCost(other), phaseCost(phase))) out.push(phase.name);
  }
  return out;
}

export const PROPORTION_TOLERANCE = 1.25;
/** Dois períodos de 60 Hz: abaixo disso a fase é fluida e não é acusada. */
export const SMOOTH_FRAME_MS = 34;
/** Piso do custo-base: um custo minúsculo no x1 não faz qualquer valor no x2 parecer "fora da proporção". */
export const PROPORTION_FLOOR_MS = 16;

/** Fases em que custo(scaled) > SMOOTH_FRAME_MS (só nas fases com frames) e custo(scaled) > max(custo(base), piso) × (stagePixels scaled / base) × tol. */
export function disproportionate(base: PerfRun, scaled: PerfRun, tol: number = PROPORTION_TOLERANCE): string[] {
  const pixels = base.env.stagePixels > 0 ? scaled.env.stagePixels / base.env.stagePixels : 1;
  const out: string[] = [];
  for (const phase of scaled.phases) {
    const other = base.phases.find((p) => p.name === phase.name);
    if (!other) continue;
    const cost = phaseCost(phase);
    if (phase.frames && cost <= SMOOTH_FRAME_MS) continue;
    if (cost > Math.max(phaseCost(other), PROPORTION_FLOOR_MS) * pixels * tol) out.push(phase.name);
  }
  return out;
}

export const SCALE_SIM_TOLERANCE = 0.15;

/** null se stagePixels(scaled)/stagePixels(base) está a ±15% de scale²; senão o texto do limite (a tela da máquina cortou a janela). */
export function scaleSimulationProblem(base: PerfRun, scaled: PerfRun): string | null {
  const factor = scaled.scale / base.scale;
  const want = factor * factor;
  const got = base.env.stagePixels > 0 ? scaled.env.stagePixels / base.env.stagePixels : 0;
  if (Math.abs(got - want) <= want * SCALE_SIM_TOLERANCE) return null;
  return `a simulação da escala ${scaled.scale} desenhou ${got.toFixed(2)} vezes os pixels do palco da escala ${base.scale} (esperado ${want.toFixed(2)} ± ${SCALE_SIM_TOLERANCE * 100}%): a tela da máquina cortou a janela`;
}

/** Campos de env que diferem (versões, chaves, GPU, packaged), "campo: a → b". */
export function envDifferences(a: PerfEnv, b: PerfEnv): string[] {
  const out: string[] = [];
  const check = (field: string, x: string, y: string) => {
    if (x !== y) out.push(`${field}: ${x} → ${y}`);
  };
  check('packaged', String(a.packaged), String(b.packaged));
  check('electron', a.electron, b.electron);
  check('chrome', a.chrome, b.chrome);
  check('arch', a.arch, b.arch);
  check('switches', [...a.switches].sort().join(' ') || '(nenhuma)', [...b.switches].sort().join(' ') || '(nenhuma)');
  for (const key of [...new Set([...Object.keys(a.gpu), ...Object.keys(b.gpu)])].sort()) check(`gpu.${key}`, a.gpu[key] ?? '(ausente)', b.gpu[key] ?? '(ausente)');
  check('gpuDevices', a.gpuDevices.join('; ') || '(nenhuma)', b.gpuDevices.join('; ') || '(nenhuma)');
  return out;
}

const round = (n: number) => (Math.round(n * 10) / 10).toString();

function cell(phase: PerfPhase | undefined): string {
  if (!phase) return '-';
  const base = phase.frames && phase.frames.frames > 0 ? `p95 ${round(phase.frames.p95)} ms` : `${round(phase.ms)} ms`;
  return phase.playback ? `${base}, perdidos ${phase.playback.skipped.length}` : base;
}

/** A tabela em Markdown: uma linha por fase, uma coluna por configuração (ms ou p95, perdidos). */
export function perfTable(runs: readonly PerfRun[]): string {
  const names: string[] = [];
  for (const run of runs) for (const phase of run.phases) if (!names.includes(phase.name)) names.push(phase.name);
  const head = ['fase', ...runs.map((r) => `${r.kind}-x${r.scale}`)];
  const lines = [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`];
  lines.push(`| partida | ${runs.map((r) => `${round(r.launchMs)} ms`).join(' | ')} |`);
  for (const name of names) lines.push(`| ${name} | ${runs.map((r) => cell(r.phases.find((p) => p.name === name))).join(' | ')} |`);
  return lines.join('\n');
}
