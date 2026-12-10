import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  anchorToolClick,
  convertDragAt,
  convertDragStart,
  penEraseSegment,
  penJoinTarget,
  penLayerTarget,
  penOrigin,
  penShapeClick,
  penTarget,
  type PenShapeTarget,
} from './anchorTools';
import type { Cubic } from './cubic';
import { createDocument, createLayer, setFrameContent, setLayerShape, type Doc, type GroupElement } from './document';
import type { Point } from './geometry';
import { penSegmentShape, type PenPath } from './pen';
import { lineShape, mergeShapes, ovalShape, pointKey, rectangleShape, type CubicRun, type Shape } from './shape';
import {
  allChains,
  anchorKind,
  anchorPoints,
  chainCubic,
  collapseHandles,
  deleteAnchors,
  EMPTY_SUBSELECTION,
  insertAnchor,
  isShown,
  pullHandles,
  subselectionView,
  type Subselection,
} from './subselection';
import { offsetMouse, replayUiScenario, type UiScenario } from './uiScenario';

const RED = { color: '#ff0000' };
const BLACK = { color: '#000000', thickness: 1 };
const rect = (fill = true, stroke = true) =>
  mergeShapes({ edges: [] }, rectangleShape({ left: 100, top: 100, right: 300, bottom: 200 }, fill ? RED : null, stroke ? BLACK : null));
const oval = () => mergeShapes({ edges: [] }, ovalShape({ left: 100, top: 100, right: 250, bottom: 200 }, RED, BLACK));
/** O retângulo e, ao lado, o oval (dois caminhos). */
const both = () => mergeShapes(rect(), ovalShape({ left: 350, top: 100, right: 500, bottom: 200 }, RED, BLACK));
/** O caminho da Pen: (100,200), ponto de curva (200,100) com alças (140,100) e (260,100), (300,200). */
const penCurve = (): Shape => {
  const first: Cubic = [[100, 200], [100, 200], [140, 100], [200, 100]];
  const second: Cubic = [[200, 100], [260, 100], [300, 200], [300, 200]];
  return mergeShapes(mergeShapes({ edges: [] }, penSegmentShape(first, BLACK)!), penSegmentShape(second, BLACK)!);
};
const sub = (paths: Point[], points: Point[] = []): Subselection => ({ paths, points });
const keys = (list: readonly Point[]) => list.map(pointKey).sort();
const deepFreeze = <T,>(o: T): T => {
  if (o && typeof o === 'object') {
    Object.freeze(o);
    for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v);
  }
  return o;
};

describe('Add Anchor Point', () => {
  it("anchorToolClick('addAnchor'): ponto novo selecionado e o caminho mostrado junto com os que já estavam; em cima de um ponto só mostra; no vazio null", () => {
    const base = both();
    const first = anchorToolClick('addAnchor', base, EMPTY_SUBSELECTION, [200, 100], 1)!;
    expect(first.edited).toBe(true);
    expect(keys(first.sub.points)).toEqual(keys([[200, 100]]));
    expect(first.sub.paths).toHaveLength(1);
    expect(isShown(first.shape, first.sub, [100, 100])).toBe(true);
    expect(anchorPoints(first.shape)).toHaveLength(base.edges.length + 1);
    // O oval entra junto: os que já estavam mostrados continuam, só o ponto novo fica selecionado.
    const second = anchorToolClick('addAnchor', first.shape, first.sub, [400, 103], 1)!;
    expect(second.edited).toBe(true);
    expect(isShown(second.shape, second.sub, [100, 100])).toBe(true);
    expect(isShown(second.shape, second.sub, [500, 150])).toBe(true);
    expect(second.sub.points).toHaveLength(1);
    expect(second.sub.paths).toHaveLength(2);

    // Em cima de um ponto o ponto da curva cai no twip dele: só mostra o caminho.
    const onPoint = anchorToolClick('addAnchor', base, EMPTY_SUBSELECTION, [100, 100], 1)!;
    expect(onPoint.edited).toBe(false);
    expect(onPoint.shape).toBe(base);
    expect(onPoint.sub.paths).toEqual([[100, 100]]);
    expect(onPoint.sub.points).toEqual([]);

    expect(anchorToolClick('addAnchor', base, EMPTY_SUBSELECTION, [400, 300], 1)).toBeNull();
    expect(anchorToolClick('addAnchor', base, EMPTY_SUBSELECTION, [200, 150], 1)).toBeNull();
  });

  it('anchorToolClick("addAnchor") age como insertAnchor: o mesmo desenho e o mesmo ponto', () => {
    const base = oval();
    const edit = anchorToolClick('addAnchor', base, EMPTY_SUBSELECTION, [244, 169], 1)!;
    const direct = insertAnchor(base, [244, 169], 1)!;
    expect(edit.shape).toEqual(direct.shape);
    expect(edit.sub.points).toEqual([direct.point]);
  });
});

describe('Delete Anchor Point', () => {
  it("anchorToolClick('deleteAnchor'): age no primeiro clique com o caminho não mostrado, igual a deleteAnchors com o ponto selecionado; depois o caminho mostrado sem ponto; num segmento só mostra", () => {
    const base = rect();
    const edit = anchorToolClick('deleteAnchor', base, EMPTY_SUBSELECTION, [300, 100], 1)!;
    expect(edit.edited).toBe(true);
    expect(edit.shape).toEqual(deleteAnchors(base, sub([[300, 100]], [[300, 100]]))!.shape);
    expect(edit.shape.edges).toHaveLength(3);
    expect(edit.sub.points).toEqual([]);
    expect(isShown(edit.shape, edit.sub, [100, 100])).toBe(true);
    expect(subselectionView(edit.shape, edit.sub).anchors).toHaveLength(3);

    const ov = anchorToolClick('deleteAnchor', oval(), EMPTY_SUBSELECTION, [250, 150], 1)!;
    expect(ov.edited).toBe(true);
    expect(anchorPoints(ov.shape)).toHaveLength(7);

    const onSegment = anchorToolClick('deleteAnchor', base, EMPTY_SUBSELECTION, [200, 101], 1)!;
    expect(onSegment.edited).toBe(false);
    expect(onSegment.shape).toBe(base);
    expect(onSegment.sub.paths).toEqual([[100, 100]]);

    expect(anchorToolClick('deleteAnchor', base, EMPTY_SUBSELECTION, [400, 300], 1)).toBeNull();
    // A reta solta some inteira, e com ela o caminho mostrado.
    const line = anchorToolClick('deleteAnchor', lineShape([100, 100], [300, 100], BLACK), EMPTY_SUBSELECTION, [300, 100], 1)!;
    expect(line.edited).toBe(true);
    expect(line.shape.edges).toHaveLength(0);
  });
});

