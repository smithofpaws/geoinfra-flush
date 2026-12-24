import { bottomLooseLayer, stageCommandCenter } from './group';
import { selectAllOnLayers } from './multiLayer';
import { describe, expect, it } from 'vitest';
import { compose, rotateAbout, scaleAbout, translation, type Matrix } from './affine';
import { blankKeyframe, createDocument, createLayer, frameContentAt, setFrameContent, type FrameContent, type GroupElement, type Layer, type SymbolItem } from './document';
import { libraryInstanceElement } from './symbolEdit';
import { bitmapBreakShape, bitmapElement } from './bitmap';
import { videoAt, videoItem } from './embeddedVideoScenario';
import { applyColorEffects } from './colorEffect';
import { defaultFilter } from './filters';
import { gridApply } from './fixedMatrix';
import { emptyHistory, record, undo } from './history';
import {
  bakeElement,
  contentBounds,
  breakApartSelection,
  ungroupFrameSelection,
  deleteFrameSelection,
  formatPropertyValue,
  frameSelectionOf,
  groupAt,
  groupBounds,
  groupSelection,
  groupsOnly,
  groupTouchesRect,
  groupsTouchedBy,
  hasShapeParts,
  hitsGroup,
  isLocked,
  isMatrixOnly,
  isSymbolLike,
  ungroupEnabled,
  localBounds,
  moveFrameSelection,
  moveGroups,
  moveSelectionTo,
  parsePropertyValue,
  pickableGroupAt,
  placedElement,
  placedLevels,
  placeFrameSelection,
  propertyEditText,
  selectAllContent,
  selectionBox,
  selectionHit,
  strokePad,
  toggleGroup,
  transformElement,
  translateGroup,
  type FrameSelection,
} from './group';
import { lift, marqueeRect, marqueeSelect, moveSelection } from './selection';
import type { Box, Point } from './geometry';
import { emptyShape, fillAt, mergeShapes, ovalShape, rectangleShape, shapeBounds, transformShape, type Rect, type Shape } from './shape';

const RED = { color: '#ff0000' };
const BLUE = { color: '#0000ff' };
const BLACK = { color: '#000000', thickness: 1 };
const IDENTITY_M: Matrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };

const rect = (left: number, top: number, right: number, bottom: number, fill = RED, stroke: typeof BLACK | null = BLACK): Shape => rectangleShape({ left, top, right, bottom }, fill, stroke);
const group = (shape: Shape, elements: GroupElement[] = []): GroupElement => ({ kind: 'group', shape, elements });
const content = (shape: Shape, elements: GroupElement[] = []): FrameContent => ({ shape, elements });
const marquee = (shape: Shape, r: Rect): FrameSelection => ({ lifted: marqueeSelect(shape, r), groups: [] });

describe('groupSelection', () => {
  const shape = rect(100, 100, 300, 200);

  it('groupSelection: a parte levantada vira grupo em cima, o resto fica com a aresta do corte sem traço', () => {
    const sel = marquee(shape, { left: 80, top: 80, right: 200, bottom: 220 });
    const edit = groupSelection(content(shape), sel)!;
    expect(edit.content.elements).toHaveLength(1);
    const inside = edit.content.elements[0]!;
    expect(shapeBounds(inside.shape)).toMatchObject({ minX: 100, maxX: 200.05 });
    expect(shapeBounds(edit.content.shape)).toMatchObject({ minX: 200.05, maxX: 300 });
    // As duas metades têm a aresta do corte (x = 200,05) sem traço.
    for (const s of [inside.shape, edit.content.shape]) {
      const cut = s.edges.filter((e) => e.seg.a[0] === 200.05 && e.seg.b[0] === 200.05);
      expect(cut).toHaveLength(1);
      expect(cut[0]!.stroke).toBeNull();
    }
    expect(edit.content.shape).toBe(sel.lifted.rest);
  });

  it('grupo novo vai para o fim de elements e fica selecionado sozinho', () => {
    const old = group(rect(10, 10, 20, 20));
    const sel = marquee(shape, { left: 80, top: 80, right: 200, bottom: 220 });
    const edit = groupSelection(content(shape, [old]), sel)!;
    expect(edit.content.elements[0]).toBe(old);
    expect(edit.content.elements).toHaveLength(2);
    expect(edit.selection!.groups).toEqual([1]);
    expect(hasShapeParts(edit.selection!)).toBe(false);
  });

  it('seleção já movida: o grupo fica no lugar novo', () => {
    const lifted = moveSelection(marqueeSelect(shape, { left: 80, top: 80, right: 200, bottom: 220 }), 0, 50);
    const edit = groupSelection(content(shape), { lifted, groups: [] })!;
    expect(shapeBounds(edit.content.elements[0]!.shape)).toMatchObject({ minY: 150, maxY: 250 });
    expect(shapeBounds(edit.content.shape)).toMatchObject({ minY: 100, maxY: 200 });
  });

  it('sem seleção: null (nada, nenhum passo)', () => {
    expect(groupSelection(content(shape), null)).toBeNull();
    expect(groupSelection(content(shape), groupsOnly(shape, []))).toBeNull();
  });
});

describe('groupSelection com grupos', () => {
  it('grupos selecionados entram aninhados, intactos e na ordem, acima da forma do grupo novo', () => {
    const a = group(rect(0, 0, 10, 10));
    const b = group(rect(20, 0, 30, 10, BLUE));
    const c = group(rect(40, 0, 50, 10));
    const loose = rect(100, 100, 200, 200);
    const sel = { ...marquee(loose, { left: 90, top: 90, right: 210, bottom: 210 }), groups: [0, 2] };
    const edit = groupSelection(content(loose, [a, b, c]), sel)!;
    expect(edit.content.elements).toHaveLength(2);
    expect(edit.content.elements[0]).toBe(b);
    const nested = edit.content.elements[1]!;
    expect(nested.elements).toEqual([a, c]);
    expect(nested.elements[0]).toBe(a);
    expect(nested.shape.edges.length).toBe(4);
    expect(edit.content.shape.edges).toHaveLength(0);
    expect(edit.selection!.groups).toEqual([1]);
  });

  it('grupo selecionado sozinho vira grupo dentro de grupo', () => {
    const g = group(rect(0, 0, 10, 10));
    const edit = groupSelection(content(emptyShape(), [g]), groupsOnly(emptyShape(), [0]))!;
    expect(edit.content.elements).toHaveLength(1);
    expect(edit.content.elements[0]!.elements).toEqual([g]);
    expect(edit.content.elements[0]!.shape.edges).toHaveLength(0);
    expect(groupBounds(edit.content.elements[0]!)).toEqual(groupBounds(g));
  });
});

describe('geometria e seleção de grupos', () => {
  const g = group(rect(100, 100, 300, 200));
  const ring = group(mergeShapes(ovalShape({ left: 100, top: 100, right: 300, bottom: 250 }, null, BLACK), emptyShape()));

  it('groupBounds sem a espessura do traço, recursivo, cache pelo objeto', () => {
    expect(groupBounds(g)).toEqual({ minX: 100, minY: 100, maxX: 300, maxY: 200 });
    const outer = group(emptyShape(), [g, group(rect(400, 50, 410, 60))]);
    expect(groupBounds(outer)).toEqual({ minX: 100, minY: 50, maxX: 410, maxY: 200 });
    expect(groupBounds(group(emptyShape()))).toBeNull();
    expect(groupBounds(g)).toBe(groupBounds(g));
  });

  it('hitsGroup: preenchimento, traço dentro da tolerância (zoom 100% e 200%), vazio dentro da caixa não', () => {
    expect(hitsGroup(g, [200, 150], 3)).toBe(true);
    // Traço: a 3 px da borda com tolerância de 3 px (+ meia espessura) pega; a 4 não.
    expect(hitsGroup(g, [100 - 3, 150], 3)).toBe(true);
    expect(hitsGroup(g, [100 - 4, 150], 3)).toBe(false);
    // Zoom 200%: o pixel de tela vale 0,5, a tolerância 1,5.
    expect(hitsGroup(g, [100 - 1.5, 150], 1.5)).toBe(true);
    expect(hitsGroup(g, [100 - 2.5, 150], 1.5)).toBe(false);
    // Oval só com traço: o centro está na caixa e não é pintado.
    expect(hitsGroup(ring, [200, 175], 3)).toBe(false);
    expect(hitsGroup(ring, [100, 175], 3)).toBe(true);
  });

  it('groupAt: o de cima ganha; grupo aninhado conta', () => {
    const top = group(rect(150, 120, 250, 180, BLUE));
    expect(groupAt([g, top], [200, 150], 3)).toBe(1);
    expect(groupAt([top, g], [200, 150], 3)).toBe(1);
    expect(groupAt([g, top], [110, 110], 3)).toBe(0);
    expect(groupAt([g, top], [500, 500], 3)).toBeNull();
    const nested = group(emptyShape(), [g]);
    expect(groupAt([nested], [200, 150], 3)).toBe(0);
  });

  it('groupTouchesRect: aresta cruza, ponta dentro, retângulo dentro do preenchimento, só a caixa não', () => {
    const r = (l: number, t: number, rr: number, b: number) => marqueeRect({ left: l, top: t, right: rr, bottom: b });
    expect(groupTouchesRect(g, r(280, 150, 320, 160))).toBe(true); // cruza a borda direita
    expect(groupTouchesRect(g, r(95, 95, 105, 105))).toBe(true); // contém o canto
    expect(groupTouchesRect(g, r(150, 130, 160, 140))).toBe(true); // dentro do preenchimento
    expect(groupTouchesRect(g, r(0, 0, 50, 50))).toBe(false);
    // Oval só com traço: o canto da caixa não toca o desenho.
    expect(groupTouchesRect(ring, r(100, 100, 110, 110))).toBe(false);
    expect(groupTouchesRect(ring, r(95, 160, 105, 190))).toBe(true);
    expect(groupsTouchedBy([g, ring], r(95, 160, 105, 190))).toEqual([0, 1]);
  });

  it('toggleGroup: soma, tira, null quando não sobra nada', () => {
    const shape = emptyShape();
    const one = groupsOnly(shape, [1]);
    const two = toggleGroup(one, 0)!;
    expect(two.groups).toEqual([0, 1]);
    expect(toggleGroup(two, 1)!.groups).toEqual([0]);
    expect(toggleGroup(one, 1)).toBeNull();
    // Com parte solta selecionada, tirar o último grupo mantém a seleção.
    const loose = rect(0, 0, 10, 10);
    const withParts = { ...marquee(loose, { left: -5, top: -5, right: 15, bottom: 15 }), groups: [0] };
    expect(toggleGroup(withParts, 0)!.groups).toEqual([]);
  });

  it('selectionHit: parte levantada ou grupo selecionado', () => {
    const loose = rect(10, 10, 60, 60);
    const c = content(loose, [g]);
    const sel = { ...marquee(loose, { left: 0, top: 0, right: 70, bottom: 70 }), groups: [0] };
    expect(selectionHit(c, sel, [30, 30], 3)).toBe(true);
    expect(selectionHit(c, sel, [200, 150], 3)).toBe(true);
    expect(selectionHit(c, sel, [400, 400], 3)).toBe(false);
    expect(selectionHit(c, groupsOnly(loose, []), [30, 30], 3)).toBe(false);
    expect(selectionHit(c, groupsOnly(loose, [0]), [30, 30], 3)).toBe(false);
  });

  it('selectAllContent: o desenho solto e todos os grupos; null com o quadro vazio', () => {
    expect(selectAllContent(content(emptyShape()))).toBeNull();
    const all = selectAllContent(content(rect(0, 0, 10, 10), [g, ring]))!;
    expect(all.groups).toEqual([0, 1]);
    expect(hasShapeParts(all)).toBe(true);
    const onlyGroups = selectAllContent(content(emptyShape(), [g]))!;
    expect(onlyGroups.groups).toEqual([0]);
    expect(hasShapeParts(onlyGroups)).toBe(false);
  });
});

