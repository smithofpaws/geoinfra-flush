// A chave de teste do desenho do palco em camadas, os contadores que o roteiro e2e lê e o tick que refaz o desenho quando a chave troca. A sonda só é
// instalada com `?e2e` na URL (o processo principal carrega a página assim em modo e2e), como a.
import { useEffect, useState, useSyncExternalStore } from 'react';

export interface StagePaintStats {
  /** Quadros que desenharam o documento inteiro (desenho inteiro e construção). */
  readonly documentDraws: number;
  /** Construções das imagens paradas. */
  readonly stillBuilds: number;
  /** Construções em que alguma imagem parada de cima ficou em par (branco e preto), porque há texto acima do que anda. */
  readonly pairBuilds: number;
  /** Quadros de mover (cópia, o que anda, composição). */
  readonly movePasses: number;
  /** Quadros só de auxílios (cópia do shot e auxílios). */
  readonly aidPasses: number;
  /** Quadros que tinham plano mas voltaram ao desenho inteiro (máximo de imagens, Blending). */
  readonly fallbacks: number;
  /** Imagens da construção atual (0 sem imagem). */
  readonly stillImages: number;
  readonly lastFallback: 'images' | 'blend' | null;
  /** Quadros de edição (a região que a edição mudou sobre o desenho anterior, com a imagem de baixo). */
  readonly editPasses: number;
  /** Imagens de baixo feitas (na hora, no desenho inteiro, ou no tempo ocioso). */
  readonly belowBuilds: number;
  /** Quadros que seriam de edição e voltaram ao desenho inteiro. */
  readonly editMisses: number;
  readonly lastEditMiss: 'below' | 'change' | 'region' | 'frame' | 'view' | null;
  /** A vista tem a imagem de baixo da camada atual. */
  readonly belowReady: boolean;
  /** O tempo do efeito de desenho a cada documento novo (ms, a decisão e o relógio do fim). Zerado pelo reset. */
  readonly docPaints: readonly { readonly ms: number; readonly decision: string; readonly t: number }[];
}

declare global {
  interface Window {
    probeStagePaint?: { set(on: boolean): void; stats(): StagePaintStats; reset(): void };
  }
}

type Counter = 'documentDraws' | 'stillBuilds' | 'pairBuilds' | 'movePasses' | 'aidPasses' | 'editPasses' | 'belowBuilds' | 'editMisses';
const counts: Record<Counter | 'fallbacks', number> = { documentDraws: 0, stillBuilds: 0, pairBuilds: 0, movePasses: 0, aidPasses: 0, fallbacks: 0, editPasses: 0, belowBuilds: 0, editMisses: 0 };
let lastEditMiss: StagePaintStats['lastEditMiss'] = null;
let belowReady = false;
let docPaints: { ms: number; decision: string; t: number }[] = [];
let stillImages = 0;
let lastFallback: StagePaintStats['lastFallback'] = null;
let layersOn = true;
let tick = 0;
const listeners = new Set<() => void>();

export function countStagePaint(kind: Counter): void {
  counts[kind]++;
}
export function countFallback(reason: 'images' | 'blend'): void {
  counts.fallbacks++;
  lastFallback = reason;
}
export function setStillImages(n: number): void {
  stillImages = n;
}
/** O quadro que seria de edição voltou ao desenho inteiro, e por quê. */
export function countEditMiss(reason: NonNullable<StagePaintStats['lastEditMiss']>): void {
  counts.editMisses++;
  lastEditMiss = reason;
}
/** A vista tem a imagem de baixo da camada atual (o `data-below` da tela do palco). */
export function setBelowReady(ready: boolean): void {
  belowReady = ready;
}
/** O tempo de um efeito de desenho que usou documento novo (as três medidas de redesenho do bench leem isto). */
export function noteDocPaint(ms: number, decision: string): void {
  docPaints.push({ ms, decision, t: performance.now() });
  // Um roteiro longo não acumula sem fim: só as últimas ficam.
  if (docPaints.length > 2000) docPaints = docPaints.slice(-1000);
}
export function stagePaintStats(): StagePaintStats {
  return { ...counts, stillImages, lastFallback, lastEditMiss, belowReady, docPaints: [...docPaints] };
}
/** Zera os contadores (stillImages e lastFallback ficam). */
export function resetStagePaintStats(): void {
  for (const k of Object.keys(counts) as (keyof typeof counts)[]) counts[k] = 0;
  lastEditMiss = null;
  docPaints = [];
}

/** A chave de teste: ligada (de fábrica), o palco desenha em camadas; desligada, todo quadro é o desenho inteiro com os auxílios logo depois (o caminho das versões anteriores). */
export const stageLayersOn = (): boolean => layersOn;
/** Trocar a chave sobe o tick: o palco desenha de novo e descarta as imagens guardadas. */
export function setStageLayers(on: boolean): void {
  layersOn = on;
  tick++;
  for (const l of listeners) l();
}

/** Põe window.probeStagePaint só com ?e2e na URL. */
export function installStagePaintProbe(): void {
  if (!new URLSearchParams(window.location.search).has('e2e')) return;
  window.probeStagePaint = { set: setStageLayers, stats: stagePaintStats, reset: resetStagePaintStats };
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** O tick que sobe a cada troca da chave (useSyncExternalStore, como useDrawCacheTick): o StageArea o põe nas dependências do efeito de desenho. */
export function useStagePaintTick(): number {
  return useSyncExternalStore(subscribe, () => tick);
}

/**
 * O devicePixelRatio de agora, que muda sem o tamanho em CSS mudar (outra tela, escala do Windows): a imagem guardada do palco tem o tamanho em pixels do
 * dispositivo e precisa ser refeita. O `matchMedia` de uma resolução só avisa quando ela deixa de valer, então a escuta é refeita a cada troca.
 */
export function useDevicePixelRatio(): number {
  const [dpr, setDpr] = useState(() => window.devicePixelRatio || 1);
  useEffect(() => {
    let query: MediaQueryList | null = null;
    const read = () => setDpr((prev) => {
      const now = window.devicePixelRatio || 1;
      return prev === now ? prev : now;
    });
    const onChange = () => {
      read();
      watch();
    };
    const watch = () => {
      query?.removeEventListener('change', onChange);
      query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      query.addEventListener('change', onChange);
    };
    watch();
    window.addEventListener('resize', read);
    read();
    return () => {
      query?.removeEventListener('change', onChange);
      window.removeEventListener('resize', read);
    };
  }, []);
  return dpr;
}
