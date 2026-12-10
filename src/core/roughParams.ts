// Parâmetros dos estilos de traço Ragged, Stipple e Hatched: os ids de cada item, as listas da janela Stroke Style na ordem
// do original, os valores de fábrica e a leitura dos textos do original. Módulo folha (sem imports): shape, repaint, nfl e refCompare dependem dele.
// Regras como o original

export type RaggedPattern = 'solid' | 'simple' | 'random' | 'dotted' | 'random-dotted' | 'triple-dotted' | 'random-triple-dotted';
export type WaveHeight = 'flat' | 'wavy' | 'very-wavy' | 'wild';
export type WaveLength = 'very-short' | 'short' | 'medium' | 'long';
export type DotSize = 'tiny' | 'small' | 'medium' | 'large';
export type DotVariation = 'one-size' | 'small-variation' | 'varied-sizes' | 'random-sizes';
export type Density = 'very-dense' | 'dense' | 'sparse' | 'very-sparse';
export type HatchThickness = 'hairline' | 'thin' | 'medium' | 'thick';
export type HatchSpace = 'very-close' | 'close' | 'distant' | 'very-distant';
export type Jiggle = 'none' | 'bounce' | 'loose' | 'wild';
export type HatchRotate = 'none' | 'slight' | 'medium' | 'free';
export type HatchCurve = 'straight' | 'slight-curve' | 'medium-curve' | 'very-curved';
export type HatchLength = 'equal' | 'slight-variation' | 'medium-variation' | 'random';

/** Os nomes dos campos são os do original (pattern, waveHeight, ...), para o leitor de .fla futuro. */
export interface RaggedParams {
  readonly pattern: RaggedPattern;
  readonly waveHeight: WaveHeight;
  readonly waveLength: WaveLength;
}
export interface StippleParams {
  readonly dotSize: DotSize;
  readonly variation: DotVariation;
  readonly density: Density;
}
export interface HatchedParams {
  readonly hatchThickness: HatchThickness;
  readonly space: HatchSpace;
  readonly jiggle: Jiggle;
  readonly rotate: HatchRotate;
  readonly curve: HatchCurve;
  readonly length: HatchLength;
}
export type RoughKind = 'ragged' | 'stipple' | 'hatched';
export interface RoughParamsOf {
  ragged: RaggedParams;
  stipple: StippleParams;
  hatched: HatchedParams;
}

/** Uma lista da janela: o campo, o rótulo do original ("Wave height") e os itens na ordem (id, rótulo, texto do original). */
export interface RoughList {
  readonly field: string;
  readonly label: string;
  readonly items: readonly { readonly id: string; readonly label: string; readonly jsfl: string }[];
}

/** Item com o texto do original igual ao rótulo em minúsculas (quase todos). */
const item = (id: string, label: string, jsfl: string = label.toLowerCase()) => ({ id, label, jsfl });

/** As listas de cada estilo na ordem da janela (.txt). */
export const ROUGH_LISTS: { readonly [K in RoughKind]: readonly RoughList[] } = {
  ragged: [
    {
      field: 'pattern',
      label: 'Pattern',
      items: [
        item('solid', 'Solid'),
        item('simple', 'Simple'),
        item('random', 'Random'),
        item('dotted', 'Dotted'),
        item('random-dotted', 'Random Dotted'),
        item('triple-dotted', 'Triple Dotted'),
        item('random-triple-dotted', 'Random Triple Dotted'),
      ],
    },
    {
      field: 'waveHeight',
      label: 'Wave height',
      items: [item('flat', 'Flat'), item('wavy', 'Wavy'), item('very-wavy', 'Very Wavy'), item('wild', 'Wild')],
    },
    {
      field: 'waveLength',
      label: 'Wave length',
      items: [item('very-short', 'Very Short'), item('short', 'Short'), item('medium', 'Medium'), item('long', 'Long')],
    },
  ],
  stipple: [
    { field: 'dotSize', label: 'Dot size', items: [item('tiny', 'Tiny'), item('small', 'Small'), item('medium', 'Medium'), item('large', 'Large')] },
    {
      field: 'variation',
      label: 'Dot variation',
      items: [item('one-size', 'One Size'), item('small-variation', 'Small Variation'), item('varied-sizes', 'Varied Sizes'), item('random-sizes', 'Random Sizes')],
    },
    { field: 'density', label: 'Density', items: [item('very-dense', 'Very Dense'), item('dense', 'Dense'), item('sparse', 'Sparse'), item('very-sparse', 'Very Sparse')] },
  ],
  hatched: [
    { field: 'hatchThickness', label: 'Thickness', items: [item('hairline', 'Hairline'), item('thin', 'Thin'), item('medium', 'Medium'), item('thick', 'Thick')] },
    { field: 'space', label: 'Space', items: [item('very-close', 'Very Close'), item('close', 'Close'), item('distant', 'Distant'), item('very-distant', 'Very Distant')] },
    { field: 'jiggle', label: 'Jiggle', items: [item('none', 'None'), item('bounce', 'Bounce'), item('loose', 'Loose'), item('wild', 'Wild')] },
    { field: 'rotate', label: 'Rotate', items: [item('none', 'None'), item('slight', 'Slight'), item('medium', 'Medium'), item('free', 'Free')] },
    { field: 'curve', label: 'Curve', items: [item('straight', 'Straight'), item('slight-curve', 'Slight Curve'), item('medium-curve', 'Medium Curve'), item('very-curved', 'Very Curved')] },
    {
      field: 'length',
      label: 'Length',
      // O original desloca os textos do Length: Slight Variation = 'slight', Medium Variation = 'variation', Random = 'medium variation'.
      items: [item('equal', 'Equal'), item('slight-variation', 'Slight Variation', 'slight'), item('medium-variation', 'Medium Variation', 'variation'), item('random', 'Random', 'medium variation')],
    },
  ],
};

/** Valores de fábrica (o original recém-aberto): Simple/Wavy/Short, Small/Varied Sizes/Sparse, Hairline/Very Distant/None/None/Straight/Equal. */
export const ROUGH_DEFAULTS: { readonly [K in RoughKind]: RoughParamsOf[K] } = {
  ragged: { pattern: 'simple', waveHeight: 'wavy', waveLength: 'short' },
  stipple: { dotSize: 'small', variation: 'varied-sizes', density: 'sparse' },
  hatched: { hatchThickness: 'hairline', space: 'very-distant', jiggle: 'none', rotate: 'none', curve: 'straight', length: 'equal' },
};

/**
 * Os campos de texto do original como os nossos ids: texto desconhecido = primeiro item da lista (como o original); Length pelo texto
 * deslocado do original ('slight' → slight-variation, 'variation' → medium-variation, 'medium variation' → random, 'random' → equal).
 */
export function roughParamsFromJsfl<K extends RoughKind>(kind: K, fields: Readonly<Record<string, unknown>>): RoughParamsOf[K] {
  const out: Record<string, string> = {};
  for (const list of ROUGH_LISTS[kind]) {
    const text = fields[list.field];
    const found = typeof text === 'string' ? list.items.find((i) => i.jsfl === text) : undefined;
    out[list.field] = (found ?? list.items[0]!).id;
  }
  return out as unknown as RoughParamsOf[K];
}

/** O id `id` é item da lista `field` de `kind` (o .nfl confere com isto). */
export function isRoughItem(kind: RoughKind, field: string, id: unknown): boolean {
  const list = ROUGH_LISTS[kind].find((l) => l.field === field);
  return !!list && list.items.some((i) => i.id === id);
}
