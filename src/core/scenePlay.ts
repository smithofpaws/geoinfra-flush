// Tocar e exportar com várias cenas: o filme inteiro como o original o junta (as cenas em sequência, na ordem do painel), o Play All Scenes do
// documento, os comandos do Control que atravessam as cenas, o documento do Test Scene e a fonte de cada quadro do GIF e do vídeo. Segue o original. Puro e imutável; a mesma regra serve à reprodução e às exportações.

import { timelineFrameCount, type Doc } from './document';
import { exitScope } from './editInPlace';
import { exportSource, type ExportSource } from './exportImage';
import { clampCursor, type FramesStageState } from './frames';
import { documentForSave } from './nfl';
import { applyControl, releaseForPlayback, type ControlCommand, type Playback } from './playback';
import { enterScene, memoryHolds, type SceneMemory } from './scenes';
import { currentScreen } from './screenTree';
import { stageHoldsEdits } from './multiLayer';
import type { StageViewState } from './symbolEdit';

// ---- O filme ----

/** Um lugar no filme: o índice da cena (ordem do documento real, a do painel) e o quadro local, a partir de 0. */
export interface MoviePosition {
  readonly scene: number;
  readonly frame: number;
}

/** max(1, timelineFrameCount) de cada cena de `doc.timelines`, na ordem. `doc` = o documento REAL (não a sceneView). Cena vazia conta 1. */
export function sceneLengths(doc: Doc): readonly number[] {
  return doc.timelines.map((t) => Math.max(1, timelineFrameCount(t)));
}

const totalOf = (lengths: readonly number[]): number => lengths.reduce((a, b) => a + b, 0);

/** O quadro do filme (a partir de 0): a soma dos comprimentos antes + o quadro local, preso ao último da cena (cursor além do fim conta o último). */
export function movieFrameOf(lengths: readonly number[], pos: MoviePosition): number {
  let before = 0;
  for (let i = 0; i < pos.scene && i < lengths.length; i++) before += lengths[i]!;
  const length = lengths[pos.scene] ?? 1;
  return before + Math.max(0, Math.min(pos.frame, length - 1));
}

/** O inverso, preso a [0, total - 1]. */
export function moviePositionAt(lengths: readonly number[], movieFrame: number): MoviePosition {
  const total = totalOf(lengths);
  let rest = Math.max(0, Math.min(Math.trunc(movieFrame), total - 1));
  for (let scene = 0; scene < lengths.length; scene++) {
    if (rest < lengths[scene]!) return { scene, frame: rest };
    rest -= lengths[scene]!;
  }
  return { scene: 0, frame: 0 };
}

// ---- Play All Scenes ----

/** A reprodução e os comandos do Control andam pelo filme: doc.playAllScenes, fora da edição de símbolo e com 2+ cenas. */
export const playsAllScenes = (doc: Doc, inSymbol: boolean): boolean => !!doc.playAllScenes && !inSymbol && doc.timelines.length >= 2;

/** Liga ou desliga (a chave some desligada). Mesmo objeto se já está assim. */
export function setPlayAllScenes(doc: Doc, on: boolean): Doc {
  if (!!doc.playAllScenes === on) return doc;
  if (on) return { ...doc, playAllScenes: true };
  const { playAllScenes: _off, ...rest } = doc;
  return rest;
}

/** O documento que o Desfazer/Refazer/trilho devolveu, com o Play All Scenes de agora (não é passo, como keepLoopPlayback). */
export function keepPlayAllScenes(present: Doc, restored: Doc): Doc {
  return setPlayAllScenes(restored, !!present.playAllScenes);
}

/** Play All Scenes habilitado no menu: fora da edição de símbolo, isolada ou no lugar. */
export const playAllScenesEnabled = (inSymbol: boolean): boolean => !inSymbol;

// ---- Comandos do Control no filme ----

/** Os cinco primeiros do Control com o filme inteiro: total de quadros >= 2. */
export const movieControlEnabled = (lengths: readonly number[]): boolean => totalOf(lengths) >= 2;

/**
 * Step Forward/Backward, Rewind e Go To End no filme: os passos atravessam as cenas e param nas pontas do filme;
 * Rewind vai ao 1 da primeira cena e Go To End ao último da última. null = nada (nas pontas ou com menos de 2 quadros). O cursor além do fim de uma
 * cena conta como o último quadro dela.
 */
export function movieControlTarget(lengths: readonly number[], pos: MoviePosition, command: ControlCommand): MoviePosition | null {
  const total = totalOf(lengths);
  if (total < 2) return null;
  const last = total - 1;
  const at = movieFrameOf(lengths, pos);
  switch (command) {
    case 'stepForward':
      return at < last ? moviePositionAt(lengths, at + 1) : null;
    case 'stepBackward':
      return at > 0 ? moviePositionAt(lengths, at - 1) : null;
    case 'rewind':
      return at !== 0 ? moviePositionAt(lengths, 0) : null;
    case 'goToEnd':
      return at !== last ? moviePositionAt(lengths, last) : null;
  }
}

/** Resultado de um comando do Control no filme inteiro. */
export type MovieControl =
  | { readonly kind: 'here'; readonly state: FramesStageState }
  | { readonly kind: 'scene'; readonly left: FramesStageState; readonly to: MoviePosition };

/**
 * O comando PARADO no filme inteiro. Destino na mesma cena: 'here' com applyControl (as regras: seleção, células, edição no lugar). Noutra
 * cena: 'scene' com `left` = a cena atual solta (sai da edição no lugar, a seleção do palco é fundida por documentForSave e sai, Subselection, Pen e
 * células terminam, o quadro fica) e `to`. null = movieControlTarget null.
 */
