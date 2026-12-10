// A única memória do cache de quadros (para todas as abas). Cada imagem é uma tela fora do DOM, do tamanho da tela do palco, que só recebe cópia
// ('copy', exata, provada). A regra de quem entra e quem sai é de core/frameCache.ts (ImageLru); aqui ficam as telas, o pool delas e o contextlost.
import { parseLaunchArgument } from '../core/welcome';
import { ImageLru, frameCacheBudget } from '../core/frameCache';
import { countFrameCache, registerFrameCacheSources } from './frameCacheProbe';
import { copyCanvas, type CtxState } from './stillCanvas';
import { sizeCanvas } from './canvasSize';

export interface FrameImage {
  readonly canvas: HTMLCanvasElement;
  readonly state: CtxState;
  /** Veio do adiantamento. */
  readonly prefetched: boolean;
  /** Já foi mostrada no palco (uma imagem do adiantamento só conta como `prefetchHit` na primeira vez). */
  shown: boolean;
}

/**
 * A imagem de baixo de uma vista (o fundo, a grade e as camadas de baixo da camada `layer`, no quadro `frame`). Mesma memória e mesmo LRU das imagens dos quadros
 * (kind 'below'); a chave do LRU é o slot (`below|<dono>|<vista>`), uma imagem por vista. `doc` é o documento com que ela vale (anda junto com ele, belowStill); `key` é a chave
 * da vista sem o arraste; `editing` é a edição no lugar com que foi desenhada.
 */
export interface BelowRecord extends FrameImage {
  layer: number;
  frame: number;
  doc: object;
  key: readonly unknown[];
  editing: object | null;
}

/** Telas soltas por tamanho, para a próxima imagem do mesmo tamanho: criar e alocar uma tela por quadro da reprodução custaria mais que a cópia. */
const POOL_MAX = 4;
const pool = new Map<string, HTMLCanvasElement[]>();
let pooled = 0;
/** A chave de cada tela guardada, para o contextlost achar a entrada. */
const keyOf = new WeakMap<HTMLCanvasElement, string>();
/** Saídas que não são "o usado há mais tempo" (aba fechada, limpeza, tela perdida) não contam como evicção. */
let quiet = 0;

let lru: ImageLru<FrameImage | BelowRecord> | null = null;

function recycle(canvas: HTMLCanvasElement): void {
  const k = `${canvas.width}x${canvas.height}`;
  const list = pool.get(k) ?? [];
  list.push(canvas);
  pool.set(k, list);
  pooled++;
  // O que passar de 4 telas soltas é zerado (a memória volta).
  while (pooled > POOL_MAX) {
    for (const [pk, l] of pool) {
      const old = l.shift();
      if (l.length === 0) pool.delete(pk);
      if (old) {
        old.width = 0;
        old.height = 0;
        pooled--;
        break;
      }
    }
  }
}

function take(width: number, height: number): HTMLCanvasElement {
  const k = `${width}x${height}`;
  const list = pool.get(k);
  const reused = list?.pop();
  if (list && list.length === 0) pool.delete(k);
  if (reused) {
    pooled--;
    return reused;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.addEventListener('contextlost', () => {
    // Uma tela que perdeu o contexto tira a entrada dela do cache: nunca é lida estragada.
    const key = keyOf.get(canvas);
    if (key !== undefined && lru?.peek(key)?.canvas === canvas) {
      quiet++;
      try {
        lru.delete(key);
      } finally {
        quiet--;
      }
    }
  });
  return canvas;
}

/** Lê window.host.launchArgument uma vez; o limite é frameCacheBudget(totalMemory). */
export function frameCache(): ImageLru<FrameImage | BelowRecord> {
  if (!lru) {
    const arg = typeof window !== 'undefined' ? window.host?.launchArgument : null;
    const info = parseLaunchArgument(arg ? [arg] : []);
    lru = new ImageLru<FrameImage | BelowRecord>(frameCacheBudget(info.totalMemory), (image) => {
      if (quiet === 0) countFrameCache('evictions');
      recycle(image.canvas);
    });
  }
  return lru;
}

/** Copia `from` para uma tela do pool (ou nova) e põe sob `key`; false = recusada (a regra das rodadas). */
export function storeFrame(key: string, owner: number, from: HTMLCanvasElement, state: CtxState, opts: { prefetched: boolean; since?: number }): boolean {
  const cache = frameCache();
  const bytes = from.width * from.height * 4;
  const canvas = take(from.width, from.height);
  // Memória comum (willReadFrequently): até 1 GiB de telas de GPU esgota a memória dela (o Chromium acusa "GPU state invalid"). A cópia continua exata ('copy').
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    recycle(canvas);
    return false;
  }
  copyCanvas(ctx, from);
  keyOf.set(canvas, key);
  const image: FrameImage = { canvas, state, prefetched: opts.prefetched, shown: !opts.prefetched };
  const entered = cache.put(key, owner, bytes, image, opts.since === undefined ? undefined : { since: opts.since });
  if (!entered) {
    recycle(canvas);
    countFrameCache('refused');
    return false;
  }
  countFrameCache('stores');
  return true;
}

/** Copia `from` (o palco no ponto em que o desenho chega à camada) para uma tela do pool e guarda como a imagem de baixo do slot; false = recusada. */
export function storeBelow(slot: string, owner: number, from: HTMLCanvasElement, state: CtxState, rec: Omit<BelowRecord, 'canvas' | 'state' | 'prefetched' | 'shown'>): boolean {
  const cache = frameCache();
  const bytes = from.width * from.height * 4;
  const canvas = take(from.width, from.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    recycle(canvas);
    return false;
  }
  copyCanvas(ctx, from);
  keyOf.set(canvas, slot);
  const image: BelowRecord = { ...rec, canvas, state, prefetched: false, shown: true };
  if (!cache.put(slot, owner, bytes, image, { kind: 'below' })) {
    recycle(canvas);
    countFrameCache('refused');
    return false;
  }
  return true;
}

/** A imagem de baixo do slot (e conta como usada no LRU). */
export function peekBelow(slot: string): BelowRecord | undefined {
  return lru?.get(slot) as BelowRecord | undefined;
}

/** Tira a imagem de baixo do slot (a vista fechou ou a memória dela não vale mais); não conta como evicção. */
export function dropBelow(slot: string): void {
  if (lru) quietly(() => lru!.delete(slot));
}

let work: HTMLCanvasElement | null = null;
/** A tela de trabalho do adiantamento (uma só, reaproveitada): do tamanho pedido, limpa e com o estado padrão. */
export function prefetchCanvas(width: number, height: number): HTMLCanvasElement {
  work ??= document.createElement('canvas');
  sizeCanvas(work, width, height);
  return work;
}

function quietly(run: () => void): void {
  quiet++;
  try {
    run();
  } finally {
    quiet--;
  }
}

export function dropFrameCacheOwner(owner: number): void {
  if (lru) quietly(() => lru!.dropOwner(owner));
}

export function clearFrameCache(): void {
  if (lru) quietly(() => lru!.clear());
}

registerFrameCacheSources({
  info: () => {
    const c = frameCache();
    return { entries: c.size, owners: c.owners(), usedBytes: c.usedBytes, budget: c.budget };
  },
  clear: clearFrameCache,
});
