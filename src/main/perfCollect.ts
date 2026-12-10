// O coletor de desempenho que as ações e2e `perfStart`, `perfBegin`, `perfEnd` e `perfReport` injetam na página (executeJavaScript, como o e2e já faz
// para achar elementos). Nada disto existe no renderer: sem as ações o programa não carrega coletor nenhum. O relógio é o performance.now() da página.
import { frameTimeStats, playbackStats, type LongFrames, type PerfPhase } from '../core/perf';

/** Liga o coletor: carimbos de rAF, rastro [ms, quadro] de `.timeline-status.current` e os long-animation-frames (com os 5 scripts mais longos de cada um). */
export const COLLECTOR_SCRIPT = `(() => {
  if (window.__nfPerf) return true;
  const st = { stamps: [], trace: [], laf: [], last: null, marks: {} };
  // O carimbo é o horário que o rAF entrega (o início do quadro, alinhado ao vsync), não o performance.now() dentro do callback.
  const loop = (now) => {
    st.stamps.push(now);
    const el = document.querySelector('.timeline-status.current');
    const text = el ? el.textContent.trim() : null;
    if (text !== st.last) {
      st.last = text;
      const n = parseInt(text, 10);
      if (Number.isFinite(n)) st.trace.push([now, n]);
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        st.laf.push({
          start: e.startTime,
          duration: e.duration,
          renderStart: e.renderStart,
          scripts: (e.scripts || []).map((s) => ({ source: s.sourceURL + ':' + s.sourceCharPosition, ms: s.duration })),
        });
      }
    }).observe({ type: 'long-animation-frame', buffered: true });
  } catch (err) {}
  window.__nfPerf = st;
  return true;
})()`;

/** Abre a fase e registra o quadro que já está na tela: o rastro só anota mudanças, e a reprodução parte de um quadro que não mudou dentro da fase. */
export const beginScript = (name: string) => `(() => {
  const st = window.__nfPerf;
  const now = performance.now();
  st.marks[${JSON.stringify(name)}] = now;
  const n = parseInt(st.last, 10);
  if (Number.isFinite(n)) st.trace.push([now, n]);
  return true;
})()`;

/** Espera a página assentar (dois rAF e um setTimeout 0), carimba o fim e devolve o que o coletor viu entre o início e o fim da fase. */
export const endScript = (name: string) => `(async () => {
  const st = window.__nfPerf;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))));
  const end = performance.now();
  const begin = st.marks[${JSON.stringify(name)}];
  if (begin === undefined) return null;
  return {
    ms: end - begin,
    stamps: st.stamps.filter((t) => t >= begin && t <= end),
    trace: st.trace.filter((p) => p[0] >= begin && p[0] <= end),
    laf: st.laf.filter((e) => e.start >= begin && e.start <= end),
  };
})()`;

/** O que a página sabe do ambiente: escala, janela e os pixels reais da tela do palco. */
export const PAGE_ENV_SCRIPT = `(() => {
  const paint = document.querySelector('.stage-paint');
  return {
    devicePixelRatio: window.devicePixelRatio,
    stagePixels: paint ? paint.width * paint.height : 0,
    window: [window.innerWidth, window.innerHeight],
  };
})()`;

export interface RawPhase {
  ms: number;
  stamps: number[];
  trace: [number, number][];
  laf: { start: number; duration: number; renderStart: number; scripts: { source: string; ms: number }[] }[];
}

/** Soma os long-animation-frames da fase: quantos, tempo total, tempo de renderização e os scripts que mais pesaram (por origem). */
export function longFramesOf(laf: RawPhase['laf']): LongFrames {
  const bySource = new Map<string, number>();
  let renderMs = 0;
  for (const e of laf) {
    if (e.renderStart > 0) renderMs += Math.max(0, e.start + e.duration - e.renderStart);
    for (const s of e.scripts) bySource.set(s.source, (bySource.get(s.source) ?? 0) + s.ms);
  }
  const top = [...bySource].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([source, ms]) => ({ source, ms }));
  return { count: laf.length, totalMs: laf.reduce((sum, e) => sum + e.duration, 0), renderMs, top };
}

/**
 * A fase pronta para o perf.json. `frames` (gesto e reprodução) pede os intervalos de quadro: só fazem sentido onde a página roda solta, não numa abertura ou
 * exportação que prende a página; `playback` pede também as estatísticas da reprodução do rastro da fase.
 */
export function phaseOf(name: string, raw: RawPhase, opts: { frames?: boolean; playback?: { fps: number; first: number; last: number } } = {}): PerfPhase {
  const { playback } = opts;
  const phase: PerfPhase = { name, ms: raw.ms, longFrames: longFramesOf(raw.laf) };
  if (opts.frames || playback) phase.frames = frameTimeStats(raw.stamps);
  if (playback) phase.playback = playbackStats(raw.trace, playback.fps, playback.first, playback.last);
  return phase;
}
