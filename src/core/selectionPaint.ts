// A ordem de pintura de uma forma selecionada. No original o ponto do destaque troca só a cor do preenchimento e o contorno é pintado depois, por cima: o traço de 1 px
// que cai dentro da área do preenchimento fica inteiro na cor dele, e um contorno com alfa deixa ver o ponto. Por isso os pontos entram logo depois dos
// preenchimentos e antes dos traços; o destaque dos próprios traços (engrossados, com pontos) vem por último.
import type { Shape } from './shape';

/** Um passo da pintura de uma forma selecionada, na ordem em que o palco o pinta. */
export type SelectedPaintStep =
  | { readonly kind: 'fills'; readonly shape: Shape }
  | { readonly kind: 'fillDots'; readonly shape: Shape }
  | { readonly kind: 'strokes'; readonly shape: Shape }
  | { readonly kind: 'strokeHighlight'; readonly shape: Shape; readonly edges?: ReadonlySet<number> };

export interface SelectedPaint {
  /** A forma dos preenchimentos selecionados (a seleção levantada, parada ou movida; a prévia da cópia). */
  readonly fills: Shape;
  /** A forma cujos traços são pintados: a própria `fills` ou, com a seleção parada no lugar, a forma inteira de antes. */
  readonly strokes: Shape;
  /** Índices das arestas de `strokes` destacadas; ausente = todos os traços de `strokes`. */
  readonly picked?: ReadonlySet<number>;
  /** false com Hide Edges ou com a ferramenta que guarda a seleção sem destaque. */
  readonly highlight: boolean;
}

/**
 * Os passos, na ordem: preenchimentos, pontos sobre a área inteira deles (sem descontar traço: quem tira o ponto do contorno é o traço pintado depois), traços e,
 * com destaque, o destaque dos traços. Sem destaque, só preenchimentos e traços. Não muda as formas recebidas.
 */
export function selectedPaintSteps(p: SelectedPaint): readonly SelectedPaintStep[] {
  const fills: SelectedPaintStep = { kind: 'fills', shape: p.fills };
  const strokes: SelectedPaintStep = { kind: 'strokes', shape: p.strokes };
  if (!p.highlight) return [fills, strokes];
  const strokeHighlight: SelectedPaintStep = p.picked ? { kind: 'strokeHighlight', shape: p.strokes, edges: p.picked } : { kind: 'strokeHighlight', shape: p.strokes };
  return [fills, { kind: 'fillDots', shape: p.fills }, strokes, strokeHighlight];
}