describe('Convert Anchor Point', () => {
  it('Convert clique: caminho não mostrado só mostra (mesmo shape, edited false); mostrado converte, sem ponto selecionado; canto mostrado não muda (edited false); segmento só mostra; vazio null', () => {
    const base = oval();
    const one = anchorToolClick('convertAnchor', base, EMPTY_SUBSELECTION, [250, 150], 1)!;
    expect(one.edited).toBe(false);
    expect(one.shape).toBe(base);
    expect(one.sub).toEqual({ paths: [[250, 150]], points: [] });

    const two = anchorToolClick('convertAnchor', base, one.sub, [250, 150], 1)!;
    expect(two.edited).toBe(true);
    expect(two.shape).toEqual(collapseHandles(base, [250, 150]));
    expect(two.sub).toEqual({ paths: [[250, 150]], points: [] });
    expect(anchorKind(two.shape, [250, 150])).toBe('corner');

    // Mostrado de outro jeito (a Subselection): o primeiro clique já converte.
    const shown = anchorToolClick('convertAnchor', base, sub([[100, 150]]), [250, 150], 1)!;
    expect(shown.edited).toBe(true);

    // Canto mostrado: não há alça para recolher.
    const r = rect();
    const corner = anchorToolClick('convertAnchor', r, sub([[100, 100]]), [300, 100], 1)!;
    expect(corner.edited).toBe(false);
    expect(corner.shape).toBe(r);

    // Segmento só mostra, mesmo com o caminho já mostrado; vazio é null.
    const seg = anchorToolClick('convertAnchor', r, EMPTY_SUBSELECTION, [200, 101], 1)!;
    expect(seg.edited).toBe(false);
    expect(seg.sub.paths).toEqual([[100, 100]]);
    expect(anchorToolClick('convertAnchor', r, EMPTY_SUBSELECTION, [400, 300], 1)).toBeNull();

    // O caminho da Pen: o ponto de curva vira canto e os trechos viram retas.
    const pen = penCurve();
    const penClick = anchorToolClick('convertAnchor', pen, sub([[100, 200]]), [200, 100], 1)!;
    expect(penClick.edited).toBe(true);
    expect(penClick.shape.edges).toHaveLength(2);
    expect(penClick.shape.edges.every((e) => e.seg.line)).toBe(true);
  });

  it('convertDragStart/convertDragAt: ponto com 1 ou 2 pedaços, mostrado ou não; 3+ pedaços e vazio → null; arraste = pullHandles com o ponto selecionado e o caminho mostrado', () => {
    const r = rect();
    expect(convertDragStart(r, [300, 100], 1)).toEqual([300, 100]);
    expect(convertDragStart(r, [301, 101], 1)).toEqual([300, 100]);
    expect(convertDragStart(oval(), [250, 150], 1)).toEqual([250, 150]);
    const line = lineShape([100, 300], [300, 300], BLACK);
    expect(convertDragStart(line, [300, 300], 1)).toEqual([300, 300]);
    const cross = mergeShapes(lineShape([100, 100], [200, 200], BLACK), lineShape([100, 200], [200, 100], BLACK));
    expect(convertDragStart(cross, [150, 150], 1)).toBeNull();
    expect(convertDragStart(r, [200, 100], 1)).toBeNull();
    expect(convertDragStart(r, [400, 300], 1)).toBeNull();

    const aperto = sub([[500, 150]]);
    const drag = convertDragAt(r, aperto, [300, 100], [330, 70]);
    expect(drag.shape).toEqual(pullHandles(r, aperto, [300, 100], [330, 70]).shape);
    expect(drag.sub.points).toEqual([[300, 100]]);
    expect(drag.sub.paths).toContainEqual([300, 100]);
    expect(drag.sub.paths).toContainEqual([500, 150]);
    // Sempre a partir da base: o mesmo mouse dá o mesmo desenho, não importa o quadro anterior.
    expect(convertDragAt(r, aperto, [300, 100], [330, 70]).shape).toEqual(drag.shape);
  });
});

