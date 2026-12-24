import { describe, expect, it } from 'vitest';
import { IDENTITY, rotateAbout } from './affine';
import { bitmapSizesOf, NO_BITMAPS } from './bitmapFill';
import { bitmapTileAt, dragBitmapHandle, type BitmapTile } from './bitmapTransform';
import { createDocument, type FrameContent, type GroupElement, type SymbolItem } from './document';
import { hatchBoxesOf } from './hatch';
import { bitmapFill, gradientFill, hatchFill, rectangleShape, ovalShape, emptyShape, type Fill, type Shape } from './shape';
import { DEFAULT_GRADIENT, withFocalPoint, withMatrix, type Gradient } from './gradient';
import { gridMatrix } from './fixedMatrix';
import { frameSelectionOf } from './group';
import {
  applyTiledEdit,
  applyGradientEdit,
  applyHandleDrag,
  tiledTargetHandles,
  dragGradientHandle,
  gradientHandleAt,
  gradientHandles,
  gradientHoverAt,
  gradientPickAt,
  gradientTargetNow,
  gradientToolKeepsSelection,
  isTiledTarget,
  MIN_GRADIENT_SCALE,
  retargetTiled,
  retargetPaint,
  tiledFillMatrix,
  targetAxes,
  targetGradient,
  targetHandleAt,
  type GradientTarget,
} from './gradientTransform';
import { lift, partsAt } from './selection';

const RED_BLUE: Gradient = { ...DEFAULT_GRADIENT, stops: [{ color: '#ff0000', position: 0 }, { color: '#0000ff', position: 255 }] };
const linear = (m: Parameters<typeof gridMatrix>[0]): Gradient => withMatrix(RED_BLUE, m);
const radial = (m: Parameters<typeof gridMatrix>[0]): Gradient => withMatrix({ ...RED_BLUE, kind: 'radial' }, m);

/** O retângulo: 200 x 120 em (100, 80), linear com o centro em (200, 140). */
const linRect = (g = linear({ a: 0.1220703125, b: 0, c: 0, d: 0.0732421875, tx: 200, ty: 140 })): Shape =>
  rectangleShape({ left: 100, top: 80, right: 300, bottom: 200 }, gradientFill(g), null);

const contentOf = (shape: Shape, elements: readonly GroupElement[] = []): FrameContent => ({ shape, elements });

function pickTarget(shape: Shape, p: [number, number]): GradientTarget {
  const pick = gradientPickAt(contentOf(shape), p, 3, NO_BITMAPS);
  expect(pick.target).not.toBeNull();
  return pick.target!;
}

const near = (p: readonly [number, number], x: number, y: number, eps = 0.06) => {
  expect(p[0]).toBeCloseTo(x, 1);
  expect(Math.abs(p[0] - x)).toBeLessThan(eps);
  expect(Math.abs(p[1] - y)).toBeLessThan(eps);
};

describe('alças do linear: retas nas pontas pela caixa da seleção projetada, centro e largura no meio da faixa, giro na ponta de cima', () => {
  it('sem giro: retas em x = 100 e 300 de 80 a 200, centro (200, 140), largura (300, 140), giro (300, 80)', () => {
    const h = gradientHandles(pickTarget(linRect(), [150, 100]));
    expect(h.kind).toBe('linear');
    near(h.lines[0]![0], 100, 80);
    near(h.lines[0]![1], 100, 200);
    near(h.lines[1]![0], 300, 80);
    near(h.center, 200, 140);
    near(h.width, 300, 140);
    near(h.rotate, 300, 80);
  });
  it('c1: com o centro em (240, 160) a alça do centro fica em (240, 140)', () => {
    const t = pickTarget(linRect(), [150, 100]);
    const g = dragGradientHandle(t, 'center', [240, 160]);
    const moved = linRect(g);
    near(gradientHandles(pickTarget(moved, [150, 100])).center, 240, 140);
  });
  it('girado 55,687° em volta do centro do gradiente: a alça de giro vai à ponta de cima da reta da direita', () => {
    const t = pickTarget(linRect(), [150, 100]);
    const rotated = dragGradientHandle(t, 'rotate', [300 + 0, 80]);
    // Sem mexer o mouse na alça: a matriz fica como estava (a grade do original).
    expect(rotated.matrix.a).toBeCloseTo(t.paint.kind === 'fill' ? t.paint.fill.gradient!.matrix.a : 0, 5);
    const h = gradientHandles({ ...t, paint: { kind: 'fill', fill: gradientFill(rotated) } });
    near(h.rotate, 300, 80, 0.1);
  });
});

describe('alças do radial: elipse, eixo, foco no eixo, largura a 0°, tamanho a 15°, giro a 30°', () => {
  const rad = ovalShape({ left: 150, top: 120, right: 400, bottom: 280 }, gradientFill(radial({ a: 0.15625, b: 0, c: 0, d: 0.15625, tx: 275, ty: 200 })), null);
  it('posições', () => {
    const t = pickTarget(rad, [200, 140]);
    const h = gradientHandles(t);
    const r = 0.15625 * 819.2;
    expect(h.kind).toBe('radial');
    near(h.center, 275, 200);
    near(h.width, 275 + r, 200, 0.2);
    near(h.size!, 275 + r * Math.cos(Math.PI / 12), 200 + r * Math.sin(Math.PI / 12), 0.2);
    near(h.rotate, 275 + r * Math.cos(Math.PI / 6), 200 + r * Math.sin(Math.PI / 6), 0.2);
    near(h.focal!, 275, 200);
    expect(h.ellipse).not.toBeNull();
    near(h.lines[0]![0], 275 - r, 200, 0.2);
  });
  it('o foco anda no eixo', () => {
    const t = pickTarget(rad, [200, 140]);
    const g = withFocalPoint(targetGradient(t), 255);
    const h = gradientHandles({ ...t, paint: { kind: 'fill', fill: gradientFill(g) } });
    near(h.focal!, 275 + 0.15625 * 819.2, 200, 0.2);
  });
});

