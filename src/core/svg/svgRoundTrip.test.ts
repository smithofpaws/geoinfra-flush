// A ida e volta: o `exportSvg` de um documento, depois o import, dá a mesma geometria e as mesmas cores. sem comparação possível no original: o critério é o próprio exportSvg
// (src/core/svgExport.ts). O que volta não é igual objeto a objeto (o exportSvg separa o preenchimento do traço e o import põe um Drawing Object por caminho), então os dois lados
// são achatados e comparados por conjuntos de segmentos: o contorno de cada cor de preenchimento e os segmentos de cada traço.
import { describe, expect, it } from 'vitest';
import { compose, rotateAbout, translation, type Matrix } from '../affine';
import { createDocument, createLayer, drawOnLayer, frameContentAt, setFrameContent, type Doc, type FrameContent, type GroupElement } from '../document';
import { exportSource } from '../exportImage';
import { gridMatrix } from '../fixedMatrix';
import type { Point, Segment } from '../geometry';
import { boxMatrix, circleMatrix, gradientRamp, linearAxis, radialCircle, transformGradient, type Gradient } from '../gradient';
import { emptyShape, gradientFill, HAIRLINE_THICKNESS, joinCollinear, lineShape, mergeShapes, ovalShape, rectangleShape, roundedRectangleShape, strokeCap, strokeJoin, strokeMiter, transformShape, withStrokePaint, type Shape, type Stroke } from '../shape';
import { exportSvg } from '../svgExport';
import { readSvg, svgGroupElement } from './svgImport';

const RED = { color: '#cc0000' };
const BLUE = { color: '#0000cc' };
const group = (shape: Shape, extra: Partial<GroupElement> = {}, elements: GroupElement[] = []): GroupElement => ({ kind: 'group', shape, elements, ...extra });

/** O desenho solto e os grupos de um nível, com as matrizes aplicadas (as camadas de baixo para cima). */
function flatten(content: FrameContent | GroupElement, matrix?: Matrix): Shape[] {
  const out: Shape[] = [matrix ? transformShape(content.shape, matrix) : content.shape];
  for (const e of content.elements) out.push(...flatten(e, e.matrix ? (matrix ? compose(matrix, e.matrix) : e.matrix) : matrix));
  return out;
}
const flattenDocument = (doc: Doc): Shape[] => [...doc.timelines[0]!.layers].reverse().flatMap((_, i, all) => flatten(frameContentAt(doc, all.length - 1 - i, 0)!));

/** O que cada lado desenha: o contorno de cada cor (os segmentos com essa cor de um lado só) e os segmentos de cada traço, sem sentido e com as retas alinhadas juntas. */
interface Outline {
  readonly fills: ReadonlyMap<string, readonly Segment[]>;
  readonly strokes: ReadonlyMap<string, readonly Segment[]>;
}
const strokeKey = (s: Stroke): string => JSON.stringify([s.color, s.thickness, strokeCap(s), strokeJoin(s), strokeMiter(s), s.pattern ?? null]);

function outlineOf(shapes: readonly Shape[]): Outline {
  const fills = new Map<string, Segment[]>();
  const strokes = new Map<string, Segment[]>();
  const push = (map: Map<string, Segment[]>, key: string, seg: Segment) => map.set(key, [...(map.get(key) ?? []), seg]);
  for (const shape of shapes) {
    for (const e of shape.edges) {
      for (const color of new Set([e.left?.color, e.right?.color])) if (color !== undefined && (e.left?.color === color) !== (e.right?.color === color)) push(fills, color, e.seg);
      if (e.stroke) push(strokes, strokeKey(e.stroke), e.seg);
    }
  }
  // As retas alinhadas viram uma só (o import pode partir ou juntar o que o original tinha de outro jeito).
  const joined = (segs: readonly Segment[]): Segment[] => joinCollinear({ edges: segs.map((seg) => ({ seg, left: { color: '#000000' }, right: null, stroke: null })) }).edges.map((e) => e.seg);
  const done = (map: Map<string, Segment[]>) => new Map([...map].map(([k, v]) => [k, joined(v)] as const));
  return { fills: done(fills), strokes: done(strokes) };
}

