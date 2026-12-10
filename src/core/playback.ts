// Reprodução da Timeline: o relógio do Control > Play, os quatro comandos de navegação (Step Forward e Backward, Rewind, Go To End), o
// arraste da marca pela régua, o que cada gesto faz enquanto toca e o Loop Playback do documento. Comportamento como o original em
// Puro e imutável: o tempo entra como número (`now`, ms), então o App usa performance.now e o teste
// um relógio virtual.

import { timelineFrameCount, keyframeAt, type Doc, type Timeline } from './document';
import { exitScope } from './editInPlace';
import { elapsedFrames } from './frameClock';
import { applyCellPick, clampCursor, stageSpanCells, type FramesStageState } from './frames';
import { DRAW_ALERT_TOOLS } from './layers';
import { documentForSave } from './nfl';
import { isMultiFrame, stageParts, type PlacedSelection } from './selection';
import type { ToolId } from './tools';

// ---- Menu e navegação ----

/** Os cinco primeiros itens do Control (Play, Rewind, Go To End, Step Forward e Step Backward) só habilitam com a linha do tempo de 2+
 *  quadros. Com menos, as teclas também não fazem nada. */
export const controlEnabled = (t: Timeline): boolean => timelineFrameCount(t) >= 2;

export type ControlCommand = 'stepForward' | 'stepBackward' | 'rewind' | 'goToEnd';

/**
 * O quadro (a partir de 0) para onde o comando leva o cursor; null = nada (linha do tempo de menos de 2 quadros, ou já no extremo). O último
 * quadro é o da LINHA DO TEMPO, não o da camada atual (n-end). Com o cursor além do fim (célula clicada depois do fim) Step Forward não faz
 * nada e Step Backward vai ao quadro de antes dele limitado ao último.
 */
export function controlTarget(t: Timeline, cursor: number, command: ControlCommand): number | null {
  const count = timelineFrameCount(t);
  if (count < 2) return null;
  const last = count - 1;
  switch (command) {
    case 'stepForward':
      return cursor < last ? cursor + 1 : null;
    case 'stepBackward':
      return cursor > 0 ? Math.min(cursor - 1, last) : null;
    case 'rewind':
      return cursor !== 0 ? 0 : null;
    case 'goToEnd':
      return cursor !== last ? last : null;
  }
}

// ---- Relógio ----

// A conta dos períodos mora em frameClock.ts (a página do Export HTML Canvas não leva este módulo); continua exportada daqui.
export { elapsedFrames };

/** Uma reprodução em andamento. Imutável; o relógio é do chamador. */
export interface Playback {
  /** O quadro (a partir de 0) que aparece no instante `startedAt`: o cursor, ou 0 quando o Enter foi no último quadro ou além. */
  readonly from: number;
  /** Instante do Enter, em ms. */
  readonly startedAt: number;
  /** doc.frameRate no Enter. */
  readonly fps: number;
  /** timelineFrameCount no Enter (nada que mude a linha do tempo acontece tocando: PLAYBACK_EFFECTS). */
  readonly count: number;
  /** doc.loopPlayback no Enter (ligar e desligar tocando vale para a próxima). */
  readonly loop: boolean;
  /** Tocando o filme inteiro (Play All Scenes), o comprimento de cada cena na ordem do documento; `from` e o quadro de
   *  playbackFrameAt são do filme. Ausente = só a cena atual (como antes). */
  readonly lengths?: readonly number[];
}

/** O Enter parado: null com menos de 2 quadros; `from` = cursor, ou 0 se o cursor está no último quadro ou além. */
export function startPlayback(t: Timeline, cursor: number, fps: number, loop: boolean, now: number): Playback | null {
  const count = timelineFrameCount(t);
  if (count < 2) return null;
  return { from: cursor >= count - 1 ? 0 : cursor, startedAt: now, fps, count, loop };
}

/**
 * O quadro que o relógio manda mostrar em `now`: cada quadro, também o de partida, fica 1000/fps ms na tela. Conta pelo relógio e não por chamada:
 * um salto do relógio (tela parada) dá o quadro do tempo (u-marquee). Com loop o 1 vem depois do último com o mesmo intervalo (nunca `done`);
 * sem loop para e fica no último quadro (`done`).
 */
export function playbackFrameAt(p: Playback, now: number): { frame: number; done: boolean } {
  const n = elapsedFrames(p.startedAt, now, p.fps);
  if (p.loop) return { frame: (p.from + n) % p.count, done: false };
  return { frame: Math.min(p.from + n, p.count - 1), done: p.from + n >= p.count - 1 };
}

// ---- Estado ----

/**
 * A seleção do palco posta no quadro `frame`, se o keyframe que vale ali na camada dela é o MESMO (identidade) que vale em selection.frame (o
 * conteúdo é o do keyframe: setas, Delete e commit continuam agindo nele). null se é outro keyframe, se a camada acaba antes ou se `selection` é
 * null. Mantém `unmarked`, `groups`, `pivot` e a seleção levantada como estão.
 */
