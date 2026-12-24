// As ferramentas MCP que desenham: draw_rectangle, draw_oval, draw_line, draw_path e add_text. A forma é a que a ferramenta
// correspondente faria com os mesmos pontos e a mesma barra (shapeFromDrag, penSegmentShape, newTextField) e entra no documento pelos mesmos
// caminhos (drawOnLayer, drawObjectOnLayer, drawIntoObject, addTextElement): a fusão do original fica com o core. Puro e imutável.
import { cubicToSegments, type Cubic } from '../cubic';
import { type GroupElement, frameContentAt, keyframeAt, drawOnLayer, setFrameContent, type Doc } from '../document';
import { drawIntoObject, drawObjectOnLayer } from '../drawingObject';
import { shapeFromDrag, type DragOptions } from '../drawingTools';
import { curveSeg, lineSeg, samePoint, type Point, type Segment } from '../geometry';
import { fitDrawnPaints } from '../gradientPlace';
import { placeFrameSelection } from '../group';
import { drawStepAction, type StepAction } from '../historyPanel';
import { INTERPOLATED_DRAW_TEXT, drawingNotice, isFolder } from '../layers';
import { commitStageSelection } from '../multiLayer';
import { penSegmentOver, penSegmentShape } from '../pen';
import { closedPathShape } from '../planar';
import { toolbarStyle } from '../repaint';
import type { PlacedSelection } from '../selection';
import { DEFAULT_OVAL_OPTIONS, ovalFieldValue, ovalSpan, type OvalField, type OvalOptions } from '../ovalOptions';
import { RECTANGLE_RADIUS_LIMIT, ZERO_RADII, cornerRadiusValue, type CornerRadii } from '../rectangleOptions';
import { emptyShape, type Fill, type Shape, type Stroke } from '../shape';
import { clampFontSize, styleFlagsOf } from '../text/textProps';
import { addTextElement, newTextFieldWithText, textColorOf, type TextToolAttributes } from '../text/textTool';
import { faceInFamily, faceStyleName, isDeviceName, type FontEnvironment } from '../text/fonts';
import type { McpEdit, McpEditEnv } from './edit';
import { readColor, readPoint, toolbarWith } from './args';
import { failOutcome, objectIdAt, okOutcome, resolveLayerArg, type McpOutcome } from './world';

type Args = Readonly<Record<string, unknown>>;

