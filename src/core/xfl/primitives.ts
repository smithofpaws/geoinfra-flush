// DOMRectangleObject e DOMOvalObject do XFL: só medidas, nenhuma aresta; o desenho sai de `primitiveMeasuresShape`. Padrões e limites
// Nada aqui lança.
import type { FlaBox, FlaFill, FlaPrimitive, FlaPrimitiveMeasures, FlaGeometry, FlaStroke } from '../fla/elements';
import type { XmlElement } from '../xml';
import { attr, boolAttr, clamp, kid, numAttr } from './dom';
import type { XflExtraKind } from './elements';
import { pointOf } from './instances';
import type { XflItems } from './library';
import { xflFill, xflMatrix, xflStroke } from './styles';

/** O maior valor (px) aceito numa medida do primitivo, o mesmo limite da translação do xflMatrix (±100.000.000 twips). */
export const XFL_PRIMITIVE_LIMIT_PX = 5_000_000;

/** px → twips cortando o que passa do twip (como o Animate: 50,013 → 1000); o toFixed tira o ruído binário (200,35 × 20 = 4006,99999…). */
const toTwips = (px: number): number => Math.trunc(Number((px * 20).toFixed(6))) + 0;
const measure = (el: XmlElement, name: string, fallback = 0): number => clamp(numAttr(el, name, fallback), -XFL_PRIMITIVE_LIMIT_PX, XFL_PRIMITIVE_LIMIT_PX);
/** Os ângulos valem módulo 360 (400 → 40, −30 → 330). */
const degrees = (v: number): number => ((v % 360) + 360) % 360 + 0;

function boxOf(el: XmlElement): FlaBox {
  const [x, y] = [measure(el, 'x'), measure(el, 'y')];
  const [w, h] = [Math.max(0, measure(el, 'objectWidth')), Math.max(0, measure(el, 'objectHeight'))];
  return { left: toTwips(x), top: toTwips(y), right: toTwips(x + w), bottom: toTwips(y + h) };
}

/**
 * DOMRectangleObject/DOMOvalObject → FlaPrimitive com drawing 'measures'. Nunca lança. Padrões do Animate para ausente ou não número; largura e altura
 * negativas viram 0; medidas limitadas a ±XFL_PRIMITIVE_LIMIT_PX; bordas da caixa e raios ao twip truncando; ângulos módulo 360; innerRadius limitado
 * a 0..10.000; closePath só desliga com "false" (sem diferença de caixa e espaços); matrix = xflMatrix, point = pointOf, locked = boolAttr('locked');
 * `count` recebe bitmapFill (sem `items`), laterFeature e variableWidth dos estilos, como o xflShapeData.
 */
export function xflPrimitive(el: XmlElement, count: (kind: XflExtraKind, n?: number) => void, items?: XflItems): FlaPrimitive {
  const oval = el.local === 'DOMOvalObject';
  const box = boxOf(el);
  const measures: FlaPrimitiveMeasures = oval
    ? {
        kind: 'oval',
        box,
        startAngle: degrees(measure(el, 'startAngle')),
        endAngle: degrees(measure(el, 'endAngle', 360)),
        innerRadius: clamp(measure(el, 'innerRadius'), 0, 10_000),
        closePath: attr(el, 'closePath')?.trim().toLowerCase() !== 'false',
      }
    : {
        kind: 'rectangle',
        box,
        radii: { topLeft: toTwips(measure(el, 'topLeftRadius')), topRight: toTwips(measure(el, 'topRightRadius')), bottomLeft: toTwips(measure(el, 'bottomLeftRadius')), bottomRight: toTwips(measure(el, 'bottomRightRadius')) },
        lockFlag: boolAttr(el, 'lockFlag', false),
      };
  const fill = xflFill(kid(el, 'fill'), items);
  const stroke = xflStroke(kid(el, 'stroke'));
  if (fill.bitmap > 0) count('bitmapFill', fill.bitmap);
  if (fill.unknown + stroke.unknown > 0) count('laterFeature', fill.unknown + stroke.unknown);
  if (stroke.variableWidth > 0) count('variableWidth', stroke.variableWidth);
  const fills: FlaFill[] = fill.fill ? [fill.fill] : [];
  const strokes: FlaStroke[] = stroke.stroke ? [stroke.stroke] : [];
  const data: FlaGeometry = { edgeCount: 0, fills, strokes, edges: [], cubicRuns: [] };
  const matrix = xflMatrix(kid(el, 'matrix'));
  return { kind: oval ? 'ovalPrimitive' : 'rectanglePrimitive', data, measures, drawing: 'measures', matrix, point: pointOf(el, matrix), locked: boolAttr(el, 'locked', false) };
}