describe('Pen sobre um caminho', () => {
  it('penTarget: não mostrado → show (traço, borda sem traço e ponto); mostrado: segmento add, ponto do oval convert, canto delete, ponta end, cruzamento delete; vazio e miolo empty', () => {
    const r = rect();
    expect(penTarget(r, EMPTY_SUBSELECTION, [200, 101], 1)).toEqual({ kind: 'show', seed: [100, 100] });
    expect(penTarget(r, EMPTY_SUBSELECTION, [300, 100], 1)).toEqual({ kind: 'show', seed: [300, 100] });
    expect(penTarget(rect(true, false), EMPTY_SUBSELECTION, [200, 101.5], 1)).toEqual({ kind: 'show', seed: [100, 100] });
    // Outro caminho mostrado não vale para este.
    expect(penTarget(both(), sub([[100, 100]]), [500, 150], 1).kind).toBe('show');

    const shown = sub([[100, 100]]);
    expect(penTarget(r, shown, [200, 101], 1)).toEqual({ kind: 'add' });
    expect(penTarget(r, shown, [300, 100], 1)).toEqual({ kind: 'delete', point: [300, 100] });
    expect(penTarget(oval(), sub([[250, 150]]), [250, 150], 1)).toEqual({ kind: 'convert', point: [250, 150] });
    const line = lineShape([100, 300], [300, 300], BLACK);
    expect(penTarget(line, sub([[100, 300]]), [300, 300], 1)).toEqual({ kind: 'end', point: [300, 300] });
    const cross = mergeShapes(lineShape([100, 100], [200, 200], BLACK), lineShape([100, 200], [200, 100], BLACK));
    expect(penTarget(cross, sub([[100, 100]]), [150, 150], 1)).toEqual({ kind: 'delete', point: [150, 150] });

    expect(penTarget(r, shown, [400, 300], 1)).toEqual({ kind: 'empty' });
    expect(penTarget(r, shown, [200, 150], 1)).toEqual({ kind: 'empty' });
    expect(penTarget({ edges: [] }, EMPTY_SUBSELECTION, [10, 10], 1)).toEqual({ kind: 'empty' });
    // O ponto de curva do oval depois de convertido é canto: a Pen o tira.
    const pulled = collapseHandles(oval(), [250, 150])!;
    expect(penTarget(pulled, sub([[250, 150]]), [250, 150], 1)).toEqual({ kind: 'delete', point: [250, 150] });
  });

  it('penShapeClick: show não muda o desenho; add acrescenta sem selecionar; convert como collapseHandles; delete como deleteAnchors', () => {
    const r = rect();
    const show = penShapeClick(r, EMPTY_SUBSELECTION, { kind: 'show', seed: [100, 100] }, [200, 101], 1);
    expect(show.edited).toBe(false);
    expect(show.shape).toBe(r);
    expect(show.sub).toEqual({ paths: [[100, 100]], points: [] });

    const shown = sub([[100, 100]]);
    const add = penShapeClick(r, shown, { kind: 'add' }, [200, 101], 1);
    expect(add.edited).toBe(true);
    expect(add.shape).toEqual(insertAnchor(r, [200, 101], 1)!.shape);
    expect(add.sub.points).toEqual([]);
    expect(add.sub.paths).toEqual([[100, 100]]);

    const o = oval();
    const shownOval = sub([[250, 150]]);
    const conv = penShapeClick(o, shownOval, { kind: 'convert', point: [250, 150] }, [250, 150], 1);
    expect(conv.edited).toBe(true);
    expect(conv.shape).toEqual(collapseHandles(o, [250, 150]));
    expect(conv.sub).toEqual({ paths: [[250, 150]], points: [] });

    const del = penShapeClick(r, shown, { kind: 'delete', point: [300, 100] }, [300, 100], 1);
    expect(del.edited).toBe(true);
    expect(del.shape).toEqual(deleteAnchors(r, sub([[100, 100]], [[300, 100]]))!.shape);
    expect(del.sub.points).toEqual([]);
    expect(del.shape.edges).toHaveLength(3);
  });

  it('penShapeClick: add sem ponto novo (em cima de um ponto) só mostra; alvo sem efeito devolve o mesmo shape', () => {
    const r = rect();
    const onPoint = penShapeClick(r, EMPTY_SUBSELECTION, { kind: 'add' }, [100, 100], 1);
    expect(onPoint.edited).toBe(false);
    expect(onPoint.shape).toBe(r);
    expect(onPoint.sub.paths).toEqual([[100, 100]]);
    // Converter um canto não tem alça para recolher.
    const noOp = penShapeClick(r, sub([[100, 100]]), { kind: 'convert', point: [300, 100] }, [300, 100], 1);
    expect(noOp.edited).toBe(false);
    expect(noOp.shape).toBe(r);
  });
});

describe('casos limite', () => {
  it('edge vazio e miolo do preenchimento: Add, Delete e Convert null, Pen empty; borda sem traço: Delete e Convert acham o ponto', () => {
    const r = rect();
    for (const tool of ['addAnchor', 'deleteAnchor', 'convertAnchor'] as const) {
      expect(anchorToolClick(tool, r, EMPTY_SUBSELECTION, [400, 300], 1), tool).toBeNull();
      expect(anchorToolClick(tool, r, EMPTY_SUBSELECTION, [200, 150], 1), tool).toBeNull();
    }
    expect(penTarget(r, EMPTY_SUBSELECTION, [200, 150], 1)).toEqual({ kind: 'empty' });
    const bare = rect(true, false);
    const del = anchorToolClick('deleteAnchor', bare, EMPTY_SUBSELECTION, [300, 100], 1)!;
    expect(del.edited).toBe(true);
    expect(del.shape.edges).toHaveLength(3);
    const conv = anchorToolClick('convertAnchor', bare, EMPTY_SUBSELECTION, [300, 100], 1)!;
    expect(conv.edited).toBe(false);
    expect(conv.sub.paths).toEqual([[300, 100]]);
  });

  it('edge zoom 200%: os raios contam em pixels de tela (pixel = 0,5)', () => {
    const r = rect();
    // 3 px de tela são 1,5 px do documento: a 1,4 do canto em x e em y ainda pega o ponto, a 1,6 não.
    expect(convertDragStart(r, [301.4, 101.4], 0.5)).toEqual([300, 100]);
    expect(convertDragStart(r, [301.6, 101.6], 0.5)).toBeNull();
    // Aresta: 3 px de tela menos meia espessura do traço (0,5).
    expect(anchorToolClick('addAnchor', r, EMPTY_SUBSELECTION, [200, 101.9], 0.5)).not.toBeNull();
    expect(anchorToolClick('addAnchor', r, EMPTY_SUBSELECTION, [200, 102.1], 0.5)).toBeNull();
    // A 100% (pixel = 1) o mesmo clique a 2,1 px da aresta pega: 3 px de tela dão 3 px do documento.
    expect(anchorToolClick('addAnchor', r, EMPTY_SUBSELECTION, [200, 102.1], 1)).not.toBeNull();
  });

  it('nunca muda as entradas (objetos congelados) e o shape devolvido de uma ação sem efeito é o mesmo', () => {
    const base = deepFreeze(both());
    const shown = deepFreeze(sub([[100, 100]], [[300, 100]]));
    for (const tool of ['addAnchor', 'deleteAnchor', 'convertAnchor'] as const) {
      for (const p of [[200, 100], [300, 100], [250, 150], [500, 150], [400, 300]] as Point[]) {
        expect(() => anchorToolClick(tool, base, shown, p, 1), `${tool} ${p}`).not.toThrow();
      }
    }
    const targets: PenShapeTarget[] = [{ kind: 'show', seed: [100, 100] }, { kind: 'add' }, { kind: 'convert', point: [500, 150] }, { kind: 'delete', point: [300, 100] }];
    for (const target of targets) expect(() => penShapeClick(base, shown, target, [200, 100], 1)).not.toThrow();
    expect(() => penTarget(base, shown, [200, 100], 1)).not.toThrow();
    expect(() => convertDragStart(base, [300, 100], 1)).not.toThrow();
    expect(() => convertDragAt(base, shown, [300, 100], [330, 70])).not.toThrow();
    expect(base.edges.length).toBe(both().edges.length);
    // Sem efeito: o mesmo objeto.
    expect(anchorToolClick('convertAnchor', base, shown, [300, 100], 1)!.shape).toBe(base);
    expect(allChains(base).length).toBeGreaterThan(0);
    expect(chainCubic(base, allChains(base)[0]!)).toBeDefined();
  });
});