describe('gradientHandleAt: alcance em px de tela', () => {
  const t = pickTarget(linRect(), [150, 100]);
  const h = gradientHandles(t);
  it('centro: a 3 px pega, a 4,2 px na diagonal não pega', () => {
    expect(gradientHandleAt(h, [203, 140], 1)).toBe('center');
    expect(gradientHandleAt(h, [202.5, 142.5], 1)).toBe('center');
    expect(gradientHandleAt(h, [203.1, 143.1], 1)).toBeNull();
  });
  it('largura: 2 px ao lado pega', () => {
    expect(gradientHandleAt(h, [302, 140], 1)).toBe('width');
    expect(gradientHandleAt(h, [310, 140], 1)).toBeNull();
  });
  it('a 200% o alcance em px do palco cai à metade', () => {
    expect(gradientHandleAt(h, [202, 140], 0.5)).toBe('center');
    expect(gradientHandleAt(h, [203, 140], 0.5)).toBeNull();
  });
  it('giro e antes do foco o centro', () => {
    expect(gradientHandleAt(h, [300, 80], 1)).toBe('rotate');
    const r = ovalShape({ left: 150, top: 120, right: 400, bottom: 280 }, gradientFill(radial({ a: 0.15625, b: 0, c: 0, d: 0.15625, tx: 275, ty: 200 })), null);
    const hr = gradientHandles(pickTarget(r, [200, 140]));
    expect(gradientHandleAt(hr, [275, 200], 1)).toBe('center');
    // O triângulo do foco fica acima do ponto focal.
    expect(gradientHandleAt(hr, [275, 193], 1)).toBe('focal');
  });
});

describe('gradientHoverAt', () => {
  const content = contentOf(linRect());
  const t = pickTarget(linRect(), [150, 100]);
  it('a alça, "paint" na pintura e nas retas, null fora', () => {
    expect(gradientHoverAt(content, t, [200, 140], 1, 3)).toBe('center');
    expect(gradientHoverAt(content, t, [150, 170], 1, 3)).toBe('paint');
    expect(gradientHoverAt(content, t, [101, 120], 1, 3)).toBe('paint');
    expect(gradientHoverAt(content, t, [450, 300], 1, 3)).toBeNull();
  });
});

describe('arrastar as alças', () => {
  const t = pickTarget(linRect(), [150, 100]);
  const g0 = targetGradient(t);
  it('largura = |projeção no eixo|, sem inverter, mínimo 8/65536, só a coluna x', () => {
    const wide = dragGradientHandle(t, 'width', [340, 140]);
    expect(wide.matrix.a * 819.2).toBeCloseTo(140, 1);
    expect(wide.matrix.d).toBe(g0.matrix.d);
    expect(wide.matrix.tx).toBe(g0.matrix.tx);
    const inv = dragGradientHandle(t, 'width', [150, 140]);
    expect(inv.matrix.a).toBeGreaterThan(0);
    expect(inv.matrix.a * 819.2).toBeCloseTo(50, 1);
    const zero = dragGradientHandle(t, 'width', [200, 140]);
    expect(zero.matrix.a).toBe(MIN_GRADIENT_SCALE);
  });
  it('centro vai ao mouse', () => {
    const g = dragGradientHandle(t, 'center', [239.97, 160]);
    expect(g.matrix.tx).toBeCloseTo(239.95, 5);
    expect(g.matrix.ty).toBe(160);
  });
  it('giro pelo ângulo entre a alça do aperto e o mouse em volta do centro; o caminho não conta', () => {
    const g = dragGradientHandle(t, 'rotate', [330, 200]);
    const expected = Math.atan2(200 - 140, 330 - 200) - Math.atan2(80 - 140, 300 - 200);
    expect(Math.atan2(g.matrix.b, g.matrix.a)).toBeCloseTo(expected, 3);
    expect(g.matrix.tx).toBe(200);
    expect(g.matrix.ty).toBe(140);
  });
  it('tamanho escala as duas colunas por |mouse − centro| / |alça a 15° − centro|', () => {
    const rad = ovalShape({ left: 150, top: 120, right: 400, bottom: 280 }, gradientFill(radial({ a: 0.15625, b: 0, c: 0, d: 0.15625, tx: 275, ty: 200 })), null);
    const tr = pickTarget(rad, [200, 140]);
    const h = gradientHandles(tr);
    const mouse: [number, number] = [275 + (h.size![0] - 275) * 1.2, 200 + (h.size![1] - 200) * 1.2];
    const g = dragGradientHandle(tr, 'size', mouse);
    expect(g.matrix.a / 0.15625).toBeCloseTo(1.2, 3);
    expect(g.matrix.d / 0.15625).toBeCloseTo(1.2, 3);
  });
  it('foco = trunc(255·projeção/raio) preso em ±255; perpendicular não conta', () => {
    const rad = ovalShape({ left: 150, top: 120, right: 400, bottom: 280 }, gradientFill(radial({ a: 0.15625, b: 0, c: 0, d: 0.15625, tx: 275, ty: 200 })), null);
    const tr = pickTarget(rad, [200, 140]);
    const r = 0.15625 * 819.2;
    expect(dragGradientHandle(tr, 'focal', [275 + r / 2, 190]).focalPoint).toBe(127);
    expect(dragGradientHandle(tr, 'focal', [275 + r * 3, 200]).focalPoint).toBe(255);
    expect(dragGradientHandle(tr, 'focal', [275 - r * 3, 200]).focalPoint).toBe(-255);
    expect(dragGradientHandle(tr, 'focal', [275, 300]).focalPoint).toBeUndefined();
  });
});

