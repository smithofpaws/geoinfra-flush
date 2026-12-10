// A cena do Align (os `steps`), refeita com as funções do core, para os
// testes que comparam o Align com o original. Só testes usam este módulo. Passos: os de symbolScenario (rect, oval, marquee, group, all,
// click, symbol, tp, …), mais ['rotate', graus], ['scale', sx, sy], ['shiftclick', [x,y]], os quatro comandos (alignStepCommand) e, para os níveis
// de edição, ['edit'] (grupo ou instância selecionados, no lugar), ['editsym', nome] (símbolo isolado) e ['exit'].

import type { Matrix } from './affine';
import { alignFrameSelection, alignStageRect, type AlignPart, type TwipRect } from './align';
import { frameContentAt, type Doc, type FrameContent, type SymbolItem } from './document';
import { bakeElement, selectAllContent, type FrameSelection } from './group';
import { stageParts } from './selection';
import { alignStepCommand, buildSymbolScene } from './symbolScenario';
import { findSymbol } from './symbol';
import { isolatedViewMatrix, symbolView, viewSplit, type SymbolLevel } from './symbolEdit';

export interface AlignSceneProbe {
  /** 'scene' | 'group' (edição no lugar de grupo) | 'symbol' (no lugar ou isolada). */
  level: 'scene' | 'group' | 'symbol';
  /** O documento da cena (para o export). */
  doc: Doc;
  /** A seleção no nível, como alignTargets a lê. */
  parts: AlignPart[];
  /** alignStageRect do nível. */
  stage: TwipRect;
  /** A parte linear da instância editada no lugar (null nos outros). */
  basis: Matrix | null;
}

/** Os passos do original que o buildSymbolScene tem com outro nome. */
function plain(step: unknown): unknown[] {
  const s = step as unknown[];
  if (s[0] === 'rotate') return ['transform', 1, 1, s[1]];
  if (s[0] === 'scale') return ['transform', s[1], s[2], 0];
  if (s[0] === 'shiftclick') return ['click', s[1], true];
  return s;
}

export function buildAlignScene(steps: readonly unknown[]): { probes: Record<string, AlignSceneProbe>; final: Doc } {
  const all = steps.map(plain);
  const cut = all.findIndex((s) => s[0] === 'edit' || s[0] === 'editsym');
  const scene = buildSymbolScene(cut < 0 ? all : all.slice(0, cut));
  const probes: Record<string, AlignSceneProbe> = {};
  const sceneProbe = (state: { doc: Doc; selection: Parameters<typeof stageParts>[0] }): AlignSceneProbe => ({
    level: 'scene',
    doc: state.doc,
    parts: stageParts(state.selection).map((p) => ({ layer: p.layer, content: frameContentAt(state.doc, p.layer, 0)!, selection: p.selection })),
    stage: alignStageRect(state.doc, false),
    basis: null,
  });
  for (const [name, state] of Object.entries(scene.probes)) probes[name] = sceneProbe(state);
  if (cut < 0) return { probes, final: scene.doc };

  // Entra no nível: o conteúdo editado e a seleção de dentro.
  const doc = scene.doc;
  const entering = all[cut]!;
  let content: FrameContent;
  let level: AlignSceneProbe['level'];
  let basis: Matrix | null = null;
  if (entering[0] === 'editsym') {
    const item = (doc.library ?? []).find((i: SymbolItem) => i.name === entering[1])!;
    const levels: SymbolLevel[] = [{ symbolId: item.id, mode: 'isolated', entry: 1, view: isolatedViewMatrix(doc), outer: undefined as never }];
    content = frameContentAt(symbolView(doc, levels), 0, 0)!;
    level = 'symbol';
  } else {
    const parts = stageParts(scene.selection);
    const part = parts[0]!;
    const element = frameContentAt(doc, part.layer, 0)!.elements[part.selection.groups[0]!]!;
    if (element.instance) {
      const symbolId = element.instance.symbolId;
      if (!findSymbol(doc, symbolId)) throw new Error('símbolo da instância não existe');
      const levels: SymbolLevel[] = [{ symbolId, mode: 'inPlace', entry: 1, view: element.matrix ?? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, outer: undefined as never }];
      content = frameContentAt(symbolView(doc, levels), 0, 0)!;
      basis = viewSplit(levels).linear;
      level = 'symbol';
    } else {
      const baked = bakeElement(element);
      content = { shape: baked.shape, elements: baked.elements };
      level = 'group';
    }
  }
  const stage = alignStageRect(doc, level === 'symbol');
  let selection: FrameSelection | null = null;
  for (const s of all.slice(cut + 1)) {
    const kind = s[0];
    if (kind === 'all') selection = selectAllContent(content);
    else if (kind === 'probe') {
      probes[s[1] as string] = { level, doc, parts: selection ? [{ layer: 0, content, selection }] : [], stage, basis };
    } else if (alignStepCommand(s)) {
      if (!selection) continue;
      const { cmd, toStage } = alignStepCommand(s)!;
      const edit = alignFrameSelection(content, selection, cmd, toStage ? stage : null, { library: doc.library ?? [], basis });
      if (!edit) continue;
      content = edit.content;
      selection = edit.selection;
    }
  }
  return { probes, final: doc };
}
