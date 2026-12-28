// Cut, Copy, os Paste, Duplicate, Convert to Symbol e o desfazer deles com a seleção em vários keyframes.
import { describe, expect, it } from 'vitest';
import { MULTI_ON, multiFrameScene, onlyKeys } from './multiFrameScenario';
import { bottomLooseLayer, groupBounds } from './group';
import { emptyHistory, record, redo, undo } from './history';
import { multiFrameView, pasteKeyFrame } from './multiFrame';
import { placeFrameSelection, selectAllContent } from './group';
import { isMultiFrame, stageParts, stagePartFrame, type PlacedSelection } from './selection';
import { shapeBounds } from './shape';
import { convertToSymbol } from './symbol';
import { frameContentAt, type Doc } from './document';
import { planStageClipboard, type StageClipboard, type StageClipboardState } from './stageClipboard';

// Camada 0 (de cima): quadrado verde solto em todos os quadros. Camada 1: vermelho no 1-2 e azul no 3.
const SCENE: unknown[][] = [
  ['rect', [40, 40, 120, 100], '#ff0000', null],
  ['keyframe', 3],
  ['rect', [60, 40, 140, 100], '#0000ff', null],
  ['frame', 1],
  ['layer'],
  ['rect', [40, 40, 120, 100], '#00aa00', null],
  ['frame', 1],
];
const scene = () => multiFrameScene(SCENE, 2);
const OPTS = { source: 1, center: [200, 200] as [number, number], subselection: false, via: 'menu' as const, host: null };
const state = (doc: Doc, selection: PlacedSelection | null, frame = 2, layer = 0, keyFrame?: number): StageClipboardState => ({ view: doc, selection, layer, frame, inScope: false, ...(keyFrame !== undefined ? { keyFrame } : {}) });
const step = (p: ReturnType<typeof planStageClipboard>) => {
  if (!p || p.kind !== 'step') throw new Error('sem passo');
  return p;
};
const copied = (): { clip: StageClipboard; doc: Doc; sel: PlacedSelection; frame: number } => {
  const s = scene();
  const p = step(planStageClipboard(state(s.doc, s.sel, s.frame), 'copy', null, OPTS));
  return { clip: p.clipboard!, doc: s.doc, sel: s.sel, frame: s.frame };
};

describe('Copy, Cut e Paste com a seleção em vários quadros', () => {
  it('o Paste junta tudo no keyframe do quadro atual e seleciona só o colado', () => {
    const c = copied();
    const p = step(planStageClipboard(state(c.doc, c.sel, c.frame), 'pasteInPlace', c.clip, OPTS));
    expect(isMultiFrame(p.selection)).toBe(false);
    expect(stageParts(p.selection)).toHaveLength(1);
    expect(p.selection!.layer).toBe(0);
    expect(p.doc.timelines[0]!.layers[1]).toEqual(c.doc.timelines[0]!.layers[1]);
  });

  it('a pilha do Paste: a camada de baixo primeiro e o keyframe mais tarde por cima', () => {
    const c = copied();
    const piece = c.clip.shape!;
    // o verde (camada de cima) cobre o vermelho inteiro e corta o azul, que só sobra à direita
    expect(shapeBounds(piece)).toMatchObject({ minX: 40, maxX: 140 });
    const fills = JSON.stringify(piece);
    expect(fills).toContain('00aa00');
    expect(fills).toContain('0000ff');
    expect(fills).not.toContain('ff0000');
  });

  it('o Cut esvazia cada keyframe sem apagá-lo e não deixa seleção', () => {
    const s = scene();
    const p = step(planStageClipboard(state(s.doc, s.sel, s.frame), 'cut', null, OPTS));
    expect(p.selection).toBeNull();
    for (const [layer, i] of [[0, 0], [1, 0], [1, 1]] as const) {
      expect(p.doc.timelines[0]!.layers[layer]!.keyframes[i]!.shape.edges).toHaveLength(0);
    }
    expect(p.doc.timelines[0]!.layers[1]!.keyframes).toHaveLength(2);
    expect(p.current).toBe(1);
  });

  it('a camada atual depois do Copy e do Cut é a mais de baixo com forma solta', () => {
    const s = scene();
    const p = step(planStageClipboard(state(s.doc, s.sel, s.frame), 'copy', null, OPTS));
    expect(p.current).toBe(bottomLooseLayer(s.sel));
    expect(p.current).toBe(1);
  });

  it('camada atual travada não recebe', () => {
    const c = copied();
    const layers = c.doc.timelines[0]!.layers.map((l, i) => (i === 0 ? { ...l, locked: true } : l));
    const doc = { ...c.doc, timelines: [{ ...c.doc.timelines[0]!, layers }] };
    expect(planStageClipboard(state(doc, null, c.frame), 'pasteInPlace', c.clip, OPTS)).toBeNull();
  });

  it('colar com o modo desligado o que se copiou com ele ligado', () => {
    const c = copied();
    const p = step(planStageClipboard(state(c.doc, null, c.frame), 'pasteInPlace', c.clip, OPTS));
    expect(shapeBounds(p.selection!.lifted.floating)).toMatchObject({ minX: 40, maxX: 140 });
  });

  it('no meio de um tween o Paste vai para o keyframe de partida só com o modo ligado', () => {
    const tween = multiFrameScene([['rect', [40, 40, 100, 100], '#ff0000', null], ['keyframe', 5], ['tween', 1], ['frame', 1]], 2);
    const onion = MULTI_ON;
    const view = multiFrameView(tween.doc.timelines[0]!, tween.frame, onion);
    expect(pasteKeyFrame(tween.doc.timelines[0]!, 0, tween.frame, view)).toBe(0);
    expect(pasteKeyFrame(tween.doc.timelines[0]!, 0, tween.frame, null)).toBe(tween.frame);
    const clip = step(planStageClipboard(state(tween.doc, tween.sel, tween.frame), 'copy', null, OPTS)).clipboard!;
    expect(planStageClipboard(state(tween.doc, null, tween.frame), 'pasteInPlace', clip, OPTS)).toBeNull();
    const p = step(planStageClipboard(state(tween.doc, null, tween.frame, 0, 0), 'pasteInPlace', clip, OPTS));
    expect(p.selection!.keyFrame).toBe(0);
    expect(p.selection!.frame).toBe(tween.frame);
  });

  it('o Paste Special cola como o Paste in Center, com linha própria', () => {
    const c = copied();
    const a = step(planStageClipboard(state(c.doc, null, c.frame), 'pasteInCenter', c.clip, OPTS));
    const b = step(planStageClipboard(state(c.doc, null, c.frame), 'pasteSpecial', c.clip, OPTS));
    expect(b.action).toBe('edit.pasteSpecial');
    expect(b.doc).toEqual(a.doc);
    expect(b.selection).toEqual(a.selection);
  });
});