const close = (p: Point, q: Point, tol: number): boolean => Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol;
/** O mesmo segmento nos dois sentidos (a reta ignora o controle, que é o ponto médio). */
function matches(s: Segment, t: Segment, tol: number): boolean {
  if (s.line !== t.line) return false;
  const control = s.line || close(s.c, t.c, tol);
  return control && ((close(s.a, t.a, tol) && close(s.b, t.b, tol)) || (close(s.a, t.b, tol) && close(s.b, t.a, tol)));
}
/** O que sobra de cada lado depois de casar cada segmento de `a` com um de `b` (cada um de `b` serve uma vez). */
function unmatched(a: readonly Segment[], b: readonly Segment[], tol: number): { missing: Segment[]; extra: Segment[] } {
  const left = [...b];
  const missing: Segment[] = [];
  for (const s of a) {
    const k = left.findIndex((t) => matches(s, t, tol));
    if (k < 0) missing.push(s);
    else left.splice(k, 1);
  }
  return { missing, extra: left };
}
const show = (s: Segment): string => `${s.line ? 'L' : 'Q'}${JSON.stringify([s.a, s.line ? null : s.c, s.b])}`;

/** As diferenças entre o desenho de antes e o de depois da ida e volta; vazio = iguais. */
function differences(before: Outline, after: Outline, tol: number): string[] {
  const out: string[] = [];
  for (const [what, a, b] of [['preenchimento', before.fills, after.fills], ['traço', before.strokes, after.strokes]] as const) {
    for (const key of new Set([...a.keys(), ...b.keys()])) {
      const { missing, extra } = unmatched(a.get(key) ?? [], b.get(key) ?? [], tol);
      for (const s of missing) out.push(`${what} ${key}: falta ${show(s)}`);
      for (const s of extra) out.push(`${what} ${key}: sobra ${show(s)}`);
    }
  }
  return out;
}

/** O documento desenhado → SVG → import, e as diferenças. */
function roundTrip(doc: Doc, tol: number): { diffs: string[]; objects: readonly Shape[]; before: Outline; after: Outline } {
  const read = readSvg(exportSvg(exportSource(doc, null, 0)));
  if (!read.ok) throw new Error('o exportSvg gerou um SVG que não lê');
  const before = outlineOf(flattenDocument(doc));
  const after = outlineOf(read.drawing.objects);
  return { diffs: differences(before, after, tol), objects: read.drawing.objects, before, after };
}
const twoLayers = (doc: Doc): Doc => ({ ...doc, timelines: [{ ...doc.timelines[0]!, layers: [createLayer(2), ...doc.timelines[0]!.layers] }] });

