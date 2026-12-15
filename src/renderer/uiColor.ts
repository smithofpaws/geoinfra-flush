// O único lugar do renderer que lê um token de cor do :root (styles.css) em TS, para o que a interface pinta em canvas. Cor do documento não passa por aqui: ela vem
// do documento ou é constante do core. Roda só na thread da interface (usa `document`): o desenho que também roda no Worker da exportação e na página do Export HTML Canvas
// (drawShape.ts, contentDraw.ts, framePaint.ts…) pinta documento, nunca chama `uiColor`.

/** Os tokens de :root (styles.css) que a interface pinta em canvas: réguas, o cinza em volta do palco (Pasteboard ligado e desligado) e a onda do som na Library. */
export const CANVAS_TOKENS = ['--ruler-bg', '--ruler-edge', '--ruler-tick', '--pasteboard', '--pasteboard-off', '--pasteboard-off-edge', '--library-wave'] as const;
export type CanvasToken = (typeof CANVAS_TOKENS)[number];

/** O pedaço do estilo calculado que `uiColor` usa (um CSSStyleDeclaration serve; o teste passa um objeto). */
export interface TokenSource {
  getPropertyValue(name: string): string;
}

/**
 * A cor do token, lida na hora do desenho, aparada. Nada fica guardado (o tema claro troca os valores ao vivo) e não há fallback literal: o teste garante que todo
 * CanvasToken existe no :root. `from` deixa quem lê vários tokens no mesmo desenho pedir o getComputedStyle uma vez só. O padrão só é avaliado na chamada, então importar o
 * módulo fora do navegador (Vitest, em node) não toca em `document`.
 */
export function uiColor(token: CanvasToken, from: TokenSource = getComputedStyle(document.documentElement)): string {
  return from.getPropertyValue(token).trim();
}