describe('Duplicate e Convert to Symbol com a seleção em vários quadros', () => {
  it('cada cópia do Duplicate fica na camada e no keyframe do original', () => {
    const s = scene();
    const p = step(planStageClipboard(state(s.doc, s.sel, s.frame), 'duplicate', null, OPTS));
    const at = stageParts(p.selection).map((part) => `${part.layer}:${stagePartFrame(p.selection!, part)}`);
    expect(at).toEqual(stageParts(s.sel).map((part) => `${part.layer}:${stagePartFrame(s.sel, part)}`));
    expect(p.current).toBe(1);
    for (const part of stageParts(p.selection)) expect(part.selection.lifted.dx + shapeBounds(part.selection.lifted.floating)!.minX).toBeGreaterThanOrEqual(50);
  });

  it('o keyframe sem seleção continua o mesmo objeto', () => {
    const s = scene();
    const lone = onlyKeys(s.sel, [[1, 0]]);
    const p = step(planStageClipboard(state(s.doc, lone, s.frame), 'cut', null, OPTS));
    expect(p.doc.timelines[0]!.layers[1]!.keyframes[1]).toBe(s.doc.timelines[0]!.layers[1]!.keyframes[1]);
    expect(p.doc.timelines[0]!.layers[0]).toBe(s.doc.timelines[0]!.layers[0]);
  });

  it('o símbolo leva a pilha toda e a instância fica no último keyframe da camada de cima', () => {
    const s = scene();
    const r = convertToSymbol(s.doc, s.sel, { name: 'S', type: 'graphic', registration: 'tl' })!;
    expect(r.doc.library).toHaveLength(1);
    expect(r.doc.library![0]!.timeline.layers[0]!.keyframes).toHaveLength(1);
    expect(r.selection.layer).toBe(0);
    // o keyframe da camada de cima cobre o cursor
    expect(r.selection.keyFrame).toBeUndefined();
    expect(r.currentLayer).toBe(1);
    const layers = r.doc.timelines[0]!.layers;
    expect(layers[0]!.keyframes[0]!.elements).toHaveLength(1);
    expect(layers[1]!.keyframes.map((k) => k.elements.length)).toEqual([0, 0]);
    expect(groupBounds(layers[0]!.keyframes[0]!.elements[0]!)).toMatchObject({ minX: 40, minY: 40, maxX: 140 });
  });

  it('sem forma solta a camada atual não muda', () => {
    const s = multiFrameScene([['rect', [40, 40, 100, 100], '#ff0000', null], ['selectall'], ['group'], ['deselect'], ['keyframe', 3], ['frame', 1], ['layer'], ['rect', [140, 40, 200, 100], '#ff0000', null], ['selectall'], ['group'], ['deselect'], ['frame', 1]], 2);
    const content = frameContentAt(s.doc, 0, s.frame)!;
    const only = placeFrameSelection({ layer: 0, frame: s.frame }, selectAllContent(content)!);
    expect(convertToSymbol(s.doc, s.sel, { name: 'S', type: 'graphic', registration: 'tl' })!.currentLayer).toBeNull();
    expect(convertToSymbol(s.doc, only, { name: 'S', type: 'graphic', registration: 'tl' })!.currentLayer).toBe(0);
  });

  it('um passo por comando: desfazer devolve keyframes, seleção e refazer repete', () => {
    const s = scene();
    const before = { doc: s.doc, selection: s.sel as PlacedSelection | null };
    const p = step(planStageClipboard(state(s.doc, s.sel, s.frame), 'duplicate', null, OPTS));
    const after = { doc: p.doc, selection: p.selection };
    const h = record(emptyHistory<typeof before>(), before, { name: 'Duplicate' });
    const back = undo(h, after)!;
    expect(back.present.doc).toBe(s.doc);
    expect(back.present.selection).toBe(s.sel);
    expect(redo(back.history, back.present)!.present).toEqual(after);
  });
});