describe('mover', () => {
  const a = group(rect(0, 0, 10, 10));
  const b = group(rect(20, 0, 30, 10, BLUE));
  const c = group(rect(40, 0, 50, 10));

  it('moveGroups: só os selecionados andam, mesmos objetos nos outros, ordem igual', () => {
    const moved = moveGroups([a, b, c], [1], 5, 7);
    expect(moved[0]).toBe(a);
    expect(moved[2]).toBe(c);
    expect(groupBounds(moved[1]!)).toEqual({ minX: 25, minY: 7, maxX: 35, maxY: 17 });
    expect(groupBounds(b)!.minX).toBe(20);
  });

  it('moveFrameSelection: grupo e parte solta andam juntos; só grupos não mexe em lifted', () => {
    const loose = rect(100, 100, 150, 150);
    const sel = { ...marquee(loose, { left: 90, top: 90, right: 160, bottom: 160 }), groups: [0] };
    const edit = moveFrameSelection(content(loose, [a]), sel, 10, 20);
    expect(groupBounds(edit.content.elements[0]!)).toMatchObject({ minX: 10, minY: 20 });
    expect([edit.selection!.lifted.dx, edit.selection!.lifted.dy]).toEqual([10, 20]);
    expect(edit.content.shape).toBe(loose);
    const only = moveFrameSelection(content(loose, [a]), groupsOnly(loose, [0]), 10, 20);
    expect([only.selection!.lifted.dx, only.selection!.lifted.dy]).toEqual([0, 0]);
    expect(only.selection!.groups).toEqual([0]);
  });

  it('translateGroup mantém a marca drawingObject (em todos os níveis); grupo comum continua sem a chave', () => {
    const object: GroupElement = { ...group(rect(0, 0, 10, 10)), drawingObject: true };
    const nested: GroupElement = { ...group(rect(0, 0, 20, 20), [object]) };
    const moved = translateGroup(object, 5, 0);
    expect(moved.drawingObject).toBe(true);
    expect(translateGroup(nested, 5, 0).elements[0]!.drawingObject).toBe(true);
    expect('drawingObject' in translateGroup(nested, 5, 0)).toBe(false);
    expect(moveGroups([object], [0], 5, 0)[0]!.drawingObject).toBe(true);
  });

  it('arraste a partir da base: deslocamento total no twip', () => {
    const base = content(emptyShape(), [a]);
    const sel = groupsOnly(emptyShape(), [0]);
    // Dois movimentos do mesmo arraste partem da base, não do anterior.
    const first = moveFrameSelection(base, sel, 1.012, 2.5);
    const second = moveFrameSelection(base, sel, 3.337, 2.5);
    expect(groupBounds(first.content.elements[0]!)!.minX).toBe(1);
    expect(groupBounds(second.content.elements[0]!)!.minX).toBe(3.35);
    expect(groupBounds(base.elements[0]!)!.minX).toBe(0);
  });
});

describe('breakApartSelection', () => {
  it('breakApartSelection: grupo de forma funde com mergeShapes e fica selecionado inteiro (com traços)', () => {
    const oval = ovalShape({ left: 250, top: 120, right: 400, bottom: 180 }, BLUE, BLACK);
    const red = rect(150, 100, 350, 200);
    const edit = breakApartSelection(content(oval, [group(red)]), groupsOnly(oval, [0]))!;
    expect(edit.content.shape).toEqual(mergeShapes(oval, red));
    expect(edit.content.elements).toHaveLength(0);
    expect(edit.selection!.groups).toEqual([]);
    expect(hasShapeParts(edit.selection!)).toBe(true);
    const box = shapeBounds(edit.selection!.lifted.floating)!;
    expect(box).toMatchObject({ minX: 150, minY: 100, maxX: 350, maxY: 200 });
    expect(edit.selection!.lifted.floating.edges.some((e) => e.stroke)).toBe(true);
  });

  it('um nível: os de dentro vão para o lugar do grupo, na ordem, selecionados', () => {
    const before = group(rect(0, 0, 10, 10));
    const inner1 = group(rect(100, 100, 110, 110));
    const inner2 = group(rect(200, 100, 210, 110));
    const outer = group(rect(50, 50, 60, 60), [inner1, inner2]);
    const after = group(rect(300, 0, 310, 10));
    const edit = breakApartSelection(content(emptyShape(), [before, outer, after]), groupsOnly(emptyShape(), [1]))!;
    expect(edit.content.elements).toEqual([before, inner1, inner2, after]);
    expect(edit.content.elements[1]).toBe(inner1);
    expect(edit.selection!.groups).toEqual([1, 2]);
    expect(edit.content.shape.edges).toHaveLength(4);
  });

  it('vários grupos: o de baixo funde primeiro', () => {
    const bottom = rect(100, 100, 200, 200, RED);
    const top = rect(150, 150, 250, 250, BLUE);
    const edit = breakApartSelection(content(emptyShape(), [group(bottom), group(top)]), groupsOnly(emptyShape(), [0, 1]))!;
    expect(edit.content.shape).toEqual(mergeShapes(mergeShapes(emptyShape(), bottom), top));
    // O azul (de cima) cobre o canto do vermelho.
    const reverse = mergeShapes(mergeShapes(emptyShape(), top), bottom);
    expect(edit.content.shape).not.toEqual(reverse);
  });

  it('com parte solta selecionada junto: nada selecionado', () => {
    const loose = rect(300, 100, 400, 200);
    const sel = { ...marquee(loose, { left: 290, top: 90, right: 410, bottom: 210 }), groups: [0] };
    const edit = breakApartSelection(content(loose, [group(rect(0, 0, 10, 10))]), sel)!;
    expect(edit.selection).toBeNull();
    expect(edit.content.elements).toHaveLength(0);
    expect(edit.content.shape.edges.length).toBeGreaterThan(4);
  });

  it('sem grupo selecionado: null', () => {
    const loose = rect(0, 0, 10, 10);
    expect(breakApartSelection(content(loose), null)).toBeNull();
    expect(breakApartSelection(content(loose, [group(loose)]), marquee(loose, { left: -1, top: -1, right: 11, bottom: 11 }))).toBeNull();
  });

  it('grupo aninhado com oval: a forma que volta fica selecionada com o oval inteiro preenchido', () => {
    // Roteiro e2e groups (ac6-break-aninhado): Ctrl+A e Ctrl+G com um oval solto e um grupo; Ctrl+B devolve o oval.
    // O corte da seleção pelo contorno do próprio oval tem de reconhecer as curvas como "sobre o contorno".
    const GRAY = { color: '#7b7b7b' };
    const oval = ovalShape({ left: 120, top: 120, right: 330, bottom: 180 }, GRAY, BLACK);
    const inner = group(rect(170, 100, 300, 200, GRAY));
    const grouped = groupSelection(content(oval, [inner]), selectAllContent(content(oval, [inner])))!;
    const edit = breakApartSelection(grouped.content, groupsOnly(grouped.content.shape, [0]))!;
    const lifted = edit.selection!.lifted;
    expect(edit.selection!.groups).toEqual([0]);
    expect(lifted.rest.edges).toHaveLength(0);
    expect(lifted.floating.edges).toHaveLength(oval.edges.length);
    for (const p of [[140, 150], [225, 125], [225, 175], [310, 150]] as Point[]) expect(fillAt(lifted.floating, p)).toEqual(GRAY);
  });

  it('conteúdo só de traços: seleciona os traços', () => {
    const line = rectangleShape({ left: 10, top: 10, right: 60, bottom: 60 }, null, BLACK);
    const edit = breakApartSelection(content(emptyShape(), [group(line)]), groupsOnly(emptyShape(), [0]))!;
    expect(edit.content.shape.edges).toHaveLength(4);
    expect(edit.selection!.lifted.floating.edges).toHaveLength(4);
    expect(edit.selection!.lifted.floating.edges.every((e) => e.stroke && !e.left && !e.right)).toBe(true);
  });
});

