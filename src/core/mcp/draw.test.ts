import { describe, expect, it } from 'vitest';
import { createDocument, drawOnLayer, frameContentAt, type Doc } from '../document';
import { drawIntoObject, drawObjectOnLayer } from '../drawingObject';
import { shapeFromDrag } from '../drawingTools';
import { placeFrameSelection } from '../group';
import { setFrameContent } from '../document';
import { DEFAULT_TOOLBAR, toolbarAfter, toolbarStyle, toolbarWithHinting, type ToolbarPaint } from '../repaint';
import type { OvalOptions } from '../ovalOptions';
import { penSegmentOver, penSegmentShape } from '../pen';
import { emptyShape, ovalShape, rectangleShape, roundedRectangleShape, type Shape } from '../shape';
import { fakeEnvironment } from '../text/fixtures';
import type { FontFaceInfo } from '../text/sfnt';
import { applyToRun } from '../text/textProps';
import { TEXT_TOOL_FACTORY, addTextElement, newTextFieldWithText, newTextRun } from '../text/textTool';
import { editorOf, openDoc, worldOf } from './mcpFixtures';
import { runEditTool, type McpEdit, type McpEditEnv } from './edit';
import { runReadTool } from './read';

const fonts = fakeEnvironment();
const envOf = (over: Partial<McpEditEnv> = {}): McpEditEnv => ({
  toolbar: DEFAULT_TOOLBAR,
  objectDrawing: false,
  textAttrs: { ...TEXT_TOOL_FACTORY, face: 'Fake', size: 10 },
  fonts,
  contactSensitive: true,
  now: 1000,
  busy: null,
  ...over,
});

const docWith = (): Doc => createDocument('t.fla');
const worldFor = (doc: Doc) => worldOf([openDoc(1, doc)]);
const ok = (o: ReturnType<typeof runEditTool>): McpEdit => {
  expect(o).not.toBeNull();
  if (!o!.ok) throw new Error(o!.message);
  return o!.value;
};
const err = (o: ReturnType<typeof runEditTool>): string => {
  expect(o).not.toBeNull();
  if (o!.ok) throw new Error('esperava erro');
  return o!.message;
};
const run = (name: string, args: Record<string, unknown>, doc = docWith(), env = envOf()) => runEditTool(worldFor(doc), env, name, args);
/** O mundo depois da chamada: o view novo vira o documento do editor. */
const after = (_doc: Doc, edit: McpEdit) => worldOf([{ ...openDoc(1, edit.view), editor: editorOf(edit.view) }]);
const sortedEdges = (s: Shape): string[] => s.edges.map((e) => JSON.stringify(e.seg)).sort();
const shapeOf = (d: Doc) => d.timelines[0]!.layers[0]!.keyframes[0]!.shape;

