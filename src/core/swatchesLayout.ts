// A divisória entre as cores e os gradientes do Swatches.
// Coordenadas do palette (topo = 0). Puro: a interface só aplica as caixas e guarda a altura na sessão.

/** Altura por dentro da área dos gradientes no padrão. */
export const SWATCHES_GRADIENT_INNER_DEFAULT = 25;
/** Menos que isso por dentro os gradientes não ficam (divider.bottom). */
export const SWATCHES_GRADIENT_INNER_MIN = 16;
/** O passo da área das cores: uma linha de amostras. */
export const SWATCHES_ROW = 12;

/** A faixa da divisória. */
const BAND = 5;
/** O fim dos gradientes fica a 14 px do fim do palette; por fora a área é a de dentro mais as duas bordas. */
const BOTTOM_GAP = 14;
const BORDERS = 2;
const SOLID_TOP = 1;
/** Uma linha de cores no mínimo: a faixa nunca sobe acima daqui. */
const BAND_TOP_MIN = SOLID_TOP + SWATCHES_ROW;

/** Caixas em coordenadas do palette (topo = 0): área das cores, faixa (5 px) e área dos gradientes (por fora, com a borda). */
export interface SwatchesPanes {
  readonly solidTop: number;
  readonly solidHeight: number;
  readonly bandTop: number;
  readonly gradientsTop: number;
  readonly gradientsHeight: number;
}

/** O topo da faixa mais baixo possível: deixa SWATCHES_GRADIENT_INNER_MIN por dentro. */
const bandTopMax = (paletteHeight: number): number => paletteHeight - BOTTOM_GAP - BORDERS - SWATCHES_GRADIENT_INNER_MIN - BAND;

/**
 * As caixas de um palette de `paletteHeight` com a área dos gradientes de `gradientInner` por dentro, presa embaixo (painel redimensionado: os gradientes
 * mantêm a altura e as cores crescem). Com o palette baixo demais a área das cores fica com 1 linha e os gradientes encolhem.
 */
export function swatchesPanes(paletteHeight: number, gradientInner: number): SwatchesPanes {
  const bandTop = Math.max(BAND_TOP_MIN, paletteHeight - BOTTOM_GAP - BORDERS - gradientInner - BAND);
  const gradientsTop = bandTop + BAND;
  return { solidTop: SOLID_TOP, solidHeight: bandTop - SOLID_TOP, bandTop, gradientsTop, gradientsHeight: Math.max(0, paletteHeight - BOTTOM_GAP - gradientsTop) };
}

/**
 * O arraste: o topo pedido da faixa (mouse − onde ela foi pega) → a altura por dentro dos gradientes, já no passo de 12 (a área das cores fica com linhas
 * inteiras, arredonda para baixo) e nos limites (uma linha de cores a SWATCHES_GRADIENT_INNER_MIN por dentro).
 */
export function draggedGradientInner(paletteHeight: number, requestedBandTop: number): number {
  const stepped = SOLID_TOP + SWATCHES_ROW * Math.floor((requestedBandTop - SOLID_TOP) / SWATCHES_ROW);
  const bandTop = Math.max(BAND_TOP_MIN, Math.min(bandTopMax(paletteHeight), stepped));
  return paletteHeight - BOTTOM_GAP - BORDERS - BAND - bandTop;
}
