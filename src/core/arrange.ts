// Modify > Arrange: a ordem de empilhamento dos grupos e Drawing Objects de um quadro. Segue o original. Código puro e
// imutável. O desenho solto fica sempre embaixo de tudo (no modelo ele nem está na pilha de `elements`).

import { frameContentAt, pickableLayers, setFrameContent, type Doc, type FrameContent, type FrameElement } from './document';
import { groupBounds, groupsOnly, hasShapeParts, isLocked, type FrameEdit, type FrameSelection } from './group';
import type { Box } from './geometry';
import type { StageKey } from './multiFrame';
import type { StageEdit } from './multiLayer';
import { placeStageSelection, stagePartFrame, stageParts, type PlacedSelection, type StagePart } from './selection';

export type ArrangeCommand = 'front' | 'forward' | 'backward' | 'back';
/** Na ordem do menu: Bring to Front, Bring Forward, Send Backward, Send to Back. */
export const ARRANGE_COMMANDS: readonly ArrangeCommand[] = ['front', 'forward', 'backward', 'back'];

/** O rótulo do menu de cada comando (o App e os roteiros chamam o comando pelo rótulo). */
export const ARRANGE_LABELS: Record<ArrangeCommand, string> = {
  front: 'Bring to Front',
  forward: 'Bring Forward',
  backward: 'Send Backward',
  back: 'Send to Back',
};

/**
 * Os quatro comandos habilitados: pelo menos um elemento selecionado e nenhuma parte solta. Como no original, forma solta
 * na seleção (sozinha ou junto de um grupo) desabilita tudo; no topo e no fundo continuam habilitados (só não mudam nada).
 */
export function arrangeEnabled(sel: FrameSelection | null): boolean {
  return !!sel && sel.groups.length > 0 && !hasShapeParts(sel);
}

/** "Encostar" é pela caixa (sem traço), e borda com borda conta. */
const touches = (a: Box | null, b: Box | null): boolean =>
  !!a && !!b && !(a.maxX < b.minX || b.maxX < a.minX || a.maxY < b.minY || b.maxY < a.minY);

interface Entry {
  element: FrameElement;
  /** Índice de antes do comando (a seleção volta com os novos). */
  from: number;
  selected: boolean;
  box: Box | null;
}

/**
 * Forward e Backward: cada selecionado vai para logo acima (abaixo) do primeiro elemento NÃO selecionado acima (abaixo)
 * dele cuja caixa encosta na dele; sem nenhum, fica. Forward processa de cima para baixo e Backward de baixo para
 * cima, cada um na pilha já atualizada (fecha com multi-forward-gap/adj, multi-backward-gap e a1-skip).
 */
function step(entries: Entry[], direction: 1 | -1): Entry[] {
  const stack = [...entries];
  const order = entries.filter((e) => e.selected);
  if (direction === 1) order.reverse();
  for (const moving of order) {
    const pos = stack.indexOf(moving);
    for (let j = pos + direction; j >= 0 && j < stack.length; j += direction) {
      const other = stack[j]!;
      if (other.selected || !touches(moving.box, other.box)) continue;
      stack.splice(pos, 1);
      stack.splice(j, 0, moving);
      break;
    }
  }
  return stack;
}

/**
 * Modify > Arrange. Reordena só `content.elements` (o desenho solto continua embaixo). front/back: os selecionados vão
 * para o topo / para o começo da lista, na ordem em que estavam. forward/backward: ver `step`. A seleção volta com os
 * índices novos (crescentes), a mesma `lifted` e o mesmo `pivot`. null = desabilitado (arrangeEnabled false) ou a ordem
 * não mudou (sem passo de Desfazer).
 */