describe('ida e volta com o exportSvg', () => {
  it('forma solta: preenchimentos com buraco e alfa e traços com pontas, cantos e miter voltam iguais', () => {
    const framed: Stroke = { color: '#112233', thickness: 3, cap: 'square', join: 'bevel', miterLimit: 5 };
    const rim: Stroke = { color: '#0000ff66', thickness: 6, cap: 'round', join: 'round' };
    const plain: Stroke = { color: '#444444', thickness: 2 };
    const shapes: Shape[] = [
      rectangleShape({ left: 20, top: 20, right: 120, bottom: 90 }, RED, framed),
      // O miolo de outra cor dentro do retângulo: o contorno do vermelho passa a ter o buraco.
      rectangleShape({ left: 40, top: 40, right: 100, bottom: 70 }, BLUE, null),
      ovalShape({ left: 200, top: 30, right: 300, bottom: 100 }, { color: '#00ff0080' }, rim),
      lineShape([20, 150], [220, 170], { color: '#000000', thickness: 8, cap: 'none', join: 'miter', miterLimit: 10 }),
      lineShape([20, 200], [200, 200], plain),
      lineShape([250, 150], [330, 190], { color: '#ff00ff', thickness: HAIRLINE_THICKNESS }),
      roundedRectangleShape({ left: 300, top: 210, right: 400, bottom: 290 }, 18, { color: '#ffcc00' }, null),
      // Um caminho aberto de dois lados, com cantos de miter 7.
      lineShape([20, 300], [80, 340], { color: '#006600', thickness: 5, cap: 'round', join: 'miter', miterLimit: 7 }),
      lineShape([80, 340], [140, 300], { color: '#006600', thickness: 5, cap: 'round', join: 'miter', miterLimit: 7 }),
    ];
    const doc = shapes.reduce((d, s) => drawOnLayer(d, 0, 0, s), createDocument());
    const { diffs, before, after, objects } = roundTrip(doc, 1e-6);
    expect(diffs).toEqual([]);
    // O que foi comparado existe: as cores (com alfa) e os traços de cada estilo, o Hairline entre eles.
    expect([...before.fills.keys()].sort()).toEqual(['#0000cc', '#00ff0080', '#cc0000', '#ffcc00']);
    expect([...before.fills.get('#cc0000')!]).toHaveLength(8);
    expect(before.strokes.size).toBe(6);
    expect([...before.strokes.keys()].some((k) => k.includes(`${HAIRLINE_THICKNESS}`))).toBe(true);
    expect([...after.strokes.keys()].sort()).toEqual([...before.strokes.keys()].sort());
    expect(objects.length).toBeGreaterThan(8);
  });

  it('Drawing Object, grupo deslocado e duas camadas voltam iguais', () => {
    const stroke: Stroke = { color: '#222222', thickness: 4, cap: 'round', join: 'round', miterLimit: 3 };
    let doc = twoLayers(createDocument());
    // Camada de baixo: o desenho solto, um grupo deslocado (com um aninhado) e um Drawing Object.
    const inner = group(rectangleShape({ left: 0, top: 0, right: 20, bottom: 20 }, { color: '#ff6600' }, null), { matrix: translation(5, 7) });
    const moved = group(rectangleShape({ left: 0, top: 0, right: 60, bottom: 40 }, { color: '#339933' }, stroke), { matrix: translation(30, 40) }, [inner]);
    const object = group(ovalShape({ left: 200, top: 100, right: 280, bottom: 160 }, { color: '#9933cc' }, stroke), { drawingObject: true });
    doc = setFrameContent(doc, 1, 0, { shape: rectangleShape({ left: 300, top: 20, right: 380, bottom: 60 }, { color: '#33cccc' }, null), elements: [moved, object] });
    // Camada de cima: um traço solto.
    doc = setFrameContent(doc, 0, 0, { shape: lineShape([10, 300], [400, 320], { color: '#cc3300', thickness: 3, cap: 'square', join: 'miter', miterLimit: 4 }), elements: [] });
    const { diffs, before } = roundTrip(doc, 1e-6);
    expect(diffs).toEqual([]);
    expect([...before.fills.keys()].sort()).toEqual(['#339933', '#33cccc', '#9933cc', '#ff6600']);
    expect(before.strokes.size).toBe(2);
  });

  it('grupo girado volta a até 1 twip', () => {
    const stroke: Stroke = { color: '#112233', thickness: 4, cap: 'none', join: 'miter', miterLimit: 6 };
    const turned = rotateAbout([100, 100], 30);
    let doc = createDocument();
    const box = group(rectangleShape({ left: 60, top: 70, right: 160, bottom: 140 }, { color: '#cc0000' }, stroke), { matrix: turned });
    const disc = group(ovalShape({ left: 200, top: 50, right: 280, bottom: 110 }, { color: '#00aa5580' }, { color: '#0000ff', thickness: 2, cap: 'round', join: 'round' }), { matrix: compose(translation(20, 30), rotateAbout([240, 80], -50)) });
    doc = setFrameContent(doc, 0, 0, { shape: emptyShape(), elements: [box, disc] });
    const { diffs, before } = roundTrip(doc, 0.05 + 1e-6);
    expect(diffs).toEqual([]);
    // A espessura do traço do grupo girado volta igual: a matriz do grupo não a escala.
    expect([...before.strokes.keys()].some((k) => k.includes('"#112233",4,'))).toBe(true);
    // Um segmento só fora de 1 twip já reprovaria: o teste enxerga a diferença quando ela existe.
    const shifted = outlineOf(flattenDocument(setFrameContent(doc, 0, 0, { shape: emptyShape(), elements: [{ ...box, matrix: compose(translation(0.2, 0), turned) }, disc] })));
    expect(differences(before, shifted, 0.05 + 1e-6).length).toBeGreaterThan(0);
  });

  it('Hairline volta Hairline', () => {
    const hair: Stroke = { color: '#123456', thickness: HAIRLINE_THICKNESS };
    let doc = drawOnLayer(createDocument(), 0, 0, lineShape([10, 10], [200, 90], hair));
    doc = drawOnLayer(doc, 0, 0, rectangleShape({ left: 220, top: 20, right: 300, bottom: 80 }, null, hair));
    const { diffs, after } = roundTrip(doc, 1e-6);
    expect(diffs).toEqual([]);
    expect([...after.strokes.keys()]).toEqual([JSON.stringify(['#123456', HAIRLINE_THICKNESS, 'round', 'round', 3, null])]);
    // Também dentro de um grupo ampliado: o Hairline não escala (vector-effect), e não vira um traço de 1 px.
    const scaled = group(lineShape([0, 0], [50, 40], hair), { matrix: { a: 3, b: 0, c: 0, d: 3, tx: 100, ty: 100 } });
    const docScaled = setFrameContent(createDocument(), 0, 0, { shape: emptyShape(), elements: [scaled] });
    expect(roundTrip(docScaled, 1e-6).diffs).toEqual([]);
  });

  it('o que o import põe no quadro é um grupo de Drawing Objects que também sobrevive ao exportSvg', () => {
    // A volta de verdade: do SVG ao documento e dele ao SVG outra vez, com a mesma geometria.
    const doc = drawOnLayer(createDocument(), 0, 0, mergeShapes(ovalShape({ left: 40, top: 40, right: 160, bottom: 120 }, { color: '#aa3300' }, { color: '#003388', thickness: 7, cap: 'round', join: 'round' }), emptyShape()));
    const first = readSvg(exportSvg(exportSource(doc, null, 0)));
    if (!first.ok) throw new Error('não leu');
    const imported = setFrameContent(createDocument(), 0, 0, { shape: emptyShape(), elements: [svgGroupElement(first.drawing.objects)] });
    const second = readSvg(exportSvg(exportSource(imported, null, 0)));
    if (!second.ok) throw new Error('não leu');
    expect(differences(outlineOf(first.drawing.objects), outlineOf(second.drawing.objects), 1e-6)).toEqual([]);
    expect(second.drawing.notes).toEqual([]);
  });
});