// ----------: um gesto, um passo de Desfazer (roteiros em linha, refeitos com o replay do core) ----------

const SETUP: UiScenario['steps'] = [['rect', [100, 100, 300, 200], '#ff0000', '#000000']];
const TWO: UiScenario['steps'] = [...SETUP, ['oval', [350, 100, 500, 200], '#ff0000', '#000000']];
const OVAL: UiScenario['steps'] = [['oval', [100, 100, 250, 200], '#ff0000', '#000000']];
const scenario = (steps: UiScenario['steps'], actions: UiScenario['actions']): UiScenario => ({
  steps,
  toolbar: { fill: '#ff0000', stroke: '#000000', thickness: 1 },
  actions,
});
const ESC = { key: '\u001b' };
const UNDO = { key: 'Z', ctrl: true };
const REDO = { key: 'Y', ctrl: true };
const cap = (name: string) => ({ capture: `${name}.png` });
const original = (steps: UiScenario['steps']) => replayUiScenario(scenario(steps, [])).shape;

describe('Desfazer', () => {
  it('Add, Delete, Convert (clique e arraste) e a Pen (acrescentar, converter, tirar): um passo cada; cada Ctrl+Z volta o desenho (shapeProbes) e os caminhos mostrados de antes, Ctrl+Y refaz (replayUiScenario em linha)', () => {
    // Add: um clique, um passo. Antes não havia caminho mostrado; depois do Ctrl+Z também não, e o Ctrl+Y devolve o ponto selecionado.
    const add = replayUiScenario(scenario(SETUP, [ESC, { vk: 187 }, { click: [200, 100] }, cap('add'), UNDO, cap('undo'), REDO, cap('redo')]));
    expect(add.shapeProbes.add!.edges).toHaveLength(5);
    expect(add.shapeProbes.undo).toEqual(original(SETUP));
    expect(add.subProbes.undo).toBeNull();
    expect(add.shapeProbes.redo).toEqual(add.shapeProbes.add);
    expect(keys(add.subProbes.redo!.points)).toEqual(keys([[200, 100]]));

    // Delete: o ponto sai; o Ctrl+Z devolve o retângulo e esconde o caminho.
    const del = replayUiScenario(scenario(SETUP, [ESC, { vk: 189 }, { click: [300, 100] }, cap('del'), UNDO, cap('undo'), REDO, cap('redo')]));
    expect(del.shapeProbes.del!.edges).toHaveLength(3);
    expect(del.shapeProbes.undo).toEqual(original(SETUP));
    expect(del.subProbes.undo).toBeNull();
    expect(del.shapeProbes.redo).toEqual(del.shapeProbes.del);

    // Convert com clique: o primeiro só mostra (não é passo), o segundo converte; o Ctrl+Z volta ao caminho só mostrado.
    const conv = replayUiScenario(scenario(OVAL, [ESC, { key: 'C' }, { click: [250, 150] }, cap('one'), { click: [250, 150] }, cap('two'), UNDO, cap('undo'), REDO, cap('redo')]));
    expect(conv.shapeProbes.one).toEqual(original(OVAL));
    expect(conv.shapeProbes.two).not.toEqual(original(OVAL));
    expect(conv.shapeProbes.undo).toEqual(original(OVAL));
    expect(conv.subProbes.undo).toEqual(conv.subProbes.one);
    expect(conv.shapeProbes.redo).toEqual(conv.shapeProbes.two);

    // Convert com arraste: um passo no primeiro movimento além de 2 px; o Ctrl+Z volta o canto e esconde o caminho (nada estava mostrado).
    const drag = replayUiScenario(
      scenario(SETUP, [ESC, { key: 'C' }, { move: [[300, 100]] }, { mouse: 'down' }, { move: [[300, 100], [301, 100], [330, 70], [331, 70]] }, { mouse: 'up' }, cap('after'), UNDO, cap('undo')]),
    );
    expect(drag.shapeProbes.after).not.toEqual(original(SETUP));
    expect(keys(drag.subProbes.after!.points)).toEqual(keys([[300, 100]]));
    expect(drag.shapeProbes.undo).toEqual(original(SETUP));
    expect(drag.subProbes.undo).toBeNull();

    // A Pen: mostrar não é passo; acrescentar, converter e tirar são um passo cada.
    const pen = replayUiScenario(
      scenario(SETUP, [
        ESC, { key: 'P' }, { click: [150, 100] }, cap('shown'),
        { click: [150, 100] }, cap('added'),
        { click: [300, 100] }, cap('deleted'),
        UNDO, cap('undo1'), UNDO, cap('undo2'), REDO, cap('redo1'),
      ]),
    );
    expect(pen.shapeProbes.shown).toEqual(original(SETUP));
    expect(pen.shapeProbes.added!.edges).toHaveLength(5);
    expect(pen.shapeProbes.deleted!.edges).toHaveLength(4);
    expect(pen.shapeProbes.undo1).toEqual(pen.shapeProbes.added);
    expect(pen.shapeProbes.undo2).toEqual(original(SETUP));
    // Depois do primeiro Ctrl+Z o caminho continua mostrado, como estava antes do passo.
    expect(pen.subProbes.undo1).toEqual(pen.subProbes.added);
    expect(pen.subProbes.undo2).toEqual(pen.subProbes.shown);
    expect(pen.shapeProbes.redo1).toEqual(pen.shapeProbes.added);

    const penConvert = replayUiScenario(scenario(OVAL, [ESC, { key: 'P' }, { click: [250, 150] }, cap('shown'), { click: [250, 150] }, cap('converted'), UNDO, cap('undo')]));
    expect(penConvert.shapeProbes.shown).toEqual(original(OVAL));
    expect(penConvert.shapeProbes.converted).not.toEqual(original(OVAL));
    expect(penConvert.shapeProbes.undo).toEqual(original(OVAL));
    expect(penConvert.subProbes.undo).toEqual(penConvert.subProbes.shown);
  });

  it('cliques que só mostram (Convert e Pen num caminho não mostrado, Delete e Convert num segmento) e cliques no vazio não gravam passo', () => {
    const run = replayUiScenario(
      scenario(TWO, [
        ESC, { vk: 187 }, { click: [200, 100] }, cap('add'),
        { key: 'P' }, { click: [500, 150] }, cap('pen-show'),
        { key: 'C' }, { click: [400, 103] }, cap('conv-segment'),
        { vk: 189 }, { click: [400, 103] }, cap('del-segment'),
        { vk: 187 }, { click: [425, 300] }, cap('add-empty'),
        { vk: 189 }, { click: [425, 300] }, cap('del-empty'),
        { key: 'C' }, { click: [425, 300] }, cap('conv-empty'),
        { click: [100, 100] }, cap('conv-corner'),
        UNDO, cap('undo'),
      ]),
    );
    const added = run.shapeProbes.add!;
    expect(added.edges).toHaveLength(original(TWO).edges.length + 1);
    for (const name of ['pen-show', 'conv-segment', 'del-segment', 'add-empty', 'del-empty', 'conv-empty', 'conv-corner']) expect(run.shapeProbes[name], name).toEqual(added);
    // Um Ctrl+Z desfaz a Add, não os cliques que só mostraram.
    expect(run.shapeProbes.undo).toEqual(original(TWO));
    // Clique no vazio não esconde o que estava mostrado.
    expect(run.subProbes['add-empty']).not.toBeNull();
    expect(run.subProbes['conv-empty']).not.toBeNull();
  });

  it('anchorToolClick e penShapeClick: edited false devolve o mesmo shape', () => {
    const base = both();
    const shown = sub([[100, 100]]);
    const results = [
      anchorToolClick('convertAnchor', base, EMPTY_SUBSELECTION, [100, 100], 1),
      anchorToolClick('convertAnchor', base, shown, [300, 100], 1),
      anchorToolClick('deleteAnchor', base, shown, [200, 101], 1),
      anchorToolClick('addAnchor', base, shown, [100, 100], 1),
      penShapeClick(base, shown, { kind: 'show', seed: [500, 150] }, [500, 150], 1),
    ];
    for (const r of results) {
      expect(r!.edited).toBe(false);
      expect(r!.shape).toBe(base);
    }
  });

  it('offsetMouse desloca click, move e path (o desvio do mouse do original) e deixa o resto como está', () => {
    const s: UiScenario = {
      steps: [['click', [10, 10]]],
      actions: [{ click: [100, 100] }, { move: [[1, 2], [3, 4]] }, { path: [[5, 6], [7, 8]], hold: true }, { key: 'A' }, { capture: 'x.png' }],
    };
    const out = offsetMouse(s, [-0.05, 0]);
    expect(out.steps).toBe(s.steps);
    expect(out.actions[0]).toEqual({ click: [99.95, 100] });
    expect(out.actions[1]).toEqual({ move: [[0.95, 2], [2.95, 4]] });
    expect(out.actions[2]).toEqual({ path: [[4.95, 6], [6.95, 8]], hold: true });
    expect(out.actions.slice(3)).toEqual(s.actions.slice(3));
    expect(s.actions[0]).toEqual({ click: [100, 100] });
  });
});

