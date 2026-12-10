// O agendador do adiantamento. Com a interface parada (300 ms sem mouse nem teclado, sem reprodução, gesto nem texto em edição), os quadros seguintes
// ao atual são desenhados UM por vez numa tela de trabalho e guardados no cache. Para no primeiro evento: entre um passo e outro o navegador trata a entrada, e dentro
// do passo o pintor desiste antes de cada camada se `isInputPending` diz que há entrada esperando. A regra (ordem, portão) é de core/frameCache.ts.
import { PREFETCH_IDLE_MS, belowBuildAllowed, nextPrefetchFrame, prefetchAllowed, prefetchOrder, type PrefetchGate } from '../core/frameCache';
import { countFrameCache, frameCacheOn, framePrefetchOn, noteFramesPerTask, noteIdleMs, registerFrameCacheSources, type PrefetchState } from './frameCacheProbe';
import { frameCache, prefetchCanvas, storeFrame } from './frameCacheStore';
import type { CtxState } from './stillCanvas';
import { stageLayersOn } from './stagePaintProbe';

export interface PrefetchPainter {
  readonly owner: number;
  /** A chave da vista (a chave sem o quadro). */
  readonly viewKey: string;
  readonly current: number;
  /** timelineFrameCount da timeline do palco. */
  readonly count: number;
  readonly keyFor: (frame: number) => string;
  /** Desenha o quadro na tela de trabalho e devolve o estado do contexto; lança PrefetchAbort se chegou entrada. */
  readonly render: (frame: number, target: HTMLCanvasElement) => CtxState;
  /**
   * A imagem de baixo que falta para a camada atual (o StageArea só a põe quando o slot não vale). Vai antes dos quadros e tem o portão dela (belowBuildAllowed): vale também
   * com o quadro fora do cache e com o cache desligado. `render` desenha o documento até a camada atual na tela de trabalho e devolve o estado do contexto.
   */
  readonly below?: {
    readonly slot: string;
    readonly render: (target: HTMLCanvasElement) => CtxState;
    readonly done: (canvas: HTMLCanvasElement, state: CtxState) => void;
  };
}

/** O pintor desistiu porque chegou entrada: nada foi guardado. */
export class PrefetchAbort extends Error {}

type Gate = Omit<PrefetchGate, 'now' | 'lastActivity' | 'testMovie' | 'exporting'> & { readonly selection: boolean };

let painter: PrefetchPainter | null = null;
let gate: Gate | null = null;
let stage: HTMLCanvasElement | null = null;
let lastActivity = performance.now();
let state: PrefetchState = 'off';
let timer: ReturnType<typeof setTimeout> | undefined;
let idle: { cancel: () => void } | null = null;
/** O relógio de uso do cache quando esta rodada do adiantamento começou (decisão 5). */
let roundSince: number | null = null;
/** A vista e o quadro em que a memória da rodada acabou: não tenta de novo até mudar. */
let fullSig: string | null = null;

const signature = (): string => (painter ? `${painter.viewKey}#${painter.current}` : '');

function setState(next: PrefetchState): void {
  state = next;
  if (stage) stage.dataset.prefetch = next;
}

function schedule(ms: number): void {
  if (timer !== undefined) return;
  timer = setTimeout(tick, Math.max(0, ms));
}

function cancelIdle(): void {
  idle?.cancel();
  idle = null;
}

/** Uma tarefa no tempo ocioso do navegador (com setTimeout de 50 ms quando não existe requestIdleCallback). */
function scheduleIdle(run: () => void): void {
  cancelIdle();
  if (typeof requestIdleCallback === 'function') {
    const handle = requestIdleCallback(() => {
      idle = null;
      run();
    }, { timeout: 200 });
    idle = { cancel: () => cancelIdleCallback(handle) };
  } else {
    const handle = setTimeout(() => {
      idle = null;
      run();
    }, 50);
    idle = { cancel: () => clearTimeout(handle) };
  }
}

/** Para o gate.layer do pintor: true = há entrada esperando (isInputPending; false onde não existe). */
export function inputPending(): boolean {
  const scheduling = (navigator as unknown as { scheduling?: { isInputPending?: (o?: { includeContinuous?: boolean }) => boolean } }).scheduling;
  return scheduling?.isInputPending?.({ includeContinuous: true }) ?? false;
}

/** Botão do mouse apertado em qualquer lugar da janela: um gesto (laço, arraste parado) que o StageArea nem sempre guarda em estado. */
let pointerDown = false;
/** A janela (ou a aba) do Test Movie aberta: o player toca o filme e o adiantamento dos quadros espera (prefetchAllowed). */
let testMovieOpen = false;
/** Uma exportação em curso (a fila do exportWorkerClient): o adiantamento dos quadros espera ela acabar. */
let exportRunning = false;

