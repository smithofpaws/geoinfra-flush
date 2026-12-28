// Na janela: liga o decodificador dos vídeos embutidos ao guardado das imagens (videoStore.ts, sem React) e dá à interface o redesenho quando um
// quadro que faltou chega. Tudo o mais é reexportado.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { videoFailureLine } from '../core/videoFrames';
import type { MediaItem } from '../core/document';
import { withVideoMedia } from './contentDraw';
import { createVideoDecoder } from './videoDecoder';
import { beginVideoDraw, createVideoViewer, deliverVideoFrame, holdsVideoFrame, installVideoSource, type VideoViewer } from './videoStore';

export * from './videoStore';

const failureListeners = new Set<(line: string) => void>();
const reported = new Set<string>();

/** As linhas do Output das falhas que só o decodificador descobre, uma por vídeo. */
export function onVideoFailure(listener: (line: string) => void): () => void {
  failureListeners.add(listener);
  return () => failureListeners.delete(listener);
}

export function reportVideoFailure(name: string, frame: number, anyGood: boolean): void {
  if (reported.has(name)) return;
  reported.add(name);
  const line = videoFailureLine(name, frame, anyGood);
  for (const listener of failureListeners) listener(line);
}

const decoder = createVideoDecoder({ deliver: (want, image) => deliverVideoFrame(want, image, want.stream), failed: reportVideoFailure, have: (want) => holdsVideoFrame(want.stream, want.frame) });
installVideoSource(decoder);

/** O desenho de uma prévia (Library, miniaturas): com os vídeos de `media`, pedindo o que faltar. */
export function drawPreviewWithVideo(viewer: VideoViewer, media: readonly MediaItem[] | undefined, draw: () => void): void {
  if (!media) {
    viewer.clear();
    return draw();
  }
  const done = beginVideoDraw();
  try {
    withVideoMedia(media, draw);
  } finally {
    viewer.drew(done(), media);
  }
}

/** O consumidor de um componente; `tick` vai nas dependências do desenho. */
export function useVideoViewer(kind: 'stage' | 'preview' | 'ahead'): { readonly viewer: VideoViewer; readonly tick: number } {
  const [viewer] = useState(() => createVideoViewer(kind));
  const tick = useSyncExternalStore(viewer.subscribe, viewer.tick);
  useEffect(() => () => viewer.clear(), [viewer]);
  return { viewer, tick };
}