describe('draw: formas', () => {
  it('draw_rectangle sai igual ao Rectangle com a mesma barra e os mesmos cantos, solto e com Object Drawing', () => {
    const doc = docWith();
    const style = toolbarStyle(DEFAULT_TOOLBAR, 'rectangle');
    const shape = shapeFromDrag('rectangle', [100, 100], [300, 250], false, style)!;
    const loose = ok(run('draw_rectangle', { x: 100, y: 100, width: 200, height: 150 }, doc));
    expect(loose.view).toEqual(drawOnLayer(doc, 0, 0, shape));
    expect(loose.action).toBe('draw.rectangle');
    expect(loose.selection).toBeNull();
    expect(loose.committed).toBeNull();
    expect(loose.created).toHaveLength(1);

    const object = ok(run('draw_rectangle', { x: 100, y: 100, width: 200, height: 150, objectDrawing: true }, doc));
    const drawn = drawObjectOnLayer(doc, 0, 0, shape)!;
    expect(object.view).toEqual(drawn.doc);
    expect(object.selection).toEqual(placeFrameSelection({ layer: 0, frame: 0 }, drawn.selection));
    expect(object.action).toBe('draw.rectangle.objectDrawing');
    // O botão J é o padrão do argumento ausente.
    const button = ok(run('draw_rectangle', { x: 100, y: 100, width: 200, height: 150 }, doc, envOf({ objectDrawing: true })));
    expect(button.view).toEqual(drawn.doc);
  });

  it('draw_rectangle funde com o desenho de baixo como a ferramenta', () => {
    const doc = docWith();
    const red = { fill: { color: '#ff0000' }, stroke: null };
    const blue = { fill: { color: '#0000ff' }, stroke: null };
    const first = ok(run('draw_rectangle', { x: 10, y: 10, width: 100, height: 100, ...red }, doc));
    const second = ok(runEditTool(after(doc, first), envOf(), 'draw_rectangle', { x: 60, y: 60, width: 100, height: 100, ...blue }));
    const bar = (c: string): ToolbarPaint => toolbarAfter(toolbarAfter(DEFAULT_TOOLBAR, { kind: 'fillColor', color: c }), { kind: 'noStroke' });
    const a = shapeFromDrag('rectangle', [10, 10], [110, 110], false, toolbarStyle(bar('#ff0000'), 'rectangle'))!;
    const b = shapeFromDrag('rectangle', [60, 60], [160, 160], false, toolbarStyle(bar('#0000ff'), 'rectangle'))!;
    expect(second.view).toEqual(drawOnLayer(drawOnLayer(doc, 0, 0, a), 0, 0, b));
    // O azul cortou o vermelho: há arestas dos dois lados do canto de cima do azul.
    expect(shapeOf(second.view).edges.length).toBeGreaterThan(8);
  });

  it('draw_oval sai igual ao Oval', () => {
    const doc = docWith();
    const shape = shapeFromDrag('oval', [20, 30], [180, 150], false, toolbarStyle(DEFAULT_TOOLBAR, 'oval'))!;
    const edit = ok(run('draw_oval', { x: 20, y: 30, width: 160, height: 120 }, doc));
    expect(edit.view).toEqual(drawOnLayer(doc, 0, 0, shape));
    expect(edit.action).toBe('draw.oval');
    expect(ok(run('draw_oval', { x: 20, y: 30, width: 160, height: 120, objectDrawing: true }, doc)).action).toBe('draw.oval.objectDrawing');
  });

  it('draw_oval com startAngle/endAngle/innerRadius/closePath = shapeFromDrag da ferramenta com as mesmas opções (fatia 0/90, anel 50, arco aberto 45/315)', () => {
    const doc = docWith();
    const style = toolbarStyle(DEFAULT_TOOLBAR, 'oval');
    const cases: Array<[Record<string, unknown>, OvalOptions]> = [
      [{ endAngle: 90 }, { startAngle: 0, endAngle: 90, innerRadius: 0, closePath: true }],
      [{ innerRadius: 50 }, { startAngle: 0, endAngle: 0, innerRadius: 50, closePath: true }],
      [{ startAngle: 45, endAngle: 315, closePath: false }, { startAngle: 45, endAngle: 315, innerRadius: 0, closePath: false }],
    ];
    for (const [args, oval] of cases) {
      const shape = shapeFromDrag('oval', [20, 30], [180, 150], false, style, { oval })!;
      expect(ok(run('draw_oval', { x: 20, y: 30, width: 160, height: 120, ...args }, doc)).view).toEqual(drawOnLayer(doc, 0, 0, shape));
    }
  });

  it('sem os argumentos a oval é a de hoje', () => {
    const doc = docWith();
    const plain = ok(run('draw_oval', { x: 20, y: 30, width: 160, height: 120 }, doc)).view;
    expect(ok(run('draw_oval', { x: 20, y: 30, width: 160, height: 120, startAngle: 0, endAngle: 360, innerRadius: 0, closePath: true }, doc)).view).toEqual(plain);
    expect(shapeOf(plain)).toEqual(ovalShape({ left: 20, top: 30, right: 180, bottom: 150 }, toolbarStyle(DEFAULT_TOOLBAR, 'oval').fill, toolbarStyle(DEFAULT_TOOLBAR, 'oval').stroke));
  });

  it('decimais com duas casas (2.555 → 2.56)', () => {
    const doc = docWith();
    const a = ok(run('draw_oval', { x: 20, y: 30, width: 160, height: 120, startAngle: 2.555, endAngle: 90 }, doc)).view;
    const b = ok(run('draw_oval', { x: 20, y: 30, width: 160, height: 120, startAngle: 2.56, endAngle: 90 }, doc)).view;
    expect(a).toEqual(b);
  });

  it('arco aberto sem traço recusado (Nothing to draw)', () => {
    expect(err(run('draw_oval', { x: 20, y: 30, width: 160, height: 120, endAngle: 90, closePath: false, stroke: null }))).toBe('Nothing to draw: an open arc (closePath false) needs a stroke.');
    expect(err(run('draw_oval', { x: 20, y: 30, width: 160, height: 120, fill: null, stroke: null }))).toBe('Nothing to draw: fill and stroke are both none.');
    // Volta inteira sem traço: o Close path não importa.
    expect(ok(run('draw_oval', { x: 20, y: 30, width: 160, height: 120, closePath: false, stroke: null }))).toBeDefined();
  });

  it('draw_line sai igual à Line', () => {
    const doc = docWith();
    const shape = shapeFromDrag('line', [10, 10], [210, 60], false, toolbarStyle(DEFAULT_TOOLBAR, 'line'))!;
    const edit = ok(run('draw_line', { from: [10, 10], to: [210, 60] }, doc));
    expect(edit.view).toEqual(drawOnLayer(doc, 0, 0, shape));
    expect(edit.action).toBe('draw.line');
    expect(err(run('draw_line', { from: [10, 10], to: [210, 60], stroke: null }))).toBe('A line needs a stroke.');
    expect(err(run('draw_line', { from: [10, 10], to: [10, 10] }))).toBe('Nothing to draw: the line has no length.');
    // O Hairline é o estilo da lista Style: espessura HAIRLINE_THICKNESS e sem padrão.
    const hair = ok(run('draw_line', { from: [0, 0], to: [50, 0], stroke: { style: 'hairline', color: '#00ff00' } }));
    expect(shapeOf(hair.view).edges[0]!.stroke).toMatchObject({ color: '#00ff00', thickness: 0.05 });
  });

  it('draw_path aberto sai igual aos segmentos da Pen nos mesmos pontos (retas e cúbicas)', () => {
    const doc = docWith();
    const stroke = toolbarStyle(DEFAULT_TOOLBAR, 'pen').stroke!;
    const edit = ok(run('draw_path', { start: [10, 10], segments: [{ to: [110, 10] }, { to: [210, 110], controls: [[160, 10], [210, 60]] }, { to: [210, 210] }] }, doc));
    const a = penSegmentShape([[10, 10], [10, 10], [110, 10], [110, 10]], stroke, null)!;
    const b = penSegmentShape([[110, 10], [160, 10], [210, 60], [210, 110]], stroke, null)!;
    const c = penSegmentShape([[210, 110], [210, 110], [210, 210], [210, 210]], stroke, null)!;
    expect(edit.view).toEqual(drawOnLayer(drawOnLayer(drawOnLayer(doc, 0, 0, a), 0, 0, b), 0, 0, c));
    expect(edit.action).toBe('pen.segment');
    expect(edit.selection).toBeNull();
  });

  it('draw_path com Object Drawing entra num Drawing Object só, como a Pen', () => {
    const doc = docWith();
    const stroke = toolbarStyle(DEFAULT_TOOLBAR, 'pen').stroke!;
    const edit = ok(run('draw_path', { start: [10, 10], segments: [{ to: [110, 10] }, { to: [110, 90] }], objectDrawing: true }, doc));
    const first = drawObjectOnLayer(doc, 0, 0, penSegmentShape([[10, 10], [10, 10], [110, 10], [110, 10]], stroke, null)!)!;
    const content = frameContentAt(first.doc, 0, 0)!;
    const expected = setFrameContent(first.doc, 0, 0, drawIntoObject(content, first.index, penSegmentShape([[110, 10], [110, 10], [110, 90], [110, 90]], stroke, null)!));
    expect(edit.view).toEqual(expected);
    expect(edit.action).toBe('pen.segment.objectDrawing');
    // A Pen não deixa o Drawing Object selecionado.
    expect(edit.selection).toBeNull();
    expect(edit.view.timelines[0]!.layers[0]!.keyframes[0]!.elements).toHaveLength(1);
  });

  it('draw_path fechado com preenchimento de quatro cantos é o retângulo do Rectangle', () => {
    const doc = docWith();
    const paint = { fill: { color: '#3366cc' }, stroke: { color: '#000000', thickness: 2 } };
    const path = ok(run('draw_path', { start: [100, 100], segments: [{ to: [300, 100] }, { to: [300, 250] }, { to: [100, 250] }], closed: true, ...paint }, doc));
    const rect = ok(run('draw_rectangle', { x: 100, y: 100, width: 200, height: 150, ...paint }, doc));
    expect(path.view).toEqual(rect.view);
    // O sentido anti-horário é invertido: o mesmo retângulo.
    const ccw = ok(run('draw_path', { start: [100, 100], segments: [{ to: [100, 250] }, { to: [300, 250] }, { to: [300, 100] }, { to: [100, 100] }], closed: true, ...paint }, doc));
    expect(sortedEdges(shapeOf(ccw.view))).toEqual(sortedEdges(shapeOf(rect.view)));
    expect(shapeOf(ccw.view).edges.every((e) => e.right && !e.left)).toBe(true);
    // Fechado sem fill, ou aberto, é a sequência de segmentos da Pen (sem preenchimento).
    const plain = ok(run('draw_path', { start: [100, 100], segments: [{ to: [300, 100] }, { to: [300, 250] }], closed: true }, doc));
    expect(shapeOf(plain.view).edges).toHaveLength(3);
    expect(shapeOf(plain.view).edges.every((e) => !e.left && !e.right)).toBe(true);
    expect(err(run('draw_path', { start: [0, 0], segments: [{ to: [5, 5] }], fill: { color: '#ff0000' } }))).toBe('Invalid arguments: fill needs closed: true.');
  });

  it('draw_path com controle quadrático devolve as arestas que get_frame_objects lê', () => {
    const doc = docWith();
    const edit = ok(run('draw_path', { start: [10, 10], segments: [{ to: [110, 10], control: [60, 50] }] }, doc));
    const read = runReadTool(after(doc, edit), 'get_frame_objects', { includeEdges: true });
    expect(read && read.ok).toBe(true);
    const objects = (read as any).value.layers[0].objects;
    expect(objects).toHaveLength(1);
    expect(objects[0].edges).toMatchObject([{ from: [10, 10], control: [60, 50], to: [110, 10] }]);
    expect(edit.created).toEqual([objects[0].id]);
  });

  it('cor e alfa de traço e de preenchimento, espessura, estilo e No color', () => {
    const doc = docWith();
    const edit = ok(run('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, fill: { color: '#F00', alpha: 50 }, stroke: { color: '#0000FF', alpha: 100, thickness: 3.456, style: 'dashed' } }, doc));
    const e = shapeOf(edit.view).edges.find((x) => x.right && x.stroke)!;
    expect(e.right).toEqual({ color: '#ff000080' });
    expect(e.stroke).toMatchObject({ color: '#0000ff', thickness: 3.46, pattern: { kind: 'dashed' } });
    const noStroke = ok(run('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, fill: { color: '#00ff00' }, stroke: null }, doc));
    expect(shapeOf(noStroke.view).edges.every((x) => x.stroke === null && x.right?.color === '#00ff00')).toBe(true);
    const noFill = ok(run('draw_oval', { x: 0, y: 0, width: 50, height: 50, fill: null }, doc));
    expect(shapeOf(noFill.view).edges.every((x) => x.right === null && x.stroke !== null)).toBe(true);
    expect(err(run('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, fill: null, stroke: null }))).toBe('Nothing to draw: fill and stroke are both none.');
    // Sem argumento: a barra do usuário.
    const bar = toolbarAfter(DEFAULT_TOOLBAR, { kind: 'fillColor', color: '#123456' });
    const own = ok(run('draw_rectangle', { x: 0, y: 0, width: 50, height: 50 }, doc, envOf({ toolbar: bar })));
    expect(shapeOf(own.view).edges.some((x) => x.right?.color === '#123456')).toBe(true);
  });

  it('draw_line, draw_rectangle, draw_oval e draw_path seguem o Hinting da barra', () => {
    const doc = docWith();
    const hinting = envOf({ toolbar: toolbarWithHinting(DEFAULT_TOOLBAR, true) });
    const strokes = (edit: McpEdit) => shapeOf(edit.view).edges.flatMap((e) => (e.stroke ? [e.stroke] : []));
    const calls: Array<[string, Record<string, unknown>]> = [
      ['draw_line', { from: [10, 10], to: [210, 60] }],
      ['draw_rectangle', { x: 10, y: 10, width: 100, height: 80 }],
      ['draw_oval', { x: 10, y: 10, width: 100, height: 80 }],
      ['draw_path', { start: [10, 10], segments: [{ to: [110, 10] }, { to: [110, 90], controls: [[130, 30], [130, 70]] }] }],
    ];
    for (const [name, args] of calls) {
      // a barra de hoje (com Hinting) desenha com ele; a do original, sem
      const on = strokes(ok(run(name, args, doc, hinting)));
      expect(on.length, name).toBeGreaterThan(0);
      expect(on.every((t) => t.hinting === true), name).toBe(true);
      const off = strokes(ok(run(name, args, doc)));
      expect(off.length, name).toBeGreaterThan(0);
      expect(off.every((t) => !('hinting' in t)), name).toBe(true);
    }
    // com a barra com Hinting o traço sai igual ao da ferramenta
    const shape = shapeFromDrag('line', [10, 10], [210, 60], false, toolbarStyle(hinting.toolbar, 'line'))!;
    expect(ok(run('draw_line', { from: [10, 10], to: [210, 60] }, doc, hinting)).view).toEqual(drawOnLayer(doc, 0, 0, shape));
    // os argumentos de traço (cor, espessura, estilo) não tiram o Hinting da barra
    const styled = strokes(ok(run('draw_line', { from: [0, 0], to: [50, 0], stroke: { color: '#00ff00', thickness: 3, style: 'dashed' } }, doc, hinting)));
    expect(styled[0]).toMatchObject({ color: '#00ff00', thickness: 3, hinting: true });
  });

  it('limites: espessura cortada como o Properties, alfa fora de 0 a 100 e tamanho zero recusados', () => {
    const doc = docWith();
    const thick = ok(run('draw_line', { from: [0, 0], to: [50, 0], stroke: { thickness: 500 } }, doc));
    expect(shapeOf(thick.view).edges[0]!.stroke!.thickness).toBe(200);
    const thin = ok(run('draw_line', { from: [0, 0], to: [50, 0], stroke: { thickness: 0.001 } }, doc));
    expect(shapeOf(thin.view).edges[0]!.stroke!.thickness).toBe(0.1);
    expect(err(run('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, fill: { color: '#ff0000', alpha: 101 } }))).toBe('Invalid arguments: fill.alpha must be an integer from 0 to 100.');
    expect(err(run('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, stroke: { alpha: 50 } }))).toBe('Invalid arguments: stroke.alpha needs stroke.color.');
    expect(err(run('draw_rectangle', { x: 0, y: 0, width: 50, height: 50, fill: { color: 'red' } }))).toBe('Invalid arguments: fill.color must be a color like #ff0000.');
    expect(err(run('draw_rectangle', { x: 0, y: 0, width: 0, height: 50 }))).toBe('Invalid arguments: width must be a number from 0.05 to 200000.');
    expect(err(run('draw_rectangle', { x: 200000, y: 0, width: 50, height: 50 }))).toBe('Invalid arguments: x must be a number from -100000 to 100000.');
    expect(err(run('draw_path', { start: [0, 'x'], segments: [{ to: [1, 1] }] }))).toBe('Invalid arguments: start must be [x, y] with numbers from -100000 to 100000.');
    expect(err(run('draw_path', { start: [0, 0], segments: [{ to: [1, 1], control: [0, 0], controls: [[0, 0], [1, 1]] }] }))).toBe('Invalid arguments: segments[0] can have control or controls, not both.');
    expect(err(run('draw_path', { start: [0, 0], segments: [{ to: [0, 0] }] }))).toBe('Nothing to draw: the path has no length.');
    expect(err(run('draw_path', { start: [0, 0], segments: [{ to: [5, 5] }], stroke: null }))).toBe('A line needs a stroke.');
  });
});

describe('draw: raio de canto', () => {
  it('cornerRadius 0 é o retângulo e meio lado é a oval do mesmo quadrado', () => {
    const rect = { left: 100, top: 100, right: 200, bottom: 200 };
    expect(roundedRectangleShape(rect, 0, { color: '#ff0000' }, null)).toEqual(rectangleShape(rect, { color: '#ff0000' }, null));
    const doc = docWith();
    const fill = { color: '#ff0000' };
    const round = ok(run('draw_rectangle', { x: 100, y: 100, width: 100, height: 100, cornerRadius: 50, fill, stroke: null }, doc));
    const oval = ok(run('draw_oval', { x: 100, y: 100, width: 100, height: 100, fill, stroke: null }, doc));
    expect(sortedEdges(shapeOf(round.view))).toEqual(sortedEdges(shapeOf(oval.view)));
    expect(sortedEdges(ovalShape(rect, fill, null))).toEqual(sortedEdges(shapeOf(oval.view)));
    // Raio comum: quatro retas e uma curva por canto (ρ ≤ 20 e 3ρ ≤ lado menor), dentro da caixa.
    const r12 = shapeOf(ok(run('draw_rectangle', { x: 100, y: 100, width: 200, height: 150, cornerRadius: 12, fill, stroke: null }, doc)).view);
    expect(r12.edges).toHaveLength(8);
    expect(r12.edges.filter((e) => e.seg.line)).toHaveLength(4);
    const xs = r12.edges.flatMap((e) => [e.seg.a[0], e.seg.b[0]]);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([100, 300]);
  });

  it('cornerRadius maior que meio lado é cortado', () => {
    const doc = docWith();
    const a = ok(run('draw_rectangle', { x: 100, y: 100, width: 100, height: 60, cornerRadius: 1000 }, doc));
    const b = ok(run('draw_rectangle', { x: 100, y: 100, width: 100, height: 60, cornerRadius: 30 }, doc));
    expect(a.view).toEqual(b.view);
    // Raio de meio lado do lado menor: só as retas do lado maior sobram.
    expect(shapeOf(a.view).edges.filter((e) => e.seg.line)).toHaveLength(2);
  });
});

describe('draw_rectangle: a geometria da ferramenta', () => {
  const style = toolbarStyle(DEFAULT_TOOLBAR, 'rectangle');
  const tool = (radii: Parameters<typeof roundedRectangleShape>[1], start: [number, number] = [50, 50], end: [number, number] = [250, 150]) =>
    shapeFromDrag('rectangle', start, end, false, style, { radii: typeof radii === 'number' ? { topLeft: radii, topRight: radii, bottomLeft: radii, bottomRight: radii } : radii })!;

  it('draw_rectangle com cornerRadius = shapeFromDrag da ferramenta com os quatro iguais', () => {
    const doc = docWith();
    const edit = ok(run('draw_rectangle', { x: 50, y: 50, width: 200, height: 100, cornerRadius: 30 }, doc));
    expect(edit.view).toEqual(drawOnLayer(doc, 0, 0, tool(30)));
  });

  it('cornerRadii [tl,tr,br,bl] = a ferramenta com cada canto', () => {
    const doc = docWith();
    const edit = ok(run('draw_rectangle', { x: 50, y: 50, width: 200, height: 100, cornerRadii: [10, 20, -30, 40] }, doc));
    expect(edit.view).toEqual(drawOnLayer(doc, 0, 0, tool({ topLeft: 10, topRight: 20, bottomRight: -30, bottomLeft: 40 })));
  });

  it('negativo côncavo e decimal truncado (12.9 → 12)', () => {
    const doc = docWith();
    expect(ok(run('draw_rectangle', { x: 50, y: 50, width: 200, height: 100, cornerRadius: 12.9 }, doc)).view).toEqual(drawOnLayer(doc, 0, 0, tool(12)));
    const neg = ok(run('draw_rectangle', { x: 50, y: 50, width: 200, height: 100, cornerRadius: -20 }, doc));
    expect(neg.view).toEqual(drawOnLayer(doc, 0, 0, tool(-20)));
    expect(neg.view).not.toEqual(drawOnLayer(doc, 0, 0, tool(20)));
    // Sem o limite do arraste pequeno: 3 × 2 desenha (o MCP não tem arraste).
    expect(ok(run('draw_rectangle', { x: 50, y: 50, width: 3, height: 2 }, doc)).view).toEqual(drawOnLayer(doc, 0, 0, tool(0, [50, 50], [53, 52])));
  });

  it('cornerRadius e cornerRadii juntos recusados; item fora de ±9999 recusado', () => {
    const base = { x: 50, y: 50, width: 200, height: 100 };
    expect(err(run('draw_rectangle', { ...base, cornerRadius: 5, cornerRadii: [1, 2, 3, 4] }))).toBe('Invalid arguments: give cornerRadius or cornerRadii, not both.');
    expect(err(run('draw_rectangle', { ...base, cornerRadii: [1, 2, 3, 10000] }))).toBe('Invalid arguments: cornerRadii must be 4 numbers from -9999 to 9999.');
    expect(err(run('draw_rectangle', { ...base, cornerRadii: [1, 2, 3, 'x'] }))).toBe('Invalid arguments: cornerRadii must be 4 numbers from -9999 to 9999.');
    expect(err(run('draw_rectangle', { ...base, cornerRadii: [1, 2, 3] }))).toBe('Invalid arguments: cornerRadii must have at least 4 items.');
  });
});

describe('draw: texto', () => {
  it('add_text cria um Static com o texto, a fonte, o tamanho e a cor no ponto, como a Text depois de sair', () => {
    const doc = docWith();
    const edit = ok(run('add_text', { x: 110, y: 320, text: 'AB\nBA', font: 'Fake', size: 24, color: '#222222' }, doc));
    const attrs = { ...TEXT_TOOL_FACTORY, face: 'Fake', size: 24, textType: 'static' as const };
    const expected = addTextElement(doc, 0, 0, newTextFieldWithText(attrs, '#222222', fonts, [110, 320], 'AB\nBA'));
    expect(edit.view).toEqual(expected.doc);
    expect(edit.action).toBe('text.create');
    expect(edit.selection).toBeNull();
    expect(edit.created).toEqual(['layer-1/1/0']);
    const field = edit.view.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!;
    expect(field.textType).toBe('static');
    expect(field.runs[0]).toMatchObject({ characters: 'AB\rBA', face: 'Fake', size: 24, fillColor: '#222222' });
    // Sem font, size e color: os da Text e a cor da barra.
    const own = ok(run('add_text', { x: 0, y: 0, text: 'A' }, doc, envOf({ toolbar: toolbarAfter(DEFAULT_TOOLBAR, { kind: 'fillColor', color: '#abcdef' }) })));
    expect(own.view.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.runs[0]).toMatchObject({ face: 'Fake', size: 10, fillColor: '#abcdef' });
    // Fonte de dispositivo vale mesmo fora do catálogo.
    expect(ok(run('add_text', { x: 0, y: 0, text: 'A', font: '_sans' }, doc)).view.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.runs[0]!.face).toBe('_sans');
  });

  it('add_text: fonte que não existe e texto vazio são erro; o tamanho é cortado por clampFontSize', () => {
    const doc = docWith();
    expect(err(run('add_text', { x: 0, y: 0, text: 'A', font: 'Nope' }))).toBe('Font "Nope" is not installed. Call list_fonts to see the fonts, or load_font to load a font file.');
    expect(err(run('add_text', { x: 0, y: 0, text: '' }))).toBe('Invalid arguments: text must not be empty.');
    const big = ok(run('add_text', { x: 0, y: 0, text: 'A', size: 3000 }, doc));
    expect(big.view.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.runs[0]!.size).toBe(2500);
    const odd = ok(run('add_text', { x: 0, y: 0, text: 'A', size: 12.37 }, doc));
    expect(odd.view.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.runs[0]!.size).toBe(12.35);
  });
});

describe('draw: texto com o estilo da família', () => {
  const info = (style: string, postScript: string, over: Partial<FontFaceInfo> = {}): FontFaceInfo => ({
    file: `C:\\fonts\\${postScript}.ttf`, index: 0, family: 'Archivo', style, postScript, fullName: `Archivo ${style}`, bold: false, italic: false, outlines: 'truetype', ...over,
  });
  // Archivo: Regular, Bold e o peso Black que a família tipográfica junta (o ID 2 dele é Regular, o ID 17 é Black).
  const FAMILY = [
    info('Regular', 'Archivo-Regular'),
    info('Bold', 'Archivo-Bold', { bold: true }),
    info('Regular', 'Archivo-Black', { family: 'Archivo Black', typographicFamily: 'Archivo', typographicStyle: 'Black' }),
  ];
  const env = (over: Partial<McpEditEnv> = {}) => envOf({ fonts: { ...fonts, catalog: [...fonts.catalog, ...FAMILY] }, ...over });
  const runOf = (edit: McpEdit) => edit.view.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.runs[0]!;
  const text = (args: Record<string, unknown>, e = env()) => run('add_text', { x: 0, y: 0, text: 'A', ...args }, docWith(), e);

  it('add_text com style escolhe a face da família pelo nome do estilo', () => {
    // O nome do estilo é o da lista Style (ID 17, senão o ID 2), sem diferenciar caixa: a face dá o PostScript e os flags dela.
    expect(runOf(ok(text({ font: 'Archivo', style: 'Black' })))).toMatchObject({ face: 'Archivo', postScript: 'Archivo-Black', bold: false, italic: false });
    expect(runOf(ok(text({ font: 'Archivo', style: 'bold' })))).toMatchObject({ face: 'Archivo', postScript: 'Archivo-Bold', bold: true, italic: false });
    expect(runOf(ok(text({ font: 'Archivo', style: 'Regular' })))).toMatchObject({ postScript: 'Archivo-Regular', bold: false, italic: false });
    // Sem a face na família, os quatro nomes padrão viram negrito e itálico (o desenho sintetiza o que falta).
    expect(runOf(ok(text({ font: 'Archivo', style: 'Bold Italic' })))).toMatchObject({ postScript: 'Archivo-Regular', bold: true, italic: true });
    expect(runOf(ok(text({ font: 'Archivo', style: 'Italic' })))).toMatchObject({ bold: false, italic: true });
    // Sem font, o estilo vale para a família da Text.
    expect(runOf(ok(text({ style: 'Bold' })))).toMatchObject({ face: 'Fake', bold: true, italic: false });
    // Fonte de dispositivo: só os quatro nomes padrão.
    expect(runOf(ok(text({ font: '_serif', style: 'Bold Italic' })))).toMatchObject({ face: '_serif', postScript: '_serif', bold: true, italic: true });
    // A mesma regra do Style do Properties (applyToRun): o trecho sai com a mesma face e os mesmos flags.
    const catalog = env().fonts.catalog;
    const start = newTextRun({ ...TEXT_TOOL_FACTORY, face: 'Fake', size: 10 }, '#000000', catalog); // doc-color: cor qualquer, só a face é comparada
    const faceOf = (r: { face: string; postScript: string; bold: boolean; italic: boolean }) => [r.face, r.postScript, r.bold, r.italic];
    for (const style of ['Black', 'Bold', 'Regular', 'Bold Italic', 'Italic']) {
      const viaPanel = applyToRun(start, { kind: 'fontStyle', style, via: 'panel', face: 'Archivo' }, catalog);
      expect(faceOf(runOf(ok(text({ font: 'Archivo', style })))), style).toEqual(faceOf(viaPanel));
    }
  });

  it('add_text recusa style com bold ou italic e estilo que a família não tem', () => {
    expect(err(text({ font: 'Archivo', style: 'Bold', bold: true }))).toBe('Invalid arguments: give style or bold and italic, not both.');
    expect(err(text({ style: 'Bold', italic: false }))).toBe('Invalid arguments: give style or bold and italic, not both.');
    expect(err(text({ font: 'Archivo', style: 'Heavy' }))).toBe('Font "Archivo" has no style "Heavy".');
    expect(err(text({ font: 'Archivo', style: '' }))).toBe('Font "Archivo" has no style "".');
    expect(err(text({ font: '_sans', style: 'Black' }))).toBe('Font "_sans" has no style "Black".');
    expect(err(text({ style: 'Black' }))).toBe('Font "Fake" has no style "Black".');
    expect(err(text({ font: 'Nope', style: 'Bold' }))).toBe('Font "Nope" is not installed. Call list_fonts to see the fonts, or load_font to load a font file.');
    expect(err(text({ style: 3 as unknown as string }))).toBe('Invalid arguments: style must be a string.');
  });

  it('add_text com outra fonte ou outro estilo não leva o PostScript que a Text guardava de outra face', () => {
    // A Text com um estilo escolhido no Properties guarda o PostScript dele; a ferramenta pede outra família ou outro peso e a face tem de vir da família pedida.
    const stale = { ...TEXT_TOOL_FACTORY, face: 'Fake', size: 10, postScript: 'Fake-Stale' };
    expect(runOf(ok(text({ font: 'Archivo' }, env({ textAttrs: stale }))))).toMatchObject({ face: 'Archivo', postScript: 'Archivo-Regular' });
    expect(runOf(ok(text({ bold: true }, env({ textAttrs: stale }))))).toMatchObject({ face: 'Fake', bold: true, postScript: 'Fake' });
    // Sem nada que mude a face, o PostScript da Text continua valendo.
    expect(runOf(ok(text({ size: 12 }, env({ textAttrs: stale }))))).toMatchObject({ face: 'Fake', postScript: 'Fake-Stale' });
  });
});

describe('draw: imutabilidade', () => {
  it('desenhar não muda o mundo recebido nem o documento', () => {
    const doc = docWith();
    const world = worldFor(doc);
    const front = world.documents[0]!.editor;
    const before = JSON.stringify(doc);
    ok(runEditTool(world, envOf(), 'draw_oval', { x: 0, y: 0, width: 40, height: 40 }));
    expect(world.documents[0]!.editor).toBe(front);
    expect(JSON.stringify(doc)).toBe(before);
  });
});

describe('draw_path com bitmap na barra', () => {
  it('draw_path com a barra em bitmap centra cada segmento como a Pen', () => {
    const item = { kind: 'bitmap' as const, id: 'media-1', name: 'b.png', width: 40, height: 20, compression: 'lossless' as const, data: { format: 'lossless' as const, hasAlpha: false, zlib: new Uint8Array(1) } };
    const doc: Doc = { ...docWith(), media: [item] };
    const bar: ToolbarPaint = { ...DEFAULT_TOOLBAR, strokeBitmap: { mediaId: 'media-1', width: 40, height: 20 } };
    const stroke = toolbarStyle(bar, 'pen').stroke!;
    const edit = ok(run('draw_path', { start: [100, 100], segments: [{ to: [200, 100] }, { to: [200, 300] }] }, doc, envOf({ toolbar: bar })));
    const first = penSegmentShape([[100, 100], [100, 100], [200, 100], [200, 100]], stroke, null)!;
    const one = drawOnLayer(doc, 0, 0, penSegmentOver(first, emptyShape()));
    const second = penSegmentShape([[200, 100], [200, 100], [200, 300], [200, 300]], stroke, null)!;
    expect(edit.view).toEqual(drawOnLayer(one, 0, 0, penSegmentOver(second, frameContentAt(one, 0, 0)!.shape)));
  });
});
