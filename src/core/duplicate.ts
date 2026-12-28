// Alt+arrastar (e Ctrl+arrastar) com a Selection: o original fica e a cópia da seleção entra no conteúdo, onde o mouse parou.
// Comportamento como o original. Código puro e imutável.

import { frameContentAt, setFrameContent, type Doc, type FrameContent, type FrameElement } from './document';
import type { Point } from './geometry';
import { quantize } from './geometry';
import { bottomLooseLayer, hasShapeParts, translateGroup, type FrameEdit, type FrameSelection } from './group';
import type { StageEdit } from './multiLayer';
import { commitSelection, lift, noParts, partOn, placeStageSelection, stagePartFrame, stageParts, type PlacedSelection, type StagePart } from './selection';
import { mergeShapes, mergeTracked, translateShape, type Shape } from './shape';

/** Modificadores de um evento do mouse que a Selection consulta. */
export interface DragModifiers {
  alt: boolean;
  ctrl: boolean;
}

/** Alt ou Ctrl apertado no instante de soltar o botão: o arraste da Selection copia em vez de mover. */
export const copiesOnRelease = (m: DragModifiers): boolean => m.alt || m.ctrl;

/** Alt ou Ctrl no aperto sobre o meio de uma borda não selecionada: cria um canto ali em vez de entortar. */
export const insertsCornerOnPress = (m: DragModifiers): boolean => m.alt || m.ctrl;

/**
 * O arraste da seleção da Selection grava o passo de Desfazer agora? Só no primeiro movimento que muda o desenho ou a seleção ao vivo:
 * fora do ponto do aperto (deslocamento no twip diferente de zero) e sem copiar. A prévia da cópia não muda nada, então o passo dela espera
 * o soltar (o vai e volta com Alt não grava nada). `recorded` = o passo já foi gravado neste arraste.
 */
export function recordsOnDrag(recorded: boolean, offset: Point, copy: boolean): boolean {
  return !recorded && !copy && (offset[0] !== 0 || offset[1] !== 0);
}

/** O que o soltar do arraste da Selection faz com o passo de Desfazer. */
export type MoveRelease = 'none' | 'discard' | 'record' | 'rename';

/**
 * Solto no ponto do aperto (deslocamento zero no twip) não fica passo: 'none' se nada foi
 * gravado; 'discard' se o movimento ao vivo já gravou (o desenho e a seleção voltam aos do aperto e o passo sai, `unrecord`). Fora dele:
 * 'record' (ainda não gravado: Move ou Duplicate, conforme `copiesOnRelease`) ou 'rename' (gravado ao vivo: ganha o nome de agora).
 */
export function moveRelease(recorded: boolean, offset: Point): MoveRelease {
  if (offset[0] === 0 && offset[1] === 0) return recorded ? 'discard' : 'none';
  return recorded ? 'rename' : 'record';
}

/**
 * Alt+arrastar (ou Ctrl+arrastar) com a Selection: o original fica e a cópia da seleção, deslocada por (dx, dy) no twip, entra no
 * conteúdo; fica selecionada só a cópia. `content` e `sel` são os do **aperto** (a seleção pode estar levantada e até já movida).
 * null = nada selecionado ou deslocamento zero no twip (Alt+clique sem mover não faz nada).
 */
export function duplicateFrameSelection(content: FrameContent, sel: FrameSelection, dx: number, dy: number): FrameEdit | null {
  const [qx, qy] = quantize([dx, dy]);
  const picked = sel.groups.filter((i) => content.elements[i]);
  const parts = hasShapeParts(sel);
  if ((qx === 0 && qy === 0) || (!parts && picked.length === 0)) return null;

  let shape: Shape = content.shape;
  let lifted = lift(shape, noParts());
  if (parts) {
    // A seleção solta onde está (parada volta ao original, movida funde no lugar dela) e a cópia anda a partir dali. Como no original,
    // a cópia funde na hora, como desenhada por último, e não fica levantada: a seta seguinte a tira da forma já fundida.
    const base = commitSelection(sel.lifted);
    const copy = translateShape(sel.lifted.floating, sel.lifted.dx + qx, sel.lifted.dy + qy);
    shape = mergeShapes(base, copy);
    // O que ficou selecionado é a cópia, achada na própria fusão (cortar a forma fundida pelo contorno dela não dá conta de curva
    // sobre pedaço da própria curva).
    const tracked = mergeTracked(base, copy);
    lifted = lift(tracked.shape, { fills: tracked.fills, strokes: tracked.strokes }, tracked.keep);
  }

  // Grupos e Drawing Objects: a cópia vai para o topo da pilha (acima até de quem estava acima do original), na ordem dos originais.
  const copies: FrameElement[] = picked.map((i) => translateGroup(content.elements[i]!, qx, qy));
  const elements = [...content.elements, ...copies];
  return { content: { shape, elements }, selection: { lifted, groups: copies.map((_, k) => content.elements.length + k) } };
}

/** O que a prévia do Alt+arraste desenha: a parte solta da cópia no lugar novo (sem fundir) e cada elemento copiado logo depois do original. */
export interface CopyPreview {
  shape: Shape | null;
  elements: readonly { after: number; element: FrameElement }[];
}

export function copyPreview(content: FrameContent, sel: FrameSelection, dx: number, dy: number): CopyPreview {
  const [qx, qy] = quantize([dx, dy]);
  return {
    shape: hasShapeParts(sel) ? translateShape(sel.lifted.floating, sel.lifted.dx + qx, sel.lifted.dy + qy) : null,
    elements: sel.groups.flatMap((i) => (content.elements[i] ? [{ after: i, element: translateGroup(content.elements[i]!, qx, qy) }] : [])),
  };
}

/**
 * Alt ou Ctrl+arrastar com a seleção do palco: duplicateFrameSelection em cada parte, na própria camada; só as cópias ficam selecionadas;
 * current = a mais de baixo com forma solta (null = a atual não muda). Com vários quadros, cada cópia no keyframe da parte. null = deslocamento zero.
 */
export function duplicateStageSelection(doc: Doc, sel: PlacedSelection, dx: number, dy: number): StageEdit | null {
  let out = doc;
  const parts: StagePart[] = [];
  for (const part of stageParts(sel)) {
    const at = stagePartFrame(sel, part);
    const content = frameContentAt(out, part.layer, at);
    const edit = content && duplicateFrameSelection(content, part.selection, dx, dy);
    if (!edit) continue;
    out = setFrameContent(out, part.layer, at, edit.content);
    parts.push({ layer: part.layer, ...(part.frame !== undefined ? { frame: part.frame } : {}), selection: edit.selection! });
  }
  if (parts.length === 0) return null;
  const current = bottomLooseLayer(sel);
  return { doc: out, selection: placeStageSelection(sel.frame, parts, current ?? sel.layer), current };
}

/** A prévia da cópia na camada `layer`: copyPreview da parte dela, com o documento e a seleção do aperto. null = a camada não tem parte. */
export function stageCopyPreview(doc: Doc, sel: PlacedSelection, layer: number, frame: number, dx: number, dy: number): CopyPreview | null {
  const part = partOn(sel, layer, frame);
  const content = part && frameContentAt(doc, layer, frame);
  return part && content ? copyPreview(content, part, dx, dy) : null;
}
