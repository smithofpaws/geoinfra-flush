import { describe, expect, it } from 'vitest';
import { IDENTITY } from '../affine';
import { curveSeg, lineSeg, type Point } from '../geometry';
import { fillAt, HAIRLINE_THICKNESS, shapeBounds, type Shape } from '../shape';
import { dxfPaint } from './dxfColors';
import { acad, arc, attdef, attrib, block, circle, dimension, dimstyle, dxfFile, ellipse, hatch, insert, leader, line, lwpolyline, mtext, pair, polyline, solid, spline, style, text, withNormal, withPaint } from './dxfFixtures';
import { DXF_NOTE_TYPE_LIMIT, type DxfNote } from './dxfParse';
import { crossingPairsExceed, DXF_BLOCK_NESTING_LIMIT, DXF_DRAWING_SIZE, DXF_EXPANDED_LIMIT, DXF_FILL_SEGMENT_LIMIT, DXF_SEGMENT_LIMIT, dxfFailureText, dxfNoteText, dxfOutputLines, floor20, readDxf, readDxfBytes, type DxfDrawing, type DxfText } from './dxfImport';

function drawingOf(source: string): DxfDrawing {
  const r = readDxf(source);
  if (!r.ok) throw new Error(`recusado: ${r.failure.kind}`);
  return r.drawing;
}
const onGrid = (v: number): boolean => Math.abs(v * 20 - Math.round(v * 20)) < 1e-6;
/** As pontas na grade e, nas curvas, o controle também (o controle da reta é o ponto médio, que pode cair no meio twip). */
const gridded = (shape: Shape): boolean => shape.edges.every((e) => (e.seg.line ? [e.seg.a, e.seg.b] : [e.seg.a, e.seg.c, e.seg.b]).every((p) => p.every(onGrid)));
const box = (shape: Shape): number[] => {
  const b = shapeBounds(shape)!;
  return [b.minX, b.minY, b.maxX, b.maxY].map((v) => Math.round(v * 100) / 100);
};

describe('o desenho do DXF', () => {
  it('LINE, ARC, CIRCLE e POLYLINE viram traços de 1 twip fundidos numa forma do grupo', () => {
    const d = drawingOf(dxfFile(line(0, 0, 100, 0) + circle(150, 50, 40) + arc(250, 50, 40, 0, 90) + polyline([[300, 0], [380, 0], [380, 80]]), [0, 0, 380, 90]));
    expect(d.extents).toBe(true);
    expect(d.texts).toEqual([]);
    // 1 reta + 8 do círculo + 2 do arco + 2 da polilinha.
    expect(d.shape.edges).toHaveLength(13);
    for (const e of d.shape.edges) {
      expect(e.stroke).toEqual({ color: '#000000', thickness: HAIRLINE_THICKNESS });
      expect(e.left).toBeNull();
      expect(e.right).toBeNull();
    }
  });

  it('o lado maior do quadro das extensões tem 288 px, o canto de cima à esquerda fica no registro e o Y aponta para baixo', () => {
    const d = drawingOf(dxfFile(line(0, 0, 100, 50) + line(0, 50, 100, 0), [0, 0, 100, 50]));
    expect(DXF_DRAWING_SIZE).toBe(288);
    // Os dois lados do quadro: 100 → 288 (escala 2,88) e 50 → 144.
    expect(box(d.shape)).toEqual([0, 0, 288, 144]);
    const first = d.shape.edges.map((e) => [e.seg.a, e.seg.b]).flat();
    // A reta de (0, 0) a (100, 50) do desenho começa embaixo à esquerda: y' = (máximo − y) · escala.
    expect(first.some((p) => p[0] === 0 && p[1] === 144)).toBe(true);
    expect(first.some((p) => p[0] === 288 && p[1] === 0)).toBe(true);
    // O lado vertical maior manda a escala.
    expect(box(drawingOf(dxfFile(line(0, 0, 10, 200), [0, 0, 10, 200])).shape)).toEqual([0, 0, 14.4, 288]);
  });

  it('as extensões de outro desenho dão outra escala e deslocam o canto', () => {
    const d = drawingOf(dxfFile(line(1000, 500, 1100, 550), [1000, 500, 1200, 600]));
    expect(box(d.shape)).toEqual([0, 72, 144, 144]);
  });

  it('sem extensões válidas nada é desenhado e o arquivo foi lido', () => {
    const r = readDxf(dxfFile(line(0, 0, 1, 1), null));
    expect(r).toEqual({ ok: true, drawing: { extents: false, shape: { edges: [] }, texts: [], items: [], graphics: [], notes: [] } });
    expect(readDxf(dxfFile(line(0, 0, 1, 1), [0, 0, 0, 0])).ok).toBe(true);
  });

  it('arco anti-horário em ceil(varredura/45°) quadráticas com o controle no cruzamento das tangentes', () => {
    // Extensões de 288: a escala é 1 e o eixo Y só inverte.
    const run = (start: number, end: number) => drawingOf(dxfFile(arc(144, 144, 144, start, end), [0, 0, 288, 288])).shape.edges;
    expect(run(0, 90)).toHaveLength(2);
    expect(run(0, 106)).toHaveLength(3);
    expect(run(0, 120)).toHaveLength(3);
    expect(run(0, 180)).toHaveLength(4);
    expect(run(0, 45)).toHaveLength(1);
    // O arco de 90°: pontas em (288, 144) e (144, 0) e o controle no cruzamento das tangentes, (288, 0).
    const [a, b] = run(0, 90);
    const points = [a!, b!].map((e) => [e.seg.a, e.seg.c, e.seg.b]);
    const flat = JSON.stringify(points);
    expect(flat).toContain('[288,144]');
    expect(flat).toContain('[144,0]');
    const quarter = drawingOf(dxfFile(arc(144, 144, 144, 0, 45), [0, 0, 288, 288])).shape.edges[0]!.seg;
    const [near, far] = [quarter.a, quarter.b].sort((p, q) => q[0] - p[0]);
    expect(near).toEqual([288, 144]);
    // O controle de 45° fica a r / cos(22,5°) do centro.
    expect(Math.hypot(quarter.c[0] - 144, quarter.c[1] - 144)).toBeCloseTo(144 / Math.cos(Math.PI / 8), 1);
    expect(far![0]).toBeCloseTo(144 + 144 * Math.cos(Math.PI / 4), 1);
  });

  it('o arco passa por 0° quando preciso e dois ângulos iguais são a volta inteira', () => {
    const wrap = drawingOf(dxfFile(arc(144, 144, 144, 270, 90), [0, 0, 288, 288])).shape.edges;
    expect(wrap).toHaveLength(4);
    // Meia volta do lado direito: o ponto de 0° (288, 144) está no meio.
    expect(wrap.some((e) => e.seg.a[0] === 288 && e.seg.a[1] === 144)).toBe(true);
    expect(drawingOf(dxfFile(arc(144, 144, 144, 30, 30), [0, 0, 288, 288])).shape.edges).toHaveLength(8);
    expect(drawingOf(dxfFile(arc(144, 144, 144, 0, 360), [0, 0, 288, 288])).shape.edges).toHaveLength(8);
  });

  it('o círculo são 8 quadráticas de 45°', () => {
    const d = drawingOf(dxfFile(circle(144, 144, 144), [0, 0, 288, 288]));
    expect(d.shape.edges).toHaveLength(8);
    expect(box(d.shape)).toEqual([0, 0, 288, 288]);
    // Raio 0 não desenha.
    expect(drawingOf(dxfFile(circle(144, 144, 0), [0, 0, 288, 288])).shape.edges).toHaveLength(0);
  });

  it('bulge 1 é meia volta e a polilinha de dois vértices com bulge 1 nos dois é um círculo', () => {
    const half = drawingOf(dxfFile(polyline([[0, 144, 1], [288, 144]]), [0, 0, 288, 288])).shape.edges;
    expect(half).toHaveLength(4);
    // A meia volta sai do lado de baixo (o bulge positivo é anti-horário no desenho): o fundo do arco fica abaixo da corda no desenho, y' maior.
    expect(box(drawingOf(dxfFile(polyline([[0, 144, 1], [288, 144]]), [0, 0, 288, 288])).shape)[3]).toBeGreaterThan(200);
    const full = drawingOf(dxfFile(polyline([[0, 144, 1], [288, 144, 1]], { closed: true }), [0, 0, 288, 288])).shape.edges;
    expect(full).toHaveLength(8);
    // Bulge negativo é horário: o arco vai para o outro lado.
    expect(box(drawingOf(dxfFile(polyline([[0, 144, -1], [288, 144]]), [0, 0, 288, 288])).shape)[1]).toBeLessThan(90);
    // O bulge do último vértice vale no fechamento.
    const closing = drawingOf(dxfFile(polyline([[0, 0], [100, 0], [100, 100, 1]], { closed: true }), [0, 0, 288, 288])).shape.edges;
    expect(closing.length).toBeGreaterThan(3);
  });

  it('largura 40 vira floor20(40·s) no caminho todo e a 41 não conta', () => {
    const d = drawingOf(dxfFile(polyline([[0, 0], [100, 0], [100, 50]], { width: 4 }), [0, 0, 100, 50]));
    // s = 2,88: 4 · 2,88 = 11,52 → 11,5.
    expect(new Set(d.shape.edges.map((e) => e.stroke!.thickness))).toEqual(new Set([11.5]));
    expect(floor20(11.52)).toBe(11.5);
    expect(floor20(20.16)).toBe(20.15);
    // Muito larga: o teto do traço.
    const wide = drawingOf(dxfFile(polyline([[0, 0], [100, 0]], { width: 10000 }), [0, 0, 100, 50]));
    expect(wide.shape.edges[0]!.stroke!.thickness).toBe(200);
    // Sem largura, o fino.
    expect(drawingOf(dxfFile(polyline([[0, 0], [100, 0]]), [0, 0, 100, 50])).shape.edges[0]!.stroke!.thickness).toBe(HAIRLINE_THICKNESS);
  });

  it('a cor vem do 62 da entidade; BYLAYER, BYBLOCK e ausente são pretos', () => {
    const d = drawingOf(dxfFile(line(0, 0, 100, 0, 1) + line(0, 10, 100, 10, 7) + line(0, 20, 100, 20, 256) + line(0, 30, 100, 30, 0) + line(0, 40, 100, 40) + line(0, 50, 100, 50, 255), [0, 0, 100, 50]));
    expect(d.shape.edges.map((e) => e.stroke!.color).sort()).toEqual(['#000000', '#000000', '#000000', '#000000', '#ff0000', '#ffffff']);
  });

  it('cruzamentos cortam e a mesma linha duas vezes vira uma', () => {
    const cross = drawingOf(dxfFile(line(0, 0, 100, 100) + line(0, 100, 100, 0), [0, 0, 100, 100])).shape.edges;
    expect(cross).toHaveLength(4);
    expect(drawingOf(dxfFile(line(0, 0, 100, 0) + line(0, 0, 100, 0), [0, 0, 100, 100])).shape.edges).toHaveLength(1);
    // O mesmo trecho nos dois sentidos também.
    expect(drawingOf(dxfFile(line(0, 0, 100, 0) + line(100, 0, 0, 0), [0, 0, 100, 100])).shape.edges).toHaveLength(1);
  });

  it('linha de comprimento zero e entidades ignoradas não desenham; as que o desenho atual lê e vêm vazias ganham a nota', () => {
    const ignored = pair(0, 'POINT') + pair(10, 5) + pair(20, 5) + pair(0, 'DIMENSION') + pair(0, 'SPLINE') + pair(0, 'ELLIPSE');
    expect(drawingOf(dxfFile(line(5, 5, 5, 5) + ignored, [0, 0, 100, 100])).shape.edges).toHaveLength(0);
    // A linha que some depois da grade de twips (menor que meio twip) também.
    expect(drawingOf(dxfFile(line(5, 5, 5.0001, 5), [0, 0, 100, 100])).shape.edges).toHaveLength(0);
    expect(dxfOutputLines('a.dxf', drawingOf(dxfFile(ignored, [0, 0, 100, 100])))).toEqual([
      'a.dxf: 1 POINT entity not imported.',
      'a.dxf: 1 DIMENSION entity referring to a missing block not imported.',
      'a.dxf: 1 SPLINE entity with an invalid definition not imported.',
      'a.dxf: 1 ELLIPSE entity with an invalid definition not imported.',
      'a.dxf: Nothing to draw.',
    ]);
  });

  it('pontos e controles na grade de twips', () => {
    const d = drawingOf(dxfFile(circle(33.3, 41.7, 17.31) + arc(80, 20, 15.5, 13, 201) + polyline([[1.1, 60.2, 0.37], [20.3, 70.9], [30.1, 75.3, -0.8]]) + line(0.01, 0.07, 10.77, 3.33), [0, 0, 100, 77]));
    expect(d.shape.edges.length).toBeGreaterThan(10);
    expect(gridded(d.shape)).toBe(true);
    // Onde as linhas se cruzam o corte põe as pontas na grade (os controles das curvas cortadas ficam exatos).
    const crossing = drawingOf(dxfFile(circle(50, 50, 30) + arc(40, 50, 33.3, 0, 200) + line(0.3, 0.7, 99.4, 91.3), [0, 0, 100, 100]));
    expect(crossing.shape.edges.every((e) => [e.seg.a, e.seg.b].every((p) => p.every(onGrid)))).toBe(true);
  });

  it('a entidade da leitura que pára no meio não desenha o que faltou', () => {
    const d = drawingOf(dxfFile(circle(50, 50, 20) + pair(0, 'CIRCLE') + pair(10, 'x')));
    expect(d.shape.edges).toHaveLength(8);
  });

  it('a leitura segue depois do INSERT, de bloco definido ou não', () => {
    expect(drawingOf(dxfFile(line(0, 0, 50, 0) + insert('B') + line(0, 10, 50, 10), [0, 0, 100, 100], ['B'])).shape.edges.length).toBeGreaterThan(1);
    expect(drawingOf(dxfFile(line(0, 0, 50, 0) + insert('X') + line(0, 10, 50, 10), [0, 0, 100, 100])).shape.edges).toHaveLength(2);
  });
});