const liveGate = (): (PrefetchGate & { readonly selection: boolean }) | null =>
  gate && painter
    ? { ...gate, gesture: gate.gesture || pointerDown, cacheOn: frameCacheOn(), prefetchOn: framePrefetchOn(), testMovie: testMovieOpen, exporting: exportRunning, now: performance.now(), lastActivity }
    : null;

/** O Test Movie abriu (o publishActions, depois de o filme abrir) ou fechou (o main avisa: testMovie:closed). Ao fechar, o adiantamento volta depois de 300 ms parado. */
export function setTestMovieOpen(open: boolean): void {
  if (open === testMovieOpen) return;
  testMovieOpen = open;
  if (!open) noteActivity();
}

/** Uma exportação começou ou acabou (exportWorkerClient). Ao acabar, o adiantamento volta depois de 300 ms parado. */
export function setExportRunning(running: boolean): void {
  if (running === exportRunning) return;
  exportRunning = running;
  if (!running) noteActivity();
}

/** Falta a imagem de baixo e a interface está parada (o portão dela não é o dos quadros). */
const belowDue = (g: PrefetchGate & { readonly selection: boolean }): boolean =>
  !!painter?.below && belowBuildAllowed({ now: g.now, lastActivity: g.lastActivity, playing: g.playing, gesture: g.gesture, textSession: g.textSession, stillOn: stageLayersOn(), selection: g.selection });

/** Chamado pelos eventos de entrada e por todo quadro do palco: a interface está ocupada. */
export function noteActivity(): void {
  lastActivity = performance.now();
  if (state === 'off') {
    // Sem o adiantamento dos quadros a imagem de baixo ainda espera a interface parar.
    if (painter?.below) {
      cancelIdle();
      schedule(PREFETCH_IDLE_MS);
    }
    return;
  }
  cancelIdle();
  if (state !== 'waiting') setState('waiting');
  schedule(PREFETCH_IDLE_MS);
}

function tick(): void {
  timer = undefined;
  const g = liveGate();
  if (!g || !painter || !stage) return;
  const wait = g.lastActivity + PREFETCH_IDLE_MS - g.now;
  if (!painter.below && (!g.cacheOn || !g.prefetchOn)) {
    setState('off');
    return;
  }
  if (wait > 0) {
    schedule(wait);
    return;
  }
  if (!belowDue(g) && !prefetchAllowed(g)) {
    setState(g.cacheOn && g.prefetchOn ? 'waiting' : 'off');
    return;
  }
  step(true);
}

function step(first = false): void {
  const g = liveGate();
  const p = painter;
  const st = stage;
  if (!g || !p || !st) return;
  // A imagem de baixo primeiro, antes dos quadros.
  if (belowDue(g)) {
    const before = state;
    if (g.cacheOn && g.prefetchOn) setState('running');
    else if (before !== 'off') setState('off');
    const sig = signature();
    scheduleIdle(() => drawBelow(sig));
    return;
  }
  if (!prefetchAllowed(g)) {
    setState(g.cacheOn && g.prefetchOn ? 'waiting' : 'off');
    schedule(PREFETCH_IDLE_MS);
    return;
  }
  const sig = signature();
  if (fullSig === sig) {
    setState('full');
    return;
  }
  const cache = frameCache();
  const next = nextPrefetchFrame(prefetchOrder(p.current, p.count), (f) => cache.has(p.keyFor(f)));
  if (next === null) {
    setState('done');
    return;
  }
  if (first || state !== 'running') roundSince = cache.now();
  setState('running');
  scheduleIdle(() => draw(next, sig));
}

let probe: CanvasRenderingContext2D | null = null;

/**
 * Espera a GPU sem ler a tela de trabalho: o getImageData nela a faria virar tela de CPU e o quadro adiantado sairia rasterizado diferente do desenhado na hora.
 * A leitura é de uma tela pequena à parte, que recebe um pedaço de 1 pixel dela.
 */
function syncGpu(target: HTMLCanvasElement): void {
  if (!probe) {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    probe = c.getContext('2d', { willReadFrequently: true });
  }
  if (!probe) return;
  probe.clearRect(0, 0, 1, 1);
  probe.drawImage(target, 0, 0, 1, 1, 0, 0, 1, 1);
  probe.getImageData(0, 0, 1, 1);
}