export function arrangeSelection(content: FrameContent, sel: FrameSelection | null, cmd: ArrangeCommand): FrameEdit | null {
  if (!sel || !arrangeEnabled(sel)) return null;
  const picked = new Set(sel.groups.filter((i) => content.elements[i]));
  if (picked.size === 0) return null;
  const entries: Entry[] = content.elements.map((element, from) => ({ element, from, selected: picked.has(from), box: groupBounds(element) }));
  const chosen = entries.filter((e) => e.selected);
  const others = entries.filter((e) => !e.selected);
  const next =
    cmd === 'front' ? [...others, ...chosen] : cmd === 'back' ? [...chosen, ...others] : step(entries, cmd === 'forward' ? 1 : -1);
  if (next.every((e, i) => e.from === i)) return null;
  const groups = next.flatMap((e, i) => (e.selected ? [i] : []));
  return {
    content: { shape: content.shape, elements: next.map((e) => e.element) },
    selection: { lifted: sel.lifted, groups, ...(sel.pivot ? { pivot: sel.pivot } : {}), ...(sel.box ? { box: sel.box } : {}), ...(sel.applied ? { applied: sel.applied } : {}) },
  };
}

/** Os quatro do Arrange com a seleção do palco: algum elemento e nenhuma parte solta em nenhuma camada ou keyframe. */
export function arrangeStageEnabled(sel: PlacedSelection | null): boolean {
  const parts = stageParts(sel);
  return !!sel && parts.every((p) => !hasShapeParts(p.selection)) && parts.some((p) => p.selection.groups.length > 0);
}

/**
 * Modify > Arrange com a seleção do palco: arrangeSelection em cada parte, na própria camada e keyframe (ninguém troca de lugar). current
 * sempre null (a atual não muda). null = desabilitado, ou Bring Forward e Send Backward sem efeito (sem passo). Bring to Front e Send to Back
 * sem efeito são um passo vazio, como no original.
 */
export function arrangeStageSelection(doc: Doc, sel: PlacedSelection, cmd: ArrangeCommand): StageEdit | null {
  if (!arrangeStageEnabled(sel)) return null;
  let out = doc;
  const parts: StagePart[] = [];
  let changed = false;
  for (const part of stageParts(sel)) {
    const at = stagePartFrame(sel, part);
    const content = frameContentAt(out, part.layer, at);
    const edit = content && arrangeSelection(content, part.selection, cmd);
    if (!edit) {
      parts.push(part);
      continue;
    }
    changed = true;
    out = setFrameContent(out, part.layer, at, edit.content);
    parts.push({ ...part, selection: edit.selection! });
  }
  if (changed) return { doc: out, selection: placeStageSelection(sel.frame, parts, sel.layer), current: null };
  return cmd === 'front' || cmd === 'back' ? { doc, selection: sel, current: null } : null;
}

// ---- Lock e Unlock All ----

/** Os rótulos do menu (o App, o replay e o portão da reprodução roteiam por eles; precedente: ARRANGE_LABELS). */
export const LOCK_LABELS = { lock: 'Lock', unlockAll: 'Unlock All' } as const;

/** Lock habilitado no conteúdo de um nível: a mesma regra dos quatro comandos (arrangeEnabled). */
export const lockEnabled = (sel: FrameSelection | null): boolean => arrangeEnabled(sel);

/**
 * Lock num nível: os elementos de `sel.groups` ganham `locked: true` (o resto, a pilha e a geometria iguais) e a seleção
 * é null. null = desabilitado (lockEnabled false: sem passo, a seleção fica; e-multi-mixed).
 */
export function lockFrameSelection(content: FrameContent, sel: FrameSelection | null): FrameEdit | null {
  if (!sel || !lockEnabled(sel)) return null;
  const picked = new Set(sel.groups);
  const elements = content.elements.map((e, i) => (picked.has(i) ? { ...e, locked: true as const } : e));
  return { content: { shape: content.shape, elements }, selection: null };
}

/** Algum elemento do nível está travado (os de dentro dos grupos não contam: e-edit-entered-menu). */
export const hasLockedElements = (content: FrameContent): boolean => content.elements.some(isLocked);