describe('os textos', () => {
  /** O que a leitura entrega do 1º texto do arquivo (extensões 0 a 100: s = 2,88). */
  const first = (entities: string, vars: Parameters<typeof dxfFile>[3] = {}): DxfText => {
    const d = drawingOf(dxfFile(entities, [0, 0, 100, 100], [], vars));
    expect(d.texts).toHaveLength(1);
    return d.texts[0]!;
  };
  const S = 2.88;

  it('TEXT: o ponto, a altura de maiúscula em px do símbolo, a fonte do estilo e o alinhamento da tabela da norma', () => {
    const d = drawingOf(dxfFile(text('Oi', 10, 20, 10) + text('Dir', 50, 50, 10, { halign: 2, align: [60, 40] }) + text('Meio', 50, 50, 10, { halign: 4, align: [70, 30] }), [0, 0, 100, 100]));
    expect(d.texts.map((t) => t.entity)).toEqual(['TEXT', 'TEXT', 'TEXT']);
    expect(d.texts.map((t) => t.runs.map((r) => r.characters))).toEqual([['Oi'], ['Dir'], ['Meio']]);
    const [oi, dir, meio] = d.texts as [DxfText, DxfText, DxfText];
    // Sem tabela STYLE a fonte é a `txt` de todo desenho antigo; a altura é a de maiúscula (10 · s) e o tamanho do campo sai na colocação.
    expect(oi.runs[0]!.font).toEqual({ file: 'txt', family: '', bold: false, italic: false });
    expect(oi.runs[0]!.cap).toBeCloseTo(10 * S, 9);
    expect(oi).toMatchObject({ halign: 'left', valign: 'baseline', rotation: 0, widthFactor: 1, oblique: 0, mirrorX: false, mirrorY: false, fit: null, boxWidth: 0, lineSpacing: 0 });
    expect(oi.runs[0]).toMatchObject({ color: '#000000', underline: false, overline: false, strike: false });
    // O ponto de inserção no símbolo: (10 · s, (100 − 20) · s), na grade de twips.
    expect(oi.anchor).toEqual([28.8, 230.4]);
    expect(oi.frame).toEqual(IDENTITY);
    // Centro (1), direita (2) e Middle (4) usam o ponto 11/21; o Middle centra pela altura de x.
    expect(dir).toMatchObject({ halign: 'right', valign: 'baseline', anchor: [172.8, 172.8] });
    expect(meio).toMatchObject({ halign: 'center', valign: 'xmiddle', anchor: [201.6, 201.6] });
  });

  it('os textos do mesmo estilo (TEXT e MTEXT) dividem a mesma referência de fonte; estilos diferentes têm a sua', () => {
    const styles = [style('A', { font: 'a.ttf' }), style('B', { font: 'b.ttf' })];
    const entities = text('um', 10, 10, 5, { style: 'A' }) + mtext('dois', 10, 30, 5, { style: 'A' }) + text('tres', 10, 50, 5, { style: 'B' }) + text('quatro', 10, 70, 5, { style: 'Falta' });
    const d = drawingOf(dxfFile(entities, [0, 0, 100, 100], [], { styles }));
    const [um, dois, tres, quatro] = d.texts.map((t) => t.runs[0]!.font);
    expect(um).toBe(dois);
    expect(um).not.toBe(tres);
    expect(um!.file).toBe('a.ttf');
    expect(tres!.file).toBe('b.ttf');
    // O estilo que o arquivo não tem cai no STANDARD, que aqui também não existe: a fonte `txt`, a mesma para todos eles.
    expect(quatro).toEqual({ file: 'txt', family: '', bold: false, italic: false });
  });

  it('TEXT: 72 e 73 combinados (esquerda, centro e direita; embaixo, no meio e no topo), com o 11/21 ausente valendo o 10/20 e os valores fora da faixa valendo 0', () => {
    const at = (halign: number, valign: number, align?: readonly [number, number]): DxfText => first(text('x', 10, 20, 5, { halign, valign, ...(align ? { align } : {}) }));
    expect(at(0, 1, [30, 40])).toMatchObject({ halign: 'left', valign: 'bottom', anchor: [86.4, 172.8] });
    expect(at(1, 2, [30, 40])).toMatchObject({ halign: 'center', valign: 'middle' });
    expect(at(2, 3, [30, 40])).toMatchObject({ halign: 'right', valign: 'top' });
    expect(at(1, 0, [30, 40])).toMatchObject({ halign: 'center', valign: 'baseline' });
    // Sem 11/21 o ponto é o 10/20.
    expect(at(1, 2)).toMatchObject({ halign: 'center', valign: 'middle', anchor: [28.8, 230.4] });
    // 72 = 0 e 73 = 0 ficam no 10/20 mesmo com o segundo ponto.
    expect(at(0, 0, [30, 40])).toMatchObject({ halign: 'left', valign: 'baseline', anchor: [28.8, 230.4] });
    // Fora de 0 a 5 (72) e de 0 a 3 (73): valem 0.
    expect(at(9, 7, [30, 40])).toMatchObject({ halign: 'left', valign: 'baseline', anchor: [28.8, 230.4] });
    expect(at(-1, -2, [30, 40])).toMatchObject({ halign: 'left', valign: 'baseline' });
  });

  it('TEXT Aligned (72 = 3) e Fit (72 = 5): o meio dos dois pontos, o giro do vetor e o comprimento entre eles; o fator de largura é do campo e fica de fora', () => {
    const aligned = first(text('Ali', 0, 0, 10, { halign: 3, align: [90, 90], widthFactor: 0.5 }));
    expect(aligned).toMatchObject({ halign: 'center', valign: 'baseline', anchor: [129.6, 158.4], widthFactor: 0.5 });
    expect(aligned.rotation).toBeCloseTo(45, 9);
    expect(aligned.fit!.uniform).toBe(true);
    expect(aligned.fit!.length).toBeCloseTo(Math.hypot(90, 90) * S, 9);
    const fit = first(text('Fit', 10, 10, 10, { halign: 5, align: [60, 10], rotation: 20 }));
    expect(fit).toMatchObject({ halign: 'center', rotation: 0, anchor: [100.8, 259.2] });
    expect(fit.fit).toEqual({ length: 50 * S, uniform: false });
    // Os dois pontos iguais (ou o 11/21 ausente): sem comprimento nem giro novo, vale o `50`.
    expect(first(text('Ali', 10, 10, 10, { halign: 3, align: [10, 10], rotation: 20 }))).toMatchObject({ rotation: 20, fit: null, halign: 'center' });
    expect(first(text('Fit', 10, 10, 10, { halign: 5, rotation: 20 }))).toMatchObject({ rotation: 20, fit: null });
  });

  it('TEXT: giro, fator de largura (inválido vale 1), inclinação e espelho (71: bit 2 em x, bit 4 em y)', () => {
    expect(first(text('a', 0, 0, 5, { rotation: 30, widthFactor: 2, oblique: 15, flags: 2 }))).toMatchObject({ rotation: 30, widthFactor: 2, oblique: 15, mirrorX: true, mirrorY: false });
    expect(first(text('b', 0, 0, 5, { widthFactor: -3, flags: 4 }))).toMatchObject({ widthFactor: 1, mirrorX: false, mirrorY: true });
    expect(first(text('c', 0, 0, 5, { widthFactor: 0, flags: 6 }))).toMatchObject({ widthFactor: 1, mirrorX: true, mirrorY: true });
  });

  it('TEXT: a extrusão (0, 0, −1) espelha em x e leva o ponto, a inclinada entra plana com a nota e a nula não entra', () => {
    const flipped = first(text('x', 10, 20, 5, { normal: [0, 0, -1] }));
    // O ponto vai a (−10, 20) no mundo; com as extensões de 0 a 100 isso cai fora do quadro, à esquerda.
    expect(flipped.anchor[0]).toBeCloseTo(-10 * S, 9);
    expect(flipped.anchor[1]).toBeCloseTo(80 * S, 9);
    expect(flipped.frame).toEqual({ a: -1, b: 0, c: 0, d: 1, tx: 0, ty: 0 });
    const inclined = drawingOf(dxfFile(text('x', 10, 20, 5, { normal: [1, 0, 0] }), [0, 0, 100, 100]));
    expect(inclined.texts).toHaveLength(1);
    expect(inclined.notes).toEqual([{ kind: 'text3d', type: 'TEXT', count: 1 }]);
    const nulled = drawingOf(dxfFile(text('x', 10, 20, 5, { normal: [0, 0, 0] }) + line(0, 0, 10, 10), [0, 0, 100, 100]));
    expect(nulled.texts).toEqual([]);
    expect(nulled.notes).toEqual([{ kind: 'invalid', type: 'TEXT', count: 1 }]);
  });

  it('a cor do TEXT segue a regra das outras entidades: o 420 manda sobre o 62 e o 440 dá o alfa', () => {
    expect(first(text('a', 0, 0, 5, { color: 1 })).runs[0]!.color).toBe('#ff0000');
    expect(first(text('a', 0, 0, 5, { color: 1, rgb: 0x112233 })).runs[0]!.color).toBe('#112233');
    const translucent = first(text('a', 0, 0, 5, { rgb: 0x112233, transparency: 0x02000080 })).runs[0]!.color;
    expect(translucent).toBe(dxfPaint({ color: null, rgb: 0x112233, transparency: 0x02000080 }));
    expect(translucent).toHaveLength(9);
  });

  it('a fonte do estilo (sem diferenciar maiúsculas; o desconhecido é o STANDARD) e a altura 0 (a fixa do estilo, a $TEXTSIZE, depois 2,5)', () => {
    const styles = [style('Standard', { font: 'arial.ttf', family: 'Arial' }), style('Alto', { font: 'C:\\Fonts\\times.ttf', height: 4, bold: true, family: 'Times New Roman' }), style('Ficha', { font: 'cour.ttf' })];
    const run = (entities: string, vars: Parameters<typeof dxfFile>[3] = {}): DxfText['runs'][number] => first(entities, { styles, ...vars }).runs[0]!;
    expect(run(text('a', 0, 0, 5, { style: 'ALTO' })).font).toEqual({ file: 'times.ttf', family: 'Times New Roman', bold: true, italic: false });
    expect(run(text('a', 0, 0, 5, { style: 'Desconhecido' })).font).toEqual({ file: 'arial.ttf', family: 'Arial', bold: false, italic: false });
    expect(run(text('a', 0, 0, 5)).font.file).toBe('arial.ttf');
    // Altura 0: a do estilo, senão a do cabeçalho, senão 2,5; o negativo e o que não é número valem 0.
    expect(run(text('a', 0, 0, 0, { style: 'Alto' })).cap).toBeCloseTo(4 * S, 9);
    expect(run(text('a', 0, 0, 0, { style: 'Ficha' }), { textSize: 6 }).cap).toBeCloseTo(6 * S, 9);
    expect(run(text('a', 0, 0, 0, { style: 'Ficha' })).cap).toBeCloseTo(2.5 * S, 9);
    expect(run(text('a', 0, 0, -3, { style: 'Ficha' }), { textSize: 6 }).cap).toBeCloseTo(6 * S, 9);
    // Sem o STANDARD, o estilo que falta é a fonte `txt`.
    expect(first(text('a', 0, 0, 5), { styles: [style('Alto', { font: 'times.ttf' })] }).runs[0]!.font.file).toBe('txt');
  });

  it('os caracteres do TEXT: %%c, %%d, %%p, %%u e \\U+XXXX saem decodificados, em trechos', () => {
    const t = first(text('%%c10 %%d90 %%p5 %%uSub%%u \\U+00E9', 0, 0, 5));
    expect(t.runs.map((r) => [r.characters, r.underline])).toEqual([
      ['Ø10 °90 ±5 ', false],
      ['Sub', true],
      [' é', false],
    ]);
  });

  it('MTEXT: ponto, caixa, anexo, direção (o vetor vale mais que o giro), entrelinha e o estilo (fonte, largura, inclinação)', () => {
    const styles = [style('Corpo', { font: 'arial.ttf', widthFactor: 0.8, oblique: 15 })];
    const m = first(mtext('Um\\PDois', 10, 90, 5, { style: 'Corpo', width: 40, attachment: 5, lineSpacing: 1.5, direction: [0, 1], rotation: 30 }), { styles });
    expect(m.entity).toBe('MTEXT');
    expect(m.runs).toHaveLength(1);
    expect(m.runs[0]).toMatchObject({ characters: 'Um\rDois', font: { file: 'arial.ttf', family: '', bold: false, italic: false }, color: '#000000' });
    expect(m.runs[0]!.cap).toBeCloseTo(5 * S, 9);
    expect(m).toMatchObject({ anchor: [28.8, 28.8], halign: 'center', valign: 'middle', rotation: 90, widthFactor: 0.8, oblique: 15, mirrorX: false, mirrorY: false, fit: null, lineSpacing: 1.5 });
    expect(m.boxWidth).toBeCloseTo(40 * S, 9);
    expect(m.frame).toEqual(IDENTITY);
    // O vetor nulo (ou ausente) cai no `50` em graus.
    expect(first(mtext('x', 0, 0, 5, { direction: [0, 0], rotation: 30 })).rotation).toBe(30);
    expect(first(mtext('x', 0, 0, 5, { rotation: 30 })).rotation).toBe(30);
    // Os nove anexos: a coluna dá o alinhamento e a linha dá o lugar do ponto no bloco.
    const attach = (n: number): string => {
      const t = first(mtext('x', 0, 0, 5, { attachment: n }));
      return `${t.halign}/${t.valign}`;
    };
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map(attach)).toEqual(['left/top', 'center/top', 'right/top', 'left/middle', 'center/middle', 'right/middle', 'left/bottom', 'center/bottom', 'right/bottom']);
    expect(attach(0)).toBe('left/top');
    expect(attach(12)).toBe('left/top');
  });

  it('MTEXT: caixa 0 ou absurda cresce, entrelinha inválida vale 1, o estilo ausente é o STANDARD e o espelho vem da extrusão com Z negativo', () => {
    expect(first(mtext('x', 0, 0, 5, { width: 0 })).boxWidth).toBe(0);
    expect(first(mtext('x', 0, 0, 5, { width: -4 })).boxWidth).toBe(0);
    expect(first(mtext('x', 0, 0, 5, { width: 1e15 })).boxWidth).toBe(0);
    expect(first(mtext('x', 0, 0, 5, { lineSpacing: -2 })).lineSpacing).toBe(1);
    expect(first(mtext('x', 0, 0, 5)).lineSpacing).toBe(1);
    expect(first(mtext('x', 0, 0, 5, { normal: [0, 0, -1] })).frame).toEqual({ a: 1, b: 0, c: 0, d: -1, tx: 0, ty: 0 });
    // O ponto do MTEXT é do mundo: a extrusão não o leva.
    expect(first(mtext('x', 10, 20, 5, { normal: [0, 0, -1] })).anchor).toEqual([28.8, 230.4]);
    const inclined = drawingOf(dxfFile(mtext('x', 0, 0, 5, { normal: [1, 0, 0] }), [0, 0, 100, 100]));
    expect(inclined.texts[0]!.frame).toEqual(IDENTITY);
    expect(inclined.notes).toEqual([{ kind: 'text3d', type: 'MTEXT', count: 1 }]);
    const nulled = drawingOf(dxfFile(mtext('x', 0, 0, 5, { normal: [0, 0, 0] }) + line(0, 0, 10, 10), [0, 0, 100, 100]));
    expect(nulled.texts).toEqual([]);
    expect(nulled.notes).toEqual([{ kind: 'invalid', type: 'MTEXT', count: 1 }]);
  });

  it('MTEXT: os códigos de formato viram trechos com a fonte, a altura e a cor; \\C usa a cor do índice com o alfa da entidade', () => {
    const m = first(mtext('a\\fCour|b1;b\\H2x;c\\C1;d\\L\\c255;e', 0, 0, 5, { color: 3, transparency: 0x02000080 }), { styles: [style('Standard', { font: 'arial.ttf' })] });
    expect(m.runs.map((r) => [r.characters, r.font.family, r.font.bold, +(r.cap / S).toFixed(6), r.underline])).toEqual([
      ['a', '', false, 5, false],
      ['b', 'Cour', true, 5, false],
      ['c', 'Cour', true, 10, false],
      ['d', 'Cour', true, 10, false],
      ['e', 'Cour', true, 10, true],
    ]);
    const alpha = dxfPaint({ color: 3, transparency: 0x02000080 }).slice(7);
    expect(alpha).not.toBe('');
    expect(m.runs[0]!.color).toBe(dxfPaint({ color: 3, transparency: 0x02000080 }));
    expect(m.runs[3]!.color).toBe(dxfPaint({ color: 1, transparency: 0x02000080 }));
    expect(m.runs[4]!.color).toBe(`#ff0000${alpha}`);
  });

  it('texto vazio ou só de espaços não entra; TEXT e MTEXT entram na ordem do arquivo', () => {
    const d = drawingOf(dxfFile(text('', 0, 0, 5) + text('   ', 0, 0, 5) + mtext('\\P\\P', 0, 0, 5) + mtext('\\~', 0, 0, 5) + text('%%u', 0, 0, 5) + text('um', 0, 0, 5) + mtext('dois', 0, 0, 5) + text('três', 0, 0, 5), [0, 0, 100, 100]));
    expect(d.texts.map((t) => [t.entity, t.runs[0]!.characters])).toEqual([['TEXT', 'um'], ['MTEXT', 'dois'], ['TEXT', 'três']]);
    const empty = drawingOf(dxfFile(text('', 0, 0, 5), [0, 0, 100, 100]));
    expect(dxfOutputLines('t.dxf', empty)).toEqual(['t.dxf: Nothing to draw.']);
  });

  it('Output do texto: uma linha por código não lido, vertical, colunas, 3D, fundo e FIELD, antes da de nada desenhado', () => {
    const source = dxfFile(
      mtext('\\S1/2;', 10, 10, 5) +
        mtext('\\A1;\\Q15;x', 10, 20, 5) +
        mtext('\\S3#4;', 10, 25, 5) +
        mtext('a\\Nb', 10, 30, 5) +
        mtext('fundo', 10, 40, 5, { background: 1 }) +
        mtext('vertical', 10, 50, 5, { drawingDirection: 3 }) +
        text('v', 10, 60, 5, { style: 'Vert' }) +
        text('3d', 10, 70, 5, { normal: [1, 0, 0] }) +
        mtext('3d', 10, 80, 5, { normal: [1, 0, 0] }) +
        text('nulo', 10, 90, 5, { normal: [0, 0, 0] }),
      [0, 0, 100, 100],
      [],
      { styles: [style('Vert', { font: 'txt', flags: 4 })], objects: pair(0, 'FIELD') + pair(0, 'FIELD') },
    );
    expect(dxfOutputLines('t.dxf', drawingOf(source))).toEqual([
      't.dxf: 2 FIELD objects not evaluated: the text shows the value stored in the file.',
      't.dxf: 2 MTEXT entities with the \\S code shown as plain text.',
      't.dxf: 1 MTEXT entity with the \\A code shown as plain text.',
      't.dxf: 1 MTEXT entity with the \\Q code shown as plain text.',
      't.dxf: 1 MTEXT entity with columns imported as one column.',
      't.dxf: 1 MTEXT entity imported without the background fill or frame.',
      't.dxf: 1 MTEXT entity with vertical text imported as horizontal text.',
      't.dxf: 1 TEXT entity with vertical text imported as horizontal text.',
      't.dxf: 1 TEXT entity with a 3D orientation imported flat.',
      't.dxf: 1 MTEXT entity with a 3D orientation imported flat.',
      't.dxf: 1 TEXT entity with an invalid definition not imported.',
    ]);
    // Sem nada desenhado, a linha de "Nothing to draw." vem por último; um FIELD sozinho é o singular.
    const only = drawingOf(dxfFile(text('', 0, 0, 5), [0, 0, 100, 100], [], { objects: pair(0, 'FIELD') }));
    expect(dxfOutputLines('f.dxf', only)).toEqual(['f.dxf: 1 FIELD object not evaluated: the text shows the value stored in the file.', 'f.dxf: Nothing to draw.']);
  });

  it('a frase de cada nota do texto, no singular e no plural', () => {
    const phrase = (kind: DxfNote['kind'], type: string, count: number): string => dxfNoteText({ kind, type, count } as DxfNote);
    expect(phrase('missingFont', 'TEXT', 1)).toBe('1 TEXT entity use fonts that are not installed (drawn with the font mapping).');
    expect(phrase('missingFont', 'MTEXT', 3)).toBe('3 MTEXT entities use fonts that are not installed (drawn with the font mapping).');
    expect(phrase('textCode', '\\S', 1)).toBe('1 MTEXT entity with the \\S code shown as plain text.');
    expect(phrase('textVertical', 'TEXT', 2)).toBe('2 TEXT entities with vertical text imported as horizontal text.');
    expect(phrase('textColumns', 'MTEXT', 1)).toBe('1 MTEXT entity with columns imported as one column.');
    expect(phrase('text3d', 'MTEXT', 2)).toBe('2 MTEXT entities with a 3D orientation imported flat.');
    expect(phrase('textBackground', 'MTEXT', 1)).toBe('1 MTEXT entity imported without the background fill or frame.');
    expect(phrase('textField', 'FIELD', 1)).toBe('1 FIELD object not evaluated: the text shows the value stored in the file.');
    expect(phrase('textField', 'FIELD', 4)).toBe('4 FIELD objects not evaluated: the text shows the value stored in the file.');
    expect(phrase('textRange', 'TEXT', 1)).toBe('1 TEXT entity too large or too far to place not imported.');
    expect(phrase('textRange', 'MTEXT', 2)).toBe('2 MTEXT entities too large or too far to place not imported.');
  });
});