/** Onde o desenho cai: a seleção de agora (solta antes), a camada atual e o quadro atual (0-based). */
export interface DrawTarget {
  readonly selection: PlacedSelection | null;
  readonly layer: number;
  readonly frame: number;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const bad = (text: string) => failOutcome(`Invalid arguments: ${text}.`);

/**
 * A camada onde a ferramenta age e as recusas de camada, nesta ordem: pasta, travada, escondida, quadro interpolado de um tween, além do fim da
 * camada. Quadro comum dentro de um trecho vale (o desenho vai para o keyframe dele).
 */
export function resolveDrawLayer(view: Doc, at: DrawTarget, args: Args): McpOutcome<number> {
  const timeline = view.timelines[0]!;
  let index = at.layer;
  if (args.layer !== undefined) {
    const found = resolveLayerArg(timeline, args.layer as number | string);
    if (!found.ok) return found;
    index = found.value;
  }
  const layer = timeline.layers[index];
  if (!layer) return failOutcome(`Layer ${index} does not exist (0 to ${Math.max(0, timeline.layers.length - 1)}).`);
  if (isFolder(layer)) return failOutcome(`Layer "${layer.name}" is a folder.`);
  if (layer.locked) return failOutcome(`Layer "${layer.name}" is locked.`);
  if (!layer.visible) return failOutcome(`Layer "${layer.name}" is hidden.`);
  if (drawingNotice(layer, at.frame) === 'interpolated') return failOutcome(INTERPOLATED_DRAW_TEXT);
  if (!keyframeAt(layer, at.frame)) return failOutcome(`Layer "${layer.name}" has no frame at ${at.frame + 1}. Insert a frame or keyframe first.`);
  return okOutcome(index);
}

/** O que muda no App quando o desenho entrou: a seleção de antes solta (committed), o view novo e o passo. */
function result(committed: Doc | null, args: Args, layer: number, next: Doc, action: StepAction, selection: PlacedSelection | null, created: string | null): McpOutcome<McpEdit> {
  return okOutcome({
    action,
    committed,
    view: next,
    selection,
    current: args.layer !== undefined ? layer : null,
    clearCells: false,
    created: created === null ? [] : [created],
  });
}

const objectDrawingOf = (env: McpEditEnv, args: Args): boolean => (args.objectDrawing === undefined ? env.objectDrawing : args.objectDrawing === true);

/** O desenho depois de soltar a seleção de antes (null = não havia seleção): é sobre ele que a forma entra, e é ele que o passo de Desfazer grava. */
const committedOf = (view: Doc, at: DrawTarget): Doc | null => (at.selection ? commitStageSelection(view, at.selection) : null);

/** A forma de uma ferramenta de forma (retângulo, oval, linha) entra no desenho solto ou, com o Object Drawing, num Drawing Object novo selecionado. */
function enterShape(view: Doc, at: DrawTarget, args: Args, env: McpEditEnv, layer: number, shape: Shape, tool: 'rectangle' | 'oval' | 'line'): McpOutcome<McpEdit> {
  const committed = committedOf(view, at);
  const base = committed ?? view;
  if (objectDrawingOf(env, args)) {
    const drawn = drawObjectOnLayer(base, layer, at.frame, shape);
    if (!drawn) return failOutcome('Nothing to draw: the shape is empty.');
    const selection = placeFrameSelection({ layer, frame: at.frame }, drawn.selection);
    return result(committed, args, layer, drawn.doc, drawStepAction(tool, true), selection, objectIdAt(drawn.doc.timelines[0]!, layer, at.frame, drawn.index));
  }
  const next = drawOnLayer(base, layer, at.frame, shape);
  if (next === base) return failOutcome('Nothing to draw: the shape is empty.');
  return result(committed, args, layer, next, drawStepAction(tool, false), null, objectIdAt(next.timelines[0]!, layer, at.frame, 'shape'));
}

/** Os dois cantos do arraste: (x, y) e (x + width, y + height), cada um na grade de twips. */
function boxPoints(args: Args): McpOutcome<{ start: Point; end: Point }> {
  const start = readPoint([args.x, args.y], 'x and y');
  if (!start.ok) return start;
  const end = readPoint([(args.x as number) + (args.width as number), (args.y as number) + (args.height as number)], 'x + width and y + height');
  return end.ok ? okOutcome({ start: start.value, end: end.value }) : end;
}

/** A forma de retângulo ou oval (ou o erro de "nada a desenhar"). */
function boxShape(tool: 'rectangle' | 'oval', args: Args, env: McpEditEnv, drag: DragOptions): McpOutcome<Shape> {
  const points = boxPoints(args);
  if (!points.ok) return points;
  const bar = toolbarWith(env.toolbar, args.fill, args.stroke);
  if (!bar.ok) return bar;
  const style = toolbarStyle(bar.value, tool);
  if (!style.fill && !style.stroke) return failOutcome('Nothing to draw: fill and stroke are both none.');
  const { start, end } = points.value;
  // O retângulo e a oval passam pela mesma geometria da ferramenta; sem `mouse`, o limite do arraste pequeno não vale (não há arraste).
  const shape = shapeFromDrag(tool, start, end, false, style, drag);
  if (shape) return okOutcome(shape);
  const open = tool === 'oval' && drag.oval && !drag.oval.closePath && !style.stroke && ovalSpan(drag.oval) !== 360;
  return failOutcome(open ? 'Nothing to draw: an open arc (closePath false) needs a stroke.' : 'Nothing to draw: the shape has no size.');
}

/**
 * Os raios de `cornerRadius` (os quatro iguais) ou `cornerRadii` ([topLeft, topRight, bottomRight, bottomLeft], o sentido horário do CSS), como o
 * campo do Rectangle Options: a parte inteira, de -9999 a 9999 (negativo é côncavo).
 */
function readRadii(args: Args): McpOutcome<CornerRadii> {
  if (args.cornerRadius !== undefined && args.cornerRadii !== undefined) return bad('give cornerRadius or cornerRadii, not both');
  if (args.cornerRadii !== undefined) {
    const list = args.cornerRadii as unknown[];
    if (!list.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= RECTANGLE_RADIUS_LIMIT)) {
      return bad(`cornerRadii must be 4 numbers from -${RECTANGLE_RADIUS_LIMIT} to ${RECTANGLE_RADIUS_LIMIT}`);
    }
    const [topLeft, topRight, bottomRight, bottomLeft] = (list as number[]).map(cornerRadiusValue) as [number, number, number, number];
    return okOutcome({ topLeft, topRight, bottomLeft, bottomRight });
  }
  if (typeof args.cornerRadius !== 'number') return okOutcome(ZERO_RADII);
  const v = cornerRadiusValue(args.cornerRadius);
  return okOutcome({ topLeft: v, topRight: v, bottomLeft: v, bottomRight: v });
}