describe('breakApartSelection de bitmap', () => {
  const photo = (id: string, width = 40, height = 30) => ({ kind: 'bitmap', id, name: id, width, height, compression: 'lossless' }) as unknown as Parameters<typeof bitmapElement>[0];
  const GRAY = { color: '#7b7b7b' };
  const bitmapAt = (id: string, x: number, y: number, w = 40, h = 30) => bitmapElement(photo(id, w, h), translation(x, y));
  const fillOf = (shape: Shape, p: Point) => fillAt(shape, p);

  it('a forma funde por cima do desenho solto e só a região do bitmap fica selecionada', () => {
    // O retângulo cinza com traço fica sob o bitmap: o bitmap corta o preenchimento e o traço; o que sobra do cinza fica solto e não selecionado.
    const loose = rect(30, 20, 120, 80, GRAY);
    const bmp = bitmapAt('media-1', 10, 10);
    const edit = breakApartSelection(content(loose, [bmp]), groupsOnly(loose, [0]))!;
    expect(edit.content.elements).toHaveLength(0);
    const piece = bitmapBreakShape(bmp)!;
    expect(edit.content.shape).toEqual(mergeShapes(loose, piece));
    expect(fillOf(edit.content.shape, [30, 25])!.bitmap!.mediaId).toBe('media-1');
    expect(fillOf(edit.content.shape, [100, 50])).toEqual(GRAY);
    // O traço do retângulo sob o bitmap sumiu; o de fora ficou (o lado direito do retângulo).
    const middle = (e: { seg: { a: Point; b: Point } }): Point => [(e.seg.a[0] + e.seg.b[0]) / 2, (e.seg.a[1] + e.seg.b[1]) / 2];
    expect(edit.content.shape.edges.some((e) => e.stroke && e.seg.a[0] === 120 && e.seg.b[0] === 120)).toBe(true);
    expect(edit.content.shape.edges.some((e) => e.stroke && middle(e)[0] > 10 && middle(e)[0] < 50 && middle(e)[1] > 10 && middle(e)[1] < 40)).toBe(false);
    expect(edit.content.shape.edges.filter((e) => e.stroke && e.seg.a[0] === 30 && e.seg.b[0] === 30)).toHaveLength(1);
    const sel = edit.selection!;
    expect(sel.groups).toEqual([]);
    expect(shapeBounds(sel.lifted.floating)).toEqual({ minX: 10, minY: 10, maxX: 50, maxY: 40 });
    expect(sel.lifted.floating.edges.some((e) => e.stroke)).toBe(false);
    expect(fillOf(sel.lifted.floating, [20, 20])!.bitmap!.mediaId).toBe('media-1');
    expect(fillOf(sel.lifted.floating, [100, 50])).toBeNull();
  });

  it('o bitmap sozinho vira uma forma só de preenchimento de bitmap, selecionada inteira', () => {
    const edit = breakApartSelection(content(emptyShape(), [bitmapAt('media-1', 100, 80, 120, 80)]), groupsOnly(emptyShape(), [0]))!;
    expect(edit.content.elements).toEqual([]);
    expect(edit.content.shape.edges).toHaveLength(4);
    expect(edit.selection!.lifted.floating.edges).toHaveLength(4);
    expect(edit.selection!.lifted.rest.edges).toHaveLength(0);
    expect(edit.content.shape.edges.every((e) => e.stroke === null && e.left === null && e.right!.bitmap!.mediaId === 'media-1')).toBe(true);
  });

  it('com bitmap, grupo e preenchimento solto: o que estava selecionado continua selecionado e o traço solto não', () => {
    // Retângulo solto com traço, só o preenchimento selecionado; um grupo (oval com traço) e o bitmap. O traço solto e o oval não selecionado ficam de fora.
    const loose = rect(200, 20, 260, 80, GRAY);
    const oval = group(ovalShape({ left: 100, top: 100, right: 160, bottom: 140 }, BLUE, BLACK));
    const bmp = bitmapAt('media-1', 10, 10);
    const fillsOnly = { fills: new Set(loose.edges.map((_, i) => `${i}R`)), strokes: new Set<number>() };
    const sel: FrameSelection = { lifted: lift(loose, fillsOnly), groups: [0, 1] };
    const c = content(loose, [bmp, oval]);
    const edit = breakApartSelection(c, sel)!;
    expect(edit.content.elements).toHaveLength(0);
    const picked = edit.selection!;
    // A região do bitmap, o preenchimento solto e o conteúdo do grupo (preenchimento e traço) estão selecionados.
    expect(fillOf(picked.lifted.floating, [20, 20])!.bitmap).toBeDefined();
    expect(fillOf(picked.lifted.floating, [230, 50])).toEqual(GRAY);
    expect(fillOf(picked.lifted.floating, [130, 120])).toEqual(BLUE);
    expect(picked.lifted.floating.edges.some((e) => e.stroke && e.stroke.color === BLACK.color && e.seg.a[0] >= 100 && e.seg.a[0] <= 160 && e.seg.a[1] >= 100)).toBe(true);
    // O traço do retângulo solto não estava selecionado.
    expect(picked.lifted.floating.edges.some((e) => e.stroke && e.seg.a[0] >= 200 && e.seg.a[0] <= 260 && e.seg.a[1] <= 80)).toBe(false);
    expect(picked.lifted.rest.edges.some((e) => e.stroke && e.seg.a[0] >= 200 && e.seg.a[0] <= 260)).toBe(true);
  });

  it('dois bitmaps: o de cima na pilha corta o de baixo', () => {
    const bottom = bitmapAt('media-1', 10, 10, 100, 60);
    const top = bitmapAt('media-2', 60, 30, 100, 60);
    const edit = breakApartSelection(content(emptyShape(), [bottom, top]), groupsOnly(emptyShape(), [0, 1]))!;
    expect(edit.content.elements).toHaveLength(0);
    expect(fillOf(edit.content.shape, [30, 20])!.bitmap!.mediaId).toBe('media-1');
    expect(fillOf(edit.content.shape, [150, 80])!.bitmap!.mediaId).toBe('media-2');
    // A área comum é do de cima; trocar a ordem da pilha troca o dono dela.
    expect(fillOf(edit.content.shape, [70, 50])!.bitmap!.mediaId).toBe('media-2');
    const swapped = breakApartSelection(content(emptyShape(), [top, bottom]), groupsOnly(emptyShape(), [0, 1]))!;
    expect(fillOf(swapped.content.shape, [70, 50])!.bitmap!.mediaId).toBe('media-1');
    expect(edit.selection!.groups).toEqual([]);
    expect(fillOf(edit.selection!.lifted.floating, [70, 50])!.bitmap!.mediaId).toBe('media-2');
  });

  it('o bitmap por cima de um grupo: corta o grupo; o grupo por cima do bitmap: o grupo corta o bitmap', () => {
    const disc = group(ovalShape({ left: 20, top: 15, right: 80, bottom: 55 }, BLUE, null));
    const bmp = bitmapAt('media-1', 10, 10, 100, 60);
    const bitmapOnTop = breakApartSelection(content(emptyShape(), [disc, bmp]), groupsOnly(emptyShape(), [0, 1]))!;
    expect(fillOf(bitmapOnTop.content.shape, [50, 35])!.bitmap).toBeDefined();
    const groupOnTop = breakApartSelection(content(emptyShape(), [bmp, disc]), groupsOnly(emptyShape(), [0, 1]))!;
    expect(fillOf(groupOnTop.content.shape, [50, 35])).toEqual(BLUE);
    expect(fillOf(groupOnTop.content.shape, [100, 60])!.bitmap).toBeDefined();
  });

  it('o que não estava selecionado continua elemento, na ordem; o grupo não selecionado por cima fica por cima', () => {
    const before = bitmapAt('media-2', 200, 200);
    const bmp = bitmapAt('media-1', 10, 10);
    const after = group(rect(300, 0, 310, 10));
    const edit = breakApartSelection(content(emptyShape(), [before, bmp, after]), groupsOnly(emptyShape(), [1]))!;
    expect(edit.content.elements).toEqual([before, after]);
    expect(edit.content.elements[0]).toBe(before);
    expect(edit.content.elements[1]).toBe(after);
    expect(edit.selection!.groups).toEqual([]);
  });

  it('matriz que achata: o bitmap fica como está, sem forma e sem passo; com outro bitmap junto só o outro separa', () => {
    const flat = bitmapElement(photo('media-1'), { a: 1, b: 0, c: 0, d: 0, tx: 10, ty: 10 });
    expect(breakApartSelection(content(emptyShape(), [flat]), groupsOnly(emptyShape(), [0]))).toBeNull();
    const edit = breakApartSelection(content(emptyShape(), [flat, bitmapAt('media-2', 100, 100)]), groupsOnly(emptyShape(), [0, 1]))!;
    expect(edit.content.elements).toEqual([flat]);
    expect(edit.content.shape.edges).toHaveLength(4);
    expect(edit.selection!.groups).toEqual([]);
  });

  it('grupo com o bitmap dentro: o 1º Break Apart devolve o bitmap com a matriz composta, selecionado; o 2º o separa', () => {
    const inside = bitmapAt('media-1', 5, 5);
    const outer: GroupElement = { ...group(emptyShape(), [inside]), matrix: translation(100, 80) };
    const first = breakApartSelection(content(emptyShape(), [outer]), groupsOnly(emptyShape(), [0]))!;
    expect(first.content.elements).toHaveLength(1);
    expect(first.content.elements[0]!.bitmap).toBeDefined();
    expect(first.content.elements[0]!.matrix).toEqual(translation(105, 85));
    expect(first.selection!.groups).toEqual([0]);
    const second = breakApartSelection(first.content, first.selection)!;
    expect(second.content.elements).toHaveLength(0);
    expect(shapeBounds(second.content.shape)).toEqual({ minX: 105, minY: 85, maxX: 145, maxY: 115 });
    expect(fillOf(second.content.shape, [120, 100])!.bitmap!.matrix).toEqual(translation(105, 85));
  });

  it('não muda o conteúdo nem a seleção recebidos (o Desfazer guarda o estado de antes)', () => {
    const loose = rect(30, 20, 120, 80, GRAY);
    const c = content(loose, [bitmapAt('media-1', 10, 10), group(rect(200, 200, 210, 210))]);
    const sel: FrameSelection = { lifted: marqueeSelect(loose, { left: 0, top: 0, right: 130, bottom: 90 }), groups: [0] };
    const frozenContent = JSON.stringify(c);
    const frozenSel = JSON.stringify(sel);
    const keep = { shape: c.shape, elements: [...c.elements] };
    const edit = breakApartSelection(c, sel)!;
    expect(JSON.stringify(c)).toBe(frozenContent);
    expect(JSON.stringify(sel)).toBe(frozenSel);
    expect(c.shape).toBe(keep.shape);
    expect(c.elements).toEqual(keep.elements);
    expect(edit.content).not.toBe(c);
  });

  it('grupo e forma solta sem bitmap continuam sem seleção depois do Break Apart', () => {
    const loose = rect(300, 100, 400, 200);
    const sel = { ...marquee(loose, { left: 290, top: 90, right: 410, bottom: 210 }), groups: [0] };
    const edit = breakApartSelection(content(loose, [group(rect(0, 0, 10, 10))]), sel)!;
    expect(edit.selection).toBeNull();
  });
});

