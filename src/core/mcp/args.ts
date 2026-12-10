// A leitura dos argumentos aninhados das ferramentas MCP de edição: ponto, cor, alfa, `fill` e `stroke`. checkToolArguments confere o
// nível de cima; o que está dentro de objetos e listas é conferido aqui, com o mesmo formato de mensagem e o caminho do campo. Puro.
import { canonicalColor, typedAlpha, withAlpha } from '../color';
import { quantize, type Point } from '../geometry';
import { clampThickness, styleListChange, toolbarAfter, type PaintChange, type ToolbarPaint } from '../repaint';
import type { StrokeStyleItem } from '../shape';
import { failOutcome, okOutcome, type McpOutcome } from './world';

type Args = Readonly<Record<string, unknown>>;

/** Cada coordenada, em px do palco: de -100000 a 100000. */
export const MCP_COORD_LIMIT = 100000;

const bad = (text: string) => failOutcome(`Invalid arguments: ${text}.`);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** O nome do campo com o caminho do objeto (vazio = argumento de cima). */
const at = (path: string, name: string): string => (path === '' ? name : `${path}.${name}`);
const inLimit = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= MCP_COORD_LIMIT;

/** [x, y] com dois números nos limites; entra na grade de twips. */
export function readPoint(v: unknown, path: string): McpOutcome<Point> {
  if (!Array.isArray(v) || v.length !== 2 || !inLimit(v[0]) || !inLimit(v[1])) return bad(`${path} must be [x, y] with numbers from -${MCP_COORD_LIMIT} to ${MCP_COORD_LIMIT}`);
  return okOutcome(quantize([v[0], v[1]]));
}

/** #rgb ou #rrggbb, sem diferenciar maiúsculas; a cor canônica do documento (sem alfa). */
export function readColor(v: unknown, path: string): McpOutcome<string> {
  const m = typeof v === 'string' ? /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v) : null;
  if (!m) return bad(`${path} must be a color like #ff0000`);
  const hex = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!;
  return okOutcome(canonicalColor(`#${hex}`)!);
}

/** Inteiro de 0 a 100 (o campo Alpha do Color); devolve o byte, como o campo digitado (typedAlpha). */
export function readAlpha(v: unknown, path: string): McpOutcome<number> {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 100) return bad(`${path} must be an integer from 0 to 100`);
  return okOutcome(typedAlpha(v));
}

/** A cor `color` (com o alfa dado, se houver) lida de `obj`; `path` é o do objeto ("fill"). */
function readPaint(obj: Record<string, unknown>, path: string): McpOutcome<string | null> {
  if (obj.color === undefined) return obj.alpha === undefined ? okOutcome(null) : bad(`${at(path, 'alpha')} needs ${at(path, 'color')}`);
  const color = readColor(obj.color, at(path, 'color'));
  if (!color.ok) return color;
  if (obj.alpha === undefined) return okOutcome(color.value);
  const alpha = readAlpha(obj.alpha, at(path, 'alpha'));
  return alpha.ok ? okOutcome(withAlpha(color.value, alpha.value)) : alpha;
}

function readKeys(obj: Record<string, unknown>, path: string, allowed: readonly string[]): McpOutcome<null> {
  for (const key of Object.keys(obj)) if (!allowed.includes(key)) return bad(`unknown argument "${path}.${key}"`);
  return okOutcome(null);
}

const STYLES: readonly StrokeStyleItem[] = ['hairline', 'solid', 'dashed', 'dotted', 'ragged', 'stippled', 'hatched'];
const readStyle = (v: unknown, path: string): McpOutcome<StrokeStyleItem> =>
  typeof v === 'string' && (STYLES as readonly string[]).includes(v) ? okOutcome(v as StrokeStyleItem) : bad(`${path} must be one of ${STYLES.join(', ')}`);

const readThickness = (v: unknown, path: string): McpOutcome<number> =>
  typeof v === 'number' && Number.isFinite(v) ? okOutcome(clampThickness(v)) : bad(`${path} must be a number`);