export function drawRectangle(view: Doc, at: DrawTarget, env: McpEditEnv, args: Args): McpOutcome<McpEdit> {
  const radii = readRadii(args);
  if (!radii.ok) return radii;
  const shape = boxShape('rectangle', args, env, { radii: radii.value });
  if (!shape.ok) return shape;
  const layer = resolveDrawLayer(view, at, args);
  if (!layer.ok) return layer;
  return enterShape(view, at, args, env, layer.value, shape.value, 'rectangle');
}

/** Start/End angle, Inner radius e Close path de `draw_oval`, com a regra do campo do Oval Options (duas casas, 0 a 360 e 0 a 99); ausentes = a fábrica. */
function readOvalOptions(args: Args): OvalOptions {
  const num = (field: OvalField): number => (typeof args[field] === 'number' ? ovalFieldValue(field, args[field] as number) : DEFAULT_OVAL_OPTIONS[field]);
  return { startAngle: num('startAngle'), endAngle: num('endAngle'), innerRadius: num('innerRadius'), closePath: args.closePath === undefined ? true : args.closePath === true };
}

export function drawOval(view: Doc, at: DrawTarget, env: McpEditEnv, args: Args): McpOutcome<McpEdit> {
  const shape = boxShape('oval', args, env, { oval: readOvalOptions(args) });
  if (!shape.ok) return shape;
  const layer = resolveDrawLayer(view, at, args);
  if (!layer.ok) return layer;
  return enterShape(view, at, args, env, layer.value, shape.value, 'oval');
}

export function drawLine(view: Doc, at: DrawTarget, env: McpEditEnv, args: Args): McpOutcome<McpEdit> {
  const from = readPoint(args.from, 'from');
  if (!from.ok) return from;
  const to = readPoint(args.to, 'to');
  if (!to.ok) return to;
  const bar = toolbarWith(env.toolbar, undefined, args.stroke);
  if (!bar.ok) return bar;
  // A Line não obedece ao No color da barra (STROKE_ONLY_TOOLS); sem traço no argumento ela não desenha.
  if (args.stroke === null) return failOutcome('A line needs a stroke.');
  const shape = shapeFromDrag('line', from.value, to.value, false, toolbarStyle(bar.value, 'line'));
  if (!shape) return failOutcome('Nothing to draw: the line has no length.');
  const layer = resolveDrawLayer(view, at, args);
  if (!layer.ok) return layer;
  return enterShape(view, at, args, env, layer.value, shape, 'line');
}

// ---- draw_path ----

type PathPiece = { readonly a: Point; readonly b: Point } & ({ readonly kind: 'line' } | { readonly kind: 'quad'; readonly control: Point } | { readonly kind: 'cubic'; readonly out: Point; readonly into: Point });

function readPieces(args: Args): McpOutcome<{ start: Point; pieces: PathPiece[] }> {
  const start = readPoint(args.start, 'start');
  if (!start.ok) return start;
  const list = args.segments;
  if (!Array.isArray(list)) return bad('segments must be an array');
  const pieces: PathPiece[] = [];
  let a = start.value;
  for (let i = 0; i < list.length; i++) {
    const s: unknown = list[i];
    const path = `segments[${i}]`;
    if (!isObject(s)) return bad(`${path} must be an object`);
    for (const key of Object.keys(s)) if (!['to', 'control', 'controls'].includes(key)) return bad(`unknown argument "${path}.${key}"`);
    if (s.to === undefined) return failOutcome(`Invalid arguments: missing argument "${path}.to".`);
    if (s.control !== undefined && s.controls !== undefined) return bad(`${path} can have control or controls, not both`);
    const b = readPoint(s.to, `${path}.to`);
    if (!b.ok) return b;
    if (s.control !== undefined) {
      const control = readPoint(s.control, `${path}.control`);
      if (!control.ok) return control;
      pieces.push({ kind: 'quad', a, b: b.value, control: control.value });
    } else if (s.controls !== undefined) {
      if (!Array.isArray(s.controls) || s.controls.length !== 2) return bad(`${path}.controls must be an array of two points`);
      const out = readPoint(s.controls[0], `${path}.controls[0]`);
      if (!out.ok) return out;
      const into = readPoint(s.controls[1], `${path}.controls[1]`);
      if (!into.ok) return into;
      pieces.push({ kind: 'cubic', a, b: b.value, out: out.value, into: into.value });
    } else pieces.push({ kind: 'line', a, b: b.value });
    a = b.value;
  }
  return okOutcome({ start: start.value, pieces });
}