// ---------- continuar um caminho aberto pela ponta ----------

describe('penTarget na ponta', () => {
  it('penTarget: ponta de caminho não mostrado → end; o resto', () => {
    const line = lineShape([100, 300], [300, 300], BLACK);
    // Sem mostrar o caminho: a ponta já é 'end'; o traço continua 'show'.
    expect(penTarget(line, EMPTY_SUBSELECTION, [300, 300], 1)).toEqual({ kind: 'end', point: [300, 300] });
    expect(penTarget(line, EMPTY_SUBSELECTION, [100, 300], 1)).toEqual({ kind: 'end', point: [100, 300] });
    expect(penTarget(line, EMPTY_SUBSELECTION, [200, 300], 1)).toEqual({ kind: 'show', seed: [100, 300] });
    // Mostrado, igual.
    expect(penTarget(line, sub([[100, 300]]), [300, 300], 1)).toEqual({ kind: 'end', point: [300, 300] });
    // Ponta do caminho da Pen sem mostrar; o ponto de curva continua 'show' sem mostrar e 'convert' mostrado.
    expect(penTarget(penCurve(), EMPTY_SUBSELECTION, [300, 200], 1)).toEqual({ kind: 'end', point: [300, 200] });
    expect(penTarget(penCurve(), EMPTY_SUBSELECTION, [200, 100], 1)).toEqual({ kind: 'show', seed: [200, 100] });
    expect(penTarget(penCurve(), sub([[100, 200]]), [200, 100], 1)).toEqual({ kind: 'convert', point: [200, 100] });
    // Canto de retângulo e junção sem mostrar: só mostram; vazio: empty.
    expect(penTarget(rect(), EMPTY_SUBSELECTION, [300, 100], 1)).toEqual({ kind: 'show', seed: [300, 100] });
    const cross = mergeShapes(lineShape([100, 100], [200, 200], BLACK), lineShape([100, 200], [200, 100], BLACK));
    expect(penTarget(cross, EMPTY_SUBSELECTION, [150, 150], 1)).toEqual({ kind: 'show', seed: [150, 150] });
    expect(penTarget(line, EMPTY_SUBSELECTION, [400, 400], 1)).toEqual({ kind: 'empty' });
  });
});