describe('gradientPickAt', () => {
  it('região com gradiente seleciona a região; sólido, vazio: nada', () => {
    const pick = gradientPickAt(contentOf(linRect()), [150, 100], 3, NO_BITMAPS);
    expect(pick.hit).toBe(true);
    expect(pick.target?.path).toEqual([]);
    expect(pick.selection?.groups).toEqual([]);
    expect(pick.selection?.lifted.floating.edges.length).toBeGreaterThan(0);
    const solid = gradientPickAt(contentOf(rectangleShape({ left: 0, top: 0, right: 50, bottom: 50 }, { color: '#ff0000' }, null)), [10, 10], 3, NO_BITMAPS);
    expect(solid).toEqual({ hit: true, target: null, selection: null });
    expect(gradientPickAt(contentOf(emptyShape()), [10, 10], 3, NO_BITMAPS)).toEqual({ hit: false, target: null, selection: null });
  });
  it('traço com gradiente seleciona o trecho e as retas cobrem a caixa dele', () => {
    const shape = rectangleShape({ left: 100, top: 40, right: 300, bottom: 140 }, null, { color: '#ff0000', thickness: 10, gradient: linear({ a: 0.1, b: 0, c: 0, d: 0.1, tx: 200, ty: 90 }) });
    const pick = gradientPickAt(contentOf(shape), [100, 90], 3, NO_BITMAPS);
    expect(pick.target?.paint.kind).toBe('stroke');
    expect(pick.selection).not.toBeNull();
    const h = gradientHandles(pick.target!);
    near(h.lines[0]![0], 200 - 0.1 * 819.2, 40);
    near(h.lines[0]![1], 200 - 0.1 * 819.2, 140);
  });
  it('Drawing Object seleciona o objeto; grupo comum não seleciona; instância: nada', () => {
    const el = (extra: Partial<GroupElement>): GroupElement => ({ kind: 'group', shape: linRect(), elements: [], ...extra });
    const dobj = gradientPickAt(contentOf(emptyShape(), [el({ drawingObject: true })]), [150, 100], 3, NO_BITMAPS);
    expect(dobj.target?.path).toEqual([0]);
    expect(dobj.selection?.groups).toEqual([0]);
    const group = gradientPickAt(contentOf(emptyShape(), [el({})]), [150, 100], 3, NO_BITMAPS);
    expect(group.target?.path).toEqual([0]);
    expect(group.selection).toBeNull();
    const m = rotateAbout([200, 140], 90);
    const rotated = gradientPickAt(contentOf(emptyShape(), [el({ matrix: m })]), [200, 140], 3, NO_BITMAPS);
    expect(rotated.target?.place).toEqual(m);
  });
});

describe('applyGradientEdit', () => {
  it('regiões com o mesmo preenchimento mudam juntas e a de outra matriz não; geometria intacta', () => {
    const g1 = linear({ a: 0.1, b: 0, c: 0, d: 0.1, tx: 50, ty: 50 });
    const g2 = linear({ a: 0.2, b: 0, c: 0, d: 0.1, tx: 50, ty: 50 });
    const next = linear({ a: 0.3, b: 0, c: 0, d: 0.1, tx: 60, ty: 50 });
    const shape: Shape = {
      edges: [
        ...rectangleShape({ left: 0, top: 0, right: 50, bottom: 50 }, gradientFill(g1), null).edges,
        ...rectangleShape({ left: 100, top: 0, right: 150, bottom: 50 }, gradientFill(g1), null).edges,
        ...rectangleShape({ left: 200, top: 0, right: 250, bottom: 50 }, gradientFill(g2), null).edges,
      ],
    };
    const t = pickTarget(shape, [10, 10]);
    const out = retargetPaint(shape, t.paint, next);
    const fills = out.edges.map((e) => e.left?.gradient?.matrix.a ?? e.right?.gradient?.matrix.a);
    expect(fills.slice(0, 8).every((a) => a === next.matrix.a)).toBe(true);
    expect(fills.slice(8)).toEqual(shape.edges.slice(8).map((e) => e.left?.gradient?.matrix.a ?? e.right?.gradient?.matrix.a));
    expect(out.edges.map((e) => e.seg)).toEqual(shape.edges.map((e) => e.seg));
    expect(retargetPaint(shape, t.paint, targetGradient(t))).toBe(shape);
  });
  it('seleção parada refeita com repainted; content não muda', () => {
    const shape = linRect();
    const content = contentOf(shape);
    const pick = gradientPickAt(content, [150, 100], 3, NO_BITMAPS);
    const next = dragGradientHandle(pick.target!, 'center', [240, 160]);
    const edit = applyGradientEdit(content, pick.selection, pick.target!, next);
    expect(edit.content).toBe(content);
    expect(edit.selection!.lifted.repainted).toBe(true);
    expect(edit.selection!.lifted.original.edges.every((e) => e.left?.gradient?.matrix.tx === 240 || e.right?.gradient?.matrix.tx === 240)).toBe(true);
    expect(edit.selection!.lifted.original.edges.map((e) => e.seg)).toEqual(shape.edges.map((e) => e.seg));
  });
  it('Drawing Object e grupo: muda o conteúdo sem incorporar a matriz', () => {
    const m = rotateAbout([200, 140], 90);
    const el: GroupElement = { kind: 'group', drawingObject: true, shape: linRect(), elements: [], matrix: m };
    const content = contentOf(emptyShape(), [el]);
    const pick = gradientPickAt(content, [200, 140], 3, NO_BITMAPS);
    expect(pick.target).not.toBeNull();
    const next = dragGradientHandle(pick.target!, 'center', [210, 150]);
    const edit = applyGradientEdit(content, pick.selection, pick.target!, next);
    const out = edit.content.elements[0]!;
    expect(out.matrix).toBe(m);
    expect(out.shape.edges.map((e) => e.seg)).toEqual(el.shape.edges.map((e) => e.seg));
    expect(out.shape.edges[0]!.left?.gradient ?? out.shape.edges[0]!.right?.gradient).toBeDefined();
    expect(edit.selection).toBe(pick.selection);
  });
});