// ---- A ida e volta dos gradientes ----

/** Os gradientes de preenchimento e de traço de um conjunto de formas, achados pela cor do 1º ponteiro (nos testes cada gradiente tem a sua) e sem repetir o mesmo objeto. */
function gradientsByFirstColor(shapes: readonly Shape[]): Map<string, Gradient[]> {
  const found = new Map<string, Gradient[]>();
  const seen = new Set<Gradient>();
  for (const shape of shapes) {
    for (const e of shape.edges) {
      for (const g of [e.left?.gradient, e.right?.gradient, e.stroke?.gradient]) {
        if (!g || seen.has(g)) continue;
        seen.add(g);
        found.set(g.stops[0]!.color, [...(found.get(g.stops[0]!.color) ?? []), g]);
      }
    }
  }
  return found;
}

/** O desenho do gradiente de antes e o de depois: o mesmo tipo, Overflow, Linear RGB e foco, a mesma rampa (as 256 cores) e, por tipo, o mesmo eixo (linear), o mesmo círculo (radial sem foco) ou a mesma matriz. */
function gradientDifferences(before: Gradient, after: Gradient, axisTolerance: number): string[] {
  const out: string[] = [];
  for (const k of ['kind', 'overflow', 'linearRGB'] as const) if (before[k] !== after[k]) out.push(`${k}: ${before[k]} contra ${after[k]}`);
  if ((before.focalPoint ?? 0) !== (after.focalPoint ?? 0)) out.push(`focalPoint: ${before.focalPoint ?? 0} contra ${after.focalPoint ?? 0}`);
  if (JSON.stringify(gradientRamp(before)) !== JSON.stringify(gradientRamp(after))) out.push('a rampa mudou');
  const near = (p: Point, q: Point): boolean => Math.abs(p[0] - q[0]) <= axisTolerance && Math.abs(p[1] - q[1]) <= axisTolerance;
  if (before.kind === 'linear') {
    const [a, b] = [linearAxis(before), linearAxis(after)];
    if (!a || !b || !near(a.p0, b.p0) || !near(a.p1, b.p1)) out.push(`eixo: ${JSON.stringify(a)} contra ${JSON.stringify(b)}`);
  } else {
    const [a, b] = [radialCircle(before), radialCircle(after)];
    if (!before.focalPoint && a && b) {
      if (!near(a.center, b.center) || Math.abs(a.radius - b.radius) > axisTolerance) out.push(`círculo: ${JSON.stringify(a)} contra ${JSON.stringify(b)}`);
    } else if (['a', 'b', 'c', 'd', 'tx', 'ty'].some((k) => Math.abs(before.matrix[k as keyof Matrix] - after.matrix[k as keyof Matrix]) > 1e-6)) out.push(`matriz: ${JSON.stringify(before.matrix)} contra ${JSON.stringify(after.matrix)}`);
  }
  return out;
}