describe('bytes, mensagens e linhas do Output', () => {
  it('decodifica ANSI 1252 e recusa o que não é DXF', () => {
    const bytes = new TextEncoder().encode(dxfFile(text('###', 0, 0, 5)));
    const at = bytes.indexOf(0x23);
    const latin = Uint8Array.from(bytes);
    latin.set([0xe7, 0xe3, 0x6f], at);
    const r = readDxfBytes(latin);
    expect(r.ok && r.drawing.texts[0]!.runs[0]!.characters).toBe('ção');
    const bad = readDxfBytes(new Uint8Array([0x41, 0x75, 0x74, 0x6f]));
    expect(bad).toEqual({ ok: false, failure: { kind: 'notDxf' } });
    expect(readDxfBytes(new Uint8Array(0))).toEqual({ ok: false, failure: { kind: 'notDxf' } });
  });

  it('as linhas do Output: extensões inválidas, nada desenhado ou nenhuma', () => {
    const none = drawingOf(dxfFile(line(0, 0, 1, 1), null));
    expect(dxfOutputLines('a.dxf', none)).toEqual(['a.dxf: Nothing was placed: the header has no usable drawing extents ($EXTMIN and $EXTMAX).']);
    expect(dxfOutputLines('a.dxf', drawingOf(dxfFile('', [0, 0, 10, 10])))).toEqual(['a.dxf: Nothing to draw.']);
    expect(dxfOutputLines('a.dxf', drawingOf(dxfFile(line(0, 0, 10, 10), [0, 0, 10, 10])))).toEqual([]);
  });

  it('a frase de cada recusa', () => {
    expect(dxfFailureText({ kind: 'notDxf' })).toBe('The file is not a DXF in text format.');
    expect(dxfFailureText({ kind: 'size' })).toBe('The file is larger than 32 MB.');
    expect(dxfFailureText({ kind: 'entities' })).toBe('The drawing has more than 20000 entities.');
    expect(dxfFailureText({ kind: 'segments' })).toBe(`The drawing has more than ${DXF_SEGMENT_LIMIT} line and curve segments.`);
    expect(dxfFailureText({ kind: 'crossings' })).toBe('The drawing has too many crossing lines to merge.');
    expect(dxfFailureText({ kind: 'coordinates' })).toBe('The drawing has points too far from its extents.');
    expect(dxfFailureText({ kind: 'characters' })).toBe('The drawing has more than 100000 text characters.');
  });
});

describe('crossingPairsExceed', () => {
  const horizontal = (n: number): ReturnType<typeof lineSeg>[] => Array.from({ length: n }, (_, i) => lineSeg([0, i], [100, i]));
  it('conta os pares de caixas que se tocam e para além do limite', () => {
    const grid = [...horizontal(10), ...Array.from({ length: 10 }, (_, i) => lineSeg([i * 10 + 5, -1] as Point, [i * 10 + 5, 11] as Point))];
    // Cada vertical encosta nas 10 horizontais: 100 pares, e as horizontais entre si ou as verticais entre si não se encostam.
    expect(crossingPairsExceed(grid, 99)).toBe(true);
    expect(crossingPairsExceed(grid, 100)).toBe(false);
    expect(crossingPairsExceed([], 0)).toBe(false);
    // Retas separadas não se tocam.
    expect(crossingPairsExceed(Array.from({ length: 50 }, (_, i) => lineSeg([i * 10, 0], [i * 10 + 5, 0])), 0)).toBe(false);
    // Uma curva encostando só na caixa do controle conta.
    expect(crossingPairsExceed([curveSeg([0, 0], [10, 10], [20, 0]), lineSeg([5, 6], [15, 6])], 0)).toBe(true);
  });
});

describe('dxfPaint', () => {
  it('o índice pela tabela, a cor verdadeira por cima dele e a transparência no alfa', () => {
    expect(dxfPaint({ color: 1 })).toBe('#ff0000');
    expect(dxfPaint({ color: null })).toBe('#000000');
    // A cor verdadeira manda, mesmo com o índice; 0 é preto verdadeiro (não "sem cor").
    expect(dxfPaint({ color: 1, rgb: 0x112233 })).toBe('#112233');
    expect(dxfPaint({ color: 1, rgb: 0 })).toBe('#000000');
    expect(dxfPaint({ color: null, rgb: 0x0000ff })).toBe('#0000ff');
    expect(dxfPaint({ color: null, rgb: 0xabcdef })).toBe('#abcdef');
    // O 440 com o bit 0x02000000: o byte de baixo é o alfa (255 opaco, 0 invisível); opaco fica sem o sufixo.
    expect(dxfPaint({ color: 1, transparency: 0x02000080 })).toBe('#ff000080');
    expect(dxfPaint({ color: 1, rgb: 0x112233, transparency: 0x02000040 })).toBe('#11223340');
    expect(dxfPaint({ color: 1, rgb: 0x112233, transparency: 0x020000ff })).toBe('#112233');
    expect(dxfPaint({ color: 1, rgb: 0x112233, transparency: 0x02000000 })).toBe('#11223300');
    expect(dxfPaint({ color: 1, rgb: 0x11223, transparency: 0x0200000a })).toBe('#0112230a');
    // BYBLOCK (0x01000000), BYLAYER (0), sem o bit e ausente: opaco.
    for (const t of [0x01000000, 0, 0x80, 0x01000080, undefined]) expect(dxfPaint({ color: 1, ...(t !== undefined ? { transparency: t } : {}) }), String(t)).toBe('#ff0000');
  });
});

// ---- O DXF atual: curvas, preenchimentos, cor verdadeira, extrusão ----

/** Extensões de 288 de lado: a escala é 1 e o ponto (x, y) do desenho cai em (x, 288 − y) no símbolo. */
const EXT: [number, number, number, number] = [0, 0, 288, 288];
const sym = (x: number, y: number): Point => [x, 288 - y];
const draw = (entities: string, extents: [number, number, number, number] | null = EXT): DxfDrawing => drawingOf(dxfFile(entities, extents));
/** A cor do preenchimento no ponto do desenho (x, y); null = sem preenchimento. */
const paintedAt = (d: DxfDrawing, x: number, y: number): string | null => fillAt(d.shape, sym(x, y))?.color ?? null;
const strokeless = (d: DxfDrawing): boolean => d.shape.edges.every((e) => e.stroke === null);
const rect = (x0: number, y0: number, x1: number, y1: number, flags?: number) => ({
  polyline: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][],
  ...(flags !== undefined ? { flags } : {}),
});
const BLACK = '#000000';
/** A caixa da forma a até o erro máximo das curvas (a tolerância e a grade) do esperado. */
const expectBox = (shape: Shape, want: number[]): void => box(shape).forEach((v, i) => expect(Math.abs(v - want[i]!), `${box(shape)} contra ${want}`).toBeLessThanOrEqual(0.15));
const seqendOf = (): string => pair(0, 'SEQEND') + pair(8, '0');