describe('Drawing Object e grupo transformados: o mouse vai ao conteúdo por place⁻¹ e as alças ao palco por place', () => {
  it('girado 90° em volta de (200, 140): o centro do gradiente fica no palco onde o objeto o põe', () => {
    const m = rotateAbout([200, 140], 90);
    const el: GroupElement = { kind: 'group', drawingObject: true, shape: linRect(), elements: [], matrix: m };
    const content = contentOf(emptyShape(), [el]);
    const t = gradientPickAt(content, [200, 140], 3, NO_BITMAPS).target!;
    const h = gradientHandles(t);
    near(h.center, 200, 140);
    // O mouse no palco leva o centro do gradiente a (tx, ty) do conteúdo pela inversa.
    const g = dragGradientHandle(t, 'center', [200, 180]);
    // (200,180) no palco = (240, 140) no conteúdo (giro de 90° horário).
    expect(g.matrix.tx).toBeCloseTo(240, 1);
    expect(g.matrix.ty).toBeCloseTo(140, 1);
  });
});

describe('gradientToolKeepsSelection', () => {
  it('uma região com gradiente mantém; duas regiões, cor sólida, seleção movida e sem seleção soltam', () => {
    const content = contentOf(linRect());
    const one = gradientPickAt(content, [150, 100], 3, NO_BITMAPS).selection!;
    expect(gradientToolKeepsSelection(content, one, 3, NO_BITMAPS)).toBe(true);
    expect(gradientToolKeepsSelection(content, null, 3, NO_BITMAPS)).toBe(false);
    const moved = { ...one, lifted: { ...one.lifted, dx: 5 } };
    expect(gradientToolKeepsSelection(content, moved, 3, NO_BITMAPS)).toBe(false);
    const solidShape = rectangleShape({ left: 0, top: 0, right: 50, bottom: 50 }, { color: '#ff0000' }, null);
    const solid = frameSelectionOf({ layer: 0, frame: 0, lifted: lift(solidShape, partsAt(solidShape, [10, 10], 3, false)!) });
    expect(gradientToolKeepsSelection(contentOf(solidShape), solid, 3, NO_BITMAPS)).toBe(false);
    const g = linear({ a: 0.1, b: 0, c: 0, d: 0.1, tx: 50, ty: 50 });
    const two: Shape = {
      edges: [
        ...rectangleShape({ left: 0, top: 0, right: 50, bottom: 50 }, gradientFill(g), null).edges,
        ...rectangleShape({ left: 100, top: 0, right: 150, bottom: 50 }, gradientFill(g), null).edges,
      ],
    };
    const both = frameSelectionOf({ layer: 0, frame: 0, lifted: lift(two, { fills: new Set(two.edges.flatMap((_, i) => [`${i}L`, `${i}R`])), strokes: new Set() }) });
    expect(gradientToolKeepsSelection(contentOf(two), both, 3, NO_BITMAPS)).toBe(false);
  });
  it('gradientTargetNow: Drawing Object selecionado dá o alvo; sem seleção e sem ponto, nada', () => {
    const el: GroupElement = { kind: 'group', drawingObject: true, shape: linRect(), elements: [] };
    const content = contentOf(emptyShape(), [el]);
    const sel = gradientPickAt(content, [150, 100], 3, NO_BITMAPS).selection;
    expect(gradientTargetNow(content, sel, null, 3, NO_BITMAPS)?.path).toEqual([0]);
    expect(gradientToolKeepsSelection(content, sel, 3, NO_BITMAPS)).toBe(true);
    expect(gradientTargetNow(content, null, null, 3, NO_BITMAPS)).toBeNull();
  });
});

describe('alça arrastada ao centro, largura invertida e foco além da borda', () => {
  it('tamanho no centro fica no mínimo; largura invertida não inverte; foco preso em 255', () => {
    const rad = ovalShape({ left: 150, top: 120, right: 400, bottom: 280 }, gradientFill(radial({ a: 0.15625, b: 0, c: 0, d: 0.15625, tx: 275, ty: 200 })), null);
    const t = pickTarget(rad, [200, 140]);
    const small = dragGradientHandle(t, 'size', [275, 200]);
    expect(Math.hypot(small.matrix.a, small.matrix.b)).toBeCloseTo(MIN_GRADIENT_SCALE, 8);
    expect(Math.hypot(small.matrix.c, small.matrix.d)).toBeCloseTo(MIN_GRADIENT_SCALE, 8);
    const w = dragGradientHandle(t, 'width', [100, 200]);
    expect(w.matrix.a).toBeGreaterThan(0);
    expect(dragGradientHandle(t, 'focal', [5000, 200]).focalPoint).toBe(255);
    expect(IDENTITY.a).toBe(1);
  });
});