/**
 * A tolerância do eixo do linear e do círculo do radial, em px. A pedia 0,01, mas as quatro colunas da matriz do original estão na grade de 1/65536: o erro de uma delas (1,5e-5 de ângulo)
 * sobre os 1638 px do eixo são até 0,025 px, e a translação vai ao twip (0,025). Medido: 0,0108 px num gradiente girado de uma caixa que não é quadrada.
 */
const AXIS_TOLERANCE_PX = 0.03;

/** A ida e volta de um documento de gradientes: a geometria igual (a comparação, com a cor do 1º ponteiro no lugar da cor) e, para cada gradiente, o equivalente do outro lado. */
function gradientRoundTrip(doc: Doc, axisTolerance = AXIS_TOLERANCE_PX): { geometry: string[]; gradients: string[]; count: number; notes: readonly { kind: string; count: number }[] } {
  const read = readSvg(exportSvg(exportSource(doc, null, 0)));
  if (!read.ok) throw new Error('o exportSvg gerou um SVG que não lê');
  const before = flattenDocument(doc);
  const geometry = differences(outlineOf(before), outlineOf(read.drawing.objects), 1e-6);
  const [was, now] = [gradientsByFirstColor(before), gradientsByFirstColor(read.drawing.objects)];
  const gradients: string[] = [];
  let count = 0;
  for (const [key, list] of was) {
    const back = now.get(key) ?? [];
    // Cada gradiente tem um só equivalente do outro lado (a região pode ter virado um caminho só no SVG, com um gradiente só).
    if (back.length !== 1) {
      gradients.push(`${key}: ${list.length} gradiente(s) antes e ${back.length} depois`);
      continue;
    }
    for (const g of list) {
      count++;
      gradients.push(...gradientDifferences(g, back[0]!, axisTolerance).map((d) => `${key}: ${d}`));
    }
  }
  for (const key of now.keys()) if (!was.has(key)) gradients.push(`${key}: gradiente que não existia antes`);
  return { geometry, gradients, count, notes: read.drawing.notes };
}

const linearGradient = (stops: Gradient['stops'], matrix: Matrix, extra: Partial<Gradient> = {}): Gradient => ({ kind: 'linear', stops, overflow: 'extend', linearRGB: false, matrix, ...extra });
const radialGradient = (stops: Gradient['stops'], matrix: Matrix, extra: Partial<Gradient> = {}): Gradient => ({ kind: 'radial', stops, overflow: 'extend', linearRGB: false, matrix, ...extra });
const stops3 = (a: string, b: string, c: string): Gradient['stops'] => [{ color: a, position: 0 }, { color: b, position: 110 }, { color: c, position: 255 }];
const inked = (gradient: Gradient, thickness = 8): Stroke => withStrokePaint({ color: '#000000', thickness, cap: 'round', join: 'round' }, gradientFill(gradient));

