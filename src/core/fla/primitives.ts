// Primitivos (Rectangle Primitive e Oval Primitive) ao abrir: o desenho a partir das medidas do XFL, a contagem e a linha do Output.
// Regras e o que o original fez Puro e sem importar shapes.ts (que importa este arquivo).
import { ovalArcShape } from '../ovalOptions';
import { roundedRectangleShape, type Fill, type Rect, type Shape, type Stroke } from '../shape';
import type { FlaBox, FlaPrimitiveMeasures } from './elements';

/** Quantos primitivos de um arquivo abriram como Drawing Object. */
export interface PrimitiveCounts {
  readonly rectangle: number;
  readonly oval: number;
}
export const NO_PRIMITIVES: PrimitiveCounts = { rectangle: 0, oval: 0 };

const px = (twips: number): number => twips / 20;
const rectOf = (b: FlaBox): Rect => ({ left: px(b.left), top: px(b.top), right: px(b.right), bottom: px(b.bottom) });

/**
 * O desenho do primitivo do XFL pelas medidas, no espaço do conteúdo, em px, antes da matriz e da fusão: retângulo = roundedRectangleShape(caixa,
 * raios, fill, stroke); oval = ovalArcShape(caixa, { startAngle, endAngle, innerRadius, closePath }, fill, stroke). null = nada a desenhar:
 * sem fill e sem stroke; retângulo sem caixa (o original) ou com largura ou altura abaixo de 1 twip; oval com as duas medidas abaixo de 1 twip.
 * Oval com uma medida abaixo de 1 twip: fill = null (só o traço). innerRadius 100 vale 0 (oval cheia, como o original); acima de 100, a caixa
 * cresce r/100 em volta do centro (bordas ao twip) e o raio interno vira 10.000 / r (a elipse maior vira a de fora, com os lados do
 * preenchimento do original).
 */
export function primitiveMeasuresShape(m: FlaPrimitiveMeasures, fill: Fill | null, stroke: Stroke | null): Shape | null {
  if (!fill && !stroke) return null;
  if (m.kind === 'rectangle') {
    const box = m.box;
    if (!box || box.right - box.left < 1 || box.bottom - box.top < 1) return null;
    const radii = { topLeft: px(m.radii.topLeft), topRight: px(m.radii.topRight), bottomLeft: px(m.radii.bottomLeft), bottomRight: px(m.radii.bottomRight) };
    return roundedRectangleShape(rectOf(box), radii, fill, stroke);
  }
  const [w, h] = [m.box.right - m.box.left, m.box.bottom - m.box.top];
  if (w < 1 && h < 1) return null;
  const flat = w < 1 || h < 1;
  const drawFill = flat ? null : fill;
  if (!drawFill && !stroke) return null;
  let box = m.box;
  let inner = m.innerRadius;
  if (inner >= 100) {
    if (inner > 100) {
      const k = inner / 100;
      const [cx, cy] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
      const [hw, hh] = [(w / 2) * k, (h / 2) * k];
      box = { left: Math.round(cx - hw) + 0, right: Math.round(cx + hw) + 0, top: Math.round(cy - hh) + 0, bottom: Math.round(cy + hh) + 0 };
      inner = 10_000 / inner;
    } else inner = 0;
  }
  return ovalArcShape(rectOf(box), { startAngle: m.startAngle, endAngle: m.endAngle, innerRadius: inner, closePath: m.closePath }, drawFill, stroke);
}

/**
 * A linha do Output do arquivo aberto, no formato das notas do Import SVG ("<label>: <texto>", contagem com "(s)"); [] sem primitivo:
 *   "<name>: 3 rectangle primitive(s) converted to Drawing Object(s)."
 *   "<name>: 1 oval primitive(s) converted to Drawing Object(s)."
 *   "<name>: 2 rectangle primitive(s) and 3 oval primitive(s) converted to Drawing Object(s)."
 */
export function primitiveOutputLines(fileName: string, counts: PrimitiveCounts): string[] {
  const parts: string[] = [];
  if (counts.rectangle > 0) parts.push(`${counts.rectangle} rectangle primitive(s)`);
  if (counts.oval > 0) parts.push(`${counts.oval} oval primitive(s)`);
  return parts.length === 0 ? [] : [`${fileName}: ${parts.join(' and ')} converted to Drawing Object(s).`];
}