describe('Gradient Transform no preenchimento de bitmap', () => {
  const SIZES = bitmapSizesOf([{ kind: 'bitmap', id: 'media-1', name: 'azulejo.png', width: 120, height: 80, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(1) } }]);
  const START = { a: 1, b: 0, c: 0, d: 1, tx: 190, ty: 160 };
  const tiled = (m = START): Fill => bitmapFill({ mediaId: 'media-1', matrix: m });
  /** O retângulo (100,80)-(400,320) com o azulejo 1:1 e a origem em (190, 160). */
  const bitmapRect = (fill: Fill = tiled()): Shape => rectangleShape({ left: 100, top: 80, right: 400, bottom: 320 }, fill, null);
  const withTile = (t: GradientTarget | null): GradientTarget & { tile: BitmapTile } => {
    expect(t).not.toBeNull();
    expect(isTiledTarget(t!)).toBe(true);
    return t as GradientTarget & { tile: BitmapTile };
  };

  it('o clique num preenchimento de bitmap dá o alvo com o ladrilho e seleciona a região', () => {
    const content = contentOf(bitmapRect());
    const pick = gradientPickAt(content, [150, 100], 3, SIZES);
    expect(pick.hit).toBe(true);
    const target = withTile(pick.target);
    expect(target.tile).toEqual({ col: -1, row: -1, width: 120, height: 80 });
    expect(target.path).toEqual([]);
    expect(target.paint.kind === 'fill' && target.paint.fill.bitmap?.mediaId).toBe('media-1');
    // O ladrilho que contém o clique, mesmo passando da borda do retângulo.
    expect(withTile(gradientPickAt(content, [350, 280], 3, SIZES).target).tile).toEqual({ col: 1, row: 1, width: 120, height: 80 });
    // A região fica selecionada com as alças do bitmap.
    expect(pick.selection!.lifted.parts.fills.size).toBeGreaterThan(0);
    expect(gradientToolKeepsSelection(content, pick.selection, 3, SIZES)).toBe(true);
    // O alvo à vista: o ladrilho guardado do clique vale mesmo quando o ponto é outro; sem ele, o do ponto e depois o do centro da caixa.
    const kept = gradientTargetNow(content, pick.selection, [350, 280], 3, SIZES, target.tile);
    expect(kept?.tile).toEqual(target.tile);
    expect(gradientTargetNow(content, pick.selection, [350, 280], 3, SIZES)?.tile).toEqual({ col: 1, row: 1, width: 120, height: 80 });
    expect(gradientTargetNow(content, pick.selection, null, 3, SIZES)?.tile).toEqual(bitmapTileAt(START, { width: 120, height: 80 }, [250, 200]));
    // O gradiente continua como antes: sem ladrilho.
    expect(pickTarget(linRect(), [150, 100]).tile).toBeUndefined();
    expect(isTiledTarget(pickTarget(linRect(), [150, 100]))).toBe(false);
  });

  it('o ladrilho guardado de outro bitmap (tamanho diferente) é descartado: as alças saem com o tamanho do bitmap atual', () => {
    const item = (id: string, name: string, width: number, height: number) => ({ kind: 'bitmap' as const, id, name, width, height, compression: 'lossless' as const, data: { format: 'lossless' as const, hasAlpha: false, zlib: new Uint8Array(1) } });
    const BOTH = bitmapSizesOf([item('media-1', 'azulejo.png', 120, 80), item('media-2', 'faixas.png', 48, 96)]);
    // O clique foi dado com o azulejo (120 x 80); depois o Color trocou o bitmap pelo de faixas (48 x 96) e a seleção ficou.
    const stale = withTile(gradientPickAt(contentOf(bitmapRect()), [150, 100], 3, BOTH).target).tile;
    expect(stale).toEqual({ col: -1, row: -1, width: 120, height: 80 });
    const swapped = contentOf(bitmapRect(bitmapFill({ mediaId: 'media-2', matrix: START })));
    const sel = gradientPickAt(swapped, [150, 100], 3, BOTH).selection;
    const now = withTile(gradientTargetNow(swapped, sel, [150, 100], 3, BOTH, stale));
    // O ladrilho de faixas que contém o ponto: u = -40 e v = -60 caem na coluna -1 e na linha -1.
    expect(now.tile).toEqual({ col: -1, row: -1, width: 48, height: 96 });
    expect(tiledTargetHandles(now).frame).toEqual([[142, 64], [190, 64], [190, 160], [142, 160]]);
    // Sem ponto, o do centro da caixa do alvo; o ladrilho guardado do mesmo tamanho continua valendo.
    expect(gradientTargetNow(swapped, sel, null, 3, BOTH, stale)?.tile).toEqual(bitmapTileAt(START, { width: 48, height: 96 }, [250, 200]));
    const same = bitmapTileAt(START, { width: 48, height: 96 }, [350, 280])!;
    expect(gradientTargetNow(swapped, sel, [150, 100], 3, BOTH, same)?.tile).toEqual(same);
  });

  it('bitmap sem item na Library não tem alças', () => {
    const content = contentOf(bitmapRect());
    const pick = gradientPickAt(content, [150, 100], 3, NO_BITMAPS);
    expect(pick).toEqual({ hit: true, target: null, selection: null });
    const picked = gradientPickAt(content, [150, 100], 3, SIZES);
    expect(gradientTargetNow(content, picked.selection, null, 3, NO_BITMAPS)).toBeNull();
    expect(gradientToolKeepsSelection(content, picked.selection, 3, NO_BITMAPS)).toBe(false);
    // Uma matriz sem inversa também não tem ladrilho.
    expect(gradientPickAt(contentOf(bitmapRect(tiled({ ...START, a: 0, d: 0 }))), [150, 100], 3, SIZES).target).toBeNull();
  });

  it('o arraste muda todas as regiões com o mesmo bitmap e a mesma matriz', () => {
    // Duas regiões soltas com o mesmo bitmap e a mesma matriz e uma terceira com outra matriz.
    const fill = tiled();
    const other = tiled({ ...START, tx: 10 });
    const shape = { edges: [...rectangleShape({ left: 100, top: 80, right: 200, bottom: 160 }, fill, null).edges, ...rectangleShape({ left: 300, top: 80, right: 400, bottom: 160 }, fill, null).edges, ...rectangleShape({ left: 100, top: 200, right: 200, bottom: 300 }, other, null).edges] };
    const next = { ...START, tx: 205, ty: 175 };
    const out = retargetTiled(shape, { kind: 'fill', fill }, next);
    const at = (s: Shape, i: number) => s.edges[i * 4]!.right!.bitmap!;
    expect(at(out, 0).matrix).toEqual(next);
    expect(at(out, 1).matrix).toEqual(next);
    expect(at(out, 0)).toBe(at(out, 1));
    expect(at(out, 2).matrix).toEqual({ ...START, tx: 10 });
    // A geometria não muda; o item e a repetição ficam.
    expect(out.edges.map((e) => e.seg)).toEqual(shape.edges.map((e) => e.seg));
    expect(at(out, 0).mediaId).toBe('media-1');
    // A mesma matriz ou um preenchimento que não é de bitmap: a mesma forma.
    expect(retargetTiled(shape, { kind: 'fill', fill }, START)).toBe(shape);
    expect(retargetTiled(shape, { kind: 'fill', fill: { color: '#ff0000' } }, next)).toBe(shape);

    // No quadro: a seleção parada refeita com repainted, o conteúdo não muda; o Drawing Object recebe a matriz sem incorporar a dele.
    const content = contentOf(bitmapRect());
    const pick = gradientPickAt(content, [150, 100], 3, SIZES);
    const target = withTile(pick.target);
    const edit = applyTiledEdit(content, pick.selection, target, next);
    expect(edit.content).toBe(content);
    expect(edit.selection!.lifted.repainted).toBe(true);
    expect(edit.selection!.lifted.original.edges.every((e) => e.right?.bitmap?.matrix.tx === 205)).toBe(true);
    const el: GroupElement = { kind: 'group', drawingObject: true, shape: bitmapRect(), elements: [], matrix: { a: 1, b: 0, c: 0, d: 1, tx: 20, ty: 10 } };
    const objContent = contentOf(emptyShape(), [el]);
    const objPick = gradientPickAt(objContent, [170, 110], 3, SIZES);
    const objTarget = withTile(objPick.target);
    expect(objTarget.path).toEqual([0]);
    expect(objTarget.place).toEqual(el.matrix);
    const objEdit = applyTiledEdit(objContent, objPick.selection, objTarget, next);
    expect(objEdit.content.elements[0]!.matrix).toBe(el.matrix);
    expect(objEdit.content.elements[0]!.shape.edges.every((e) => e.right?.bitmap?.matrix.tx === 205)).toBe(true);
    expect(objEdit.selection).toBe(objPick.selection);
    // Arrastar a alça de largura pela matriz do alvo leva o novo valor para o quadro.
    const dragged = dragBitmapHandle(target.paint.kind === 'fill' ? target.paint.fill.bitmap!.matrix : START, target.tile, target.place, 'width', [40, 120]);
    expect(dragged.a).toBe(1.5);
    // O cursor: a alça sob o mouse, a pintura sob o ponto, nada fora.
    expect(gradientHoverAt(content, target, [70, 120], 1, 3)).toBe('width');
    expect(gradientHoverAt(content, target, [130, 120], 1, 3)).toBe('center');
    expect(gradientHoverAt(content, target, [250, 250], 1, 3)).toBe('paint');
    expect(gradientHoverAt(content, target, [10, 10], 1, 3)).toBeNull();
  });

  it('a alça, o eixo e o arraste valem para o bitmap e para o gradiente pelo mesmo caminho', () => {
    const content = contentOf(bitmapRect());
    const pick = gradientPickAt(content, [150, 100], 3, SIZES);
    const target = withTile(pick.target);
    // As alças do ladrilho (70,80)-(190,160): cada uma sob o mouse, nenhuma fora.
    expect(targetHandleAt(target, [70, 120], 1)).toBe('width');
    expect(targetHandleAt(target, [130, 160], 1)).toBe('height');
    expect(targetHandleAt(target, [130, 80], 1)).toBe('skewH');
    expect(targetHandleAt(target, [190, 120], 1)).toBe('skewV');
    expect(targetHandleAt(target, [250, 250], 1)).toBeNull();
    expect(tiledTargetHandles(target).center).toEqual([130, 120]);
    expect(targetAxes(target)).toEqual({ u: [1, 0], v: [0, 1] });
    // O arraste vai para a seleção com a matriz da conta (a largura 30 do original), e o de antes fica.
    const edit = applyHandleDrag(content, pick.selection, target, 'width', [40, 120]);
    const first = edit.selection!.lifted.original.edges.find((e) => e.right?.bitmap)!.right!.bitmap!;
    expect(first.matrix).toEqual({ a: 1.5, b: 0, c: 0, d: 1, tx: 220, ty: 160 });
    expect(pick.selection!.lifted.original.edges.find((e) => e.right?.bitmap)!.right!.bitmap!.matrix).toEqual(START);
    // O alvo de gradiente segue pelo caminho dele: o eixo e o perpendicular, e a alça do gradiente.
    const lin = pickTarget(linRect(), [150, 100]);
    const { axis } = gradientHandles(lin);
    expect(targetAxes(lin)).toEqual({ u: axis, v: [-axis[1], axis[0]] });
    expect(targetHandleAt(lin, gradientHandles(lin).center, 1)).toBe('center');
    const gradEdit = applyHandleDrag(contentOf(linRect()), null, lin, 'size', [40, 180]);
    expect(gradEdit).toEqual(applyGradientEdit(contentOf(linRect()), null, lin, dragGradientHandle(lin, 'size', [40, 180])));
  });
});