describe('versões e codificação (readDxfBytes)', () => {
  /** O arquivo em bytes com o `###` do TEXT trocado pelos bytes dados. */
  function bytesWith(version: string, codepage: string | undefined, replacement: readonly number[], prefix: readonly number[] = []): Uint8Array {
    const bytes = new TextEncoder().encode(dxfFile(text('###', 0, 0, 5), EXT, [], { version, ...(codepage !== undefined ? { codepage } : {}) }));
    const at = bytes.indexOf(0x23);
    return Uint8Array.from([...prefix, ...bytes.subarray(0, at), ...replacement, ...bytes.subarray(at + 3)]);
  }
  const textOf = (bytes: Uint8Array): string | null => {
    const r = readDxfBytes(bytes);
    return r.ok ? (r.drawing.texts[0]?.runs[0]?.characters ?? null) : `recusado: ${r.failure.kind}`;
  };

  it('R2000 a R2018 em texto abrem; o TEXT sai certo em ANSI_1251, ANSI_932 e UTF-8; BOM aceito; o binário continua recusado', () => {
    for (const version of [acad(1015), acad(1018), acad(1021), acad(1024), acad(1027), acad(1032)]) {
      expect(textOf(bytesWith(version, undefined, [0x61, 0x62, 0x63])), version).toBe('abc');
    }
    // R2004: a página de código do cabeçalho. 0xCF = П, 0xE0 = а, 0xF0 = р em ANSI_1251.
    expect(textOf(bytesWith(acad(1018), 'ANSI_1251', [0xcf, 0xe0, 0xf0]))).toBe('Пар');
    // A mesma sequência de bytes sem a página de código é o latin1 do original.
    expect(textOf(bytesWith(acad(1018), undefined, [0xcf, 0xe0, 0xf0]))).toBe('Ïàð');
    // R2004 com ANSI_932 (Shift_JIS): 日 = 0x93 0xFA, 本 = 0x96 0x7B.
    expect(textOf(bytesWith(acad(1018), 'ANSI_932', [0x93, 0xfa, 0x96, 0x7b]))).toBe('日本');
    // R2007 em diante: UTF-8, mesmo com a página de código no cabeçalho.
    const utf8 = Array.from(new TextEncoder().encode('Пар ✓ 日本'));
    for (const version of [acad(1021), acad(1032)]) expect(textOf(bytesWith(version, 'ANSI_1252', utf8)), version).toBe('Пар ✓ 日本');
    // O byte que não é UTF-8 vira U+FFFD sem recusar o arquivo.
    expect(textOf(bytesWith(acad(1032), undefined, [0x61, 0xff, 0x62]))).toBe('a�b');
    // O BOM do UTF-8 é aceito e tirado em qualquer versão.
    const bom = [0xef, 0xbb, 0xbf];
    expect(textOf(bytesWith(acad(1032), undefined, [0x61, 0x62, 0x63], bom))).toBe('abc');
    expect(textOf(bytesWith(acad(1009), undefined, [0x61, 0x62, 0x63], bom))).toBe('abc');
    expect(textOf(bytesWith(acad(1018), 'ANSI_1251', [0xcf], bom))).toBe('П');
    // O binário continua recusado, com ou sem BOM.
    const binary = Uint8Array.from([...new TextEncoder().encode('AutoCAD Binary DXF\r\n'), 0x1a, 0x00, 0x00]);
    expect(readDxfBytes(binary)).toEqual({ ok: false, failure: { kind: 'notDxf' } });
    expect(readDxfBytes(Uint8Array.from([...bom, ...binary]))).toEqual({ ok: false, failure: { kind: 'notDxf' } });
  });

  it('TEXT e MTEXT em ANSI_1251 até R2004 e em UTF-8 de R2007 em diante saem com o texto certo; %%nnn usa a página do arquivo', () => {
    const entities = text('###', 0, 0, 5) + mtext('@@@\\P%%192%%224', 0, 0, 5);
    const bytesOf = (version: string, codepage: string, one: readonly number[], two: readonly number[]): Uint8Array => {
      const bytes = new TextEncoder().encode(dxfFile(entities, EXT, [], { version, codepage }));
      const [at, at2] = [bytes.indexOf(0x23), bytes.indexOf(0x40)];
      return Uint8Array.from([...bytes.subarray(0, at), ...one, ...bytes.subarray(at + 3, at2), ...two, ...bytes.subarray(at2 + 3)]);
    };
    const read = (bytes: Uint8Array): string[] => {
      const r = readDxfBytes(bytes);
      if (!r.ok) throw new Error(`recusado: ${r.failure.kind}`);
      return r.drawing.texts.map((t) => t.runs.map((run) => run.characters).join(''));
    };
    // R2004: o TEXT e o MTEXT lêem pela página do cabeçalho; o byte do %%nnn também (0xC0 = А e 0xE0 = а em ANSI_1251).
    expect(read(bytesOf(acad(1018), 'ANSI_1251', [0xcf, 0xe0, 0xf0], [0xd0, 0xe5, 0xea]))).toEqual(['Пар', 'Рек\rАа']);
    // R2007 em diante: o arquivo é UTF-8 e o byte do %%nnn lê pela página latina (0xC0 = À e 0xE0 = à).
    const utf8 = (text: string): number[] => Array.from(new TextEncoder().encode(text));
    expect(read(bytesOf(acad(1032), 'ANSI_1251', utf8('Ação ✓'), utf8('日本')))).toEqual(['Ação ✓', '日本\rÀà']);
  });
});

describe('LWPOLYLINE', () => {
  it('LWPOLYLINE desenha como a POLYLINE: a mesma polilinha nos dois tipos dá a mesma forma, com retas, bulges, fechamento e floor20(43·s)', () => {
    const vertices: [number, number, number][] = [[20, 20, 0], [120, 20, 1], [120, 120, 0], [60, 140, -0.4], [20, 120, 0]];
    const cases: { closed?: boolean; width?: number }[] = [{}, { closed: true }, { width: 4 }, { closed: true, width: 4 }, { width: 100000 }];
    for (const opts of cases) {
      const old = draw(polyline(vertices, opts));
      const modern = draw(lwpolyline(vertices, opts));
      expect(modern.shape, JSON.stringify(opts)).toEqual(old.shape);
      expect(modern.shape.edges.length).toBeGreaterThan(4);
    }
    // s = 2,88 e largura 4: 11,52 vira 11,5; o teto do traço vale; sem largura, o fino.
    const wide = draw(lwpolyline([[0, 0], [100, 0], [100, 50]], { width: 4 }), [0, 0, 100, 50]);
    expect(new Set(wide.shape.edges.map((e) => e.stroke!.thickness))).toEqual(new Set([11.5]));
    expect(draw(lwpolyline([[0, 0], [100, 0]], { width: 10000 }), [0, 0, 100, 50]).shape.edges[0]!.stroke!.thickness).toBe(200);
    expect(draw(lwpolyline([[0, 0], [100, 0]])).shape.edges[0]!.stroke!.thickness).toBe(HAIRLINE_THICKNESS);
    // Um vértice só não desenha.
    expect(draw(lwpolyline([[5, 5]])).shape.edges).toHaveLength(0);
    // O bulge do último vértice vale no fechamento (meia volta no lugar da reta).
    const closing = draw(lwpolyline([[20, 20], [120, 20], [120, 120, 1]], { closed: true })).shape.edges;
    expect(closing.length).toBeGreaterThan(4);
  });

  it('as larguras de cada vértice da LWPOLYLINE não contam, como as do VERTEX', () => {
    const plain = draw(lwpolyline([[20, 20], [120, 20], [120, 90]]));
    const tapered = draw(lwpolyline([[20, 20], [120, 20], [120, 90]], { vertexWidths: [6, 2] }));
    expect(tapered.shape).toEqual(plain.shape);
    expect(tapered.shape.edges.every((e) => e.stroke!.thickness === HAIRLINE_THICKNESS)).toBe(true);
    // Só a constante vale, mesmo com as dos vértices.
    const both = draw(lwpolyline([[0, 0], [100, 0], [100, 50]], { width: 4, vertexWidths: [30, 30] }), [0, 0, 100, 50]);
    expect(new Set(both.shape.edges.map((e) => e.stroke!.thickness))).toEqual(new Set([11.5]));
  });
});

describe('ELLIPSE e SPLINE', () => {
  it('ELLIPSE e SPLINE viram traços de 1 twip na grade, fundidos com os outros', () => {
    const d = draw(ellipse(144, 144, 100, 0, 0.5) + spline({ degree: 2, controls: [[20, 20], [100, 250], [260, 30]] }) + line(0, 144, 288, 144));
    expect(d.shape.edges.length).toBeGreaterThan(12);
    for (const e of d.shape.edges) {
      expect(e.stroke).toEqual({ color: BLACK, thickness: HAIRLINE_THICKNESS });
      expect(e.left === null && e.right === null).toBe(true);
    }
    // Cada curva sozinha tem pontas e controles na grade; onde se cruzam, o corte põe as pontas na grade.
    expect(gridded(draw(ellipse(144, 144, 100, 0, 0.5)).shape)).toBe(true);
    expect(gridded(draw(spline({ degree: 2, controls: [[20, 20], [100, 250], [260, 30]] })).shape)).toBe(true);
    expect(d.shape.edges.every((e) => [e.seg.a, e.seg.b].every((p) => p.every(onGrid)))).toBe(true);
    // A reta cruza a elipse em dois pontos e a spline também: os cortes entram na fusão (a reta sozinha seria uma aresta).
    expect(d.shape.edges.filter((e) => e.seg.line).length).toBeGreaterThan(1);
    expectBox(draw(ellipse(144, 144, 100, 0, 0.5)).shape, [44, 94, 244, 194]);
    // O arco com o fim antes do início vai pelo outro lado (3π/2 de varredura), e a razão 1 é um círculo.
    const wrap = draw(ellipse(144, 144, 100, 0, 1, Math.PI, Math.PI / 2));
    expect(box(wrap.shape)[1]).toBeCloseTo(44, 1);
    expectBox(draw(ellipse(144, 144, 100, 0, 1)).shape, [44, 44, 244, 244]);
    // Entradas sem dados ou inválidas não desenham e ganham a nota.
    for (const bad of [ellipse(144, 144, 0, 0, 0.5), ellipse(144, 144, 100, 0, 0), ellipse(144, 144, 100, 0, 1.5), ellipse(144, 144, 100, 0, -0.3)]) {
      const r = draw(bad + line(0, 0, 10, 10));
      expect(r.shape.edges).toHaveLength(1);
      expect(r.notes).toEqual([{ kind: 'invalid', type: 'ELLIPSE', count: 1 }]);
    }
    const tall = spline({ degree: 16, controls: Array.from({ length: 20 }, (_, i): [number, number] => [i * 10, 100 + (i % 2) * 20]) });
    const degree = draw(tall + spline({ degree: 3, controls: [[0, 0], [1, 1]] }) + line(0, 0, 10, 10));
    expect(degree.notes).toEqual([
      { kind: 'degree', type: 'SPLINE', count: 1 },
      { kind: 'invalid', type: 'SPLINE', count: 1 },
    ]);
    expect(degree.shape.edges).toHaveLength(1);
  });

  it('a SPLINE racional com as tolerâncias gravadas (42, 43) desenha o quarto de círculo, sem nota', () => {
    const quarter = { degree: 2, rational: true, controls: [[100, 0], [100, 100], [0, 100]] as [number, number][], weights: [1, Math.SQRT1_2, 1], knots: [0, 0, 0, 1, 1, 1] };
    const plain = draw(spline(quarter), [0, 0, 100, 100]);
    expect(plain.shape.edges.length).toBeGreaterThan(2);
    for (const tolerances of [[1e-7, 1e-7], [1e-7, 1e-7, 1e-7]] as const) {
      const d = draw(spline({ ...quarter, tolerances }), [0, 0, 100, 100]);
      expect(d.notes, String(tolerances)).toEqual([]);
      expect(d.shape).toEqual(plain.shape);
    }
    expectBox(plain.shape, [0, 0, 288, 288]);
  });

  it('a spline sai na grade e dentro das extensões', () => {
    const wave = Array.from({ length: 40 }, (_, i): [number, number] => [i * 7, 100 + 60 * Math.sin(i)]);
    const d = draw(spline({ degree: 3, controls: wave }));
    expect(d.shape.edges.length).toBeGreaterThan(40);
    expect(gridded(d.shape)).toBe(true);
    const b = box(d.shape);
    expect(b[0]).toBeGreaterThanOrEqual(0);
    expect(b[2]).toBeLessThanOrEqual(288);
  });
});