export function followSelection(doc: Doc, selection: PlacedSelection | null, frame: number): PlacedSelection | null {
  if (!selection) return null;
  // Com partes em outros keyframes o Step e o Enter tiram a seleção do palco.
  if (isMultiFrame(selection)) return null;
  // Com várias camadas o keyframe de cada camada com parte tem de ser o mesmo nos dois quadros.
  const follows = stageParts(selection).every((part) => {
    const layer = doc.timelines[0]!.layers[part.layer];
    const here = layer && keyframeAt(layer, selection.frame);
    return !!here && here === keyframeAt(layer, frame);
  });
  return follows ? { ...selection, frame } : null;
}

/**
 * Enter parado. null (nada muda, nem sai da edição) se startPlayback dá null. Cena: a seleção do palco é solta (documentForSave) e sai. Edição no
 * lugar: sai até a cena e o grupo editado fica selecionado SEM destaque (ed-play-stop). Nos dois: o cursor vai já ao quadro de partida (o 1 se o Enter
 * foi no último), Subselection e Pen terminam; células, camada atual e linhas selecionadas ficam. fps e loop vêm do documento; `startedAt` = now.
 */
export function beginPlayback(state: FramesStageState, now: number): { state: FramesStageState; playback: Playback } | null {
  const { doc } = state;
  const playback = startPlayback(doc.timelines[0]!, state.frame, doc.frameRate, !!doc.loopPlayback, now);
  if (!playback) return null;
  return { state: releaseForPlayback(state, playback.from), playback };
}

/**
 * O estado do Enter (beginPlayback e beginMoviePlayback): o que muda no editor ao começar a tocar, com o cursor em `frame`. Cena: a seleção do palco é
 * solta (documentForSave) e sai. Edição no lugar: sai até a cena e o grupo editado fica selecionado SEM destaque. Subselection e Pen terminam.
 */
export function releaseForPlayback(state: FramesStageState, frame: number): FramesStageState {
  const { doc, scope, selection } = state;
  if (scope) {
    const out = exitScope(doc, scope, 0, selection);
    const kept = out.selection ? { ...out.selection, unmarked: true as const } : null;
    return { ...state, doc: out.doc, scope: out.scope, selection: kept, subselection: null, pen: null, frame };
  }
  return { ...state, doc: documentForSave(doc, selection), selection: null, subselection: null, pen: null, frame };
}

/**
 * Para com `frame` na tela (Enter, Esc, fim sem loop, ou antes de um gesto 'stopThenAct'): o cursor fica em `frame`; as células ficam; a seleção
 * que sobrou do começo (só a do grupo da edição no lugar) fica se followSelection a acha no mesmo keyframe (sem destaque), senão sai.
 */
export function endPlayback(state: FramesStageState, frame: number): FramesStageState {
  return { ...state, frame, selection: followSelection(state.doc, state.selection, frame) };
}

/**
 * Step Forward, Step Backward, Rewind e Go To End PARADO (o chamador para a reprodução antes). null = controlTarget null (nada muda, nada sai).
 * Cena: a seleção do palco é solta e sai (n-shape-fwd1, mesmo com o objeto à vista); Subselection e Pen terminam; Step mantém as células, Rewind e
 * Go To End as tiram (n-sel-end, m-rewind). Edição no lugar: Step sai com o grupo selecionado, o leva ao quadro novo (com destaque) e seleciona na
 * Timeline o trecho dele (ed-fwd); se o grupo não está no quadro novo, nada selecionado e sem células. Rewind e Go To End saem e seguem a regra
 * geral.
 */
export function applyControl(state: FramesStageState, command: ControlCommand): FramesStageState | null {
  const t = state.doc.timelines[0]!;
  const frame = controlTarget(t, state.frame, command);
  if (frame === null) return null;
  const step = command === 'stepForward' || command === 'stepBackward';
  const cells = step ? state.cells : null;
  if (state.scope) {
    const out = exitScope(state.doc, state.scope, 0, state.selection);
    const base: FramesStageState = { ...state, doc: out.doc, scope: out.scope, subselection: null, pen: null, frame };
    if (!step) return { ...base, selection: null, cells: null };
    const selection = followSelection(out.doc, out.selection, frame);
    return { ...base, selection, cells: selection ? stageSpanCells(out.doc.timelines[0]!, selection.layer, frame) : null };
  }
  return { ...state, doc: documentForSave(state.doc, state.selection), selection: null, subselection: null, pen: null, frame, cells };
}

/**
 * Aperto na régua no quadro `frame` (do mouse, sem limite). Na marca (frame === state.frame) só a agarra: o estado não muda e `held` é a seleção do
 * palco (null na edição no lugar). Fora dela é o clique da régua (tira células e seleção), com o cursor limitado ao último quadro
 * (→ 10), e held = null.
 */