describe('Gradient Transform no preenchimento de hachura', () => {
  const START = { a: 1, b: 0, c: 0, d: 1, tx: 190, ty: 160 };
  /** O símbolo Hatch com o período (-10,-5)-(10,5): um retângulo de 20 x 10 centrado na origem. */
  const symbol: SymbolItem = (() => {
    const base = createDocument().timelines[0]!.layers[0]!;
    const shape = rectangleShape({ left: -10, top: -5, right: 10, bottom: 5 }, { color: '#00aa00' }, null);
    return { id: 'sym-1', name: 'Xadrez', symbolType: 'graphic', hatch: true, timeline: { name: 'Xadrez', layers: [{ ...base, keyframes: [{ ...base.keyframes[0]!, shape }] }] } };
  })();
  const BOXES = hatchBoxesOf([symbol]);
  const byPreset = (m = START): Fill => hatchFill({ source: { preset: 'grid' }, matrix: m, color: '#336699' });
  const bySymbol = (m = START): Fill => hatchFill({ source: { symbolId: 'sym-1' }, matrix: m });
  const rect = (fill: Fill): Shape => rectangleShape({ left: 100, top: 80, right: 400, bottom: 320 }, fill, null);
  const tiledOf = (t: GradientTarget | null): GradientTarget & { tile: BitmapTile } => {
    expect(t).not.toBeNull();
    expect(isTiledTarget(t!)).toBe(true);
    return t as GradientTarget & { tile: BitmapTile };
  };

  it('o clique numa hachura dá o alvo com o ladrilho do clique', () => {
    // Pronta (período 8 x 8 no canto): o ladrilho que contém o ponto no espaço do período.
    const preset = gradientPickAt(contentOf(rect(byPreset())), [150, 100], 3, NO_BITMAPS);
    expect(preset.hit).toBe(true);
    const target = tiledOf(preset.target);
    expect(target.period).toEqual({ minX: 0, minY: 0, maxX: 8, maxY: 8 });
    expect(target.tile).toEqual({ col: -5, row: -8, width: 8, height: 8 });
    expect(target.path).toEqual([]);
    expect(preset.selection!.lifted.parts.fills.size).toBeGreaterThan(0);
    // Símbolo: o período (-10,-5)-(10,5); a matriz do canto é a da hachura levada ao canto, então o ladrilho do clique é o da origem do símbolo.
    const sym = tiledOf(gradientPickAt(contentOf(rect(bySymbol())), [150, 100], 3, NO_BITMAPS, BOXES).target);
    expect(sym.period).toEqual({ minX: -10, minY: -5, maxX: 10, maxY: 5 });
    expect(sym.tile).toEqual({ col: -2, row: -6, width: 20, height: 10 });
    expect(tiledFillMatrix(sym)).toEqual({ ...START, tx: 180, ty: 155 });
    // As alças são as sete do ladrilho: a moldura do ladrilho (-2,-6) é (140,95)-(160,105).
    expect(tiledTargetHandles(sym).frame).toEqual([[140, 95], [160, 95], [160, 105], [140, 105]]);
    expect(tiledTargetHandles(sym).center).toEqual([150, 100]);
    // O ladrilho guardado vale com o período de agora; o do alvo à vista sem ponto é o do centro da caixa.
    const content = contentOf(rect(bySymbol()));
    const pick = gradientPickAt(content, [150, 100], 3, NO_BITMAPS, BOXES);
    expect(gradientTargetNow(content, pick.selection, [350, 280], 3, NO_BITMAPS, sym.tile, BOXES)?.tile).toEqual(sym.tile);
    expect(gradientTargetNow(content, pick.selection, null, 3, NO_BITMAPS, undefined, BOXES)?.period).toEqual(sym.period);
    expect(gradientToolKeepsSelection(content, pick.selection, 3, NO_BITMAPS, BOXES)).toBe(true);
    // O cursor: a alça sob o mouse, a mesma hachura sob o ponto, nada fora.
    expect(gradientHoverAt(content, sym, [150, 100], 1, 3)).toBe('center');
    expect(gradientHoverAt(content, sym, [250, 250], 1, 3)).toBe('paint');
    expect(gradientHoverAt(content, sym, [10, 10], 1, 3)).toBeNull();
    // Uma hachura de outra fonte sob o ponto não é a mesma pintura.
    const mixed = contentOf({ edges: [...rect(bySymbol()).edges, ...rectangleShape({ left: 450, top: 80, right: 500, bottom: 120 }, byPreset(), null).edges] });
    expect(gradientHoverAt(mixed, sym, [470, 100], 1, 3)).toBeNull();
  });

  it('o arraste do centro e do giro muda a matriz da hachura em todas as regiões iguais', () => {
    const fill = bySymbol();
    const other = bySymbol({ ...START, tx: 10 });
    const shape: Shape = {
      edges: [
        ...rectangleShape({ left: 100, top: 80, right: 200, bottom: 160 }, fill, null).edges,
        ...rectangleShape({ left: 300, top: 80, right: 400, bottom: 160 }, fill, null).edges,
        ...rectangleShape({ left: 100, top: 200, right: 200, bottom: 300 }, other, null).edges,
      ],
    };
    const content = contentOf(shape);
    const pick = gradientPickAt(content, [150, 100], 3, NO_BITMAPS, BOXES);
    const target = tiledOf(pick.target);
    // Centro: o ladrilho do clique vai de (150, 100) a (160, 110); a matriz anda os mesmos (10, 10) em todas as regiões iguais.
    const moved = applyHandleDrag(content, pick.selection, target, 'center', [160, 110]);
    const regions = moved.selection!.lifted.original.edges.filter((e) => e.right?.hatch).map((e) => e.right!);
    expect(regions.length).toBeGreaterThan(0);
    const matrices = new Set(regions.map((f) => JSON.stringify(f.hatch!.matrix)));
    expect([...matrices]).toContain(JSON.stringify({ ...START, tx: 200, ty: 170 }));
    // A região de outra matriz não anda.
    expect(matrices.has(JSON.stringify({ ...START, tx: 10 }))).toBe(true);
    // O mesmo Fill para as regiões iguais; a fonte e o tipo continuam.
    const first = moved.selection!.lifted.original.edges[0]!.right!;
    expect(first.hatch!.source).toEqual({ symbolId: 'sym-1' });
    expect(first.hatch).not.toHaveProperty('color');
    // Giro: o canto de cima à direita do ladrilho (160, 95) vai para baixo do centro; a matriz ganha b e c e as regiões iguais giram juntas.
    const turned = applyHandleDrag(content, pick.selection, target, 'rotate', [150, 150]);
    const turnedFills = turned.selection!.lifted.original.edges.filter((e) => e.right?.hatch).map((e) => e.right!.hatch!.matrix);
    expect(turnedFills.some((m) => m.b !== 0 && m.c !== 0)).toBe(true);
    expect(turnedFills.filter((m) => m.b !== 0).length).toBeGreaterThan(1);
    expect(turnedFills.some((m) => JSON.stringify(m) === JSON.stringify({ ...START, tx: 10 }))).toBe(true);
    // A seleção de antes e a geometria não mudam.
    expect(pick.selection!.lifted.original.edges.find((e) => e.right?.hatch)!.right!.hatch!.matrix).toEqual(START);
    expect(moved.selection!.lifted.original.edges.map((e) => e.seg)).toEqual(pick.selection!.lifted.original.edges.map((e) => e.seg));
    // Voltar a mesma matriz não muda a forma (retargetTiled devolve a mesma).
    expect(retargetTiled(shape, { kind: 'fill', fill }, tiledFillMatrix(target), target.period)).toBe(shape);
    // Drawing Object: a hachura anda sem incorporar a matriz do objeto.
    const el: GroupElement = { kind: 'group', drawingObject: true, shape: rect(fill), elements: [], matrix: { a: 1, b: 0, c: 0, d: 1, tx: 20, ty: 10 } };
    const objContent = contentOf(emptyShape(), [el]);
    const objPick = gradientPickAt(objContent, [170, 110], 3, NO_BITMAPS, BOXES);
    const objTarget = tiledOf(objPick.target);
    expect(objTarget.path).toEqual([0]);
    const objEdit = applyHandleDrag(objContent, objPick.selection, objTarget, 'center', [180, 120]);
    expect(objEdit.content.elements[0]!.matrix).toBe(el.matrix);
    expect(objEdit.content.elements[0]!.shape.edges.every((e) => e.right?.hatch?.matrix.tx === 200)).toBe(true);
  });

  it('hachura de símbolo apagado não tem alças', () => {
    const content = contentOf(rect(bySymbol()));
    // Sem o símbolo na Library (ou sem desenho nele): conta como sólido, como o bitmap sem item.
    expect(gradientPickAt(content, [150, 100], 3, NO_BITMAPS, hatchBoxesOf([]))).toEqual({ hit: true, target: null, selection: null });
    expect(gradientPickAt(content, [150, 100], 3, NO_BITMAPS)).toEqual({ hit: true, target: null, selection: null });
    const picked = gradientPickAt(content, [150, 100], 3, NO_BITMAPS, BOXES);
    expect(gradientTargetNow(content, picked.selection, null, 3, NO_BITMAPS, undefined, hatchBoxesOf([]))).toBeNull();
    expect(gradientToolKeepsSelection(content, picked.selection, 3, NO_BITMAPS, hatchBoxesOf([]))).toBe(false);
    // A pronta não depende da Library: sempre tem alças. A matriz sem inversa não tem ladrilho.
    expect(gradientPickAt(contentOf(rect(byPreset())), [150, 100], 3, NO_BITMAPS, hatchBoxesOf([])).target).not.toBeNull();
    expect(gradientPickAt(contentOf(rect(byPreset({ ...START, a: 0, d: 0 }))), [150, 100], 3, NO_BITMAPS).target).toBeNull();
  });
});