describe('Properties e Delete', () => {
  it('formatPropertyValue: duas casas', () => {
    expect([100, 99.95, 0, -0.001, 12.5, 1234.05].map(formatPropertyValue)).toEqual(['100.00', '99.95', '0.00', '0.00', '12.50', '1234.05']);
  });

  it("propertyEditText: sem zeros à direita ('100', '99.95')", () => {
    expect([100, 99.95, 12.5, 0, 50.05].map(propertyEditText)).toEqual(['100', '99.95', '12.5', '0', '50.05']);
  });

  it('parsePropertyValue: número, vírgula não, vazio null', () => {
    expect(parsePropertyValue('50')).toBe(50);
    expect(parsePropertyValue(' -12.5 ')).toBe(-12.5);
    expect(parsePropertyValue('.5')).toBe(0.5);
    expect(parsePropertyValue('12,5')).toBeNull();
    expect(parsePropertyValue('')).toBeNull();
    expect(parsePropertyValue('abc')).toBeNull();
    expect(parsePropertyValue('1e3')).toBeNull();
  });

  const g = group(rect(100, 100, 200, 200));
  const sel = groupsOnly(emptyShape(), [0]);

  it('moveSelectionTo: só X; só Y; no twip; já no lugar é null', () => {
    const c = content(emptyShape(), [g]);
    const x = moveSelectionTo(c, sel, 50, undefined)!;
    expect(groupBounds(x.content.elements[0]!)).toEqual({ minX: 50, minY: 100, maxX: 150, maxY: 200 });
    const y = moveSelectionTo(c, sel, undefined, 12.34)!;
    const yBox = groupBounds(y.content.elements[0]!)!;
    expect(yBox.minX).toBe(100);
    expect(yBox.minY).toBeCloseTo(12.35, 9);
    expect(moveSelectionTo(c, sel, 100, 100)).toBeNull();
    expect(moveSelectionTo(c, sel, undefined, undefined)).toBeNull();
    expect(moveSelectionTo(c, sel, 100.01, undefined)).toBeNull();
    expect(x.selection!.groups).toEqual([0]);
  });

  it('selectionBox: sem traço, parte solta no deslocamento', () => {
    const loose = rect(300, 300, 350, 350);
    const both = { ...marquee(loose, { left: 290, top: 290, right: 360, bottom: 360 }), groups: [0] };
    expect(selectionBox(content(loose, [g]), both)).toEqual({ minX: 100, minY: 100, maxX: 350, maxY: 350 });
    const moved = moveFrameSelection(content(loose, [g]), both, 10, 0);
    expect(selectionBox(moved.content, moved.selection!)).toEqual({ minX: 110, minY: 100, maxX: 360, maxY: 350 });
    expect(selectionBox(content(emptyShape()), groupsOnly(emptyShape(), []))).toBeNull();
  });

  it('deleteFrameSelection: apaga a parte solta e os grupos selecionados', () => {
    const loose = rect(300, 300, 350, 350);
    const other = group(rect(0, 0, 5, 5));
    const both = { ...marquee(loose, { left: 290, top: 290, right: 360, bottom: 360 }), groups: [0] };
    const out = deleteFrameSelection(content(loose, [g, other]), both);
    expect(out.shape.edges).toHaveLength(0);
    expect(out.elements).toEqual([other]);
    const groupsOnlyOut = deleteFrameSelection(content(loose, [g, other]), groupsOnly(loose, [1]));
    expect(groupsOnlyOut.shape).toBe(loose);
    expect(groupsOnlyOut.elements).toEqual([g]);
  });
});

describe('desfazer', () => {
  type Snap = { content: FrameContent; selection: FrameSelection | null };
  const shape = rect(100, 100, 300, 200);
  const sel0 = marquee(shape, { left: 80, top: 80, right: 200, bottom: 220 });

  it('Group é um passo: record + undo devolve o conteúdo e a seleção levantada de antes', () => {
    const before: Snap = { content: content(shape), selection: sel0 };
    let h = record(emptyHistory<Snap>(), before);
    const edit = groupSelection(before.content, before.selection)!;
    const back = undo(h, { content: edit.content, selection: edit.selection })!;
    h = back.history;
    expect(back.present).toBe(before);
    expect(back.present.selection!.lifted).toBe(sel0.lifted);
    expect(h.past).toHaveLength(0);
  });

  it('arraste de grupo não selecionado: o passo gravado no primeiro movimento tem o grupo selecionado; undo devolve o lugar com ele selecionado', () => {
    const g = group(rect(100, 100, 200, 200));
    const base = content(emptyShape(), [g]);
    const selected = groupsOnly(emptyShape(), [0]);
    const h = record(emptyHistory<Snap>(), { content: base, selection: selected });
    const moved = moveFrameSelection(base, selected, 0, 100);
    const back = undo(h, { content: moved.content, selection: moved.selection })!;
    expect(back.present.selection!.groups).toEqual([0]);
    expect(groupBounds(back.present.content.elements[0]!)!.minY).toBe(100);
  });

  it('Ungroup é um passo: undo devolve o grupo selecionado', () => {
    const g = group(rect(100, 100, 200, 200));
    const before: Snap = { content: content(emptyShape(), [g]), selection: groupsOnly(emptyShape(), [0]) };
    const h = record(emptyHistory<Snap>(), before);
    const edit = breakApartSelection(before.content, before.selection)!;
    const back = undo(h, { content: edit.content, selection: edit.selection })!;
    expect(back.present.content.elements).toEqual([g]);
    expect(back.present.selection!.groups).toEqual([0]);
  });

  it('X no Properties é um passo', () => {
    const g = group(rect(100, 100, 200, 200));
    const before: Snap = { content: content(emptyShape(), [g]), selection: groupsOnly(emptyShape(), [0]) };
    const h = record(emptyHistory<Snap>(), before);
    const edit = moveSelectionTo(before.content, before.selection!, 50, undefined)!;
    expect(h.past).toHaveLength(1);
    const back = undo(h, { content: edit.content, selection: edit.selection })!;
    expect(groupBounds(back.present.content.elements[0]!)!.minX).toBe(100);
    expect(back.history.past).toHaveLength(0);
  });

  it('setas: um passo por toque', () => {
    const g = group(rect(100, 100, 200, 200));
    let state: Snap = { content: content(emptyShape(), [g]), selection: groupsOnly(emptyShape(), [0]) };
    let h = emptyHistory<Snap>();
    for (let i = 0; i < 3; i++) {
      h = record(h, state);
      const edit = moveFrameSelection(state.content, state.selection!, 1, 0);
      state = { content: edit.content, selection: edit.selection };
    }
    expect(h.past).toHaveLength(3);
    expect(groupBounds(state.content.elements[0]!)!.minX).toBe(103);
    const back = undo(h, state)!;
    expect(groupBounds(back.present.content.elements[0]!)!.minX).toBe(102);
  });

  it('Ctrl+G sem seleção não grava passo', () => {
    // O App só grava o passo quando o comando devolve algo (checkpoint depois do null).
    let h = emptyHistory<Snap>();
    const edit = groupSelection(content(shape), null);
    if (edit) h = record(h, { content: content(shape), selection: null });
    expect(edit).toBeNull();
    expect(h.past).toHaveLength(0);
  });
});

describe('quadro com grupos no documento', () => {
  it('setFrameContent guarda o resultado de groupSelection e frameContentAt devolve o mesmo', () => {
    const shape = rect(100, 100, 300, 200);
    const doc = setFrameContent(createDocument(), 0, 0, content(shape));
    const edit = groupSelection(frameContentAt(doc, 0, 0)!, marquee(shape, { left: 80, top: 80, right: 200, bottom: 220 }))!;
    const next = setFrameContent(doc, 0, 0, edit.content);
    expect(frameContentAt(next, 0, 0)!.elements).toEqual(edit.content.elements);
  });
});

// ---- transformação guardada no elemento (matriz) ----

const around = (cx: number, cy: number) => (degrees: number) => rotateAbout([cx, cy], degrees);
const rot30 = around(200, 150)(30);
const boxClose = (box: Box | null, [l, t, r, b]: [number, number, number, number], digits = 1) => {
  expect(box).not.toBeNull();
  expect([box!.minX, box!.minY, box!.maxX, box!.maxY].map((v, i) => Math.abs(v - [l, t, r, b][i]!) < 0.5 * 10 ** -digits)).toEqual([true, true, true, true]);
};
/** Congela fundo o que é objeto (a prova de "não muta a entrada"). */
const deepFreeze = <T>(v: T): T => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
};
const withMatrix = (g: GroupElement, matrix: Matrix): GroupElement => ({ ...g, matrix });

