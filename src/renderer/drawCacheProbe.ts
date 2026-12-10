// A chave de teste do caminho guardado e do pulo fora da vista, para o roteiro e2e comparar o palco com ela ligada e desligada. Só é instalada
// com `?e2e` na URL (o processo principal carrega a página assim em modo e2e), como a sonda do layout.
import { useSyncExternalStore } from 'react';
import { drawCacheStats, resetDrawCacheStats, setDrawCache, type DrawCacheStats } from './drawShape';

declare global {
  interface Window {
    probeDrawCache?: { set(on: boolean): void; stats(): DrawCacheStats; reset(): void };
  }
}

const listeners = new Set<() => void>();
let tick = 0;

/** Põe window.probeDrawCache só com ?e2e na URL. `set` chama setDrawCache e sobe o tick (o palco desenha de novo, mesmo sem mudar a chave). */
export function installDrawCacheProbe(): void {
  if (!new URLSearchParams(window.location.search).has('e2e')) return;
  window.probeDrawCache = {
    set(on) {
      setDrawCache(on);
      tick++;
      for (const l of listeners) l();
    },
    stats: drawCacheStats,
    reset: resetDrawCacheStats,
  };
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** O tick que sobe a cada set (useSyncExternalStore, como useBitmapTick): o StageArea o põe nas dependências do efeito de desenho. */
export function useDrawCacheTick(): number {
  return useSyncExternalStore(subscribe, () => tick);
}