export function rulerPress(state: FramesStageState, frame: number): { state: FramesStageState; held: PlacedSelection | null } {
  if (frame === state.frame) return { state, held: state.scope ? null : state.selection };
  const pick = { cells: null, layers: state.layers, frame: clampCursor(state.doc.timelines[0]!, frame) };
  return { state: applyCellPick(state, pick, 'none'), held: null };
}

/**
 * O arraste da régua chegou a `frame`: cursor limitado ao último quadro (s-20 → 10); células ficam; a seleção do palco = followSelection(held):
 * aparece de novo em todo quadro do mesmo keyframe e some nos outros (s-5, s-9, s-up). Subselection e Pen terminam na primeira mudança de quadro.
 * Na edição no lugar, a primeira mudança de quadro sai até a cena sem nada selecionado. Mesmo quadro: o mesmo estado.
 */
export function scrubTo(state: FramesStageState, held: PlacedSelection | null, frame: number): FramesStageState {
  const cursor = clampCursor(state.doc.timelines[0]!, frame);
  if (cursor === state.frame) return state;
  if (state.scope) {
    const out = exitScope(state.doc, state.scope, 0, state.selection);
    return { ...state, doc: out.doc, scope: out.scope, selection: null, subselection: null, pen: null, frame: cursor };
  }
  return { ...state, selection: followSelection(state.doc, held, cursor), subselection: null, pen: null, frame: cursor };
}

/** Soltar a régua: a seleção do aperto fica se followSelection a acha no quadro final; senão é solta no documento (documentForSave) e sai. */
export function endScrub(state: FramesStageState, held: PlacedSelection | null): FramesStageState {
  if (!held) return state;
  const selection = followSelection(state.doc, held, state.frame);
  if (selection) return { ...state, selection };
  return { ...state, doc: documentForSave(state.doc, held), selection: null };
}

// ---- O que cada gesto faz durante a reprodução ----

/** As famílias de gesto que o App consulta enquanto toca (o portão fica no App; a regra é esta tabela). */
export type PlaybackGesture =
  | 'toggle' // Enter, Control > Play/Stop
  | 'escape' // Esc
  | 'control' // Step Forward/Backward, Rewind, Go To End (tecla ou menu)
  | 'timeline' // qualquer gesto na Timeline: célula (conferido), régua, nome, colunas, botões, triângulo, arrastar linhas, menu de contexto
  | 'history' // Ctrl+Z, Ctrl+Y, Edit > Undo/Redo, trilho e slider do History
  | 'command' // F5, F6, F7, Shift+F5, Shift+F6, Insert/Modify/Edit > Timeline, Insert Layer, Layer Folder, Layer Properties...
  | 'document' // New, Open, Open Recent, Close
  | 'tool' // trocar de ferramenta (tecla ou Tools, conferido), J, opções do Tools
  | 'chrome' // abrir menus (conferido), Loop Playback, Snap, Zoom In/Out, History abrir/fechar, Save, Save As, cores da barra
  | 'stageCommand'; // Select All, Deselect All, Group (também o vazio), Ungroup, Break Apart, Transform, Arrange, Combine, Clear, Delete, setas, Properties X/Y/W/H, repintar
/** 'stop' = para no quadro da tela; 'stopThenAct' = para e então age; 'continue' = age e a reprodução segue; 'ignore' = não faz nada e segue. */
export type PlaybackEffect = 'stop' | 'stopThenAct' | 'continue' | 'ignore';

export const PLAYBACK_EFFECTS: Readonly<Record<PlaybackGesture, PlaybackEffect>> = {
  toggle: 'stop',
  escape: 'stop',
  control: 'stopThenAct',
  timeline: 'stopThenAct',
  history: 'stopThenAct',
  command: 'stopThenAct',
  document: 'stopThenAct',
  tool: 'continue',
  chrome: 'continue',
  stageCommand: 'ignore',
};

/**
 * Aperto ou duplo clique no palco durante a reprodução: 'notice' para as ferramentas de desenho (o aviso; nada desenha; continua), 'allow' para
 * Hand e Zoom (agem, continua), 'ignore' para as outras (nada, continua; Selection e Paint Bucket conferidos).
 */
export function playbackStagePress(tool: ToolId): 'notice' | 'ignore' | 'allow' {
  if (DRAW_ALERT_TOOLS.has(tool)) return 'notice';
  return tool === 'hand' || tool === 'zoom' ? 'allow' : 'ignore';
}

// ---- Loop Playback ----

/** Liga ou desliga (a chave some quando desligado). Mesmo objeto se já está assim. */
export function setLoopPlayback(doc: Doc, on: boolean): Doc {
  if (!!doc.loopPlayback === on) return doc;
  if (on) return { ...doc, loopPlayback: true };
  const { loopPlayback: _off, ...rest } = doc;
  return rest;
}

/** O documento que o Desfazer/Refazer/trilho devolveu, com o Loop Playback de agora (não é passo, como os contadores de keepCounters). */
export function keepLoopPlayback(present: Doc, restored: Doc): Doc {
  return setLoopPlayback(restored, !!present.loopPlayback);
}