describe('placedElement, bakeElement e transformElement', () => {
  const base = group(rect(100, 100, 300, 200));

  it('placedElement: sem matriz em lugar nenhum devolve o próprio objeto (grupos das versões anteriores não mudam)', () => {
    expect(placedElement(base)).toBe(base);
    const nested = group(emptyShape(), [base, group(rect(0, 0, 5, 5))]);
    expect(placedElement(nested)).toBe(nested);
  });

  it('placedElement: o conteúdo levado pela matriz em twips (transformShape), sem a chave matrix; a entrada não muda', () => {
    const g = deepFreeze(withMatrix(base, rot30));
    const placed = placedElement(g);
    expect(placed).not.toBe(g);
    expect('matrix' in placed).toBe(false);
    expect(placed.shape).toEqual(transformShape(base.shape, rot30));
    expect(g.matrix).toBe(rot30);
    // Cache: o mesmo objeto, o mesmo resultado.
    expect(placedElement(g)).toBe(placed);
  });

  it('placedElement: matriz composta nos aninhados com um arredondamento só (rotação 15° fora, 30° dentro: o de dentro sai a 45°)', () => {
    const inner = withMatrix(group(rect(150, 120, 250, 180)), around(200, 150)(30));
    const outer = withMatrix(group(emptyShape(), [inner]), around(200, 150)(15));
    const placed = placedElement(outer);
    expect(placed.elements).toHaveLength(1);
    expect('matrix' in placed.elements[0]!).toBe(false);
    // O elemento é posto pelos produtos arredondados à parte (grade 16.16), não pela soma: pode diferir 1 twip.
    expect(placed.elements[0]!.shape).toEqual(transformShape(inner.shape, compose(outer.matrix!, inner.matrix!), 'products'));
  });

  it('placedElement: grupo sem matriz com filho de matriz põe só o filho (o resto continua o mesmo objeto)', () => {
    const plainChild = group(rect(0, 0, 5, 5));
    const turned = withMatrix(group(rect(100, 100, 120, 120)), rot30);
    const outer = group(rect(50, 50, 60, 60), [plainChild, turned]);
    const placed = placedElement(outer);
    expect(placed.shape).toBe(outer.shape);
    expect(placed.elements[0]).toBe(plainChild);
    expect(placed.elements[1]!.shape).toEqual(transformShape(turned.shape, rot30, 'products'));
  });

  it('bakeElement incorpora um nível: a forma de cima transformada e cada filho com a matriz composta (a do filho depois da do pai); sem a chave matrix; sem matriz devolve o próprio objeto', () => {
    expect(bakeElement(base)).toBe(base);
    const childM = scaleAbout([0, 0], 2, 1);
    const child = withMatrix(group(rect(10, 10, 20, 20)), childM);
    const plain = group(rect(30, 30, 40, 40));
    const g = deepFreeze(withMatrix(group(rect(100, 100, 300, 200), [child, plain]), rot30));
    const baked = bakeElement(g);
    expect('matrix' in baked).toBe(false);
    expect(baked.shape).toEqual(transformShape(g.shape, rot30, 'products'));
    expect(baked.elements[0]!.matrix).toEqual(compose(rot30, childM));
    expect(baked.elements[0]!.shape).toBe(child.shape);
    expect(baked.elements[1]!.matrix).toEqual(rot30);
    expect(baked.elements[1]!.shape).toBe(plain.shape);
  });

  it('bakeElement e placedElement mantêm a marca drawingObject', () => {
    const object: GroupElement = { ...withMatrix(group(rect(0, 0, 10, 10)), rot30), drawingObject: true };
    expect(bakeElement(object).drawingObject).toBe(true);
    expect(placedElement(object).drawingObject).toBe(true);
  });

  it('transformElement compõe a nova à esquerda (no nível de fora), deixa o conteúdo intacto e não muta', () => {
    const first = scaleAbout([100, 100], 2, 1);
    const second = translation(10, 5);
    const g = deepFreeze(withMatrix(base, first));
    const out = transformElement(g, second);
    expect(out.matrix).toEqual(compose(second, first));
    expect(out.shape).toBe(g.shape);
    expect(out.elements).toBe(g.elements);
    expect(g.matrix).toBe(first);
    // Sem matriz: a nova é a matriz.
    expect(transformElement(base, second).matrix).toEqual(second);
  });

  it('transformElement que volta à identidade tira a matriz (grupo sem a chave, nunca identidade gravada)', () => {
    const moved = transformElement(base, translation(5, 0));
    const back = transformElement(moved, translation(-5, 0));
    expect('matrix' in back).toBe(false);
    expect(back).toEqual(base);
  });
});

describe('geometria de um grupo transformado', () => {
  const turned = withMatrix(group(rect(100, 100, 300, 200)), rot30);

  it('groupBounds de um grupo transformado é a caixa alinhada do conteúdo posto, sem traço: retângulo 100,100–300,200 girado 30° em volta do centro → 88.4, 56.7, 311.6, 243.3', () => {
    boxClose(groupBounds(turned), [88.4, 56.7, 311.6, 243.3]);
    // Cache pelo objeto.
    expect(groupBounds(turned)).toBe(groupBounds(turned));
  });

  it('groupBounds de um grupo dentro de grupo transformado usa a matriz composta', () => {
    const inner = group(rect(100, 100, 300, 200));
    const outer = withMatrix(group(emptyShape(), [inner]), rot30);
    boxClose(groupBounds(outer), [88.4, 56.7, 311.6, 243.3]);
  });

  it('localBounds é a caixa do conteúdo nas coordenadas do próprio elemento (sem a matriz dele; os filhos com as deles); strokePad é a maior meia espessura, que o traço não escala', () => {
    expect(localBounds(turned)).toEqual({ minX: 100, minY: 100, maxX: 300, maxY: 200 });
    const thick = withMatrix(group(rect(100, 100, 300, 200, RED, { color: '#000000', thickness: 4 })), scaleAbout([200, 150], 2, 2));
    expect(strokePad(thick)).toBe(2);
    expect(strokePad(turned)).toBe(0.5);
    const child = withMatrix(group(rect(0, 0, 10, 10)), translation(100, 0));
    expect(localBounds(withMatrix(group(emptyShape(), [child]), rot30))).toEqual({ minX: 100, minY: 0, maxX: 110, maxY: 10 });
    expect(localBounds(group(emptyShape()))).toBeNull();
  });

  it('hitsGroup e groupTouchesRect usam o desenho posto: o canto vazio da caixa alinhada de um retângulo girado não acerta, o preenchimento girado acerta', () => {
    // (92,60) está na caixa alinhada (88.4..311.6 × 56.7..243.3) e fora do retângulo girado.
    expect(hitsGroup(turned, [92, 60], 3)).toBe(false);
    expect(hitsGroup(turned, [100, 100], 3)).toBe(false);
    expect(hitsGroup(turned, [200, 150], 3)).toBe(true);
    // Logo abaixo do canto de cima do retângulo girado, dentro dele.
    expect(hitsGroup(turned, [138.4, 60], 3)).toBe(true);
    const r = (l: number, t: number, rr: number, b: number) => marqueeRect({ left: l, top: t, right: rr, bottom: b });
    expect(groupTouchesRect(turned, r(90, 58, 100, 68))).toBe(false);
    expect(groupTouchesRect(turned, r(190, 140, 210, 160))).toBe(true);
    expect(groupTouchesRect(turned, r(130, 50, 145, 65))).toBe(true);
    expect(groupAt([group(rect(0, 0, 10, 10)), turned], [200, 150], 3)).toBe(1);
  });

  it('translateGroup num grupo com matriz compõe só a translação (conteúdo intacto); sem matriz desloca o conteúdo como antes; filho com matriz compõe a translação', () => {
    const moved = translateGroup(turned, 30, 40);
    expect(moved.shape).toBe(turned.shape);
    expect(moved.matrix).toEqual({ ...rot30, tx: rot30.tx + 30, ty: rot30.ty + 40 });
    boxClose(groupBounds(moved), [118.4, 96.7, 341.6, 283.3]);
    const plain = translateGroup(group(rect(0, 0, 10, 10)), 5, 0);
    expect('matrix' in plain).toBe(false);
    expect(shapeBounds(plain.shape)).toMatchObject({ minX: 5, maxX: 15 });
    const outer = group(rect(0, 0, 10, 10), [turned]);
    const out = translateGroup(outer, 30, 40);
    expect('matrix' in out).toBe(false);
    expect(out.elements[0]!.matrix!.tx).toBe(rot30.tx + 30);
  });

  it('selectionBox e moveSelectionTo olham o desenho posto', () => {
    const c = content(emptyShape(), [turned]);
    const sel = groupsOnly(emptyShape(), [0]);
    boxClose(selectionBox(c, sel), [88.4, 56.7, 311.6, 243.3]);
    const moved = moveSelectionTo(c, sel, 50, undefined)!;
    expect(moved.content.elements[0]!.shape).toBe(turned.shape);
    boxClose(selectionBox(moved.content, moved.selection!), [50, 56.7, 273.2, 243.3]);
  });
});

describe('o traço não escala', () => {
  const thick = rect(100, 100, 300, 200, RED, { color: '#000000', thickness: 4 });

  it('placedElement e bakeElement não mudam a espessura do traço (traço 4 escalado 2× continua 4)', () => {
    const g = withMatrix(group(thick), scaleAbout([200, 150], 2, 2));
    for (const out of [placedElement(g), bakeElement(g)]) {
      expect(out.shape.edges.every((e) => e.stroke?.thickness === 4)).toBe(true);
      boxClose(shapeBounds(out.shape), [0, 50, 400, 250]);
    }
  });
});

describe('FrameSelection.pivot', () => {
  const g = group(rect(100, 100, 300, 200));
  const lifted = groupsOnly(emptyShape(), [0]).lifted;

  it('frameSelectionOf e placeFrameSelection levam o pivot quando existe e deixam a chave de fora senão', () => {
    const placed = { layer: 0, frame: 0, lifted, groups: [0], pivot: [150, 120] as Point };
    expect(frameSelectionOf(placed).pivot).toEqual([150, 120]);
    expect('pivot' in frameSelectionOf({ layer: 0, frame: 0, lifted, groups: [0] })).toBe(false);
    const back = placeFrameSelection({ layer: 0, frame: 0 }, { lifted, groups: [0], pivot: [150, 120] });
    expect(back.pivot).toEqual([150, 120]);
    expect('pivot' in placeFrameSelection({ layer: 0, frame: 0 }, { lifted, groups: [0] })).toBe(false);
  });

  it('moveFrameSelection leva o pivot junto (mesmo deslocamento no twip); toggleGroup o descarta (seleção nova nasce sem ele)', () => {
    const sel: FrameSelection = { lifted, groups: [0], pivot: [150, 120] };
    const out = moveFrameSelection(content(emptyShape(), [g, g]), sel, 10.012, 20);
    expect(out.selection!.pivot).toEqual([160, 140]);
    expect('pivot' in moveFrameSelection(content(emptyShape(), [g]), { lifted, groups: [0] }, 1, 1).selection!).toBe(false);
    expect('pivot' in toggleGroup(sel, 1)!).toBe(false);
  });
});