describe('HATCH e SOLID', () => {
  it('HATCH sólido de polilinha com bulge e de arestas (reta, arco nos dois sentidos, elipse, spline) vira preenchimento sem traço', () => {
    // Polilinha de quatro vértices.
    const square = draw(hatch([rect(20, 20, 120, 120)]));
    expect(strokeless(square)).toBe(true);
    expect(square.shape.edges).toHaveLength(4);
    expect(paintedAt(square, 70, 70)).toBe(BLACK);
    expect(paintedAt(square, 10, 70)).toBeNull();
    expect(paintedAt(square, 130, 70)).toBeNull();
    // Meia volta por bulge: o arco anti-horário de (20, 100) a (220, 100) passa por baixo.
    const half = draw(hatch([{ polyline: [[20, 100, 1], [220, 100]] }]));
    expect(paintedAt(half, 120, 60)).toBe(BLACK);
    expect(paintedAt(half, 120, 140)).toBeNull();
    // Arestas retas.
    const edgesSquare = draw(hatch([{ edges: [{ line: [20, 20, 120, 20] }, { line: [120, 20, 120, 120] }, { line: [120, 120, 20, 120] }, { line: [20, 120, 20, 20] }] }]));
    expect(paintedAt(edgesSquare, 70, 70)).toBe(BLACK);
    expect(edgesSquare.shape.edges).toHaveLength(4);
    // Arco anti-horário de 0° a 180° (por cima) fechado pela reta.
    const upper = draw(hatch([{ edges: [{ arc: { cx: 120, cy: 100, r: 100, start: 0, end: 180 } }, { line: [20, 100, 220, 100] }] }]));
    expect(paintedAt(upper, 120, 150)).toBe(BLACK);
    expect(paintedAt(upper, 120, 50)).toBeNull();
    // Arco no sentido horário: os ângulos gravados são os espelhados, e de 0° a 180° horário passa por baixo.
    const lower = draw(hatch([{ edges: [{ arc: { cx: 120, cy: 100, r: 100, start: 0, end: 180, ccw: false } }, { line: [20, 100, 220, 100] }] }]));
    expect(paintedAt(lower, 120, 50)).toBe(BLACK);
    expect(paintedAt(lower, 120, 150)).toBeNull();
    // Arco que passa do 0 (de 270° a 90°) e a elipse inteira.
    const right = draw(hatch([{ edges: [{ arc: { cx: 100, cy: 100, r: 80, start: 270, end: 90 } }, { line: [100, 180, 100, 20] }] }]));
    expect(paintedAt(right, 150, 100)).toBe(BLACK);
    expect(paintedAt(right, 50, 100)).toBeNull();
    const oval = draw(hatch([{ edges: [{ ellipse: { cx: 120, cy: 100, mx: 100, my: 0, ratio: 0.5, start: 0, end: 360 } }] }]));
    expect(paintedAt(oval, 120, 140)).toBe(BLACK);
    expect(paintedAt(oval, 120, 160)).toBeNull();
    expect(paintedAt(oval, 210, 100)).toBe(BLACK);
    // Spline de grau 2 fechada pela reta (a curva passa por (95, 45) no meio).
    const bent = draw(hatch([{ edges: [{ spline: { degree: 2, controls: [[20, 20], [120, 20], [120, 120]] } }, { line: [120, 120, 20, 20] }] }]));
    expect(paintedAt(bent, 90, 60)).toBe(BLACK);
    expect(paintedAt(bent, 60, 90)).toBeNull();
    expect(strokeless(bent)).toBe(true);
    // Spline racional (um quarto de círculo) e só por pontos de ajuste.
    const quarter = { degree: 2, rational: true, controls: [[200, 20], [200, 120], [100, 120]] as [number, number][], weights: [1, Math.SQRT1_2, 1], knots: [0, 0, 0, 1, 1, 1] };
    const rational = draw(hatch([{ edges: [{ spline: quarter }, { line: [100, 120, 100, 20] }, { line: [100, 20, 200, 20] }] }]));
    expect(paintedAt(rational, 150, 60)).toBe(BLACK);
    const fit = draw(hatch([{ edges: [{ spline: { degree: 3, fit: [[20, 20], [70, 80], [120, 20]] } }, { line: [120, 20, 20, 20] }] }]));
    expect(paintedAt(fit, 70, 50)).toBe(BLACK);
    expect(paintedAt(fit, 70, 10)).toBeNull();
  });

  it('ilha dentro de ilha pelos estilos normal, outer e ignore', () => {
    const loops = [rect(20, 20, 220, 220, 1), rect(70, 70, 170, 170, 16), rect(110, 110, 130, 130, 0)];
    const at = (style: number): (string | null)[] => {
      const d = draw(hatch(loops, { style }));
      return [paintedAt(d, 30, 30), paintedAt(d, 80, 80), paintedAt(d, 120, 120), paintedAt(d, 250, 250)];
    };
    expect(at(0)).toEqual([BLACK, null, BLACK, null]);
    expect(at(1)).toEqual([BLACK, null, null, null]);
    expect(at(2)).toEqual([BLACK, BLACK, BLACK, null]);
    // As flags do caminho não contam: o que vale é a geometria.
    const swapped = draw(hatch([rect(20, 20, 220, 220, 16), rect(70, 70, 170, 170, 1), rect(110, 110, 130, 130, 7)]));
    expect([paintedAt(swapped, 30, 30), paintedAt(swapped, 80, 80), paintedAt(swapped, 120, 120)]).toEqual([BLACK, null, BLACK]);
    // Duas regiões separadas do mesmo hatch são as duas preenchidas, também no estilo outer.
    const apart = draw(hatch([rect(20, 20, 80, 80), rect(120, 120, 180, 180)], { style: 1 }));
    expect([paintedAt(apart, 50, 50), paintedAt(apart, 150, 150), paintedAt(apart, 100, 100)]).toEqual([BLACK, BLACK, null]);
  });

  it('contorno aberto fecha com reta, contorno que se cruza, aresta invertida e contorno associativo sem a entidade', () => {
    // Polilinha não marcada como fechada: fecha com a reta do fim ao começo.
    const open = draw(hatch([{ polyline: [[20, 20], [120, 20], [120, 120]], closed: false }]));
    expect(paintedAt(open, 100, 40)).toBe(BLACK);
    expect(paintedAt(open, 40, 100)).toBeNull();
    // Contorno que se cruza (gravata): os dois lóbulos pintam, as cunhas de cima e de baixo não.
    const bow = draw(hatch([{ polyline: [[20, 20], [120, 120], [120, 20], [20, 120]] }]));
    expect([paintedAt(bow, 110, 70), paintedAt(bow, 30, 70), paintedAt(bow, 70, 30), paintedAt(bow, 70, 110)]).toEqual([BLACK, BLACK, null, null]);
    // A aresta que encosta pelo fim é invertida (a segunda vai de (120, 120) a (120, 20)).
    const reversed = draw(hatch([{ edges: [{ line: [20, 20, 120, 20] }, { line: [120, 120, 120, 20] }, { line: [120, 120, 20, 20] }] }]));
    expect(paintedAt(reversed, 100, 40)).toBe(BLACK);
    expect(reversed.shape.edges).toHaveLength(3);
    // Buraco entre as arestas vira reta (de (120, 20) a (120, 60) do desenho).
    const gap = draw(hatch([{ edges: [{ line: [20, 20, 120, 20] }, { line: [120, 60, 120, 120] }, { line: [120, 120, 20, 20] }] }]));
    expect(paintedAt(gap, 100, 40)).toBe(BLACK);
    expect(paintedAt(gap, 130, 40)).toBeNull();
    // A reta do buraco e a aresta de baixo dela são colineares e viram uma só: três lados no triângulo.
    expect(gap.shape.edges).toHaveLength(3);
    // Contorno associativo que aponta para entidade que não existe: vale o gravado.
    const assoc = draw(hatch([{ ...rect(20, 20, 120, 120), sources: ['1F', '20'] }]));
    expect(paintedAt(assoc, 70, 70)).toBe(BLACK);
    // Um laço sem área (menos de dois segmentos depois da grade) some e o outro fica.
    const tiny = draw(hatch([rect(20, 20, 120, 120), { polyline: [[200, 200], [200.0001, 200], [200, 200.0001]] }]));
    expect(tiny.shape.edges).toHaveLength(4);
    // Contorno sem os dados: a entidade não entra e o resto do desenho entra.
    const empty = draw(pair(0, 'HATCH') + pair(8, '0') + line(0, 0, 10, 10));
    expect(empty.shape.edges).toHaveLength(1);
    expect(empty.notes).toEqual([{ kind: 'hatchBoundary', type: 'HATCH', count: 1 }]);
  });

  it('SOLID: cantos 1-2-4-3, a gravata dos cantos escritos em volta pinta os dois lóbulos, três cantos é triângulo', () => {
    // Na ordem do formato (1, 2, 3, 4 viram 1 → 2 → 4 → 3): um quadrado.
    const square = draw(solid([20, 20], [120, 20], [20, 120], [120, 120]));
    expect(strokeless(square)).toBe(true);
    expect(square.shape.edges).toHaveLength(4);
    expect([paintedAt(square, 70, 70), paintedAt(square, 10, 70)]).toEqual([BLACK, null]);
    // Cantos escritos em volta: a gravata. Os lóbulos de baixo e de cima pintam, os da esquerda e da direita não.
    const bow = draw(solid([20, 20], [120, 20], [120, 120], [20, 120]));
    expect([paintedAt(bow, 70, 30), paintedAt(bow, 70, 110), paintedAt(bow, 25, 70), paintedAt(bow, 115, 70)]).toEqual([BLACK, BLACK, null, null]);
    // Três cantos: o triângulo (o quarto canto ausente é o terceiro).
    const tri = draw(solid([20, 20], [120, 20], [70, 120]));
    expect(tri.shape.edges).toHaveLength(3);
    expect([paintedAt(tri, 70, 60), paintedAt(tri, 30, 100)]).toEqual([BLACK, null]);
    // Só preenchimento, sem traço, e na cor da entidade.
    const red = draw(withPaint(solid([20, 20], [120, 20], [20, 120], [120, 120]), { color: 1 }));
    expect(paintedAt(red, 70, 70)).toBe('#ff0000');
  });

  it('cor verdadeira manda sobre o índice e a transparência vale no preenchimento e no traço; BYBLOCK e ausente opacos', () => {
    const paint = { color: 1, rgb: 0x112233, transparency: 0x02000080 };
    const d = draw(
      withPaint(hatch([rect(20, 20, 120, 120)]), paint) +
        withPaint(solid([150, 20], [250, 20], [150, 120], [250, 120]), { color: 3, rgb: 0xabcdef }) +
        withPaint(line(0, 200, 288, 200), paint) +
        withPaint(circle(60, 250, 20), { color: 5 }),
    );
    expect(paintedAt(d, 70, 70)).toBe('#11223380');
    expect(paintedAt(d, 200, 70)).toBe('#abcdef');
    const strokes = d.shape.edges.filter((e) => e.stroke);
    expect(new Set(strokes.map((e) => e.stroke!.color))).toEqual(new Set(['#11223380', '#0000ff']));
    // A transparência BYBLOCK, ausente ou sem o bit é opaca.
    for (const transparency of [0x01000000, 0, undefined]) {
      const o = draw(withPaint(hatch([rect(20, 20, 120, 120)]), { color: 1, ...(transparency !== undefined ? { transparency } : {}) }));
      expect(paintedAt(o, 70, 70), String(transparency)).toBe('#ff0000');
    }
    // O traço de uma LINE, ARC e POLYLINE também leva a cor verdadeira.
    const stroked = draw(withPaint(line(0, 0, 100, 0), { rgb: 0x010203 }) + withPaint(arc(100, 100, 40, 0, 90), { rgb: 0x010203 }) + withPaint(polyline([[200, 200], [250, 250]]), { rgb: 0x010203 }));
    expect(new Set(stroked.shape.edges.map((e) => e.stroke!.color))).toEqual(new Set(['#010203']));
  });

  it('preenchimentos embaixo na ordem do arquivo e traços por cima; o contorno igual a uma polilinha vira uma aresta só', () => {
    // Uma linha escrita antes do hatch aparece por cima dele; o trecho dentro do hatch leva o traço e a cor dos dois lados.
    const d = draw(line(0, 70, 288, 70) + withPaint(hatch([rect(20, 20, 120, 120)]), { color: 1 }));
    const inside = d.shape.edges.filter((e) => e.stroke && e.seg.a[1] === 218 && e.seg.b[1] === 218 && Math.min(e.seg.a[0], e.seg.b[0]) >= 20 && Math.max(e.seg.a[0], e.seg.b[0]) <= 120);
    expect(inside).toHaveLength(1);
    expect(inside[0]!.left?.color).toBe('#ff0000');
    expect(inside[0]!.right?.color).toBe('#ff0000');
    // Dois hatches que se sobrepõem: o de depois fica por cima.
    const first = withPaint(hatch([rect(20, 20, 120, 120)]), { color: 1 });
    const second = withPaint(hatch([rect(70, 70, 170, 170)]), { color: 5 });
    const ab = draw(first + second);
    const ba = draw(second + first);
    expect([paintedAt(ab, 30, 30), paintedAt(ab, 100, 100), paintedAt(ab, 160, 160)]).toEqual(['#ff0000', '#0000ff', '#0000ff']);
    expect([paintedAt(ba, 30, 30), paintedAt(ba, 100, 100), paintedAt(ba, 160, 160)]).toEqual(['#ff0000', '#ff0000', '#0000ff']);
    // O contorno igual à polilinha do arquivo: cada lado é uma aresta, com o traço e o preenchimento.
    const both = draw(polyline([[20, 20], [120, 20], [120, 120], [20, 120]], { closed: true }) + withPaint(hatch([rect(20, 20, 120, 120)]), { color: 1 }));
    expect(both.shape.edges).toHaveLength(4);
    for (const e of both.shape.edges) {
      expect(e.stroke).toEqual({ color: BLACK, thickness: HAIRLINE_THICKNESS });
      expect([e.left, e.right].filter((f) => f !== null)).toHaveLength(1);
    }
    expect(paintedAt(both, 70, 70)).toBe('#ff0000');
    // O arco do hatch e o ARC igual também se fundem: as curvas do contorno saem uma vez só, com traço.
    const arcBoth = draw(arc(120, 100, 100, 0, 180) + hatch([{ edges: [{ arc: { cx: 120, cy: 100, r: 100, start: 0, end: 180 } }, { line: [20, 100, 220, 100] }] }]));
    const curves = arcBoth.shape.edges.filter((e) => !e.seg.line);
    expect(curves).toHaveLength(4);
    expect(curves.every((e) => e.stroke !== null)).toBe(true);
  });

  it('HATCH de padrão e de gradiente não preenchem', () => {
    const d = draw(hatch([rect(20, 20, 120, 120)], { solid: false }) + hatch([rect(20, 20, 120, 120)], { gradient: true }) + line(0, 0, 10, 10));
    expect(d.shape.edges).toHaveLength(1);
    expect(d.notes).toEqual([
      { kind: 'hatchPattern', type: 'HATCH', count: 1 },
      { kind: 'hatchGradient', type: 'HATCH', count: 1 },
    ]);
    expect(dxfOutputLines('h.dxf', d)).toEqual(['h.dxf: 1 HATCH entity with a pattern not filled.', 'h.dxf: 1 HATCH entity with a gradient not filled.']);
  });
});

describe('extrusão negativa', () => {
  const NEG: [number, number, number] = [0, 0, -1];
  const EXT2: [number, number, number, number] = [-144, 0, 144, 288];

  it('extrusão (0, 0, −1): LWPOLYLINE, HATCH e SOLID espelham em x, ELLIPSE inverte o sentido, SPLINE não muda; ARC, CIRCLE e POLYLINE continuam sem espelhar', () => {
    const same = (mirrored: string, plain: string): void => expect(draw(mirrored, EXT2).shape).toEqual(draw(plain, EXT2).shape);
    same(withNormal(lwpolyline([[30, 10, 0], [80, 70, 0.5], [60, 120, 0]], { closed: true }), NEG), lwpolyline([[-30, 10, 0], [-80, 70, -0.5], [-60, 120, 0]], { closed: true }));
    same(hatch([rect(20, 20, 80, 120)], { normal: NEG }), hatch([rect(-20, 20, -80, 120)]));
    same(withNormal(solid([20, 20], [80, 20], [20, 120], [80, 120]), NEG), solid([-20, 20], [-80, 20], [-20, 120], [-80, 120]));
    // A SPLINE não muda: os pontos já são do mundo.
    const curve = spline({ degree: 3, controls: [[-100, 20], [-30, 200], [40, 10], [100, 150]] });
    same(withNormal(curve, NEG), curve);
    // A elipse: o eixo menor troca de lado e a varredura vai pelo outro sentido: o quarto "para cima" vira o "para baixo".
    const up = draw(ellipse(0, 144, 100, 0, 0.5, 0, Math.PI / 2), EXT2);
    const down = draw(withNormal(ellipse(0, 144, 100, 0, 0.5, 0, Math.PI / 2), NEG), EXT2);
    expect(box(up.shape)[1]).toBeCloseTo(94, 1);
    expect(box(up.shape)[3]).toBeCloseTo(144, 1);
    expect(box(down.shape)[1]).toBeCloseTo(144, 1);
    expect(box(down.shape)[3]).toBeCloseTo(194, 1);
    // O que o original já lê segue sem espelhar.
    same(withNormal(arc(0, 100, 50, 0, 90), NEG), arc(0, 100, 50, 0, 90));
    same(withNormal(circle(30, 100, 50), NEG), circle(30, 100, 50));
    same(withNormal(polyline([[10, 10, 0], [60, 90, 0.5]]), NEG), polyline([[10, 10, 0], [60, 90, 0.5]]));
  });

  it('extrusão inclinada projeta no XY; nula ou não finita não desenha, com a nota', () => {
    const tilted = draw(withNormal(lwpolyline([[10, 10], [60, 90]]), [1, 0, 0]), EXT2);
    expect(tilted.shape.edges.length).toBeLessThanOrEqual(1);
    const zero = draw(withNormal(lwpolyline([[10, 10], [60, 90]]), [0, 0, 0]) + withNormal(solid([0, 0], [5, 0], [5, 5]), [0, 0, 0]) + line(0, 0, 9, 9), EXT2);
    expect(zero.shape.edges).toHaveLength(1);
    expect(zero.notes).toEqual([
      { kind: 'invalid', type: 'LWPOLYLINE', count: 1 },
      { kind: 'invalid', type: 'SOLID', count: 1 },
    ]);
  });
});