export function applyMovieControl(state: FramesStageState, lengths: readonly number[], scene: number, command: ControlCommand): MovieControl | null {
  const to = movieControlTarget(lengths, { scene, frame: state.frame }, command);
  if (!to) return null;
  if (to.scene === scene) {
    const here = applyControl(state, command);
    return here ? { kind: 'here', state: here } : null;
  }
  const { doc, selection } = state;
  if (state.scope) {
    const out = exitScope(doc, state.scope, 0, selection);
    return { kind: 'scene', to, left: { ...state, doc: documentForSave(out.doc, out.selection), scope: out.scope, selection: null, subselection: null, pen: null, cells: null } };
  }
  return { kind: 'scene', to, left: { ...state, doc: documentForSave(doc, selection), selection: null, subselection: null, pen: null, cells: null } };
}

// ---- Reprodução ----

/**
 * Enter parado com o filme inteiro: o mesmo que beginPlayback (solta a seleção, sai da edição no lugar, Subselection e Pen terminam), com
 * playback.lengths = lengths, count = total, from = o quadro do filme do cursor, ou 0 se ele é o último do filme. state.frame = o quadro local de `from`
 * SE a cena de `from` é `scene`; senão a cena atual fica no quadro dela e o chamador entra na cena de `from` (Scene 3 no último → Scene 1).
 * null com menos de 2 quadros no filme.
 */
export function beginMoviePlayback(state: FramesStageState, lengths: readonly number[], scene: number, now: number): { state: FramesStageState; playback: Playback } | null {
  const total = totalOf(lengths);
  if (total < 2) return null;
  const at = movieFrameOf(lengths, { scene, frame: state.frame });
  const from = at >= total - 1 ? 0 : at;
  const { doc } = state;
  const playback: Playback = { from, startedAt: now, fps: doc.frameRate, count: total, loop: !!doc.loopPlayback, lengths };
  const start = moviePositionAt(lengths, from);
  return { state: releaseForPlayback(state, start.scene === scene ? start.frame : state.frame), playback };
}

/** O lugar que o relógio manda mostrar: moviePositionAt(p.lengths, frame); sem lengths, a cena atual e `frame`. */
export function playbackPosition(p: Playback, frame: number, scene: number): MoviePosition {
  return p.lengths ? moviePositionAt(p.lengths, frame) : { scene, frame };
}

/**
 * A cena em que a reprodução ou um Step do filme entra: enterScene com o quadro `frame` (preso ao fim da linha do tempo), a camada lembrada, sem
 * seleção nem células; a seleção lembrada (também a levantada) é solta no `doc` devolvido (documentForSave), como o beginPlayback faz na cena
 * atual. `view` = sceneView(real, cena). Não muta.
 */
export function enterPlaybackScene(view: Doc, memory: SceneMemory | undefined, frame: number): { readonly doc: Doc; readonly stage: StageViewState } {
  const held = memory?.state.selection ?? null;
  // Só funde se a lembrança ainda vale (como settleRememberedScenes): a seleção de uma cena que mudou depois não pode estragar o desenho.
  const doc = memory && held && stageHoldsEdits(held) && memoryHolds(view, memory, false) ? documentForSave(view, held) : view;
  const clean: SceneMemory | undefined = memory && { ...memory, state: { ...memory.state, selection: null, cells: null, frame: clampCursor(doc.timelines[0]!, frame) }, contents: [] };
  const stage = clean ? enterScene(doc, clean) : { ...enterScene(doc, undefined), frame: clampCursor(doc.timelines[0]!, frame) };
  return { doc, stage };
}

// ---- Test Scene ----

/**
 * Control > Test Scene: o documento do SWF e o nome do arquivo. `doc` = o documento real como o Save o grava. Na cena: só ela (timelines = [a cena],
 * name = o nome dela). Na edição de símbolo (`symbolId` = o símbolo aberto): a Timeline do símbolo como raiz, com o nome dele na tag de cenas e o
 * registro dele em (0, 0) do palco (as coordenadas do símbolo); símbolo inexistente cai na cena. Num documento de telas, sem símbolo em edição: a tela
 * atual sozinha, como o original faz com o atalho (sem as mães, sem as filhas e sem navegação), com o nome dela; a timeline dela é a raiz, nas
 * coordenadas locais da tela. O documento do SWF nunca leva as telas. Library, tamanho, fps, fundo e Publish Settings do documento. Não muta.
 */
export function testSceneDocument(doc: Doc, scene: number, symbolId: string | null): { readonly doc: Doc; readonly name: string } {
  const { screens: tree, ...plain } = doc;
  const item = symbolId === null ? undefined : (doc.library ?? []).find((s) => s.id === symbolId);
  if (item) return { doc: { ...plain, timelines: [{ ...item.timeline, name: item.name }] }, name: item.name };
  const screen = tree ? currentScreen(doc) : null;
  if (screen) {
    const own = doc.timelines[0]!;
    return { doc: { ...plain, timelines: [own.name === screen.name ? own : { ...own, name: screen.name }] }, name: screen.name };
  }
  const t = doc.timelines[scene] ?? doc.timelines[0]!;
  return { doc: { ...plain, timelines: [t] }, name: t.name };
}

// ---- GIF e vídeo ----

/** O que sai no quadro `movieFrame` do GIF e do vídeo: o quadro local da cena de moviePositionAt(sceneLengths(doc), movieFrame). */
export function movieFrameSource(doc: Doc, movieFrame: number): ExportSource {
  const at = moviePositionAt(sceneLengths(doc), movieFrame);
  return exportSource(doc, null, at.frame, at.scene);
}
