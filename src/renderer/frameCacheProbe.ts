// A chave de teste do cache de quadros e do adiantamento, os contadores que o roteiro e2e lê e os ticks que refazem o desenho do palco. A sonda só é
// instalada com `?e2e` na URL (o processo principal carrega a página assim em modo e2e), como a (drawCacheProbe.ts) e a (stagePaintProbe.ts).
// Os contadores e as chaves moram aqui; a memória (frameCacheStore.ts) e o agendador (framePrefetch.ts) se registram para entrar em `stats()`, sem import circular.
import { useSyncExternalStore } from 'react';

export type PrefetchState = 'off' | 'waiting' | 'running' | 'done' | 'full';

export interface FrameCacheStats {
  readonly hits: number;
  readonly misses: number;
  readonly stores: number;
  readonly refused: number;
  readonly evictions: number;
  readonly prefetchDraws: number;
  /** Acerto numa imagem que veio do adiantamento e ainda não tinha sido mostrada. */
  readonly prefetchHits: number;
  readonly prefetchAborts: number;
  readonly prefetchPerTaskMax: number;
  /** O menor tempo parado (ms) com que um quadro do adiantamento começou desde o último reset; 1e9 sem nenhum. */
  readonly prefetchMinIdleMs: number;
  readonly entries: number;
  readonly owners: number;
  readonly usedBytes: number;
  readonly budget: number;
  readonly prefetch: PrefetchState;
}

declare global {
  interface Window {
    probeFrameCache?: {
      set(on: boolean): void;
      prefetch(on: boolean): void;
      clear(): void;
      redraw(): void;
      stats(): FrameCacheStats;
      reset(): void;
    };
  }
}

type Counter = 'hits' | 'misses' | 'stores' | 'refused' | 'evictions' | 'prefetchDraws' | 'prefetchHits' | 'prefetchAborts';
const counts: Record<Counter | 'prefetchPerTaskMax' | 'prefetchMinIdleMs', number> = { prefetchMinIdleMs: 1e9, hits: 0, misses: 0, stores: 0, refused: 0, evictions: 0, prefetchDraws: 0, prefetchHits: 0, prefetchAborts: 0, prefetchPerTaskMax: 0 };
let cacheOn = true;
let prefetchOn = true;
let setTick = 0;
let redrawTick = 0;
const setListeners = new Set<() => void>();
const redrawListeners = new Set<() => void>();

export function countFrameCache(kind: Counter): void {
  counts[kind]++;
}
/** O máximo de quadros que um passo do adiantamento desenhou. */
export function noteFramesPerTask(n: number): void {
  if (n > counts.prefetchPerTaskMax) counts.prefetchPerTaskMax = n;
}
/** O tempo parado da interface quando um quadro do adiantamento começou. */
export function noteIdleMs(ms: number): void {
  if (ms < counts.prefetchMinIdleMs) counts.prefetchMinIdleMs = ms;
}
export function resetFrameCacheStats(): void {
  for (const k of Object.keys(counts) as (keyof typeof counts)[]) counts[k] = k === 'prefetchMinIdleMs' ? 1e9 : 0;
}

/** A chave de teste: ligada (de fábrica), o palco lê e grava imagens; desligada, o caminho das versões anteriores. */
export const frameCacheOn = (): boolean => cacheOn;
export const framePrefetchOn = (): boolean => cacheOn && prefetchOn;

interface Sources {
  info: () => { entries: number; owners: number; usedBytes: number; budget: number };
  prefetch: () => PrefetchState;
  clear: () => void;
  onPrefetchSwitch: () => void;
}
const sources: Sources = { info: () => ({ entries: 0, owners: 0, usedBytes: 0, budget: 0 }), prefetch: () => 'off', clear: () => {}, onPrefetchSwitch: () => {} };
/** A memória e o agendador entregam o que a sonda lê (chamado uma vez por cada módulo). */
export function registerFrameCacheSources(s: Partial<Sources>): void {
  Object.assign(sources, s);
}

export function frameCacheStats(): FrameCacheStats {
  return { ...counts, ...sources.info(), prefetch: sources.prefetch() };
}

const bump = (listeners: Set<() => void>) => {
  for (const l of listeners) l();
};

/** Trocar a chave solta todas as imagens e sobe o tick do palco (desenha de novo). */
export function setFrameCache(on: boolean): void {
  cacheOn = on;
  sources.clear();
  sources.onPrefetchSwitch();
  setTick++;
  bump(setListeners);
}

/** Põe window.probeFrameCache só com ?e2e na URL. */
export function installFrameCacheProbe(): void {
  if (!new URLSearchParams(window.location.search).has('e2e')) return;
  window.probeFrameCache = {
    set: setFrameCache,
    prefetch(on) {
      prefetchOn = on;
      sources.onPrefetchSwitch();
    },
    clear() {
      sources.clear();
      // O sinal do adiantamento volta a `waiting` na hora (um `done` de antes não vale para o cache vazio).
      sources.onPrefetchSwitch();
    },
    redraw() {
      redrawTick++;
      bump(redrawListeners);
    },
    stats: frameCacheStats,
    reset: resetFrameCacheStats,
  };
}

const subscribeSet = (l: () => void): (() => void) => {
  setListeners.add(l);
  return () => setListeners.delete(l);
};
const subscribeRedraw = (l: () => void): (() => void) => {
  redrawListeners.add(l);
  return () => redrawListeners.delete(l);
};

/** Sobe com set(on): entra na chave e no efeito; NÃO entra na chave. */
export function useFrameCacheTick(): number {
  return useSyncExternalStore(subscribeSet, () => setTick);
}
/** Sobe com redraw(): entra na chave e no efeito; NÃO entra na chave (a imagem sai do cache). */
export function useFrameRedrawTick(): number {
  return useSyncExternalStore(subscribeRedraw, () => redrawTick);
}
