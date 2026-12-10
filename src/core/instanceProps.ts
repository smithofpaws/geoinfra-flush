// Properties da instância: tipo, Options e First do Looping e Tracking do Button. Só a regra do que cada mudança grava, o passo do History
// e o que a seção mostra. Código puro e imutável.

import {
  frameContentAt,
  setFrameContent,
  type ButtonTracking,
  type Doc,
  type FrameElement,
  type InstanceRef,
  type LoopMode,
  type SymbolType,
} from './document';
import { hasShapeParts } from './group';
import type { StepAction } from './historyPanel';
import { firstFrameOf, loopModeOf } from './looping';
import { stagePartFrame, stageParts, type PlacedSelection } from './selection';

export type InstanceChange =
  | { readonly kind: 'type'; readonly type: SymbolType }
  | { readonly kind: 'loop'; readonly mode: LoopMode }
  | { readonly kind: 'firstFrame'; readonly first: number } // o First mostrado, a partir de 1 (já com parseFirstFrame)
  | { readonly kind: 'tracking'; readonly tracking: ButtonTracking };

const MAX_FIRST = 2147483647;

/**
 * O texto confirmado no campo First → o First (≥ 1): vírgula vale ponto; não numérico → 1; meio para cima (2,5 → 3, 4,49 → 4, 1,5 → 2);
 * < 1 → 1; > 2147483647 → 2147483647.
 */
export function parseFirstFrame(text: string): number {
  const t = text.trim().replace(',', '.');
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(t)) return 1;
  const v = Math.floor(Number(t) + 0.5);
  return v < 1 ? 1 : Math.min(v, MAX_FIRST);
}

/** A instância com os campos dados, sem chave que vale o padrão (Loop, First 1, Track as Button) nem `undefined` explícito. */
function build(ref: InstanceRef, loop: LoopMode, firstFrame: number, tracking: ButtonTracking): InstanceRef {
  const { loop: _l, firstFrame: _f, tracking: _t, ...rest } = ref;
  return {
    ...rest,
    ...(loop !== 'loop' ? { loop } : {}),
    ...(firstFrame > 0 ? { firstFrame } : {}),
    ...(tracking !== 'button' ? { tracking } : {}),
  } as InstanceRef;
}

/**
 * A instância depois da mudança; o mesmo objeto quando nada muda. type: o tipo novo, sem `loop` (firstFrame, tracking e colorEffect ficam); loop e
 * firstFrame: só no Graphic (noutro tipo → `ref`); tracking: só no Button.
 */
export function changeInstanceRef(ref: InstanceRef, change: InstanceChange): InstanceRef {
  const tracking: ButtonTracking = ref.tracking ?? 'button';
  switch (change.kind) {
    case 'type': {
      if (change.type === ref.type) return ref;
      // Graphic descarta filtros e Blending (voltar não os traz); Button descarta só os filtros.
      // Graphic e Button descartam também o Cache as bitmap, e Movie Clip não o traz de volta.
      const { filters: _f, blendMode: _b, cacheAsBitmap: _c, ...bare } = ref;
      const kept = change.type === 'graphic' ? bare : change.type === 'button' ? { ...bare, ...(ref.blendMode ? { blendMode: ref.blendMode } : {}) } : ref;
      return build({ ...kept, type: change.type }, 'loop', firstFrameOf(ref), tracking);
    }
    case 'loop':
      return ref.type !== 'graphic' || change.mode === loopModeOf(ref) ? ref : build(ref, change.mode, firstFrameOf(ref), tracking);
    case 'firstFrame': {
      const f = Math.max(0, Math.min(change.first, MAX_FIRST) - 1);
      return ref.type !== 'graphic' || f === firstFrameOf(ref) ? ref : build(ref, loopModeOf(ref), f, tracking);
    }
    case 'tracking':
      return ref.type !== 'button' || change.tracking === tracking ? ref : build(ref, loopModeOf(ref), firstFrameOf(ref), change.tracking);
  }
}

/**
 * A mudança na instância selecionada sozinha (uma parte, um elemento, sem parte solta; o quadro da seleção). null = a seleção não é uma instância
 * sozinha, ou nada muda (o mesmo valor não grava passo). Conteúdo, matriz, ponto e índices não mudam: a seleção continua valendo.
 */
export function applyInstanceChange(doc: Doc, sel: PlacedSelection, change: InstanceChange): Doc | null {
  const parts = stageParts(sel);
  if (parts.length !== 1) return null;
  const [part] = parts;
  if (hasShapeParts(part!.selection) || part!.selection.groups.length !== 1) return null;
  const content = frameContentAt(doc, part!.layer, stagePartFrame(sel, part!));
  const index = part!.selection.groups[0]!;
  const element = content?.elements[index];
  if (!content || !element?.instance) return null;
  const ref = changeInstanceRef(element.instance, change);
  if (ref === element.instance) return null;
  const next: FrameElement = { ...element, instance: ref };
  return setFrameContent(doc, part!.layer, stagePartFrame(sel, part!), { shape: content.shape, elements: content.elements.map((e, i) => (i === index ? next : e)) });
}

const ACTIONS: Readonly<Record<InstanceChange['kind'], StepAction>> = {
  type: 'instance.type',
  loop: 'instance.loop',
  firstFrame: 'instance.firstFrame',
  tracking: 'instance.tracking',
};
export const instanceStepAction = (change: InstanceChange): StepAction => ACTIONS[change.kind];

/** O que a seção LOOPING mostra: o Options e o First (firstFrame + 1). */
export interface LoopingView {
  readonly mode: LoopMode;
  readonly first: number;
}
/** null fora do Graphic. */
export function loopingView(ref: InstanceRef): LoopingView | null {
  return ref.type === 'graphic' ? { mode: loopModeOf(ref), first: firstFrameOf(ref) + 1 } : null;
}