describe('notas do Output', () => {
  const entity = (type: string): string => pair(0, type);

  it('Output: uma linha por tipo não lido com a contagem, na ordem do arquivo, e a de nada desenhado por último', () => {
    const only = draw(entity('WIPEOUT') + entity('XLINE') + entity('WIPEOUT') + entity('RAY') + entity('MESH') + entity('IMAGE'));
    expect(dxfOutputLines('p.dxf', only)).toEqual([
      'p.dxf: 2 WIPEOUT entities not imported.',
      'p.dxf: 1 XLINE entity not imported.',
      'p.dxf: 1 RAY entity not imported.',
      'p.dxf: 1 MESH entity not imported.',
      'p.dxf: 1 IMAGE entity not imported.',
      'p.dxf: Nothing to draw.',
    ]);
    // Com o que desenhar, só as notas.
    expect(dxfOutputLines('p.dxf', draw(entity('WIPEOUT') + line(0, 0, 10, 10)))).toEqual(['p.dxf: 1 WIPEOUT entity not imported.']);
    // Sem extensões válidas, as notas vêm antes da linha das extensões.
    expect(dxfOutputLines('p.dxf', draw(entity('WIPEOUT') + line(0, 0, 10, 10), null))).toEqual([
      'p.dxf: 1 WIPEOUT entity not imported.',
      'p.dxf: Nothing was placed: the header has no usable drawing extents ($EXTMIN and $EXTMAX).',
    ]);
  });

  it('a frase de cada nota, no singular e no plural', () => {
    const phrase = (note: DxfNote): string => dxfNoteText(note);
    expect(phrase({ kind: 'unread', type: 'WIPEOUT', count: 1 })).toBe('1 WIPEOUT entity not imported.');
    expect(phrase({ kind: 'unread', type: 'WIPEOUT', count: 3 })).toBe('3 WIPEOUT entities not imported.');
    expect(phrase({ kind: 'unread', type: 'other', count: 1 })).toBe('1 entity of other types not imported.');
    expect(phrase({ kind: 'unread', type: 'other', count: 5 })).toBe('5 entities of other types not imported.');
    expect(phrase({ kind: 'hatchPattern', type: 'HATCH', count: 2 })).toBe('2 HATCH entities with a pattern not filled.');
    expect(phrase({ kind: 'hatchGradient', type: 'HATCH', count: 1 })).toBe('1 HATCH entity with a gradient not filled.');
    expect(phrase({ kind: 'hatchBoundary', type: 'HATCH', count: 1 })).toBe('1 HATCH entity with an unreadable boundary not imported.');
    expect(phrase({ kind: 'invalid', type: 'SPLINE', count: 2 })).toBe('2 SPLINE entities with an invalid definition not imported.');
    expect(phrase({ kind: 'degree', type: 'SPLINE', count: 1 })).toBe('1 SPLINE entity of degree above 15 not imported.');
    expect(phrase({ kind: 'mesh', type: 'POLYLINE', count: 1 })).toBe('1 POLYLINE mesh not imported.');
    expect(phrase({ kind: 'mesh', type: 'POLYLINE', count: 2 })).toBe('2 POLYLINE meshes not imported.');
    expect(phrase({ kind: 'fillBudget', type: 'FILL', count: 1 })).toBe(`1 fill beyond ${DXF_FILL_SEGMENT_LIMIT} boundary segments not imported.`);
    expect(phrase({ kind: 'fillBudget', type: 'FILL', count: 4 })).toBe(`4 fills beyond ${DXF_FILL_SEGMENT_LIMIT} boundary segments not imported.`);
    expect(phrase({ kind: 'insertMissing', type: 'INSERT', count: 1 })).toBe('1 INSERT entity referring to a missing block not imported.');
    expect(phrase({ kind: 'insertMissing', type: 'ARC_DIMENSION', count: 2 })).toBe('2 ARC_DIMENSION entities referring to a missing block not imported.');
    expect(phrase({ kind: 'insertScale', type: 'INSERT', count: 1 })).toBe('1 INSERT entity with a zero scale not imported.');
    expect(phrase({ kind: 'insertRange', type: 'INSERT', count: 2 })).toBe('2 INSERT entities too large to place not imported.');
    expect(phrase({ kind: 'blockCycle', type: 'INSERT', count: 1 })).toBe('1 INSERT entity that insert their own block not imported.');
    expect(phrase({ kind: 'blockDepth', type: 'DIMENSION', count: 1 })).toBe(`1 DIMENSION entity nested more than ${DXF_BLOCK_NESTING_LIMIT} levels deep not imported.`);
    expect(phrase({ kind: 'blockLimit', type: 'INSERT', count: 3 })).toBe('3 INSERT entities beyond the drawing size limits not imported.');
    expect(phrase({ kind: 'xref', type: 'INSERT', count: 1 })).toBe('1 INSERT entity of external references not imported.');
    expect(phrase({ kind: 'attribMultiline', type: 'ATTRIB', count: 2 })).toBe('2 ATTRIB entities with several lines imported as one line.');
  });

  it('Output do INSERT: só o bloco que falta dá nota; o que desenha não dá nenhuma', () => {
    const lines = (source: string, blocks: string[] = ['B']): string[] => dxfOutputLines('b.dxf', drawingOf(dxfFile(source, EXT, blocks)));
    expect(lines(line(0, 0, 10, 10) + insert('B', { x: 5 }) + line(0, 20, 10, 30))).toEqual([]);
    expect(lines(line(0, 0, 10, 10) + insert('B') + seqendOf() + insert('FALTA'))).toEqual(['b.dxf: 1 INSERT entity referring to a missing block not imported.']);
    expect(lines(insert('FALTA'))).toEqual(['b.dxf: 1 INSERT entity referring to a missing block not imported.', 'b.dxf: Nothing to draw.']);
  });

  it('nomes de tipo estranhos e além de DXF_NOTE_TYPE_LIMIT', () => {
    const odd = draw(entity('A B') + entity('X'.repeat(40)));
    expect(dxfOutputLines('o.dxf', odd)).toEqual(['o.dxf: 2 ? entities not imported.', 'o.dxf: Nothing to draw.']);
    let many = '';
    for (let i = 0; i < DXF_NOTE_TYPE_LIMIT + 2; i++) many += entity(`T${i}`);
    const lines = dxfOutputLines('m.dxf', draw(many));
    expect(lines).toHaveLength(DXF_NOTE_TYPE_LIMIT + 2);
    expect(lines.at(-2)).toBe('m.dxf: 2 entities of other types not imported.');
    expect(lines.at(-1)).toBe('m.dxf: Nothing to draw.');
  });
});

// ---- Blocos: BLOCK e INSERT viram Graphics e instâncias ----

describe('blocos e INSERT', () => {
  /** O desenho de um arquivo com `entities`, os blocos prontos de `block(...)` e o quadro de 288 (s = 1). */
  const withBlocks = (entities: string, blocks: string[], vars = {}): DxfDrawing => drawingOf(dxfFile(entities, EXT, blocks, vars));
  const instances = (d: DxfDrawing) => d.items.flatMap((i) => (i.kind === 'instance' ? [i] : []));
  const lineBlock = (name: string, base: [number, number] = [0, 0], x = 20): string => block(name, base, line(base[0], base[1], base[0] + x, base[1]));
  const matrixOf = (a: number, b: number, c: number, d: number, tx: number, ty: number) => ({ a, b, c, d, tx, ty });
  const noteKinds = (d: DxfDrawing): string[] => d.notes.map((n) => `${n.kind}:${n.type}:${n.count}`);

  it('bloco nomeado inserido vira um Graphic com o ponto base no registro e cada INSERT uma instância', () => {
    const d = withBlocks(insert('B', { x: 50, y: 60 }) + insert('B', { x: 100, y: 10 }), [lineBlock('B')]);
    expect(d.graphics).toHaveLength(1);
    expect(d.graphics[0]!.name).toBe('B');
    expect(box(d.graphics[0]!.shape)).toEqual([0, 0, 20, 0]);
    expect(d.shape.edges).toEqual([]);
    // A escala é 1 e o Y é invertido no quadro de 288: (50, 60) do desenho cai em (50, 228).
    expect(d.items).toEqual([
      { kind: 'instance', graphic: 0, matrix: matrixOf(1, 0, 0, 1, 50, 228) },
      { kind: 'instance', graphic: 0, matrix: matrixOf(1, 0, 0, 1, 100, 278) },
    ]);
    expect(d.notes).toEqual([]);
  });

  it('ponto base fora da origem', () => {
    const d = withBlocks(insert('B', { x: 50, y: 60 }), [block('B', [10, 20], line(10, 20, 30, 20) + line(10, 20, 10, 50))]);
    // O ponto base é a origem do Graphic: (10, 20) vai a (0, 0), o Y para baixo.
    expect(box(d.graphics[0]!.shape)).toEqual([0, -30, 20, 0]);
    // O ponto base cai na inserção.
    expect(instances(d)[0]!.matrix).toEqual(matrixOf(1, 0, 0, 1, 50, 228));
  });

  it('escala, giro e espelho entram na matriz da instância', () => {
    const d = withBlocks(insert('B', { x: 100, y: 100, scaleX: 2, scaleY: 3, rotation: 90 }) + insert('B', { x: 100, y: 100, scaleX: -1, scaleY: 1 }) + insert('B', { x: 100, y: 100, scaleX: -1, scaleY: -1 }), [lineBlock('B')]);
    const [a, b, c] = instances(d).map((i) => i.matrix);
    // O eixo x do bloco com escala 2 e giro de 90° aponta para cima no desenho, e para cima na tela é y negativo.
    expect(a).toEqual(matrixOf(0, -2, 3, 0, 100, 188));
    // sx = −1 espelha em x.
    expect(b).toEqual(matrixOf(-1, 0, 0, 1, 100, 188));
    // sx = sy = −1 é o giro de 180°.
    expect(c).toEqual(matrixOf(-1, 0, 0, -1, 100, 188));
  });

  it('a extrusão (0, 0, −1) espelha o x do INSERT: a inserção e o desenho', () => {
    const d = withBlocks(withNormal(insert('B', { x: -100, y: 100 }), [0, 0, -1]), [lineBlock('B')]);
    // A inserção (−100, 100) no OCS é (100, 100) no mundo; o bloco sai espelhado em x.
    expect(instances(d)[0]!.matrix).toEqual(matrixOf(-1, 0, 0, 1, 100, 188));
  });

  it('mil INSERT do mesmo bloco dão um Graphic e mil instâncias', () => {
    let inserts = '';
    for (let i = 0; i < 1000; i++) inserts += insert('B', { x: i % 100, y: Math.floor(i / 100) * 10 });
    const d = withBlocks(inserts, [lineBlock('B', [0, 0], 5)]);
    expect(d.graphics).toHaveLength(1);
    expect(instances(d)).toHaveLength(1000);
  });

  it('bloco sem INSERT não entra', () => {
    const d = withBlocks(line(0, 0, 50, 0), [lineBlock('B'), lineBlock('C')]);
    expect(d.graphics).toEqual([]);
    expect(d.items).toEqual([]);
    expect(d.notes).toEqual([]);
  });

  it('bloco vazio, ou só com o que não desenha, não vira Graphic nem instância', () => {
    const d = withBlocks(insert('B') + insert('C'), [block('B', [0, 0], ''), block('C', [0, 0], line(5, 5, 5, 5))]);
    expect(d.graphics).toEqual([]);
    expect(d.items).toEqual([]);
  });

  it('a leitura segue depois do INSERT: o que vem depois entra na forma do arquivo', () => {
    const d = withBlocks(insert('B', { x: 10, y: 10 }) + line(0, 100, 50, 100), [lineBlock('B')]);
    expect(d.shape.edges).toHaveLength(1);
    expect(instances(d)).toHaveLength(1);
  });

  it('escala 0 dá a nota e o resto entra', () => {
    const d = withBlocks(insert('B', { scaleX: 0 }) + insert('B', { x: 5, y: 5 }) + line(0, 100, 50, 100), [lineBlock('B')]);
    expect(instances(d)).toHaveLength(1);
    expect(d.shape.edges).toHaveLength(1);
    expect(noteKinds(d)).toEqual(['insertScale:INSERT:1']);
    expect(dxfOutputLines('b.dxf', d)).toEqual(['b.dxf: 1 INSERT entity with a zero scale not imported.']);
  });

  it('o INSERT de bloco que falta dá a nota e o resto entra', () => {
    const d = withBlocks(insert('NADA') + line(0, 100, 50, 100), []);
    expect(d.shape.edges).toHaveLength(1);
    expect(noteKinds(d)).toEqual(['insertMissing:INSERT:1']);
  });

  it('o nome do bloco vale sem maiúsculas e sem espaços nas pontas; o do Graphic é o do BLOCK', () => {
    const d = withBlocks(insert('porta') + insert(' PORTA '), [block('Porta', [0, 0], line(0, 0, 10, 0))]);
    expect(d.graphics.map((g) => g.name)).toEqual(['Porta']);
    expect(instances(d)).toHaveLength(2);
  });

  it('o ponto fora de ±DXF_COORD_LIMIT depois da conta recusa o arquivo', () => {
    const r = readDxf(dxfFile(insert('B', { x: 1e12, y: 0 }), EXT, [lineBlock('B')]));
    expect(r).toEqual({ ok: false, failure: { kind: 'coordinates' } });
  });

  it('a escala que passa do que o documento guarda não entra e dá a nota', () => {
    const d = withBlocks(insert('B', { scale: 1e9 }) + insert('B', { x: 5, y: 5 }), [lineBlock('B')]);
    expect(instances(d)).toHaveLength(1);
    expect(noteKinds(d)).toEqual(['insertRange:INSERT:1']);
  });

  it('a extrusão nula dá a nota de definição inválida', () => {
    const d = withBlocks(withNormal(insert('B'), [0, 0, 0]) + insert('B', { x: 5, y: 5 }), [lineBlock('B')]);
    expect(instances(d)).toHaveLength(1);
    expect(noteKinds(d)).toEqual(['invalid:INSERT:1']);
  });

  it('as notas de leitura do bloco saem uma vez, só quando o bloco é alcançado', () => {
    const odd = pair(0, 'WIPEOUT') + line(0, 0, 10, 0);
    const d = withBlocks(insert('A') + insert('A', { x: 5 }) + insert('A', { x: 9 }), [block('A', [0, 0], odd), block('Solto', [0, 0], odd)]);
    expect(noteKinds(d)).toEqual(['unread:WIPEOUT:1']);
    expect(noteKinds(withBlocks(line(0, 0, 5, 5), [block('Solto', [0, 0], odd)]))).toEqual([]);
  });

  it('o texto do bloco vai no Graphic, com a âncora no espaço dele', () => {
    const d = withBlocks(insert('B', { x: 100, y: 100 }), [block('B', [10, 10], text('oi', 20, 30, 5))]);
    expect(d.texts).toEqual([]);
    expect(d.graphics[0]!.texts).toHaveLength(1);
    // A âncora (20, 30) com o ponto base (10, 10) e o Y para baixo: (10, −20).
    expect(d.graphics[0]!.texts[0]!.anchor).toEqual([10, -20]);
    expect(d.graphics[0]!.items).toEqual([{ kind: 'text', index: 0 }]);
  });
});