/** A imagem de baixo, numa tarefa só. Desiste (nada é guardado) se chegou entrada ou o palco mudou. */
function drawBelow(sig: string): void {
  const p = painter;
  const st = stage;
  const g = liveGate();
  const below = p?.below;
  if (!p || !st || !g || !below || signature() !== sig || !belowDue(g)) {
    if (state === 'running') setState('waiting');
    schedule(PREFETCH_IDLE_MS);
    return;
  }
  try {
    const target = prefetchCanvas(st.width, st.height);
    const ctxState = below.render(target);
    syncGpu(target);
    below.done(target, ctxState);
    // O trabalho está feito: o próximo efeito do palco volta a pôr o pintor se for preciso.
    painter = { ...p, below: undefined };
  } catch (e) {
    if (!(e instanceof PrefetchAbort)) throw e;
    countFrameCache('prefetchAborts');
    if (state === 'running') setState('waiting');
    schedule(PREFETCH_IDLE_MS);
    return;
  }
  step();
}

/** Um quadro por tarefa. */
function draw(frame: number, sig: string): void {
  const p = painter;
  const st = stage;
  const g = liveGate();
  if (!p || !st || !g || signature() !== sig || !prefetchAllowed(g)) {
    if (state === 'running') setState('waiting');
    schedule(PREFETCH_IDLE_MS);
    return;
  }
  let drawn = 0;
  try {
    noteIdleMs(g.now - g.lastActivity);
    const target = prefetchCanvas(st.width, st.height);
    const ctxState = p.render(frame, target);
    // Um pixel lido espera a GPU acabar este quadro: sem isso as chamadas de desenho (rápidas na CPU) enfileiram quadros na GPU e a tecla seguinte espera a fila toda.
    syncGpu(target);
    drawn++;
    countFrameCache('prefetchDraws');
    const entered = storeFrame(p.keyFor(frame), p.owner, target, ctxState, { prefetched: true, ...(roundSince === null ? {} : { since: roundSince }) });
    noteFramesPerTask(drawn);
    if (!entered) {
      // A memória da rodada acabou: o que coube fica e acerta em toda volta.
      fullSig = sig;
      setState('full');
      return;
    }
  } catch (e) {
    if (!(e instanceof PrefetchAbort)) throw e;
    countFrameCache('prefetchAborts');
    setState('waiting');
    schedule(PREFETCH_IDLE_MS);
    return;
  }
  step();
}

/**
 * O StageArea entrega o pintor do último quadro mostrado (null: o quadro não entra no cache) e o portão de agora. Todo quadro do palco é atividade: a reprodução
 * e um arraste parado mantêm a interface ocupada.
 */
export function setPrefetchSource(next: PrefetchPainter | null, nextGate: Gate, canvas: HTMLCanvasElement): void {
  painter = next;
  gate = nextGate;
  stage = canvas;
  if (fullSig !== null && fullSig !== signature()) fullSig = null;
  cancelIdle();
  lastActivity = performance.now();
  if (!frameCacheOn() || !framePrefetchOn()) {
    setState('off');
    if (next?.below) schedule(PREFETCH_IDLE_MS);
    return;
  }
  setState('waiting');
  schedule(PREFETCH_IDLE_MS);
}

/** Muda parte do portão sem redesenhar o palco (Play e Stop). */
export function patchPrefetchGate(patch: Partial<Gate>): void {
  if (gate) gate = { ...gate, ...patch };
  noteActivity();
}

/** O palco saiu da tela: nada mais a adiantar. */
export function clearPrefetchSource(canvas: HTMLCanvasElement | null): void {
  if (canvas !== null && stage !== canvas) return;
  painter = null;
  gate = null;
  cancelIdle();
  stage = null;
}

/** A chave de teste ligou ou desligou o cache ou o adiantamento. */
function refresh(): void {
  cancelIdle();
  if (!stage) return;
  if (!frameCacheOn() || !framePrefetchOn()) {
    setState('off');
    return;
  }
  fullSig = null;
  setState('waiting');
  schedule(PREFETCH_IDLE_MS);
}

let installed = false;
/** Instala os ouvintes da window (uma vez, no main.tsx): captura, passivos. */
export function installPrefetchListeners(): void {
  if (installed) return;
  installed = true;
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'keydown', 'keyup', 'wheel']) {
    window.addEventListener(type, noteActivity, { capture: true, passive: true });
  }
  // `buttons` diz se há botão apertado a cada evento (também corrige um soltar que caiu fora da janela).
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
    window.addEventListener(type, (e) => (pointerDown = type !== 'pointerup' && type !== 'pointercancel' && (e as PointerEvent).buttons !== 0), { capture: true, passive: true });
  }
  window.addEventListener('blur', () => (pointerDown = false));
  // A janela e a aba do Test Movie avisam quando fecham.
  window.host?.onTestMovieClosed?.(() => setTestMovieOpen(false));
}

registerFrameCacheSources({ prefetch: () => state, onPrefetchSwitch: refresh });