describe('penOrigin', () => {
  /** O desenho com a alça livre `handle` guardada no trecho que tem `end` numa das pontas. */
  const withFree = (shape: Shape, end: Point, handle: Point): Shape => {
    // As arestas do mesmo trecho continuam compartilhando o mesmo objeto `run` (a alça livre só vale no trecho inteiro).
    const made = new Map<object, CubicRun>();
    return {
      edges: shape.edges.map((e) => {
        const at = (p: Point) => pointKey(p) === pointKey(end);
        if (!e.run || !(at(e.run.cubic[0]) || at(e.run.cubic[3]))) return e;
        if (!made.has(e.run)) made.set(e.run, { cubic: e.run.cubic, free: at(e.run.cubic[3]) ? { end: handle } : { start: handle } });
        return { ...e, run: made.get(e.run)! };
      }),
    };
  };
  const corner = (p: Point) => ({ point: p, in: p, out: p });

  it('penOrigin: pontos do outro extremo até a ponta com as alças das cúbicas e a alça livre na ponta; para na junção; null fora de ponta', () => {
    // Reta sozinha: dois pontos, as alças em cima das pontas; a ponta pedida vem por último, qualquer que seja ela.
    const line = lineShape([100, 200], [250, 100], BLACK);
    expect(penOrigin(line, [250, 100])).toEqual([corner([100, 200]), corner([250, 100])]);
    expect(penOrigin(line, [100, 200])).toEqual([corner([250, 100]), corner([100, 200])]);
    // Polilinha de duas retas: o passeio atravessa o ponto do meio (dois pedaços) até o outro extremo.
    const poly = mergeShapes(lineShape([100, 200], [200, 100], BLACK), lineShape([200, 100], [300, 200], BLACK));
    expect(penOrigin(poly, [100, 200])!.map((a) => a.point)).toEqual([[300, 200], [200, 100], [100, 200]]);
    expect(penOrigin(poly, [300, 200])!.map((a) => a.point)).toEqual([[100, 200], [200, 100], [300, 200]]);
    // Caminho da Pen: cada ponto leva as alças das cúbicas que chegam e saem dele; a ponta sai pelo próprio ponto (sem alça livre).
    expect(penOrigin(penCurve(), [300, 200])).toEqual([
      { point: [100, 200], in: [100, 200], out: [100, 200] },
      { point: [200, 100], in: [140, 100], out: [260, 100] },
      { point: [300, 200], in: [300, 200], out: [300, 200] },
    ]);
    expect(penOrigin(penCurve(), [100, 200])).toEqual([
      { point: [300, 200], in: [300, 200], out: [300, 200] },
      { point: [200, 100], in: [260, 100], out: [140, 100] },
      { point: [100, 200], in: [100, 200], out: [100, 200] },
    ]);
    // Alça livre guardada na ponta (end do trecho que chega, ou start do que sai): vira o `out` da ponta.
    expect(penOrigin(withFree(penCurve(), [300, 200], [300, 250]), [300, 200])!.at(-1)).toEqual({ point: [300, 200], in: [300, 200], out: [300, 250] });
    expect(penOrigin(withFree(penCurve(), [100, 200], [100, 250]), [100, 200])!.at(-1)).toEqual({ point: [100, 200], in: [100, 200], out: [100, 250] });
    // Uma alça livre da outra ponta não vale nesta.
    expect(penOrigin(withFree(penCurve(), [100, 200], [100, 250]), [300, 200])!.at(-1)!.out).toEqual([300, 200]);

    // Para na junção: o ponto com três ou mais pedaços é o primeiro do caminho.
    const cross = mergeShapes(lineShape([100, 100], [200, 200], BLACK), lineShape([100, 200], [200, 100], BLACK));
    expect(penOrigin(cross, [100, 100])!.map((a) => a.point)).toEqual([[150, 150], [100, 100]]);
    // Fora de ponta (canto, ponto de curva, retângulo, fora da forma, desenho vazio): null.
    expect(penOrigin(poly, [200, 100])).toBeNull();
    expect(penOrigin(penCurve(), [200, 100])).toBeNull();
    expect(penOrigin(rect(), [100, 100])).toBeNull();
    expect(penOrigin(line, [400, 400])).toBeNull();
    expect(penOrigin({ edges: [] }, [0, 0])).toBeNull();
    // Não muta.
    expect(() => penOrigin(deepFreeze(penCurve()), [300, 200])).not.toThrow();
  });
});