describe('blocos dentro de blocos', () => {
  const withBlocks = (entities: string, blocks: string[]): DxfDrawing => drawingOf(dxfFile(entities, EXT, blocks));
  const noteKinds = (d: DxfDrawing): string[] => d.notes.map((n) => `${n.kind}:${n.type}:${n.count}`);

  it('bloco dentro de bloco vira Graphic dentro de Graphic, o de dentro antes na lista', () => {
    const d = withBlocks(insert('Fora', { x: 10, y: 10 }), [block('Fora', [0, 0], line(0, 0, 30, 0) + insert('Dentro', { x: 5, y: 5, scale: 2 })), block('Dentro', [0, 0], line(0, 0, 10, 0))]);
    expect(d.graphics.map((g) => g.name)).toEqual(['Dentro', 'Fora']);
    const fora = d.graphics[1]!;
    expect(fora.items).toEqual([{ kind: 'instance', graphic: 0, matrix: { a: 2, b: 0, c: 0, d: 2, tx: 5, ty: -5 } }]);
    expect(d.items).toEqual([{ kind: 'instance', graphic: 1, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 278 } }]);
  });

  it('o bloco usado por dois blocos é um Graphic só', () => {
    const d = withBlocks(insert('A') + insert('B'), [block('A', [0, 0], insert('Folha')), block('B', [0, 0], insert('Folha', { x: 3 })), block('Folha', [0, 0], line(0, 0, 4, 0))]);
    expect(d.graphics.map((g) => g.name)).toEqual(['Folha', 'A', 'B']);
  });

  it('bloco que insere a si mesmo, direto ou por outro, não trava e dá a nota', () => {
    const direct = withBlocks(insert('A') + line(0, 100, 50, 100), [block('A', [0, 0], line(0, 0, 10, 0) + insert('A', { x: 5 }))]);
    expect(direct.graphics.map((g) => g.name)).toEqual(['A']);
    expect(direct.shape.edges).toHaveLength(1);
    expect(noteKinds(direct)).toEqual(['blockCycle:INSERT:1']);
    const viaOther = withBlocks(insert('A'), [block('A', [0, 0], line(0, 0, 10, 0) + insert('B')), block('B', [0, 0], line(0, 5, 10, 5) + insert('A'))]);
    expect(viaOther.graphics.map((g) => g.name)).toEqual(['B', 'A']);
    expect(noteKinds(viaOther)).toEqual(['blockCycle:INSERT:1']);
    expect(dxfOutputLines('c.dxf', viaOther)).toEqual(['c.dxf: 1 INSERT entity that insert their own block not imported.']);
  });

  it('cadeia além do limite de aninhamento dá a nota e o resto entra', () => {
    const chain = (count: number): string[] => Array.from({ length: count }, (_, k) => block(`N${k + 1}`, [0, 0], line(0, k + 1, 5, k + 1) + (k + 1 < count ? insert(`N${k + 2}`) : '')));
    const d = withBlocks(insert('N1') + line(0, 200, 50, 200), chain(DXF_BLOCK_NESTING_LIMIT + 4));
    // Entram os blocos até o nível permitido; a referência seguinte dá a nota; o resto do arquivo entra.
    expect(d.graphics).toHaveLength(DXF_BLOCK_NESTING_LIMIT);
    expect(d.graphics[0]!.name).toBe(`N${DXF_BLOCK_NESTING_LIMIT}`);
    expect(noteKinds(d)).toEqual(['blockDepth:INSERT:1']);
    expect(d.shape.edges).toHaveLength(1);
    // O que cabe no limite entra todo.
    const fits = withBlocks(insert('N1'), chain(DXF_BLOCK_NESTING_LIMIT));
    expect(fits.graphics).toHaveLength(DXF_BLOCK_NESTING_LIMIT);
    expect(fits.notes).toEqual([]);
  });
});

describe('MINSERT', () => {
  const withBlocks = (entities: string, blocks: string[]): DxfDrawing => drawingOf(dxfFile(entities, EXT, blocks));
  const instances = (d: DxfDrawing) => d.items.flatMap((i) => (i.kind === 'instance' ? [i] : []));

  it('MINSERT de bloco nomeado dá uma instância por célula', () => {
    const d = withBlocks(insert('B', { x: 10, y: 10, columns: 3, rows: 2, columnSpacing: 30, rowSpacing: 40 }), [block('B', [0, 0], line(0, 0, 5, 0))]);
    expect(d.graphics).toHaveLength(1);
    const cells = instances(d).map((i) => [i.matrix.tx, i.matrix.ty]);
    // Linha a linha; o Y do desenho sobe e o da tela desce.
    expect(cells).toEqual([[10, 278], [40, 278], [70, 278], [10, 238], [40, 238], [70, 238]]);
  });

  it('o MINSERT girado anda pelos espaçamentos girados e a escala não os multiplica', () => {
    const d = withBlocks(insert('B', { x: 100, y: 100, rotation: 90, scale: 2, columns: 2, rows: 1, columnSpacing: 30 }), [block('B', [0, 0], line(0, 0, 5, 0))]);
    const [first, second] = instances(d);
    expect(first!.matrix.tx).toBe(100);
    // O deslocamento (30, 0) gira 90° para (0, 30) no desenho: sobe 30 na tela.
    expect(second!.matrix.tx).toBe(100);
    expect(second!.matrix.ty).toBe(first!.matrix.ty - 30);
  });

  it('MINSERT de bloco anônimo desenha cada célula no lugar', () => {
    const d = withBlocks(insert('*U1', { x: 10, y: 10, columns: 2, rows: 2, columnSpacing: 50, rowSpacing: 50 }), [block('*U1', [0, 0], line(0, 0, 20, 0), 1)]);
    expect(d.graphics).toEqual([]);
    expect(d.shape.edges).toHaveLength(4);
    expect(box(d.shape)).toEqual([10, 228, 80, 278]);
  });
});

describe('bloco anônimo, cota e LEADER', () => {
  const withBlocks = (entities: string, blocks: string[], vars = {}): DxfDrawing => drawingOf(dxfFile(entities, EXT, blocks, vars));
  const noteKinds = (d: DxfDrawing): string[] => d.notes.map((n) => `${n.kind}:${n.type}:${n.count}`);

  it('bloco anônimo é desenhado no lugar e funde com o resto, sem Graphic', () => {
    const d = withBlocks(line(50, 0, 50, 100) + insert('*U1', { x: 0, y: 50 }), [block('*U1', [0, 0], line(0, 0, 100, 0), 1)]);
    expect(d.graphics).toEqual([]);
    expect(d.items).toEqual([]);
    // As duas retas se cruzam em (50, 50): quatro pedaços no lugar de duas.
    expect(d.shape.edges).toHaveLength(4);
  });

  it('o bloco anônimo no lugar usa o giro, a escala e o ponto base do INSERT', () => {
    const d = withBlocks(insert('*U1', { x: 100, y: 100, rotation: 90, scale: 2 }), [block('*U1', [10, 0], line(10, 0, 20, 0), 1)]);
    // O ponto base (10, 0) vai a (100, 100); o eixo x do bloco com escala 2 e giro de 90° sobe: de (100, 100) a (100, 120).
    expect(box(d.shape)).toEqual([100, 168, 100, 188]);
  });

  it('DIMENSION e ARC_DIMENSION desenham o bloco delas deslocado pelo 12/22', () => {
    const blocks = [block('*D1', [0, 0], line(0, 0, 40, 0), 1), block('*D2', [0, 0], line(0, 0, 0, 40), 1)];
    const d = withBlocks(dimension('*D1', { offset: [10, 20] }) + dimension('*D2', { type: 'ARC_DIMENSION' }), blocks);
    expect(d.graphics).toEqual([]);
    expect(d.shape.edges).toHaveLength(2);
    const points = d.shape.edges.flatMap((e) => [e.seg.a, e.seg.b]);
    // O bloco de x: de (10, 20) a (50, 20) no desenho.
    expect(points.some((p) => p[0] === 10 && p[1] === 268)).toBe(true);
    expect(points.some((p) => p[0] === 50 && p[1] === 268)).toBe(true);
    // O outro sem 12/22 fica onde está: de (0, 0) a (0, 40).
    expect(points.some((p) => p[0] === 0 && p[1] === 288)).toBe(true);
    expect(points.some((p) => p[0] === 0 && p[1] === 248)).toBe(true);
  });

  it('o INSERT de bloco nomeado de dentro do bloco da cota vira Graphic', () => {
    const d = withBlocks(dimension('*D1'), [block('*D1', [0, 0], line(0, 0, 40, 0) + insert('Seta', { x: 40 }), 1), block('Seta', [0, 0], line(0, 0, 4, 2))]);
    expect(d.graphics.map((g) => g.name)).toEqual(['Seta']);
    expect(d.shape.edges).toHaveLength(1);
    expect(d.items).toHaveLength(1);
  });

  it('DIMENSION de bloco que falta dá a nota', () => {
    const d = withBlocks(dimension('*D9') + dimension('*D8', { type: 'ARC_DIMENSION' }) + line(0, 0, 10, 0), []);
    expect(noteKinds(d)).toEqual(['insertMissing:DIMENSION:1', 'insertMissing:ARC_DIMENSION:1']);
    expect(dxfOutputLines('c.dxf', d)).toEqual(['c.dxf: 1 DIMENSION entity referring to a missing block not imported.', 'c.dxf: 1 ARC_DIMENSION entity referring to a missing block not imported.']);
    expect(d.shape.edges).toHaveLength(1);
  });

  it('bloco de layout e XREF ficam de fora com nota', () => {
    const blocks = [block('*Model_Space', [0, 0], line(0, 0, 50, 0)), block('Ext', [0, 0], line(0, 0, 50, 0), 4)];
    const d = withBlocks(insert('*Model_Space') + insert('Ext') + insert('Ext'), blocks);
    expect(d.graphics).toEqual([]);
    expect(d.shape.edges).toEqual([]);
    expect(noteKinds(d)).toEqual(['insertMissing:INSERT:1', 'xref:INSERT:2']);
    expect(dxfOutputLines('x.dxf', d)).toEqual(['x.dxf: 1 INSERT entity referring to a missing block not imported.', 'x.dxf: 2 INSERT entities of external references not imported.', 'x.dxf: Nothing to draw.']);
  });

  it('LEADER desenha o caminho e a seta cheia pelo DIMSTYLE', () => {
    const vars = { dimStyles: [dimstyle('Meu', { arrowSize: 10, scale: 2 })] };
    const d = withBlocks(leader([[100, 100], [200, 100], [200, 150]], { dimstyle: 'Meu' }), [], vars);
    // O caminho: 2 retas; a seta: um triângulo cheio de 20 (10 · 2) de comprimento.
    const strokes = d.shape.edges.filter((e) => e.stroke !== null);
    expect(strokes).toHaveLength(2);
    expect(strokes.every((e) => e.stroke!.color === '#000000')).toBe(true);
    expect(d.shape.edges.length).toBeGreaterThanOrEqual(5);
    // A ponta fica no primeiro vértice (100, 188); o caminho sai da base da seta, a 20 dela.
    const points = d.shape.edges.flatMap((e) => [e.seg.a, e.seg.b]);
    expect(points.some((p) => p[0] === 100 && p[1] === 188)).toBe(true);
    expect(strokes.some((e) => [e.seg.a, e.seg.b].some((p) => p[0] === 120 && p[1] === 188))).toBe(true);
    // O preenchimento é da cor do LEADER.
    expect(d.shape.edges.some((e) => e.left?.color === '#000000' || e.right?.color === '#000000')).toBe(true);
  });

  it('o LEADER sem estilo usa o tamanho e a escala do cabeçalho, e sem eles 2,5 por 1', () => {
    const start = (vars: object): number => {
      const d = withBlocks(leader([[100, 100], [200, 100]]), [], vars);
      const strokes = d.shape.edges.filter((e) => e.stroke !== null);
      return Math.min(...strokes.flatMap((e) => [e.seg.a[0], e.seg.b[0]]));
    };
    // O caminho começa na base da seta: a ponta em 100 mais o tamanho.
    expect(start({})).toBe(102.5);
    expect(start({ dimasz: 5, dimscale: 2 })).toBe(110);
    // Escala 0 vale 1.
    expect(start({ dimasz: 5, dimscale: 0 })).toBe(105);
    // O estilo que existe manda sobre o cabeçalho.
    expect(start({ dimasz: 5, dimStyles: [dimstyle('Standard', { arrowSize: 8 })] })).toBe(108);
  });

  it('o LEADER sem seta é só o caminho e o de spline é uma curva', () => {
    const plain = withBlocks(leader([[100, 100], [200, 100], [200, 150]], { arrow: false }), []);
    expect(plain.shape.edges.every((e) => e.stroke !== null)).toBe(true);
    expect(plain.shape.edges).toHaveLength(2);
    const curved = withBlocks(leader([[50, 50], [100, 100], [150, 60], [200, 120]], { arrow: false, spline: true }), []);
    expect(curved.shape.edges.length).toBeGreaterThan(3);
    expect(curved.shape.edges.some((e) => !e.seg.line)).toBe(true);
  });

  it('o LEADER de dentro de um bloco vai no Graphic dele', () => {
    const d = withBlocks(insert('B', { x: 10, y: 10 }), [block('B', [0, 0], leader([[0, 0], [50, 0]], { arrow: true }))]);
    expect(d.graphics).toHaveLength(1);
    expect(d.graphics[0]!.shape.edges.some((e) => e.stroke === null)).toBe(true);
  });
});