describe('as alças do ladrilho num traço com bitmap', () => {
  const matrix = { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 20 };
  const tiled = { color: '#00000000', thickness: 8, bitmap: { mediaId: 'media-1', matrix } };
  const other = { color: '#ff0000', thickness: 2 };
  const sizes = () => ({ width: 120, height: 80 });

  it('o alvo é o ladrilho sob o clique, o arraste muda só esse traço e uma aresta de outro traço fica intacta', () => {
    const shape: Shape = { edges: [...rectangleShape({ left: 100, top: 100, right: 300, bottom: 200 }, null, tiled).edges, ...rectangleShape({ left: 500, top: 100, right: 600, bottom: 200 }, null, other).edges] };
    const content = contentOf(shape);
    const pick = gradientPickAt(content, [250, 100], 2, sizes);
    const target = pick.target!;
    expect(target.paint.kind).toBe('stroke');
    expect(isTiledTarget(target)).toBe(true);
    expect(target.tile).toEqual(bitmapTileAt(matrix, sizes(), [250, 100]));
    const next = { ...matrix, tx: 40 };
    const out = retargetTiled(shape, target.paint, next);
    expect(out.edges[0]!.stroke!.bitmap!.matrix).toEqual(next);
    expect(out.edges[4]).toBe(shape.edges[4]);
    expect(retargetTiled(shape, target.paint, matrix)).toBe(shape);
  });
});