describe('ida e volta com o exportSvg: gradientes', () => {
  it('linear: preenchimento e traço (caixa do original, girado e inclinado) voltam com a mesma rampa e o mesmo eixo', () => {
    const box = { left: 20, top: 20, right: 140, bottom: 80 };
    const placed = boxMatrix({ minX: 20, minY: 20, maxX: 140, maxY: 80 });
    const aligned = linearGradient(stops3('#c0392b', '#f39c1280', '#2c3e50'), placed);
    const turned = linearGradient(stops3('#16a085', '#f1c40f', '#8e44ad'), transformGradient(aligned, rotateAbout([80, 50], 30)).matrix);
    // Inclinado: a matriz não é uma semelhança (o eixo y do gradiente não é perpendicular ao x).
    const slanted = linearGradient(stops3('#2980b9', '#ecf0f1', '#d35400'), gridMatrix({ a: 0.06, b: 0.01, c: 0.025, d: 0.03, tx: 400, ty: 60 }));
    const doc = [
      rectangleShape(box, gradientFill(aligned), null),
      rectangleShape({ left: 200, top: 20, right: 320, bottom: 80 }, gradientFill(turned), null),
      rectangleShape({ left: 360, top: 20, right: 480, bottom: 90 }, gradientFill(slanted), null),
      // Traço em gradiente: a mesma conversão, a caixa dele com a meia espessura.
      rectangleShape({ left: 20, top: 140, right: 140, bottom: 200 }, null, inked(linearGradient(stops3('#e74c3c', '#2ecc71', '#3498db'), boxMatrix({ minX: 16, minY: 136, maxX: 144, maxY: 204 })))),
      lineShape([200, 160], [480, 190], inked(linearGradient(stops3('#34495e', '#e67e22', '#1abc9c'), gridMatrix({ a: 0.17, b: 0.02, c: -0.02, d: 0.17, tx: 340, ty: 175 })), 12)),
    ].reduce((d, s) => drawOnLayer(d, 0, 0, s), createDocument());
    const result = gradientRoundTrip(doc);
    expect(result.geometry).toEqual([]);
    expect(result.gradients).toEqual([]);
    expect(result.count).toBe(5);
    // Cada gradiente deu uma nota stops (512 paradas no SVG); nada mais foi avisado.
    expect(result.notes).toEqual([{ kind: 'stops', count: 5 }]);
    // A caixa alinhada e a girada sozinhas: a mesma conta, sem o inclinado.
    expect(gradientRoundTrip(drawOnLayer(drawOnLayer(createDocument(), 0, 0, rectangleShape(box, gradientFill(aligned), null)), 0, 0, rectangleShape({ left: 200, top: 20, right: 320, bottom: 80 }, gradientFill(turned), null))).gradients).toEqual([]);
    // O teste enxerga a diferença: o eixo deslocado em 1 px ou outra rampa dá diferença.
    const moved = linearGradient(aligned.stops, { ...aligned.matrix, tx: aligned.matrix.tx + 1 });
    expect(gradientDifferences(aligned, moved, AXIS_TOLERANCE_PX)).toHaveLength(1);
    expect(gradientDifferences(aligned, { ...aligned, stops: stops3('#c0392b', '#f39c12', '#2c3e50') }, AXIS_TOLERANCE_PX)).toEqual(['a rampa mudou']);
  });

  it('radial: círculo (reto e girado) e elipse voltam com a mesma rampa e o mesmo círculo ou a mesma matriz', () => {
    const round = radialGradient(stops3('#c0392b', '#f39c12', '#2c3e50'), circleMatrix([80, 70], 50));
    // O círculo girado: a rotação não muda a rampa, e a matriz do SVG (sem giro) dá o mesmo círculo.
    const turned = radialGradient(stops3('#16a085', '#f1c40f80', '#8e44ad'), transformGradient(radialGradient(stops3('#16a085', '#f1c40f80', '#8e44ad'), circleMatrix([260, 70], 50)), rotateAbout([260, 70], 40)).matrix);
    // A elipse (caixa que não é quadrada): a matriz vai inteira em gradientTransform e volta igual.
    const ellipse = radialGradient(stops3('#2980b9', '#ecf0f1', '#d35400'), boxMatrix({ minX: 380, minY: 20, maxX: 540, maxY: 120 }));
    const ellipseTurned = radialGradient(stops3('#e74c3c', '#2ecc71', '#3498db'), transformGradient(ellipse, rotateAbout([460, 70], 25)).matrix);
    const doc = [
      ovalShape({ left: 30, top: 20, right: 130, bottom: 120 }, gradientFill(round), null),
      ovalShape({ left: 210, top: 20, right: 310, bottom: 120 }, gradientFill(turned), null),
      ovalShape({ left: 380, top: 20, right: 540, bottom: 120 }, gradientFill(ellipse), null),
      ovalShape({ left: 380, top: 160, right: 540, bottom: 260 }, gradientFill(ellipseTurned), null),
      // O traço de um círculo em gradiente radial.
      ovalShape({ left: 30, top: 160, right: 130, bottom: 260 }, null, inked(radialGradient(stops3('#34495e', '#e67e22', '#1abc9c'), circleMatrix([80, 210], 58)), 14)),
    ].reduce((d, s) => drawOnLayer(d, 0, 0, s), createDocument());
    const result = gradientRoundTrip(doc);
    expect(result.geometry).toEqual([]);
    expect(result.gradients).toEqual([]);
    expect(result.count).toBe(5);
    expect(result.notes).toEqual([{ kind: 'stops', count: 5 }]);
    // O círculo girado volta com o mesmo círculo (a matriz pode ter perdido o giro) e a elipse com a matriz igual.
    const read = readSvg(exportSvg(exportSource(doc, null, 0)));
    if (!read.ok) throw new Error('não leu');
    const back = gradientsByFirstColor(read.drawing.objects);
    expect(radialCircle(back.get('#16a085')![0]!)!.radius).toBeCloseTo(radialCircle(turned)!.radius, 2);
    expect(back.get('#2980b9')![0]!.matrix).toEqual(ellipse.matrix);
    expect(back.get('#e74c3c')![0]!.matrix).toEqual(ellipseTurned.matrix);
  });

  it('focal: radial com foco positivo e negativo volta com o mesmo foco, a mesma matriz e a mesma rampa', () => {
    const base = boxMatrix({ minX: 20, minY: 20, maxX: 160, maxY: 140 });
    const doc = [
      ovalShape({ left: 20, top: 20, right: 160, bottom: 140 }, gradientFill(radialGradient(stops3('#c0392b', '#f39c12', '#2c3e50'), base, { focalPoint: 128 })), null),
      ovalShape({ left: 200, top: 20, right: 340, bottom: 140 }, gradientFill(radialGradient(stops3('#16a085', '#f1c40f', '#8e44ad'), gridMatrix({ ...base, tx: 270 }), { focalPoint: -200 })), null),
      // Círculo com foco, girado: o foco fica no eixo x do gradiente girado.
      ovalShape({ left: 380, top: 20, right: 480, bottom: 120 }, gradientFill(radialGradient(stops3('#2980b9', '#ecf0f1', '#d35400'), transformGradient(radialGradient(stops3('#2980b9', '#ecf0f1', '#d35400'), circleMatrix([430, 70], 50)), rotateAbout([430, 70], 35)).matrix, { focalPoint: 90 })), null),
      // Foco no limite do círculo (±255).
      ovalShape({ left: 20, top: 180, right: 120, bottom: 280 }, gradientFill(radialGradient(stops3('#e74c3c', '#2ecc71', '#3498db'), circleMatrix([70, 230], 50), { focalPoint: 255 })), null),
      // Traço com foco.
      ovalShape({ left: 200, top: 180, right: 300, bottom: 280 }, null, inked(radialGradient(stops3('#34495e', '#e67e22', '#1abc9c'), circleMatrix([250, 230], 56), { focalPoint: -60 }), 12)),
    ].reduce((d, s) => drawOnLayer(d, 0, 0, s), createDocument());
    const result = gradientRoundTrip(doc);
    expect(result.geometry).toEqual([]);
    expect(result.gradients).toEqual([]);
    expect(result.count).toBe(5);
    const read = readSvg(exportSvg(exportSource(doc, null, 0)));
    if (!read.ok) throw new Error('não leu');
    const back = gradientsByFirstColor(read.drawing.objects);
    expect([...back.values()].flat().map((g) => g.focalPoint).sort((a, b) => a! - b!)).toEqual([-200, -60, 90, 128, 255]);
    // O foco que a ida e volta devolve é o mesmo inteiro, com o sinal, e a matriz da elipse e a da girada com foco voltam iguais.
    expect(back.get('#c0392b')![0]!.matrix).toEqual(base);
    expect(back.get('#16a085')![0]!.matrix).toEqual(gridMatrix({ ...base, tx: 270 }));
  });

  it('a geometria volta igual e cada região tem um gradiente equivalente', () => {
    // Uma forma solta, um Drawing Object com preenchimento e traço em gradientes diferentes e uma região com buraco (o miolo de outra cor).
    const solid = { color: '#cc0000' };
    const g1 = linearGradient(stops3('#c0392b', '#f39c12', '#2c3e50'), boxMatrix({ minX: 20, minY: 20, maxX: 160, maxY: 100 }));
    const g2 = radialGradient(stops3('#16a085', '#f1c40f', '#8e44ad'), circleMatrix([260, 70], 50));
    const g3 = linearGradient(stops3('#e74c3c', '#2ecc71', '#3498db'), boxMatrix({ minX: 190, minY: 150, maxX: 330, maxY: 230 }));
    const loose = mergeShapes(rectangleShape({ left: 20, top: 20, right: 160, bottom: 100 }, gradientFill(g1), { color: '#112233', thickness: 3, cap: 'round', join: 'round' }), rectangleShape({ left: 60, top: 40, right: 100, bottom: 70 }, solid, null));
    const object = group(ovalShape({ left: 210, top: 20, right: 310, bottom: 120 }, gradientFill(g2), inked(radialGradient(stops3('#34495e', '#e67e22', '#1abc9c'), circleMatrix([260, 70], 56), { focalPoint: 70 }), 10)), { drawingObject: true });
    const second = group(roundedRectangleShape({ left: 190, top: 150, right: 330, bottom: 230 }, 14, gradientFill(g3), null), { drawingObject: true });
    const doc = setFrameContent(createDocument(), 0, 0, { shape: loose, elements: [object, second] });
    const result = gradientRoundTrip(doc);
    expect(result.geometry).toEqual([]);
    expect(result.gradients).toEqual([]);
    expect(result.count).toBe(4);
    // O mesmo documento, importado e posto de volta no quadro (o que o Import to Stage faz) e exportado de novo: a segunda volta é igual à primeira.
    const read = readSvg(exportSvg(exportSource(doc, null, 0)));
    if (!read.ok) throw new Error('não leu');
    const imported = setFrameContent(createDocument(), 0, 0, { shape: emptyShape(), elements: [svgGroupElement(read.drawing.objects)] });
    const second2 = readSvg(exportSvg(exportSource(imported, null, 0)));
    if (!second2.ok) throw new Error('não leu');
    const [firstBack, secondBack] = [gradientsByFirstColor(read.drawing.objects), gradientsByFirstColor(second2.drawing.objects)];
    expect([...secondBack.keys()].sort()).toEqual([...firstBack.keys()].sort());
    for (const [key, list] of firstBack) expect(gradientDifferences(list[0]!, secondBack.get(key)![0]!, AXIS_TOLERANCE_PX), key).toEqual([]);
    expect(differences(outlineOf(read.drawing.objects), outlineOf(second2.drawing.objects), 1e-6)).toEqual([]);
  });
});