describe('ATTRIB', () => {
  const withBlocks = (entities: string, blocks: string[]): DxfDrawing => drawingOf(dxfFile(entities, EXT, blocks));
  const noteKinds = (d: DxfDrawing): string[] => d.notes.map((n) => `${n.kind}:${n.type}:${n.count}`);
  const characters = (d: DxfDrawing, index: number): string => d.texts[index]!.runs.map((r) => r.characters).join('');

  it('ATTRIB visível vira texto logo depois da instância, invisível não entra', () => {
    const attribs = [attrib('visivel', 10, 20, 5, { tag: 'A' }), attrib('oculto', 10, 40, 5, { tag: 'B', flags: 1 })];
    const d = withBlocks(insert('B', { x: 0, y: 0, attribs }) + text('depois', 5, 5, 3), [block('B', [0, 0], line(0, 0, 10, 0))]);
    expect(d.items.map((i) => i.kind)).toEqual(['instance', 'text', 'text']);
    expect(d.texts).toHaveLength(2);
    expect(characters(d, 0)).toBe('visivel');
    expect(characters(d, 1)).toBe('depois');
    // A âncora já é a do desenho: (10, 20) → (10, 268).
    expect(d.texts[0]!.anchor).toEqual([10, 268]);
    expect(d.notes).toEqual([]);
  });

  it('o INSERT sem bloco que desenhe ainda mostra os ATTRIB', () => {
    const d = withBlocks(insert('B', { attribs: [attrib('so texto', 10, 20, 5)] }), [block('B', [0, 0], '')]);
    expect(d.graphics).toEqual([]);
    expect(d.items.map((i) => i.kind)).toEqual(['text']);
  });

  it('ATTRIB usa o 74 como alinhamento vertical', () => {
    const d = withBlocks(insert('B', { attribs: [attrib('a', 10, 20, 5, { valign: 3 }), attrib('b', 10, 30, 5, { valign: 1 }), attrib('c', 10, 40, 5)] }), [block('B', [0, 0], line(0, 0, 10, 0))]);
    expect(d.texts.map((t) => t.valign)).toEqual(['top', 'bottom', 'baseline']);
  });

  it('ATTRIB de várias linhas entra numa linha com nota', () => {
    const d = withBlocks(insert('B', { attribs: [attrib('linha', 10, 20, 5, { multiline: true })] }), [block('B', [0, 0], line(0, 0, 10, 0))]);
    expect(d.texts).toHaveLength(1);
    expect(noteKinds(d)).toEqual(['attribMultiline:ATTRIB:1']);
    expect(dxfOutputLines('a.dxf', d)).toEqual(['a.dxf: 1 ATTRIB entity with several lines imported as one line.']);
  });

  it('ATTRIB de INSERT dentro de bloco fica no Graphic', () => {
    const inner = insert('Folha', { x: 5, y: 5, attribs: [attrib('rotulo', 8, 9, 2)] });
    const d = withBlocks(insert('Fora', { x: 50, y: 50 }), [block('Fora', [0, 0], inner), block('Folha', [0, 0], line(0, 0, 4, 0))]);
    expect(d.texts).toEqual([]);
    const fora = d.graphics.find((g) => g.name === 'Fora')!;
    expect(fora.texts).toHaveLength(1);
    expect(fora.items.map((i) => i.kind)).toEqual(['instance', 'text']);
    expect(fora.texts[0]!.anchor).toEqual([8, -9]);
  });

  it('o ATTRIB de cada célula do MINSERT anda com a célula', () => {
    const d = withBlocks(insert('B', { x: 0, y: 0, columns: 2, columnSpacing: 50, attribs: [attrib('t', 10, 10, 5)] }), [block('B', [0, 0], line(0, 0, 10, 0))]);
    expect(d.items.map((i) => i.kind)).toEqual(['instance', 'text', 'instance', 'text']);
    expect(d.texts.map((t) => t.anchor)).toEqual([[10, 278], [60, 278]]);
  });

  it('o ATTDEF do bloco não desenha e o solto no arquivo continua não lido', () => {
    const d = withBlocks(insert('B') + attdef('molde', 0, 0, 2), [block('B', [0, 0], line(0, 0, 10, 0) + attdef('molde', 0, 0, 2))]);
    expect(d.texts).toEqual([]);
    expect(noteKinds(d)).toEqual(['unread:ATTDEF:1']);
  });
});

describe('BYBLOCK', () => {
  const withBlocks = (entities: string, blocks: string[]): DxfDrawing => drawingOf(dxfFile(entities, EXT, blocks));
  const strokeColors = (g: { shape: Shape }): string[] => g.shape.edges.map((e) => e.stroke!.color);
  const byBlock = (e: string): string => withPaint(e, { color: 0 });
  const instances = (d: DxfDrawing) => d.items.flatMap((i) => (i.kind === 'instance' ? [i] : []));

  it('bloco com BYBLOCK inserido em duas cores dá dois Graphics', () => {
    const d = withBlocks(insert('B', { color: 1 }) + insert('B', { x: 10, color: 5 }) + insert('B', { x: 20, color: 1 }), [block('B', [0, 0], byBlock(line(0, 0, 10, 0)))]);
    expect(d.graphics.map((g) => g.name)).toEqual(['B', 'B']);
    expect(d.graphics.map((g) => strokeColors(g)[0])).toEqual(['#ff0000', '#0000ff']);
    // O terceiro INSERT reusa o Graphic do primeiro.
    expect(instances(d).map((i) => i.graphic)).toEqual([0, 1, 0]);
  });

  it('o INSERT sem cor passa o preto ao BYBLOCK de dentro', () => {
    const d = withBlocks(insert('B'), [block('B', [0, 0], byBlock(line(0, 0, 10, 0)))]);
    expect(strokeColors(d.graphics[0]!)).toEqual(['#000000']);
  });

  it('bloco sem BYBLOCK dá um Graphic qualquer que seja a cor do INSERT', () => {
    const d = withBlocks(insert('B', { color: 1 }) + insert('B', { x: 10, color: 5 }), [block('B', [0, 0], withPaint(line(0, 0, 10, 0), { color: 3 }))]);
    expect(d.graphics).toHaveLength(1);
    expect(strokeColors(d.graphics[0]!)).toEqual(['#00ff00']);
    expect(instances(d)).toHaveLength(2);
  });

  it('BYBLOCK passa por INSERT BYBLOCK de dentro', () => {
    const d = withBlocks(insert('Fora', { color: 1 }) + insert('Fora', { x: 10, color: 5 }), [block('Fora', [0, 0], byBlock(insert('Dentro'))), block('Dentro', [0, 0], byBlock(line(0, 0, 10, 0)))]);
    expect(d.graphics.map((g) => g.name)).toEqual(['Dentro', 'Fora', 'Dentro', 'Fora']);
    expect([d.graphics[0], d.graphics[2]].map((g) => strokeColors(g!)[0])).toEqual(['#ff0000', '#0000ff']);
    // O INSERT de cor própria de dentro corta a passagem: o de dentro vê a cor dele.
    const own = withBlocks(insert('Fora', { color: 1 }) + insert('Fora', { x: 10, color: 5 }), [block('Fora', [0, 0], withPaint(insert('Dentro'), { color: 3 })), block('Dentro', [0, 0], byBlock(line(0, 0, 10, 0)))]);
    expect(own.graphics.map((g) => g.name)).toEqual(['Dentro', 'Fora']);
    expect(strokeColors(own.graphics[0]!)).toEqual(['#00ff00']);
  });

  it('preenchimento e texto BYBLOCK também tomam a cor do INSERT', () => {
    const square = byBlock(hatch([{ polyline: [[0, 0], [10, 0], [10, 10], [0, 10]] }]));
    const label = byBlock(text('x', 0, 0, 5));
    const d = withBlocks(insert('B', { color: 1 }) + insert('B', { x: 30, color: 5 }), [block('B', [0, 0], square + label)]);
    expect(d.graphics).toHaveLength(2);
    const fillOf = (g: { shape: Shape }): string | undefined => g.shape.edges.map((e) => e.left?.color ?? e.right?.color).find((c) => c !== undefined);
    expect(d.graphics.map(fillOf)).toEqual(['#ff0000', '#0000ff']);
    expect(d.graphics.map((g) => g.texts[0]!.runs[0]!.color)).toEqual(['#ff0000', '#0000ff']);
  });

  it('a transparência BYBLOCK toma o alfa do INSERT', () => {
    const half = { color: 1, transparency: 0x02000080 };
    const d = withBlocks(withPaint(insert('B'), half), [block('B', [0, 0], withPaint(line(0, 0, 10, 0), { color: 1, transparency: 0x01000000 }))]);
    expect(strokeColors(d.graphics[0]!)).toEqual(['#ff000080']);
  });

  it('o MTEXT com \\C0; dentro do bloco toma a cor do INSERT, e no arquivo guarda a da entidade', () => {
    const d = withBlocks(insert('B', { color: 1 }) + insert('B', { x: 30, color: 5 }), [block('B', [0, 0], mtext('\\C0;oi', 0, 0, 5, { color: 3 }))]);
    expect(d.graphics.map((g) => g.texts[0]!.runs[0]!.color)).toEqual(['#ff0000', '#0000ff']);
    const top = drawingOf(dxfFile(mtext('\\C0;oi', 0, 0, 5, { color: 3 }), EXT));
    expect(top.texts[0]!.runs[0]!.color).toBe('#00ff00');
  });

  it('o BYBLOCK da cota toma a cor da cota', () => {
    const d = withBlocks(withPaint(dimension('*D1'), { color: 5 }), [block('*D1', [0, 0], byBlock(line(0, 0, 40, 0)), 1)]);
    expect(d.shape.edges.map((e) => e.stroke!.color)).toEqual(['#0000ff']);
  });

  it('no arquivo o BYBLOCK é preto e opaco', () => {
    const d = drawingOf(dxfFile(byBlock(line(0, 0, 10, 0)) + withPaint(line(0, 5, 10, 5), { color: 1, transparency: 0x01000000 }), EXT));
    expect(d.shape.edges.map((e) => e.stroke!.color).sort()).toEqual(['#000000', '#ff0000']);
  });
});

describe('os limites da conversão com blocos', () => {
  const withBlocks = (entities: string, blocks: string[]): DxfDrawing => drawingOf(dxfFile(entities, EXT, blocks));
  const noteKinds = (d: DxfDrawing): string[] => d.notes.map((n) => `${n.kind}:${n.type}:${n.count}`);
  const instances = (d: DxfDrawing) => d.items.flatMap((i) => (i.kind === 'instance' ? [i] : []));

  it('o MINSERT enorme de bloco nomeado para no peso expandido, com a nota, e o que vem antes fica', () => {
    const d = withBlocks(line(0, 0, 10, 0) + insert('B', { columns: 400, rows: 400, columnSpacing: 0.5, rowSpacing: 0.5 }), [block('B', [0, 0], line(0, 0, 1, 0))]);
    expect(d.shape.edges).toHaveLength(1);
    expect(instances(d).length).toBeLessThanOrEqual(DXF_EXPANDED_LIMIT);
    expect(noteKinds(d)).toContain('blockLimit:INSERT:1');
  });

  it('o peso do Graphic acompanha as arestas da forma: 5 arestas pesam 1, 25 pesam 5, e o peso soma pelas instâncias de dentro', () => {
    const lines = (n: number): string => Array.from({ length: n }, (_, i) => line(0, i * 2, 1, i * 2)).join('');
    const grid = { columns: 300, rows: 300, columnSpacing: 3, rowSpacing: 60 };
    const light = withBlocks(insert('B', grid), [block('B', [0, 0], lines(5))]);
    expect(light.graphics[0]!.shape.edges).toHaveLength(5);
    expect(instances(light)).toHaveLength(90_000);
    expect(noteKinds(light)).toEqual([]);
    const heavy = withBlocks(insert('B', grid), [block('B', [0, 0], lines(25))]);
    expect(heavy.graphics[0]!.shape.edges).toHaveLength(25);
    expect(instances(heavy)).toHaveLength(DXF_EXPANDED_LIMIT / 5);
    expect(noteKinds(heavy)).toEqual(['blockLimit:INSERT:1']);
    // Três instâncias do bloco de peso 5 pesam 15, e as três de dentro do Graphic também são postas (uma vez): cabem (100 000 − 15) / 15 do bloco que as contém.
    const nested = withBlocks(insert('Fora', { columns: 100, rows: 100, columnSpacing: 100, rowSpacing: 100 }), [
      block('H', [0, 0], lines(25)),
      block('Fora', [0, 0], insert('H') + insert('H', { x: 30 }) + insert('H', { x: 60 })),
    ]);
    expect(instances(nested)).toHaveLength(Math.floor((DXF_EXPANDED_LIMIT - 15) / 15));
    expect(noteKinds(nested)).toEqual(['blockLimit:INSERT:1']);
  });

  it('o bloco que estoura o peso é descartado inteiro e a referência dá a nota', () => {
    // Cada nível tem 10 instâncias do anterior: o peso explode com a profundidade.
    const blocks: string[] = [block('L0', [0, 0], line(0, 0, 1, 0))];
    for (let i = 1; i <= 8; i++) blocks.push(block(`L${i}`, [0, 0], Array.from({ length: 10 }, (_, k) => insert(`L${i - 1}`, { x: k })).join('')));
    const start = performance.now();
    const d = withBlocks(insert('L8') + line(0, 100, 50, 100), blocks);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(d.notes.some((n) => n.kind === 'blockLimit' && n.type === 'INSERT')).toBe(true);
    expect(d.shape.edges).toHaveLength(1);
    // Os Graphics que couberam ficam; o que passou do peso não.
    expect(d.graphics.length).toBeGreaterThan(0);
    expect(d.graphics.every((g) => g.name !== 'L8')).toBe(true);
  });
});