describe('breakApartSelection num grupo transformado', () => {
  it('o conteúdo sai com a matriz aplicada e funde como desenhado por último; a região que saiu fica selecionada', () => {
    const oval = ovalShape({ left: 200, top: 120, right: 400, bottom: 280 }, BLUE, BLACK);
    const g = withMatrix(group(rect(100, 100, 300, 200)), rot30);
    const edit = breakApartSelection(content(oval, [g]), groupsOnly(oval, [0]))!;
    expect(edit.content.elements).toHaveLength(0);
    expect(edit.content.shape).toEqual(mergeShapes(oval, transformShape(g.shape, rot30)));
    expect(hasShapeParts(edit.selection!)).toBe(true);
    boxClose(shapeBounds(edit.selection!.lifted.floating), [88.4, 56.7, 311.6, 243.3]);
  });

  it('o grupo de dentro sai com a matriz composta; sem forma solta embaixo a forma do de fora é só a dele', () => {
    const childM = scaleAbout([0, 0], 2, 1);
    const child = withMatrix(group(rect(10, 10, 20, 20)), childM);
    const plain = group(rect(30, 30, 40, 40));
    const g = withMatrix(group(rect(100, 100, 300, 200), [child, plain]), rot30);
    const edit = breakApartSelection(content(emptyShape(), [g]), groupsOnly(emptyShape(), [0]))!;
    expect(edit.content.elements).toHaveLength(2);
    expect(edit.content.elements[0]!.matrix).toEqual(compose(rot30, childM));
    expect(edit.content.elements[1]!.matrix).toEqual(rot30);
    expect(edit.selection!.groups).toEqual([0, 1]);
    expect(edit.content.shape).toEqual(mergeShapes(emptyShape(), transformShape(g.shape, rot30)));
  });

  it('espelho (determinante negativo) leva o preenchimento para o outro lado', () => {
    const flip = scaleAbout([200, 150], -1, 1);
    const g = withMatrix(group(rect(100, 100, 150, 120, BLUE)), flip);
    const edit = breakApartSelection(content(emptyShape(), [g]), groupsOnly(emptyShape(), [0]))!;
    expect(fillAt(edit.content.shape, [275, 110])).toEqual(BLUE);
    expect(fillAt(edit.content.shape, [125, 110])).toBeNull();
  });
});

describe('elemento travado', () => {
  const lock = (g: GroupElement): GroupElement => ({ ...g, locked: true });
  const low = group(rect(0, 0, 100, 100, RED));
  const top = lock(group(rect(20, 20, 80, 80, BLUE)));
  const loose = rect(300, 300, 340, 340);

  it('pickableGroupAt pula o travado (pega o grupo de baixo ou devolve null) e groupAt continua o vendo; groupsTouchedBy deixa o travado de fora; selectAllContent seleciona tudo menos o travado e devolve null quando só há travados e nenhuma aresta', () => {
    expect(isLocked(top)).toBe(true);
    expect(isLocked(low)).toBe(false);
    expect(groupAt([low, top], [50, 50], 3)).toBe(1);
    expect(pickableGroupAt([low, top], [50, 50], 3)).toBe(0);
    expect(pickableGroupAt([top], [50, 50], 3)).toBeNull();
    expect(pickableGroupAt([low, top], [500, 500], 3)).toBeNull();
    expect(groupsTouchedBy([low, top], { left: 10, top: 10, right: 90, bottom: 90 })).toEqual([0]);
    expect(groupsTouchedBy([top], { left: 10, top: 10, right: 90, bottom: 90 })).toEqual([]);
    expect(selectAllContent(content(loose, [low, top]))!.groups).toEqual([0]);
    expect(selectAllContent(content(emptyShape(), [top]))).toBeNull();
    const onlyLoose = selectAllContent(content(loose, [top]))!;
    expect(onlyLoose.groups).toEqual([]);
    expect(hasShapeParts(onlyLoose)).toBe(true);
  });

  it('breakApartSelection de um grupo com um travado dentro: o de dentro sai travado e fora da seleção, os outros selecionados', () => {
    const a = group(rect(100, 100, 110, 110));
    const b = lock(group(rect(200, 100, 210, 110)));
    const c = group(rect(300, 100, 310, 110));
    const outer = group(rect(50, 50, 60, 60), [a, b, c]);
    const edit = breakApartSelection(content(emptyShape(), [outer]), groupsOnly(emptyShape(), [0]))!;
    expect(edit.content.elements).toEqual([a, b, c]);
    expect(edit.content.elements[1]!.locked).toBe(true);
    expect(edit.selection!.groups).toEqual([0, 2]);
  });
});

describe('ponto de transformação do elemento', () => {
  it('translateGroup sem matriz desloca o pivot junto com o conteúdo (também nos filhos); com matriz o pivot do conteúdo fica', () => {
    const child = { ...group(rect(0, 0, 10, 10)), pivot: [5, 5] as Point };
    const plain = deepFreeze({ ...group(rect(100, 100, 200, 200), [child]), pivot: [150, 120] as Point });
    const moved = translateGroup(plain, 30, 40);
    expect(moved.pivot).toEqual([180, 160]);
    expect(moved.elements[0]!.pivot).toEqual([35, 45]);
    const turned = { ...plain, matrix: rotateAbout([150, 150], 30) };
    const movedTurned = translateGroup(turned, 30, 40);
    expect(movedTurned.pivot).toEqual([150, 120]);
    expect(movedTurned.matrix!.tx).toBeCloseTo(turned.matrix!.tx + 30, 9);
    expect('pivot' in translateGroup(group(rect(0, 0, 5, 5)), 1, 1)).toBe(false);
  });

  it('bakeElement leva o pivot às coordenadas de fora (gridApply) e tira a matriz; sem matriz devolve o próprio elemento', () => {
    const m = rotateAbout([200, 150], 90);
    const e = deepFreeze({ ...group(rect(100, 100, 300, 200)), matrix: m, pivot: [300, 200] as Point });
    const baked = bakeElement(e);
    expect('matrix' in baked).toBe(false);
    expect(baked.pivot).toEqual(gridApply(m, [300, 200]));
    expect(baked.pivot).toEqual([150, 250]);
    const plain = { ...group(rect(0, 0, 5, 5)), pivot: [1, 1] as Point };
    expect(bakeElement(plain)).toBe(plain);
  });
});

describe('beforeEnvelope', () => {
  const dobj = (shape: Shape, before: Shape): GroupElement => ({ ...group(shape), drawingObject: true, beforeEnvelope: { shape: before, elements: [] } });
  it('translateGroup e bakeElement levam o beforeEnvelope como o pivot', () => {
    const e = dobj(rect(0, 0, 10, 10), rect(0, 0, 4, 4));
    const moved = translateGroup(e, 5, 7);
    expect(shapeBounds(moved.beforeEnvelope!.shape)).toEqual({ minX: 5, minY: 7, maxX: 9, maxY: 11 });
    // Com matriz a translação vai para ela e o conteúdo guardado fica nas coordenadas do conteúdo.
    const withM: GroupElement = { ...e, matrix: translation(20, 0) };
    expect(translateGroup(withM, 5, 0).beforeEnvelope).toBe(e.beforeEnvelope);
    // bakeElement leva o guardado para fora, pela matriz, como a forma.
    const baked = bakeElement({ ...e, matrix: scaleAbout([0, 0], 2, 2) });
    expect(shapeBounds(baked.beforeEnvelope!.shape)).toEqual({ minX: 0, minY: 0, maxX: 8, maxY: 8 });
    expect(baked.matrix).toBeUndefined();
    // Sem matriz o próprio elemento volta; sem beforeEnvelope a chave não nasce.
    expect(bakeElement(e)).toBe(e);
    expect(Object.hasOwn(bakeElement({ ...group(rect(0, 0, 4, 4)), matrix: translation(1, 1) }), 'beforeEnvelope')).toBe(false);
  });
});

describe('Break Apart de instância com máscara', () => {
  it('Break Apart de instância com máscara dá os grupos de cada camada, sem masking (o resultado de antes)', () => {
    const layer = (index: number, name: string, over: Partial<Layer>, x: number): Layer => ({ ...createLayer(index), id: name, name, ...over, keyframes: [{ ...blankKeyframe(0), shape: rect(x, 0, x + 10, 10) }] });
    const timeline = (types: boolean) => ({
      name: 'S',
      layers: [layer(3, 'M', types ? { layerType: 'mask' } : {}, 0), layer(2, 'A', types ? { layerType: 'masked', parentId: 'M' } : {}, 20), layer(1, 'P', {}, 40)],
    });
    const symbol = (types: boolean): SymbolItem => ({ id: 'sym-1', name: 'S', symbolType: 'graphic', timeline: timeline(types) });
    for (const matrix of [undefined, translation(100, 50)]) {
      const masked = libraryInstanceElement(symbol(true), matrix);
      const plain = libraryInstanceElement(symbol(false), matrix);
      // O conteúdo da instância com máscara é o do sem máscara, com o grupo masking no meio.
      expect(masked.elements.map((e) => e.masking === true)).toEqual([false, true]);
      expect(plain.elements.some((e) => e.masking)).toBe(false);
      const broken = breakApartSelection(content(emptyShape(), [masked]), groupsOnly(emptyShape(), [0]))!;
      const reference = breakApartSelection(content(emptyShape(), [plain]), groupsOnly(emptyShape(), [0]))!;
      // Sem masking em nenhum nível, e o mesmo resultado de antes: um grupo por camada, na ordem de baixo para cima, com a matriz da instância.
      expect(broken.content.elements).toHaveLength(3);
      expect(broken.content.elements.some((e) => 'masking' in e)).toBe(false);
      expect(broken.content.elements).toEqual(reference.content.elements);
      expect(broken.selection!.groups).toEqual([0, 1, 2]);
      if (matrix) expect(broken.content.elements.every((e) => e.matrix?.tx === 100 && e.matrix.ty === 50)).toBe(true);
    }
    // O grupo masking com matriz própria (composta com a da instância) leva a matriz dele para cada grupo de dentro.
    const moved = libraryInstanceElement(symbol(true), translation(10, 0));
    const withInner: GroupElement = { ...moved, elements: moved.elements.map((e) => (e.masking ? { ...e, matrix: translation(0, 5) } : e)) };
    const out = breakApartSelection(content(emptyShape(), [withInner]), groupsOnly(emptyShape(), [0]))!;
    expect(out.content.elements.map((e) => [e.matrix?.tx, e.matrix?.ty])).toEqual([[10, 0], [10, 5], [10, 5]]);
  });
});