describe('penEraseSegment', () => {
  it('penEraseSegment: apaga o pedaço que chega na ponta até o vizinho, também o juntado a uma reta alinhada; na junção, todos os braços; null em canto, curva ou fora', () => {
    // Polilinha: apagar o que chega na ponta (100,200) deixa a outra reta; o caminho fica mostrado.
    const poly = mergeShapes(lineShape([100, 200], [200, 100], BLACK), lineShape([200, 100], [300, 200], BLACK));
    const erased = penEraseSegment(deepFreeze(poly), deepFreeze(EMPTY_SUBSELECTION), [100, 200])!;
    expect(erased.edited).toBe(true);
    expect(erased.shape.edges).toHaveLength(1);
    expect(erased.shape.edges[0]!.seg.a).toEqual([200, 100]);
    expect(erased.shape.edges[0]!.seg.b).toEqual([300, 200]);
    expect(erased.sub.points).toEqual([]);
    expect(erased.sub.paths).toHaveLength(1);
    expect(isShown(erased.shape, erased.sub, [200, 100])).toBe(true);
    // Reta sozinha: o desenho fica vazio e nenhum caminho mostrado.
    const single = penEraseSegment(lineShape([100, 200], [250, 100], BLACK), EMPTY_SUBSELECTION, [100, 200])!;
    expect(single.shape.edges).toHaveLength(0);
    expect(single.edited).toBe(true);
    expect(single.sub.paths).toEqual([]);
    // Segmento curvo (um trecho com várias quadráticas): sai inteiro, não só uma aresta.
    const curved = penEraseSegment(penCurve(), EMPTY_SUBSELECTION, [300, 200])!;
    expect(curved.shape.edges.every((e) => e.run!.cubic[0][0] === 100)).toBe(true);
    expect(anchorPoints(curved.shape).map(pointKey).sort()).toEqual(keys([[100, 200], [200, 100]]));
    // O caminho já mostrado entra com os `paths` dele.
    const shown = penEraseSegment(poly, sub([[300, 200]]), [100, 200])!;
    expect(isShown(shown.shape, shown.sub, [300, 200])).toBe(true);

    // Canto, ponto de curva e ponto fora da forma: null (nada muda e a continuação segue).
    expect(penEraseSegment(poly, EMPTY_SUBSELECTION, [200, 100])).toBeNull();
    expect(penEraseSegment(penCurve(), EMPTY_SUBSELECTION, [200, 100])).toBeNull();
    expect(penEraseSegment(poly, EMPTY_SUBSELECTION, [400, 400])).toBeNull();

    // Segmento juntado a uma reta alinhada pelo joinCollinear: o trecho inteiro sai, com a parte que era do caminho original
    const joined = mergeShapes(lineShape([100, 100], [200, 100], BLACK), lineShape([200, 100], [300, 100], BLACK));
    expect(joined.edges).toHaveLength(1);
    expect(penEraseSegment(joined, EMPTY_SUBSELECTION, [300, 100])!.shape.edges).toHaveLength(0);
    // Uma reta alinhada que continua uma polilinha: só o trecho do pedaço da ponta, até o vizinho.
    const bent = mergeShapes(mergeShapes(lineShape([100, 50], [100, 100], BLACK), lineShape([100, 100], [200, 100], BLACK)), lineShape([200, 100], [300, 100], BLACK));
    const bentErased = penEraseSegment(bent, EMPTY_SUBSELECTION, [300, 100])!;
    expect(bentErased.shape.edges).toHaveLength(1);
    expect(bentErased.shape.edges[0]!.seg.b).toEqual([100, 100]);

    // Junção (ponta de reta no meio do lado de um retângulo, T): apaga todos os braços, cada um até o ponto vizinho
    // a reta e o lado esquerdo de canto a canto.
    const tee = mergeShapes(rectangleShape({ left: 300, top: 150, right: 400, bottom: 250 }, null, BLACK), lineShape([100, 200], [300, 200], BLACK));
    expect(anchorKind(tee, [300, 200])).toBe('junction');
    const teeErased = penEraseSegment(deepFreeze(tee), EMPTY_SUBSELECTION, [300, 200])!;
    expect(teeErased.edited).toBe(true);
    expect(teeErased.shape.edges).toHaveLength(3);
    expect(anchorPoints(teeErased.shape).map(pointKey).sort()).toEqual(keys([[300, 150], [400, 150], [400, 250], [300, 250]]));
  });
});

describe('penJoinTarget', () => {
  const corner = (p: Point) => ({ point: p, in: p, out: p });
  const path = (extra: Partial<PenPath> = {}): PenPath => ({ id: 1, anchors: [corner([100, 100]), corner([250, 100])], press: null, closed: false, origin: 2, ...extra });
  const two = () => mergeShapes(lineShape([100, 100], [250, 100], BLACK), lineShape([100, 250], [250, 250], BLACK));

  it('penJoinTarget: ponta de outro caminho aberto (reta, Pencil, Pen com alça livre) → o ponto; null no primeiro e no último ponto do caminho, na ponta encostada (junção), em canto ou curva, no vazio, no caminho comum (sem origin), fechado, com aperto, e quando fecharia ou seria o clique de novo', () => {
    const shape = two();
    expect(penJoinTarget(shape, path(), [251, 249], 1)).toEqual([250, 250]);
    expect(penJoinTarget(shape, path(), [100, 250], 1)).toEqual([100, 250]);
    // O último ponto do caminho (clique de novo) e o primeiro (fechar) nunca são alvo; vazio também não.
    expect(penJoinTarget(shape, path(), [250, 100], 1)).toBeNull();
    expect(penJoinTarget(shape, path(), [100, 100], 1)).toBeNull();
    expect(penJoinTarget(shape, path(), [400, 400], 1)).toBeNull();
    // aberto e sem aperto.
    expect(penJoinTarget(shape, path({ origin: undefined }), [250, 250], 1)).toBeNull();
    expect(penJoinTarget(shape, path({ closed: true }), [250, 250], 1)).toBeNull();
    expect(penJoinTarget(shape, path({ press: { kind: 'ignored' } }), [250, 250], 1)).toBeNull();
    expect(penJoinTarget(shape, null, [250, 250], 1)).toBeNull();
    // Ponta encostada noutra forma é junção, não ponta.
    const touching = mergeShapes(shape, rectangleShape({ left: 250, top: 250, right: 350, bottom: 330 }, null, BLACK));
    expect(penJoinTarget(touching, path(), [250, 250], 1)).toBeNull();
    // Meio de uma reta (ponto de aresta, não de ponta) não é alvo.
    expect(penJoinTarget(shape, path(), [175, 250], 1)).toBeNull();
    // Pura: não muda o que recebe.
    deepFreeze(shape);
    expect(penJoinTarget(shape, deepFreeze(path()), [250, 250], 1)).toEqual([250, 250]);
  });

  it('penJoinTarget com um ponto de curva no meio do outro caminho: só as pontas valem', () => {
    const shape = mergeShapes(lineShape([100, 100], [250, 100], BLACK), penCurve());
    expect(penJoinTarget(shape, path(), [200, 100], 1)).toBeNull();
    expect(penJoinTarget(shape, path(), [300, 200], 1)).toEqual([300, 200]);
  });
});

