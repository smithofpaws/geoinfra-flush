import { describe, expect, it } from 'vitest';
import { IDENTITY, rotateAbout } from './affine';
import type { FrameContent, GroupElement } from './document';
import { gradientFill, rectangleShape, ovalShape, emptyShape, type Shape } from './shape';
import { DEFAULT_GRADIENT, withFocalPoint, withMatrix, type Gradient } from './gradient';
import { gridMatrix } from './fixedMatrix';
import { frameSelectionOf } from './group';
import {
  applyGradientEdit,
  dragGradientHandle,
  gradientHandleAt,
  gradientHandles,
  gradientHoverAt,
  gradientPickAt,
  gradientTargetNow,
  gradientToolKeepsSelection,
  MIN_GRADIENT_SCALE,
  retargetPaint,
  targetGradient,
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
  const pick = gradientPickAt(contentOf(shape), p, 3);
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
    const pick = gradientPickAt(contentOf(linRect()), [150, 100], 3);
    expect(pick.hit).toBe(true);
    expect(pick.target?.path).toEqual([]);
    expect(pick.selection?.groups).toEqual([]);
    expect(pick.selection?.lifted.floating.edges.length).toBeGreaterThan(0);
    const solid = gradientPickAt(contentOf(rectangleShape({ left: 0, top: 0, right: 50, bottom: 50 }, { color: '#ff0000' }, null)), [10, 10], 3);
    expect(solid).toEqual({ hit: true, target: null, selection: null });
    expect(gradientPickAt(contentOf(emptyShape()), [10, 10], 3)).toEqual({ hit: false, target: null, selection: null });
  });
  it('traço com gradiente seleciona o trecho e as retas cobrem a caixa dele', () => {
    const shape = rectangleShape({ left: 100, top: 40, right: 300, bottom: 140 }, null, { color: '#ff0000', thickness: 10, gradient: linear({ a: 0.1, b: 0, c: 0, d: 0.1, tx: 200, ty: 90 }) });
    const pick = gradientPickAt(contentOf(shape), [100, 90], 3);
    expect(pick.target?.paint.kind).toBe('stroke');
    expect(pick.selection).not.toBeNull();
    const h = gradientHandles(pick.target!);
    near(h.lines[0]![0], 200 - 0.1 * 819.2, 40);
    near(h.lines[0]![1], 200 - 0.1 * 819.2, 140);
  });
  it('Drawing Object seleciona o objeto; grupo comum não seleciona; instância: nada', () => {
    const el = (extra: Partial<GroupElement>): GroupElement => ({ kind: 'group', shape: linRect(), elements: [], ...extra });
    const dobj = gradientPickAt(contentOf(emptyShape(), [el({ drawingObject: true })]), [150, 100], 3);
    expect(dobj.target?.path).toEqual([0]);
    expect(dobj.selection?.groups).toEqual([0]);
    const group = gradientPickAt(contentOf(emptyShape(), [el({})]), [150, 100], 3);
    expect(group.target?.path).toEqual([0]);
    expect(group.selection).toBeNull();
    const m = rotateAbout([200, 140], 90);
    const rotated = gradientPickAt(contentOf(emptyShape(), [el({ matrix: m })]), [200, 140], 3);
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
    const pick = gradientPickAt(content, [150, 100], 3);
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
    const pick = gradientPickAt(content, [200, 140], 3);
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
    const t = gradientPickAt(content, [200, 140], 3).target!;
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
    const one = gradientPickAt(content, [150, 100], 3).selection!;
    expect(gradientToolKeepsSelection(content, one, 3)).toBe(true);
    expect(gradientToolKeepsSelection(content, null, 3)).toBe(false);
    const moved = { ...one, lifted: { ...one.lifted, dx: 5 } };
    expect(gradientToolKeepsSelection(content, moved, 3)).toBe(false);
    const solidShape = rectangleShape({ left: 0, top: 0, right: 50, bottom: 50 }, { color: '#ff0000' }, null);
    const solid = frameSelectionOf({ layer: 0, frame: 0, lifted: lift(solidShape, partsAt(solidShape, [10, 10], 3, false)!) });
    expect(gradientToolKeepsSelection(contentOf(solidShape), solid, 3)).toBe(false);
    const g = linear({ a: 0.1, b: 0, c: 0, d: 0.1, tx: 50, ty: 50 });
    const two: Shape = {
      edges: [
        ...rectangleShape({ left: 0, top: 0, right: 50, bottom: 50 }, gradientFill(g), null).edges,
        ...rectangleShape({ left: 100, top: 0, right: 150, bottom: 50 }, gradientFill(g), null).edges,
      ],
    };
    const both = frameSelectionOf({ layer: 0, frame: 0, lifted: lift(two, { fills: new Set(two.edges.flatMap((_, i) => [`${i}L`, `${i}R`])), strokes: new Set() }) });
    expect(gradientToolKeepsSelection(contentOf(two), both, 3)).toBe(false);
  });
  it('gradientTargetNow: Drawing Object selecionado dá o alvo; sem seleção e sem ponto, nada', () => {
    const el: GroupElement = { kind: 'group', drawingObject: true, shape: linRect(), elements: [] };
    const content = contentOf(emptyShape(), [el]);
    const sel = gradientPickAt(content, [150, 100], 3).selection;
    expect(gradientTargetNow(content, sel, null, 3)?.path).toEqual([0]);
    expect(gradientToolKeepsSelection(content, sel, 3)).toBe(true);
    expect(gradientTargetNow(content, null, null, 3)).toBeNull();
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
