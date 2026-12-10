// A máscara do SVG no modelo do original: o valor de cada tinta do conteúdo de uma `mask` (luminância ou alfa) e a silhueta binária que sai dele. A máscara do original é binária (só os
// preenchimentos do elemento de baixo cortam, sem cor nem alfa), então o valor vira "passa" ou "não passa" pelo limiar; o que não era 0 nem 1 é aproximado, e quem lê avisa. Puro: nunca
// monta aresta à mão (a silhueta sai de `layeredRegionsOfLoops`, o traço vira preenchimento por `convertLinesToFillsShape`) e nada muta o que recebe.
import { parseColor } from '../color';
import { layeredRegionsOfLoops, type LoopLayer } from '../planar';
import { cleanupShape, emptyShape, fillLoops, HAIRLINE_THICKNESS, type Fill, type Shape } from '../shape';
import { convertLinesToFillsShape } from '../strokeToFill';
import { averageRampColor } from './svgGradient';

/** Passa a face com valor a partir daqui (o meio entre apagado e aceso). */
export const SVG_MASK_THRESHOLD = 0.5;

/** A tinta que a silhueta leva: a cor não conta na máscara do original, então todas as faces que passam saem na mesma (e as arestas entre elas somem). */
const SILHOUETTE_FILL: Fill = { color: '#000000' };

/**
 * O valor de 0 a 1 de uma tinta na máscara: `luminance` = `(0,2125 R + 0,7154 G + 0,0721 B) / 255 × A / 255` (sRGB, como a norma com `color-interpolation` sRGB); `alpha` = `A / 255`. O gradiente
 * vale pela cor média da rampa. `exact`: o valor é 0 ou 1 e a tinta não é gradiente (a máscara do original dá o mesmo resultado que o navegador).
 */
export function maskValue(fill: Fill, type: 'luminance' | 'alpha'): { readonly value: number; readonly exact: boolean } {
  const color = fill.gradient ? averageRampColor(fill.gradient) : (parseColor(fill.color) ?? { r: 0, g: 0, b: 0, a: 255 });
  const alpha = color.a / 255;
  const value = Math.min(1, type === 'alpha' ? alpha : ((0.2125 * color.r + 0.7154 * color.g + 0.0721 * color.b) / 255) * alpha);
  return { value, exact: !fill.gradient && (value < 1e-9 || value > 1 - 1e-9) };
}

/**
 * A silhueta do conteúdo de uma máscara: as formas (a de depois por cima) com o traço que não é Hairline virado preenchimento (o traço também conta na máscara do SVG) viram camadas de
 * `layeredRegionsOfLoops` (uma por cor, a de cima vence; a tinta de alfa 0 não entra, ela não cobre nada); fica o que tem valor de máscara a partir de SVG_MASK_THRESHOLD, numa cor só. `approx`: alguma
 * face (dentro ou fora) não era 0 nem 1, ou era gradiente. Sem nada que passe, a forma é vazia. Os pontos de corte vão para a grade de twips.
 */
export function maskSilhouette(shapes: readonly Shape[], type: 'luminance' | 'alpha'): { readonly shape: Shape; readonly approx: boolean } {
  const layers: LoopLayer[] = [];
  for (const shape of shapes) {
    const strokes = new Set<number>();
    shape.edges.forEach((e, i) => e.stroke && e.stroke.thickness !== HAIRLINE_THICKNESS && strokes.add(i));
    const converted = strokes.size > 0 ? convertLinesToFillsShape(shape, { fills: new Set(), strokes }) : null;
    for (const { fill, loops } of fillLoops(converted ? converted.shape : shape)) {
      // Tinta de alfa 0 (fill-opacity ou opacity 0, a área de clique transparente) não pinta nada no SVG: não pode cobrir a de baixo, senão o valor 0 dela abriria um buraco.
      if (!fill.gradient && parseColor(fill.color)?.a === 0) continue;
      layers.push({ groups: [loops], inside: (w) => w[0] !== 0, fill });
    }
  }
  if (layers.length === 0) return { shape: emptyShape(), approx: false };
  const layered = layeredRegionsOfLoops(layers);
  let approx = false;
  const decided = new Map<Fill, boolean>();
  const passes = (fill: Fill | null): Fill | null => {
    if (fill === null) return null;
    let on = decided.get(fill);
    if (on === undefined) {
      const { value, exact } = maskValue(fill, type);
      if (!exact) approx = true;
      decided.set(fill, (on = value >= SVG_MASK_THRESHOLD));
    }
    return on ? SILHOUETTE_FILL : null;
  };
  const edges = layered.edges.map((e) => ({ ...e, left: passes(e.left), right: passes(e.right) }));
  return { shape: cleanupShape({ edges }), approx };
}