/** O elemento sem a chave `locked` (nunca `locked: undefined`: o toEqual dos arquivos lidos). */
function unlocked(e: FrameElement): FrameElement {
  const { locked: _locked, ...rest } = e;
  return rest;
}

/**
 * Unlock All num nível (`content` já com a parte solta da seleção anterior fundida): todo elemento travado do nível perde
 * a chave `locked` (os de dentro dos grupos não; e-edit-reenter-inner) e a seleção é exatamente eles,
 * groupsOnly(content.shape, índices crescentes). null = nenhum travado.
 */
export function unlockFrame(content: FrameContent): FrameEdit | null {
  const groups = content.elements.flatMap((e, i) => (isLocked(e) ? [i] : []));
  if (groups.length === 0) return null;
  const elements = content.elements.map((e) => (isLocked(e) ? unlocked(e) : e));
  return { content: { shape: content.shape, elements }, selection: groupsOnly(content.shape, groups) };
}

/**
 * Lock com a seleção do palco: todas as partes sem parte solta e pelo menos um elemento. Uma camada só = lockEnabled.
 * Várias camadas: habilitado (e-layers-both-locked), como os quatro do Arrange.
 */
export function lockStageEnabled(sel: PlacedSelection | null): boolean {
  const parts = stageParts(sel);
  return parts.length > 0 && parts.every((p) => !hasShapeParts(p.selection)) && parts.some((p) => p.selection.groups.length > 0);
}

/**
 * Lock no documento: lockFrameSelection em cada parte (camada da parte, quadro sel.frame). selection null; current null
 * (a camada atual não muda, e-layers-locked). null = lockStageEnabled false.
 */
export function lockStageSelection(doc: Doc, sel: PlacedSelection | null): StageEdit | null {
  if (!sel || !lockStageEnabled(sel)) return null;
  let out = doc;
  for (const part of stageParts(sel)) {
    const content = frameContentAt(out, part.layer, stagePartFrame(sel, part));
    const edit = content && lockFrameSelection(content, part.selection);
    if (edit) out = setFrameContent(out, part.layer, stagePartFrame(sel, part), edit.content);
  }
  return { doc: out, selection: null, current: null };
}

/** Os keyframes que o Unlock All alcança: os dados (Edit Multiple Frames) ou as camadas pegáveis do quadro. */
const unlockKeys = (doc: Doc, frame: number, keys: readonly StageKey[] | undefined): readonly StageKey[] =>
  keys ?? pickableLayers(doc.timelines[0]!, frame).map((layer) => ({ layer, frame }));

/** Unlock All habilitado: algum keyframe ao alcance tem hasLockedElements, qualquer que seja a seleção. */
export const unlockAllEnabled = (doc: Doc, frame: number, keys?: readonly StageKey[]): boolean =>
  unlockKeys(doc, frame, keys).some((key) => {
    const content = frameContentAt(doc, key.layer, key.frame);
    return !!content && hasLockedElements(content);
  });

/**
 * Unlock All no documento (`doc` já com a seleção anterior solta, commitStageSelection): unlockFrame em cada camada de
 * pickableLayers(frame); a seleção é placeStageSelection(frame, partes, current) com só os destravados, e current = a de
 * menor índice entre as camadas com destravado (e-layers-unlocked, -both-unlocked). null = nenhum travado.
 */
export function unlockAllOnLayers(doc: Doc, frame: number, keys?: readonly StageKey[]): StageEdit | null {
  let out = doc;
  const parts: StagePart[] = [];
  for (const key of unlockKeys(doc, frame, keys)) {
    const content = frameContentAt(out, key.layer, key.frame);
    const edit = content && unlockFrame(content);
    if (!edit) continue;
    out = setFrameContent(out, key.layer, key.frame, edit.content);
    parts.push({ layer: key.layer, frame: key.frame, selection: edit.selection! });
  }
  if (parts.length === 0) return null;
  const current = Math.min(...parts.map((p) => p.layer));
  return { doc: out, selection: placeStageSelection(frame, parts, current), current };
}