describe('caixa, clique e retângulo do grupo masking', () => {
  const mk = (masked: Shape, mask: Shape, extra: Partial<GroupElement> = {}): GroupElement => ({ kind: 'group', shape: emptyShape(), elements: [group(masked), group(mask)], masking: true, ...extra });
  const NO_STROKE = null;
  const r = (l: number, t: number, rr: number, b: number) => rect(l, t, rr, b, RED, NO_STROKE);
  const o = (l: number, t: number, rr: number, b: number) => ovalShape({ left: l, top: t, right: rr, bottom: b }, BLUE, NO_STROKE);

  it('caixa do grupo masking = interseção da silhueta da Mask com as mascaradas', () => {
    const g = mk(r(0, 0, 100, 100), r(20, 30, 200, 80));
    expect(groupBounds(g)).toEqual({ minX: 20, minY: 30, maxX: 100, maxY: 80 });
  });

  it('Mask maior que a mascarada: a caixa é a da mascarada', () => {
    expect(groupBounds(mk(r(10, 10, 50, 50), r(0, 0, 200, 200)))).toEqual({ minX: 10, minY: 10, maxX: 50, maxY: 50 });
  });

  it('Mask e mascarada sem interseção: sem caixa', () => {
    const g = mk(r(0, 0, 10, 10), r(50, 50, 60, 60));
    expect(groupBounds(g)).toBeNull();
    expect(hitsGroup(g, [5, 5], 3)).toBe(false);
  });

  it('Mask que não corta (texto embaixo): caixa e clique das mascaradas, sem a Mask', () => {
    const empty = { edges: [] } as Shape;
    const g: GroupElement = { kind: 'group', shape: emptyShape(), masking: true, elements: [group(r(0, 0, 40, 40)), group(empty)] };
    expect(groupBounds(g)).toEqual({ minX: 0, minY: 0, maxX: 40, maxY: 40 });
    expect(hitsGroup(g, [20, 20], 3)).toBe(true);
  });

  it('clique fora da silhueta não pega, dentro pega', () => {
    const g = mk(r(0, 0, 100, 100), o(20, 20, 80, 80));
    expect(hitsGroup(g, [50, 50], 3)).toBe(true);
    // Canto do quadrado fora do círculo: está na mascarada mas a Mask não o deixa ver.
    expect(hitsGroup(g, [5, 5], 3)).toBe(false);
    // A borda do círculo não estica com a tolerância do clique.
    expect(hitsGroup(g, [15, 50], 3)).toBe(false);
    expect(pickableGroupAt([g], [5, 5], 3)).toBeNull();
    expect(pickableGroupAt([g], [50, 50], 3)).toBe(0);
  });

  it('instância com matriz: cantos da caixa cortada', () => {
    // O grupo masking dentro de uma instância com matriz: a caixa é a cortada, levada pela matriz.
    const wrapper: GroupElement = { kind: 'group', shape: emptyShape(), elements: [mk(r(0, 0, 100, 100), r(20, 20, 60, 60))], instance: { symbolId: 'x', type: 'movieClip' }, matrix: translation(10, 5) };
    expect(groupBounds(wrapper)).toEqual({ minX: 30, minY: 25, maxX: 70, maxY: 65 });
    expect(localBounds(wrapper)).toEqual({ minX: 20, minY: 20, maxX: 60, maxY: 60 });
    expect(contentBounds(wrapper)).toEqual({ minX: 10, minY: 5, maxX: 110, maxY: 105 });
  });

  it('contentBounds conta tudo', () => {
    const g = mk(r(0, 0, 100, 100), r(200, 200, 300, 300));
    expect(contentBounds(g)).toEqual({ minX: 0, minY: 0, maxX: 300, maxY: 300 });
    expect(groupBounds(g)).toBeNull();
  });

  it('marquee só na parte escondida não pega', () => {
    const g = mk(r(0, 0, 100, 100), o(20, 20, 80, 80));
    expect(groupTouchesRect(g, { left: 1, top: 1, right: 8, bottom: 8 })).toBe(false);
    expect(groupTouchesRect(g, { left: 1, top: 1, right: 50, bottom: 50 })).toBe(true);
    expect(groupTouchesRect(g, { left: 40, top: 40, right: 60, bottom: 60 })).toBe(true);
    // O original: o canto da caixa cortada fora do disco da Mask também pega.
    expect(groupTouchesRect(g, { left: 20, top: 20, right: 25, bottom: 25 })).toBe(true);
  });
});

describe('placedLevels', () => {
  const item = { kind: 'bitmap', id: 'media-1', name: 'b', width: 4, height: 2, compression: 'lossless' } as unknown as Parameters<typeof bitmapElement>[0];
  const m = (a: number, d: number, tx: number, ty: number): Matrix => ({ a, b: 0, c: 0, d, tx, ty });
  const instance = (matrix: Matrix | undefined, shape: Shape, elements: GroupElement[]): GroupElement => ({
    kind: 'group',
    shape,
    elements,
    instance: { symbolId: 'x', type: 'graphic' },
    ...(matrix ? { matrix } : {}),
  });
  const lv = (matrix: Matrix, snap: boolean) => ({ matrix, snap });
  const outerM = m(0.5, 2, 10.15, 3);
  const innerM = m(1.25, 0.75, 0.3, 7);
  const bitmapM = m(0.5, 0.5, 2, 4);

  it('placedLevels: as matrizes de cada nível de um bitmap dentro de instâncias aninhadas, de fora para dentro, como estão no documento', () => {
    const outer = instance(outerM, emptyShape(), [instance(innerM, emptyShape(), [bitmapElement(item, bitmapM)])]);
    const placed = placedElement(outer);
    const bitmap = placed.elements[0]!.elements[0]!;
    expect(bitmap.bitmap).toBeDefined();
    expect(placedLevels(bitmap)).toEqual([lv(outerM, true), lv(innerM, true), lv(bitmapM, true)]);
    // O nível sem matriz dentro de um assado entra como identidade, sem grade.
    const bare = instance(outerM, emptyShape(), [instance(undefined, emptyShape(), [bitmapElement(item, bitmapM)])]);
    const bareBitmap = placedElement(bare).elements[0]!.elements[0]!;
    expect(placedLevels(bareBitmap)).toEqual([lv(outerM, true), lv(IDENTITY_M, false), lv(bitmapM, true)]);
  });

  it('placedLevels: um bitmap solto não tem níveis de fora, e o posto leva só a matriz dele', () => {
    const bitmap = bitmapElement(item, bitmapM);
    expect(placedLevels(bitmap)).toBeUndefined();
    expect(placedLevels(placedElement(bitmap))).toEqual([lv(bitmapM, true)]);
  });

  it('placedLevels da forma posta: os níveis dos elementos donos; forma solta: undefined', () => {
    const own = rect(0, 0, 100, 100);
    const nested = rect(5, 5, 50, 50);
    const outer = instance(outerM, own, [{ ...group(nested), matrix: innerM }]);
    const placed = placedElement(outer);
    expect(placedLevels(placed.shape)).toEqual([lv(outerM, true)]);
    // O grupo (e o Drawing Object) só desloca o que tem dentro: o nível dele não vai para a grade.
    expect(placedLevels(placed.elements[0]!.shape)).toEqual([lv(outerM, true), lv(innerM, false)]);
    const drawing = placedElement(instance(outerM, emptyShape(), [{ ...group(nested), drawingObject: true, matrix: innerM }]));
    expect(placedLevels(drawing.elements[0]!.shape)).toEqual([lv(outerM, true), lv(innerM, false)]);
    expect(placedLevels(own)).toBeUndefined();
    expect(placedLevels(nested)).toBeUndefined();
  });

  it('o efeito de cor não perde os níveis', () => {
    const outer = { ...instance(outerM, emptyShape(), [instance(innerM, emptyShape(), [bitmapElement(item, bitmapM)])]) };
    const tinted: GroupElement = { ...outer, instance: { ...outer.instance!, colorEffect: { style: 'alpha', alpha: 50 } } };
    const [applied] = applyColorEffects([tinted]);
    const bitmap = placedElement(applied!).elements[0]!.elements[0]!;
    expect(bitmap.bitmap?.recolor).toBeDefined();
    expect(placedLevels(bitmap)).toEqual([lv(outerM, true), lv(innerM, true), lv(bitmapM, true)]);
  });

  it('placedLevels: a instância com filtro ligado ou Cache as bitmap leva o canto da caixa do conteúdo dela (o grupo andado dentro do símbolo muda o canto); filtro desligado, Graphic e o resto ficam sem buffer', () => {
    const movie = (matrix: Matrix | undefined, shape: Shape, elements: GroupElement[], ref: Partial<NonNullable<GroupElement['instance']>>): GroupElement => ({
      kind: 'group',
      shape,
      elements,
      instance: { symbolId: 'x', type: 'movieClip', ...ref },
      ...(matrix ? { matrix } : {}),
    });
    const shadow = { filters: [defaultFilter('dropShadow')] };
    const own = rect(100, 40, 200, 90);
    // O grupo de dentro anda 30 px em x e 5 em y: o rect (10, 10) a (20, 20) fica em (40, 15), e o canto da caixa do conteúdo é (40, 15), não (100, 40) nem (0, 0).
    const walked: GroupElement = { ...group(rect(10, 10, 20, 20)), matrix: m(1, 1, 30, 5) };
    const filtered = placedElement(movie(outerM, own, [walked], shadow));
    expect(placedLevels(filtered)).toEqual([{ matrix: outerM, snap: true, buffer: [40, 15] }]);
    expect(placedLevels(filtered.shape)).toEqual([{ matrix: outerM, snap: true, buffer: [40, 15] }]);
    // O grupo de dentro leva o nível da instância com o canto e o dele, sem grade.
    expect(placedLevels(filtered.elements[0]!.shape)).toEqual([{ matrix: outerM, snap: true, buffer: [40, 15] }, lv(m(1, 1, 30, 5), false)]);
    // Sem o grupo andado o canto é o da forma própria.
    expect(placedLevels(placedElement(movie(outerM, own, [], shadow)))).toEqual([{ matrix: outerM, snap: true, buffer: [100, 40] }]);
    // Cache as bitmap também tem buffer; a chave nunca fica como undefined nos outros.
    expect(placedLevels(placedElement(movie(outerM, own, [], { cacheAsBitmap: true })))).toEqual([{ matrix: outerM, snap: true, buffer: [100, 40] }]);
    for (const ref of [{ filters: [{ ...defaultFilter('dropShadow'), enabled: false }] }, {}, { type: 'graphic' as const, ...shadow }]) {
      const [level] = placedLevels(placedElement(movie(outerM, own, [], ref)))!;
      expect(level).toEqual(lv(outerM, true));
      expect('buffer' in level!).toBe(false);
    }
    // Sem conteúdo o canto é 0; instância com filtro sem matriz dentro de outra é nível de instância (identidade, com grade e buffer), e sem filtro continua sem grade.
    expect(placedLevels(placedElement(movie(outerM, emptyShape(), [], shadow)))).toEqual([{ matrix: outerM, snap: true, buffer: [0, 0] }]);
    const wrapper = movie(outerM, emptyShape(), [movie(undefined, own, [], shadow), movie(undefined, own, [], {})], {});
    const [withFilter, without] = placedElement(wrapper).elements;
    expect(placedLevels(withFilter!)).toEqual([lv(outerM, true), { matrix: IDENTITY_M, snap: true, buffer: [100, 40] }]);
    expect(placedLevels(without!)).toEqual([lv(outerM, true), lv(IDENTITY_M, false)]);
    // O Movie Clip filtrado de dentro de outro (a cópia do desenho perde a matriz, mas a forma guarda os níveis dos dois).
    const nested = placedElement(movie(outerM, emptyShape(), [movie(innerM, own, [], shadow)], {}));
    const inside = nested.elements[0]!;
    expect(placedLevels(inside.shape)).toEqual([lv(outerM, true), { matrix: innerM, snap: true, buffer: [100, 40] }]);
    const [copy] = applyColorEffects([inside]);
    expect(placedLevels(copy!.shape)).toEqual(placedLevels(inside.shape));
  });
});

