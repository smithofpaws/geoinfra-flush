// Cursores desenhados aqui (desenhos próprios, sem recurso do original): o StageArea e o painel Swatches os usam. (x, y) é a ponta ativa.
export const cursorFromSvg = (body: string, x: number, y: number) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24'>${body}</svg>`)}") ${x} ${y}, default`;

/** O conta-gotas: o Eyedropper no palco e o cursor sobre uma amostra do Swatches. */
export const CURSOR_EYEDROPPER = cursorFromSvg(
  `<path d='M3 21 L4 17 L13 8 L16 11 L7 20 Z' fill='white' stroke='black'/><path d='M14 7 L17 4 Q19 3 20 4 Q21 5 20 7 L17 10 Z' fill='black'/>`,
  2, 22,
);

/** A tesoura do Ctrl+clique sobre uma amostra do Swatches (apaga a amostra): duas lâminas cruzadas e dois aros. */
export const CURSOR_SCISSORS = cursorFromSvg(
  `<path d='M7 4 L17 16 M17 4 L7 16' stroke='white' stroke-width='3.4' fill='none'/><path d='M7 4 L17 16 M17 4 L7 16' stroke='black' stroke-width='1.6' fill='none'/>` +
    `<circle cx='7' cy='19' r='2.6' fill='white' stroke='black'/><circle cx='17' cy='19' r='2.6' fill='white' stroke='black'/>`,
  12, 12,
);