/** Os PaintChange de um traço `{ color, alpha, thickness, style }` sobre a barra `t`, na ordem cor, espessura e estilo (cada um muda a barra para o seguinte). */
function applyStrokeFields(t: ToolbarPaint, obj: Record<string, unknown>, path: string, changes: PaintChange[]): McpOutcome<ToolbarPaint> {
  let bar = t;
  const apply = (change: PaintChange) => {
    changes.push(change);
    bar = toolbarAfter(bar, change);
  };
  const color = readPaint(obj, path);
  if (!color.ok) return color;
  if (color.value !== null) apply({ kind: 'strokeColor', color: color.value });
  if (obj.thickness !== undefined) {
    const thickness = readThickness(obj.thickness, at(path, 'thickness'));
    if (!thickness.ok) return thickness;
    apply({ kind: 'thickness', thickness: thickness.value });
  }
  if (obj.style !== undefined) {
    const style = readStyle(obj.style, at(path, 'style'));
    if (!style.ok) return style;
    apply(styleListChange(bar, style.value, false));
  }
  return okOutcome(bar);
}

/**
 * A barra efetiva da chamada de desenho: `fill` e `stroke` (ausente = o da barra, null = No color) aplicados sobre a do usuário com
 * toolbarAfter de cada campo dado (cor e alfa → strokeColor, espessura → thickness cortada por clampThickness, estilo → styleListChange).
 */
export function toolbarWith(base: ToolbarPaint, fill: unknown, stroke: unknown): McpOutcome<ToolbarPaint> {
  let bar = base;
  if (fill === null) bar = toolbarAfter(bar, { kind: 'noFill' });
  else if (fill !== undefined) {
    if (!isObject(fill)) return bad('fill must be an object or null');
    const keys = readKeys(fill, 'fill', ['color', 'alpha']);
    if (!keys.ok) return keys;
    if (fill.color === undefined) return failOutcome('Invalid arguments: missing argument "fill.color".');
    const color = readPaint(fill, 'fill');
    if (!color.ok) return color;
    bar = toolbarAfter(bar, { kind: 'fillColor', color: color.value! });
  }
  if (stroke === null) bar = toolbarAfter(bar, { kind: 'noStroke' });
  else if (stroke !== undefined) {
    if (!isObject(stroke)) return bad('stroke must be an object or null');
    const keys = readKeys(stroke, 'stroke', ['color', 'alpha', 'thickness', 'style']);
    if (!keys.ok) return keys;
    const next = applyStrokeFields(bar, stroke, 'stroke', []);
    if (!next.ok) return next;
    bar = next.value;
  }
  return okOutcome(bar);
}

/** Os PaintChange de set_stroke, na ordem cor, espessura e estilo (Hairline = { kind: 'hairline' }), ou [noStroke]. */
export function strokeChanges(t: ToolbarPaint, args: Args): McpOutcome<readonly PaintChange[]> {
  const given = ['color', 'alpha', 'thickness', 'style'].filter((k) => args[k] !== undefined);
  if (args.none === true) return given.length > 0 ? bad('none cannot be combined with color, alpha, thickness or style') : okOutcome([{ kind: 'noStroke' } as PaintChange]);
  if (given.length === 0) return bad('give color, thickness, style or none: true');
  if (args.color === undefined && args.alpha !== undefined) return bad('alpha needs color');
  const changes: PaintChange[] = [];
  const done = applyStrokeFields(t, args as Record<string, unknown>, '', changes);
  if (!done.ok) return done;
  return okOutcome(changes);
}

/** O PaintChange de set_fill: a cor (com o alfa) ou No color. */
export function fillChange(args: Args): McpOutcome<PaintChange> {
  if (args.none === true) return args.color !== undefined || args.alpha !== undefined ? bad('none cannot be combined with color or alpha') : okOutcome({ kind: 'noFill' } as PaintChange);
  if (args.color === undefined) return bad(args.alpha !== undefined ? 'alpha needs color' : 'give color, or none: true');
  const color = readColor(args.color, 'color');
  if (!color.ok) return color;
  if (args.alpha === undefined) return okOutcome({ kind: 'fillColor', color: color.value });
  const alpha = readAlpha(args.alpha, 'alpha');
  return alpha.ok ? okOutcome({ kind: 'fillColor', color: withAlpha(color.value, alpha.value) }) : alpha;
}
