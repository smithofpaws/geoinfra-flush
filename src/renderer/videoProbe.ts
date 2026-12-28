// As chaves de teste do vídeo embutido, para os roteiros e2e. Só são instaladas com `?e2e` na URL, como a sonda do caminho guardado.
import { forceVideoFailure, reportVideoFailure, resetVideoStats, setVideoBudget, setVideoHold, videoStats } from './videoCache';

declare global {
  interface Window {
    probeVideo?: { hold(on: boolean): void; reset(): void; fail(mediaId: string, frame: number): void; budget(bytes: number): void; stats(): { stale: number; bytes: number; pending: number; decodes: number } };
  }
}

export function installVideoProbe(): void {
  if (!new URLSearchParams(window.location.search).has('e2e')) return;
  window.probeVideo = {
    hold: setVideoHold,
    reset: resetVideoStats,
    fail(mediaId, frame) {
      forceVideoFailure(mediaId, frame);
      reportVideoFailure(mediaId, frame, true);
    },
    // Só o guardado da janela; o do Worker das exportações é dele.
    budget: setVideoBudget,
    stats: videoStats,
  };
}
