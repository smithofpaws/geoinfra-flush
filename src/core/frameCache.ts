// A regra pura do cache de quadros do palco. O documento desenhado num quadro "sem seleção" vira uma imagem guardada sob uma chave; aqui
// ficam a chave, quando um quadro pode entrar, o limite de memória, o LRU com bytes e a regra do adiantamento. Nada daqui conhece DOM nem Electron:
// quem guarda as telas é o renderer (frameCacheStore.ts) e quem desenha é o StageArea.

// ---- Identidade de objeto ----

const ids = new WeakMap<object, number>();
let nextId = 1;

/** Número estável por objeto (WeakMap de módulo): o mesmo objeto, o mesmo número; nunca se repete. O documento é imutável, então o número identifica o conteúdo. */
export function objectId(o: object): number {
  let id = ids.get(o);
  if (id === undefined) {
    id = nextId++;
    ids.set(o, id);
  }
  return id;
}

// ---- A chave ----

/** O fundo da edição no lugar, como o StageArea o recebe (StageEditing), só no que muda o desenho. */
export interface EditKeyInput {
  readonly layer: number | null;
  readonly offset: readonly [number, number];
  readonly isolated: boolean;
  readonly registration: readonly [number, number] | null;
  /** backdrop.below, backdrop.above, outer.below, outer.above, nessa ordem. */
  readonly parts: readonly (readonly { readonly shape: object; readonly elements: object; readonly outline?: string }[])[];
}

/** A edição no lugar por estrutura (como o sameEditingView): refeita pelo App com as mesmas formas, dá a mesma chave. */
export function editingKey(e: EditKeyInput | null): string {
  if (e === null) return 'null';
  return JSON.stringify([e.layer, e.offset, e.isolated, e.registration, e.parts.map((p) => p.map((i) => [objectId(i.shape), objectId(i.elements), i.outline ?? null]))]);
}

export interface FrameView {
  /** A tela em pixels do dispositivo. */
  readonly cw: number;
  readonly ch: number;
  /** Onde o palco começa nela (a rolagem). */
  readonly stageX: number;
  readonly stageY: number;
  /** O zoom. */
  readonly scale: number;
  readonly dpr: number;
  readonly pasteboard: boolean;
}

export interface FrameKeyInput {
  readonly owner: number;
  readonly doc: object;
  readonly scene: number;
  readonly frame: number;
  readonly view: FrameView;
  /** props.onion, por valor. */
  readonly onion: unknown | null;
  readonly previewMode: string;
  readonly editing: EditKeyInput | null;
  /** O que mais o desenho do documento lê: grade, guias, prefs (por objectId), ticks. Números, textos, booleanos ou null. */
  readonly extra: readonly (string | number | boolean | null)[];
}

function keyParts(i: Omit<FrameKeyInput, 'frame'>): unknown[] {
  const v = i.view;
  return [v.cw, v.ch, v.stageX, v.stageY, v.scale, v.dpr, v.pasteboard, JSON.stringify(i.onion ?? null), i.previewMode, editingKey(i.editing), JSON.stringify(i.extra)];
}

/** A chave de um quadro. Mesma entrada, mesmo texto; qualquer campo diferente, outro texto. */
export function frameCacheKey(i: FrameKeyInput): string {
  return [i.owner, objectId(i.doc), i.scene, i.frame, ...keyParts(i)].join('|');
}

/** A chave sem o quadro: a do pintor do adiantamento. */
export function frameViewKey(i: Omit<FrameKeyInput, 'frame'>): string {
  return ['v', i.owner, objectId(i.doc), i.scene, ...keyParts(i)].join('|');
}

// ---- Quando o quadro entra ----

export interface CacheableInput {
  readonly selection: boolean;
  readonly drag: boolean;
  readonly buttonPress: boolean;
  readonly multiFrame: boolean;
  readonly textSession: boolean;
  readonly guideDrag: boolean;
}

/** Só o quadro em que nada do que se desenha depende da seleção ou de um gesto lê e grava imagem: o desenho da seleção (parte levantada, destaque do grupo) não vai por cima de uma imagem pronta sem mudar pixel. */
export function frameCacheable(s: CacheableInput): boolean {
  return !(s.selection || s.drag || s.buttonPress || s.multiFrame || s.textSession || s.guideDrag);
}

// ---- Memória ----

export const MIB = 2 ** 20;
export const FRAME_CACHE_MIN = 256 * MIB;
export const FRAME_CACHE_MAX = 1024 * MIB;

/** clamp(floor(total / 8), 256 MiB, 1 GiB); sem a RAM (null, NaN, ≤ 0), o mínimo. */
export function frameCacheBudget(totalMemory: number | null | undefined): number {
  if (typeof totalMemory !== 'number' || !Number.isFinite(totalMemory) || totalMemory <= 0) return FRAME_CACHE_MIN;
  return Math.min(FRAME_CACHE_MAX, Math.max(FRAME_CACHE_MIN, Math.floor(totalMemory / 8)));
}

interface Entry<V> {
  readonly owner: number;
  readonly bytes: number;
  readonly value: V;
  readonly kind: 'frame' | 'below';
  /** O relógio do último uso (valor antes de subir). */
  use: number;
}

/**
 * LRU com bytes, dono e a regra de admissão das rodadas. Mutável, como o pixelMemo: não é modelo e não guarda nada do documento além da chave.
 * O Map está sempre na ordem de uso (a mais velha primeiro): get e put reinserem.
 */
export class ImageLru<V> {
  readonly budget: number;
  private readonly map = new Map<string, Entry<V>>();
  private used = 0;
  private clock = 0;

  /** `keep`: a chave que não sai para dar lugar a outra e que entra mesmo sem caber. Ausente = nenhuma. */
  constructor(
    budget: number,
    private readonly release: (value: V, key: string) => void,
    private readonly keep?: (key: string) => boolean,
  ) {
    this.budget = budget;
  }