const cubicOf = (p: PathPiece): Cubic => (p.kind === 'cubic' ? [p.a, p.out, p.into, p.b] : [p.a, p.a, p.b, p.b]);

/** A peça como segmento da Pen (a forma que ela entrega por segmento): null numa reta de comprimento zero. */
function penPiece(p: PathPiece, stroke: Stroke): Shape | null {
  if (p.kind === 'quad') return fitDrawnPaints({ edges: [{ seg: curveSeg(p.a, p.control, p.b), left: null, right: null, stroke }] }, { penSegment: true });
  return penSegmentShape(cubicOf(p), stroke, null);
}

/** As arestas da peça no caminho preenchido (sem `run`: é uma forma limpa, como a do rectangleShape). */
function pieceSegments(p: PathPiece): Segment[] {
  if (p.kind === 'quad') return [curveSeg(p.a, p.control, p.b)];
  if (p.kind === 'line') return samePoint(p.a, p.b) ? [] : [lineSeg(p.a, p.b)];
  return cubicToSegments(cubicOf(p));
}

/** O caminho fechado com preenchimento: horário na tela (o anti-horário é invertido), preenchimento à direita, como o rectangleShape. */
function filledPath(pieces: readonly PathPiece[], fill: Fill, stroke: Stroke | null): Shape {
  return fitDrawnPaints(closedPathShape(pieces.flatMap(pieceSegments), fill, stroke));
}

export function drawPath(view: Doc, at: DrawTarget, env: McpEditEnv, args: Args): McpOutcome<McpEdit> {
  const read = readPieces(args);
  if (!read.ok) return read;
  const closed = args.closed === true;
  if (isObject(args.fill) && !closed) return bad('fill needs closed: true');
  const bar = toolbarWith(env.toolbar, args.fill, args.stroke);
  if (!bar.ok) return bar;
  // A Pen não obedece ao No color da barra (STROKE_ONLY_TOOLS); o traço só some com stroke: null.
  const style = toolbarStyle(bar.value, 'pen');
  const stroke: Stroke | null = args.stroke === null ? null : style.stroke;
  const pieces = [...read.value.pieces];
  // O caminho fechado volta ao começo com uma reta, se o último ponto não é ele.
  const last = pieces.at(-1);
  if (closed && last && !samePoint(last.b, read.value.start)) pieces.push({ kind: 'line', a: last.b, b: read.value.start });
  const fill = closed && isObject(args.fill) ? style.fill : null;
  const layer = resolveDrawLayer(view, at, args);
  if (!layer.ok) return layer;
  const objectDrawing = objectDrawingOf(env, args);
  const committed = committedOf(view, at);
  const base = committed ?? view;

  let shapes: Shape[];
  if (fill) {
    shapes = [filledPath(pieces, fill, stroke)];
  } else {
    if (!stroke) return failOutcome('A line needs a stroke.');
    shapes = pieces.flatMap((p) => penPiece(p, stroke) ?? []);
  }
  if (shapes.length === 0 || shapes.every((s) => s.edges.length === 0)) return failOutcome('Nothing to draw: the path has no length.');

  let next = base;
  let created: string | null;
  // Os segmentos da Pen centram o bitmap do traço no que o destino já tem; o caminho preenchido é um desenho só e já vem centrado.
  const over = (shape: Shape, before: Shape): Shape => (fill ? shape : penSegmentOver(shape, before));
  if (objectDrawing) {
    const first = drawObjectOnLayer(next, layer.value, at.frame, over(shapes[0]!, emptyShape()));
    if (!first) return failOutcome('Nothing to draw: the path is empty.');
    next = first.doc;
    for (const shape of shapes.slice(1)) {
      const content = frameContentAt(next, layer.value, at.frame)!;
      next = setFrameContent(next, layer.value, at.frame, drawIntoObject(content, first.index, over(shape, (content.elements[first.index] as GroupElement).shape)));
    }
    created = objectIdAt(next.timelines[0]!, layer.value, at.frame, first.index);
  } else {
    for (const shape of shapes) next = drawOnLayer(next, layer.value, at.frame, over(shape, frameContentAt(next, layer.value, at.frame)?.shape ?? emptyShape()));
    if (next === base) return failOutcome('Nothing to draw: the path is empty.');
    created = objectIdAt(next.timelines[0]!, layer.value, at.frame, 'shape');
  }
  // A Pen não deixa o Drawing Object selecionado.
  return result(committed, args, layer.value, next, objectDrawing ? 'pen.segment.objectDrawing' : 'pen.segment', null, created);
}

