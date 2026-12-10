// O gradiente como valor CSS para as caixas de amostra e as fileiras do Swatches e do seletor: linear na horizontal e
// radial redondo com o raio na meia largura, como as caixas do original. A cor de cada ponteiro (com alfa) vai em hex de 8 dígitos.
import type { Gradient } from '../core/gradient';

export function gradientCss(g: Gradient): string {
  const stops = g.stops.map((s) => `${s.color} ${((s.position * 100) / 255).toFixed(2)}%`).join(', ');
  return g.kind === 'linear' ? `linear-gradient(to right, ${stops})` : `radial-gradient(circle closest-side, ${stops})`;
}