  get usedBytes(): number {
    return this.used;
  }
  get size(): number {
    return this.map.size;
  }
  /** O relógio de uso: sobe a cada get que acha e a cada put que entra. Quem abre uma rodada guarda este valor como `since`. */
  now(): number {
    return this.clock;
  }
  get(key: string): V | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    e.use = this.clock++;
    this.map.delete(key);
    this.map.set(key, e);
    return e.value;
  }
  peek(key: string): V | undefined {
    return this.map.get(key)?.value;
  }
  has(key: string): boolean {
    return this.map.has(key);
  }

  /** Entra (true) tirando as menos usadas que for preciso. Com `since`, só pode tirar as de uso < since; se não basta, não entra (false) e nada sai. Chave que já existe é trocada. bytes > budget → false. A chave de `keep` sempre entra. */
  put(key: string, owner: number, bytes: number, value: V, opts?: { readonly since?: number; readonly kind?: 'frame' | 'below' }): boolean {
    const kept = this.keep?.(key) ?? false;
    if (!kept && !(bytes <= this.budget)) return false;
    const old = this.map.get(key);
    let free = this.budget - (this.used - (old?.bytes ?? 0));
    const victims: string[] = [];
    if (free < bytes) {
      for (const [k, e] of this.map) {
        if (k === key || this.keep?.(k)) continue;
        if (opts?.since !== undefined && e.use >= opts.since) break;
        victims.push(k);
        free += e.bytes;
        if (free >= bytes) break;
      }
      if (free < bytes && !kept) return false;
    }
    if (old) this.remove(key);
    for (const k of victims) this.remove(k);
    this.map.set(key, { owner, bytes, value, kind: opts?.kind ?? 'frame', use: this.clock++ });
    this.used += bytes;
    return true;
  }

  /** Tira as menos usadas, menos as de `keep`, até caber no limite. */
  trim(): void {
    for (const k of [...this.map.keys()]) {
      if (this.used <= this.budget) return;
      if (!this.keep?.(k)) this.remove(k);
    }
  }

  /** Tira tudo do dono (release em cada uma). */
  dropOwner(owner: number): void {
    for (const [k, e] of [...this.map]) if (e.owner === owner) this.remove(k);
  }
  /** Tira uma chave (release); a tela que perdeu o contexto. */
  delete(key: string): void {
    this.remove(key);
  }
  clear(): void {
    for (const k of [...this.map.keys()]) this.remove(k);
  }
  owners(): number {
    return new Set([...this.map.values()].map((e) => e.owner)).size;
  }

  private remove(key: string): void {
    const e = this.map.get(key);
    if (!e) return;
    this.map.delete(key);
    this.used -= e.bytes;
    this.release(e.value, key);
  }
}

// ---- Adiantamento ----

/** Os seguintes em volta: atual+1 … count−1, depois 0 … atual−1. count ≤ 1 → []. */
export function prefetchOrder(current: number, count: number): number[] {
  if (count <= 1) return [];
  const out: number[] = [];
  for (let f = current + 1; f < count; f++) out.push(f);
  for (let f = 0; f < Math.min(current, count); f++) out.push(f);
  return out;
}

/** O primeiro da ordem que `cached` não tem; null = acabou. */
export function nextPrefetchFrame(order: readonly number[], cached: (frame: number) => boolean): number | null {
  for (const f of order) if (!cached(f)) return f;
  return null;
}

export const PREFETCH_IDLE_MS = 300;

export interface PrefetchGate {
  readonly now: number;
  readonly lastActivity: number;
  readonly playing: boolean;
  readonly gesture: boolean;
  readonly textSession: boolean;
  readonly cacheOn: boolean;
  readonly prefetchOn: boolean;
  readonly cacheable: boolean;
  /**
   * A janela (ou a aba) do Test Movie aberta. O player toca o filme na GPU, e a espera da GPU de cada quadro adiantado (o pixel lido no fim) passava de
   * 50 ms disputando com ele (até 66,7 ms no documento grande): tocar o filme conta como a reprodução.
   */
  readonly testMovie: boolean;
  /**
   * Uma exportação em curso (da interface ou do MCP). O quadro adiantado do documento grande segura a janela uns 45 a 50 ms (desenho e a espera da GPU) e, com o
   * Worker exportando, passava dos 50 ms que o permite; a interface parada durante a exportação não é ociosidade para adiantar quadros.
   */
  readonly exporting: boolean;
}

/**
 * A interface está parada: 300 ms sem atividade, sem reprodução (nem o Test Movie aberto), exportação, gesto nem texto em edição, cache e adiantamento ligados e o quadro
 * atual entra no cache.
 */
export function prefetchAllowed(g: PrefetchGate): boolean {
  return g.cacheOn && g.prefetchOn && g.cacheable && !g.playing && !g.testMovie && !g.exporting && !g.gesture && !g.textSession && g.now - g.lastActivity >= PREFETCH_IDLE_MS;
}

// ---- A imagem de baixo ----

export interface BelowGate {
  readonly now: number;
  readonly lastActivity: number;
  readonly playing: boolean;
  readonly gesture: boolean;
  readonly textSession: boolean;
  readonly stillOn: boolean;
  readonly selection: boolean;
}

/** 300 ms parado (PREFETCH_IDLE_MS), sem reprodução, gesto, texto em edição nem seleção, com o palco em camadas ligado. Não depende da chave do cache de quadros. */
export function belowBuildAllowed(g: BelowGate): boolean {
  return g.stillOn && !g.playing && !g.gesture && !g.textSession && !g.selection && g.now - g.lastActivity >= PREFETCH_IDLE_MS;
}