// ---- add_text ----

/** O erro da família que o catálogo não tem: diz por onde achar uma (a lista e o arquivo de fonte). */
const notInstalledText = (name: string): string => `Font "${name}" is not installed. Call list_fonts to see the fonts, or load_font to load a font file.`;

/**
 * Os atributos do campo de add_text (a fonte conferida no catálogo: família instalada, carregada ou fonte de dispositivo). O renderer chama antes para carregar a fonte.
 * `style` escolhe a face da família (`font` ou a da Text) pelo nome do estilo da lista Style, como o Style do Properties: a face dá negrito, itálico e PostScript; sem ela os
 * quatro nomes padrão viram negrito e itálico e a face vem do catálogo. O PostScript que a Text guardava só vale enquanto a face e os flags não mudam.
 */
export function addTextAttrs(base: TextToolAttributes, fonts: FontEnvironment, args: Args): McpOutcome<TextToolAttributes> {
  if (args.style !== undefined && (args.bold !== undefined || args.italic !== undefined)) return bad('give style or bold and italic, not both');
  let face = base.face;
  if (args.font !== undefined) {
    const name = args.font as string;
    const installed = isDeviceName(name) || fonts.catalog.some((f) => faceInFamily(f, name));
    if (!installed) return failOutcome(notInstalledText(name));
    face = name;
  }
  const size = args.size === undefined ? base.size : clampFontSize(args.size as number);
  if (size === null) return bad('size must be a number');
  let bold = typeof args.bold === 'boolean' ? args.bold : base.bold;
  let italic = typeof args.italic === 'boolean' ? args.italic : base.italic;
  let postScript = base.postScript;
  if (typeof args.style === 'string') {
    const style = args.style;
    const hit = isDeviceName(face) ? undefined : fonts.catalog.find((f) => faceInFamily(f, face) && faceStyleName(f).toLowerCase() === style.toLowerCase());
    const flags = hit ?? styleFlagsOf(style);
    if (!flags) return failOutcome(`Font "${face}" has no style "${style}".`);
    bold = flags.bold;
    italic = flags.italic;
    postScript = hit ? hit.postScript : '';
  } else if (face !== base.face || bold !== base.bold || italic !== base.italic) postScript = '';
  return okOutcome({ ...base, face, size, bold, italic, postScript, textType: 'static' });
}

export function addText(view: Doc, at: DrawTarget, env: McpEditEnv, args: Args): McpOutcome<McpEdit> {
  const point = readPoint([args.x, args.y], 'x and y');
  if (!point.ok) return point;
  if (typeof args.text !== 'string' || args.text === '') return bad('text must not be empty');
  const attrs = addTextAttrs(env.textAttrs, env.fonts, args);
  if (!attrs.ok) return attrs;
  const color = args.color === undefined ? okOutcome(textColorOf(env.toolbar)) : readColor(args.color, 'color');
  if (!color.ok) return color;
  const layer = resolveDrawLayer(view, at, args);
  if (!layer.ok) return layer;
  const element = newTextFieldWithText(attrs.value, color.value, env.fonts, point.value, args.text);
  const committed = committedOf(view, at);
  const added = addTextElement(committed ?? view, layer.value, at.frame, element);
  if (added.element < 0) return failOutcome('Nothing to draw: the layer has no frame here.');
  return result(committed, args, layer.value, added.doc, 'text.create', null, objectIdAt(added.doc.timelines[0]!, layer.value, at.frame, added.element));
}