describe('vídeo embutido como elemento só de matriz', () => {
  const item = videoItem();
  const at = (x: number, y: number) => videoAt(item, translation(x, y));
  const loose = rect(300, 300, 340, 340);

  it('o vídeo é elemento só de matriz: move, Free Transform e Properties mudam só a matriz', () => {
    const v = at(10, 20);
    expect(isMatrixOnly(v)).toBe(true);
    expect(isSymbolLike(v)).toBe(true);
    const moved = translateGroup(v, 5, 6);
    expect(moved.matrix).toMatchObject({ tx: 15, ty: 26 });
    expect(moved.video).toBe(v.video);
    expect(moved.elements).toEqual([]);
    const edit = moveFrameSelection(content(emptyShape(), [v]), groupsOnly(emptyShape(), [0]), 3, 4);
    expect(edit.content.elements[0]!.matrix).toMatchObject({ tx: 13, ty: 24 });
    const scaled = transformElement(v, scaleAbout([10, 20], 2, 2));
    expect(scaled.video).toBe(v.video);
    expect(groupBounds(scaled)).toEqual({ minX: 10, minY: 20, maxX: 330, maxY: 260 });
    expect(groupBounds(v)).toEqual({ minX: 10, minY: 20, maxX: 170, maxY: 140 });
    expect(contentBounds(v)).toEqual({ minX: 10, minY: 20, maxX: 170, maxY: 140 });
    expect(strokePad(v)).toBe(0);
  });

  it('o clique e o retângulo acham o vídeo pelo grupo', () => {
    const v = at(10, 20);
    expect(hitsGroup(v, [50, 50], 1)).toBe(true);
    expect(hitsGroup(v, [5, 5], 1)).toBe(false);
    expect(groupTouchesRect(v, { left: 0, top: 0, right: 12, bottom: 22 })).toBe(true);
    expect(groupTouchesRect(v, { left: 0, top: 0, right: 5, bottom: 5 })).toBe(false);
  });

  it('o vídeo não entra no bakeElement', () => {
    const v = at(10, 20);
    expect(bakeElement(v)).toBe(v);
    expect(placedElement(v).video).toBe(v.video);
  });

  it('Break Apart deixa o vídeo como está', () => {
    const v = at(10, 20);
    // Só vídeo: nada muda, sem passo.
    expect(breakApartSelection(content(emptyShape(), [v]), groupsOnly(emptyShape(), [0]))).toBeNull();
    // Com um grupo comum junto: o grupo desagrupa e o vídeo continua um elemento.
    const g = group(rect(100, 100, 120, 120));
    const out = breakApartSelection(content(emptyShape(), [v, g]), groupsOnly(emptyShape(), [0, 1]));
    expect(out).not.toBeNull();
    expect(out!.content.elements).toEqual([v]);
    expect(out!.content.shape.edges.length).toBeGreaterThan(0);
    expect(ungroupEnabled(content(emptyShape(), [v]), groupsOnly(emptyShape(), [0]))).toBe(false);
  });

  it('apagar tira o vídeo e a forma solta continua', () => {
    const out = deleteFrameSelection(content(loose, [at(0, 0), at(5, 5)]), groupsOnly(loose, [0]));
    expect(out.elements).toHaveLength(1);
    expect(out.elements[0]!.matrix).toMatchObject({ tx: 5 });
  });
});

describe('breakApartSelection com keepLoose', () => {
  it('breakApartSelection com keepLoose: o mesmo conteúdo, e a forma solta continua selecionada junto com o que saiu', () => {
    const loose = rect(300, 100, 400, 200);
    const sel = { ...marquee(loose, { left: 290, top: 90, right: 410, bottom: 210 }), groups: [0] };
    const c = content(loose, [group(rect(0, 0, 10, 10))]);
    const plain = breakApartSelection(c, sel)!;
    const kept = breakApartSelection(c, sel, undefined, { keepLoose: true })!;
    expect(plain.selection).toBeNull();
    expect(kept.content).toEqual(plain.content);
    const floating = kept.selection!.lifted.floating;
    expect(shapeBounds(floating)).toMatchObject({ minX: 0, minY: 0, maxX: 400, maxY: 200 });
    expect(fillAt(floating, [350, 150])).toEqual(RED);
    expect(fillAt(floating, [5, 5])).toEqual(RED);
  });

  it('sem elemento a separar e com forma solta: a forma é solta e levantada de novo; sem nada, null', () => {
    const loose = rect(300, 100, 400, 200);
    const sel = marquee(loose, { left: 290, top: 90, right: 410, bottom: 210 });
    expect(breakApartSelection(content(loose), sel)).toBeNull();
    const edit = breakApartSelection(content(loose), sel, undefined, { keepLoose: true })!;
    expect(edit.content.shape).toEqual(loose);
    expect(shapeBounds(edit.selection!.lifted.floating)).toMatchObject({ minX: 300, maxX: 400 });
    expect(breakApartSelection(content(loose), null, undefined, { keepLoose: true })).toBeNull();
  });
});

describe('ungroupFrameSelection', () => {
  const photo = { kind: 'bitmap', id: 'm', name: 'm', width: 40, height: 30, compression: 'lossless' } as unknown as Parameters<typeof bitmapElement>[0];
  it('ungroupFrameSelection: instância, texto e bitmap selecionados ficam selecionados com o índice novo', () => {
    const bmp = bitmapElement(photo, translation(200, 200));
    const g1 = group(rect(0, 0, 10, 10));
    const g2 = group(rect(50, 0, 60, 10, BLUE));
    const c = content(emptyShape(), [g1, bmp, g2]);
    const edit = ungroupFrameSelection(c, groupsOnly(emptyShape(), [0, 1, 2]))!;
    // o grupo 0 e 2 saem (viram desenho solto); o bitmap fica e é achado pelo mesmo objeto
    expect(edit.content.elements).toEqual([bmp]);
    expect(edit.content.elements[0]).toBe(bmp);
    expect(edit.selection!.groups).toEqual([0]);
    expect(fillAt(edit.content.shape, [5, 5])).toEqual(RED);
    expect(fillAt(edit.content.shape, [55, 5])).toEqual(BLUE);
    expect(fillAt(edit.selection!.lifted.floating, [5, 5])).toEqual(RED);
  });
  it('só instância, texto ou bitmap selecionados, ou nada: null', () => {
    const bmp = bitmapElement(photo, translation(200, 200));
    expect(ungroupFrameSelection(content(emptyShape(), [bmp]), groupsOnly(emptyShape(), [0]))).toBeNull();
    expect(ungroupFrameSelection(content(emptyShape(), [group(rect(0, 0, 5, 5))]), groupsOnly(emptyShape(), []))).toBeNull();
  });
  it('a forma solta selecionada continua selecionada junto com o que saiu e o que ficou', () => {
    const loose = rect(300, 100, 400, 200);
    const bmp = bitmapElement(photo, translation(200, 200));
    const sel = { ...marquee(loose, { left: 290, top: 90, right: 410, bottom: 210 }), groups: [0, 1] };
    const edit = ungroupFrameSelection(content(loose, [group(rect(0, 0, 10, 10)), bmp]), sel)!;
    expect(edit.content.elements).toEqual([bmp]);
    expect(edit.selection!.groups).toEqual([0]);
    expect(fillAt(edit.selection!.lifted.floating, [350, 150])).toEqual(RED);
    expect(fillAt(edit.selection!.lifted.floating, [5, 5])).toEqual(RED);
  });
});

describe('centro e camada atual dos comandos em várias camadas', () => {
  it('stageCommandCenter e bottomLooseLayer', () => {
    let doc = setFrameContent(createDocument(), 0, 0, content(rect(10, 10, 20.05, 20, RED, null)));
    const sel = selectAllOnLayers(doc, 0).selection!;
    // (10 + 20,05) / 2 = 15,025: desce ao twip.
    expect(stageCommandCenter(doc, sel)).toEqual([15, 15]);
    expect(bottomLooseLayer(sel)).toBe(0);
    doc = setFrameContent(createDocument(), 0, 0, content(emptyShape(), [group(rect(0, 0, 10, 10))]));
    expect(bottomLooseLayer(selectAllOnLayers(doc, 0).selection!)).toBeNull();
  });
});