describe('reaproveitar handlesAt e samePoint', () => {
  it('anchorTools.ts e pen.ts reaproveitam handlesAt e samePoint (o fonte não define chainEndsAt nem apart)', () => {
    for (const file of ['anchorTools.ts', 'pen.ts']) {
      const source = readFileSync(join(import.meta.dirname, file), 'utf8');
      expect(source, file).not.toMatch(/function chainEndsAt|const chainEndsAt|(function|const) apart\b/);
    }
    expect(readFileSync(join(import.meta.dirname, 'anchorTools.ts'), 'utf8')).toMatch(/handlesAt\(/);
    expect(readFileSync(join(import.meta.dirname, 'pen.ts'), 'utf8')).toMatch(/samePoint\(/);
  });
});

describe('junção onde um caminho termina', () => {
  const tee = () => mergeShapes(rectangleShape({ left: 300, top: 150, right: 400, bottom: 250 }, null, BLACK), lineShape([100, 200], [300, 200], BLACK));
  const corner = () => mergeShapes(rectangleShape({ left: 300, top: 150, right: 400, bottom: 250 }, null, BLACK), lineShape([100, 150], [300, 150], BLACK));
  const cross = () => mergeShapes(lineShape([100, 100], [200, 200], BLACK), lineShape([100, 200], [200, 100], BLACK));

  it('penTarget e penOrigin na junção onde um caminho termina (T e canto): sem mostrar \'end\' pelo braço que acaba em ponta; mostrada \'delete\'; cruzamento de duas retas \'show\'', () => {
    for (const [shape, at, far] of [
      [tee(), [300, 200], [100, 200]],
      [corner(), [300, 150], [100, 150]],
    ] as const) {
      expect(anchorKind(shape, at)).toBe('junction');
      expect(penTarget(deepFreeze(shape), EMPTY_SUBSELECTION, at, 1)).toEqual({ kind: 'end', point: at });
      // O caminho é o braço da reta: o outro extremo é o primeiro ponto e a junção o último (sem alça livre: de canto).
      const origin = penOrigin(deepFreeze(shape), at)!;
      expect(origin).toHaveLength(2);
      expect(origin[0]!.point).toEqual(far);
      expect(origin[1]).toEqual({ point: at, in: at, out: at });
      // Com o caminho mostrado a junção continua sendo a que tira os braços (anc-j-pen-tee).
      expect(penTarget(shape, sub([far]), at, 1)).toEqual({ kind: 'delete', point: at });
    }
    // Cruzamento: os quatro braços acabam em ponta, então nenhum é o caminho: só mostra (anc-j-pen-cross-noshow).
    expect(anchorKind(cross(), [150, 150])).toBe('junction');
    expect(penOrigin(cross(), [150, 150])).toBeNull();
    expect(penTarget(cross(), EMPTY_SUBSELECTION, [150, 150], 1).kind).toBe('show');
  });
});

describe('penLayerTarget', () => {
  const stroke = { color: '#000000', thickness: 1 };
  const line = () => mergeShapes({ edges: [] }, lineShape([100, 200], [250, 200], stroke));
  /** Layer 2 (índice 0, vazia, a atual) em cima da Layer 1 (índice 1, com a reta). */
  const scene = (shape: Shape = line()): Doc => {
    const doc = createDocument();
    return setLayerShape({ ...doc, timelines: [{ ...doc.timelines[0]!, layers: [createLayer(2), createLayer(1)] }] }, 1, 0, shape);
  };
  const at = (doc: Doc, layer: number, p: Point = [250, 200], frame = 0) => penLayerTarget(deepFreeze(doc), layer, frame, EMPTY_SUBSELECTION, p, 1);
  const patchLayer1 = (doc: Doc, patch: { locked?: boolean; visible?: boolean }): Doc => ({
    ...doc,
    timelines: [{ ...doc.timelines[0]!, layers: doc.timelines[0]!.layers.map((l, i) => (i === 1 ? { ...l, ...patch } : l)) }],
  });

  it('penLayerTarget: só a camada atual pegável conta (outra camada, travada, escondida, sem quadro ou com grupo sob o ponto: null)', () => {
    const shape = line();
    const doc = scene(shape);
    expect(at(doc, 1)).toMatchObject({ target: { kind: 'end', point: [250, 200] } });
    expect(at(doc, 1)!.shape).toBe(shape);
    expect(at(doc, 1, [175, 200])?.target.kind).toBe('show');
    // A outra camada (vazia, a atual) não vê a reta da de baixo; fora do desenho, nada.
    expect(at(doc, 0)).toBeNull();
    expect(at(doc, 1, [400, 400])).toBeNull();
    // Travada ou escondida: não é pegável.
    expect(at(patchLayer1(doc, { locked: true }), 1)).toBeNull();
    expect(at(patchLayer1(doc, { visible: false }), 1)).toBeNull();
    // Sem keyframe no quadro (além do fim da camada) e camada que não existe.
    expect(at(doc, 1, [250, 200], 5)).toBeNull();
    expect(at(doc, 7)).toBeNull();
    // Um grupo ou Drawing Object da camada sob o ponto fica em cima do desenho solto: o aperto não chega nele.
    const group: GroupElement = { kind: 'group', drawingObject: true, shape: rectangleShape({ left: 240, top: 190, right: 260, bottom: 210 }, RED, stroke), elements: [] };
    const grouped = setFrameContent(doc, 1, 0, { shape, elements: [group] });
    expect(at(grouped, 1)).toBeNull();
    expect(at(grouped, 1, [150, 200])?.target.kind).toBe('show');
    // Os caminhos mostrados da camada contam: com a reta mostrada o meio é 'add'.
    expect(penLayerTarget(doc, 1, 0, sub([[250, 200]]), [175, 200], 1)?.target.kind).toBe('add');
  });
});
