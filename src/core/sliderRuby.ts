// O cursor dos sliders da interface: um rubi (um quadrado com uma ponta de 3 px em cima e outra embaixo) no lugar do polegar redondo. O `input type="range"` nativo fica
// como está (trilho, valor, teclado e arraste) com o polegar escondido; o rubi é desenhado por cima, e aqui fica a conta de onde ele cai.

/** O rubi: um quadrado de 9 px com pontas de 3 px em cima e embaixo. */
export const SLIDER_RUBY = { w: 9, h: 15 } as const;
/** Largura do polegar nativo do Chromium: o centro dele anda de metade dela até a largura menos metade. */
export const NATIVE_SLIDER_THUMB = 16;

/**
 * O canto do rubi dentro da caixa do input (px inteiros): a coluna do meio no pixel do centro do polegar nativo, para o rubi cobrir o fim do preenchimento do trilho. O valor fora
 * da faixa fica na ponta, `max <= min` fica no começo e o valor que não é número vira o mínimo. A altura centra o rubi no input.
 */
export function sliderRubyOffset(value: number, min: number, max: number, width: number, height: number): { readonly left: number; readonly top: number } {
  const span = max - min;
  const fraction = Number.isFinite(value) && span > 0 ? Math.min(1, Math.max(0, (value - min) / span)) : 0;
  return {
    left: Math.floor(NATIVE_SLIDER_THUMB / 2 + fraction * (width - NATIVE_SLIDER_THUMB)) - (SLIDER_RUBY.w - 1) / 2,
    top: Math.round((height - SLIDER_RUBY.h) / 2),
  };
}
