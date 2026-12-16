// Export HTML Canvas: o arquivo. Um .html só que abre com dois cliques: o filme em JSON num <script type="application/json"> (com o `<` escrito em escape, então o texto não fecha o
// script nem abre comentário) e o player num <script> sem src. Nada externo (sem src, href nem url()): abre de file:// e de http. O fundo da página é a cor do palco. Puro.

import type { HtmlMovie } from './movie';
import { slideNumberColor } from './slides';
import { APP_NAME } from '../packaging';

export const HTML_MOVIE_SCRIPT_ID = 'nf-movie';
/** O canvas da página (o player o acha por este id). */
export const HTML_CANVAS_ID = 'nf-stage';
/** O número do slide ("3 / 12") no canto da página; só existe numa apresentação com o número ligado. */
export const HTML_SLIDE_NUMBER_ID = 'nf-slide-number';

/**
 * JSON.stringify com o `<` (U+003C), U+2028 e U+2029 escritos em escape: o texto de um <script> de dados não fecha o elemento (`</script`) nem abre comentário (`<!--`). O JSON.parse lê de
 * volta o mesmo valor.
 */
export function scriptSafeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export interface HtmlPageParts {
  readonly title: string;
  readonly background: string;
  readonly fitToWindow: boolean;
  readonly movie: HtmlMovie;
  /** O código do player (o build IIFE da página). Lança se tiver `</script` ou `<!--` (sem diferenciar maiúsculas). */
  readonly player: string;
}

const escapeText = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** O fundo vai para o CSS: só '#rrggbb' (a cor do documento); qualquer outra coisa cai no branco do documento novo. */
const cssBackground = (color: string): string => (/^#[0-9a-fA-F]{6}$/.test(color) ? color : '#ffffff');

/**
 * O arquivo: <!DOCTYPE html>, charset utf-8, <title> escapado, estilo mínimo (margem 0, fundo = background), um <canvas role="img" aria-label>, o JSON num <script type="application/json"
 * id=HTML_MOVIE_SCRIPT_ID> e o player num <script> sem src. `fitToWindow` vai também no JSON (HtmlMovie.fit): a página lê tudo do script de dados, então os dois têm de concordar.
 * Numa apresentação com `slides.number`, um <div id=HTML_SLIDE_NUMBER_ID> depois do canvas e o estilo dele (canto de baixo à direita da janela, cor que contrasta com o fundo); sem ele, a página é a de
 * sempre.
 */
export function htmlCanvasPage(parts: HtmlPageParts): string {
  if (parts.movie.fit !== parts.fitToWindow) throw new Error('O Fit to window da página não bate com o dos dados do filme.');
  if (/<\/script/i.test(parts.player) || /<!--/.test(parts.player)) throw new Error('O código do player não pode conter "</script" nem "<!--".');
  const title = escapeText(parts.title);
  const background = cssBackground(parts.background);
  // fit: o canvas cabe na janela e o corpo não rola; sem fit, o corpo rola se o palco não cabe.
  const number = parts.movie.slides?.number === true;
  const numberStyle = number ? `#${HTML_SLIDE_NUMBER_ID}{position:fixed;right:12px;bottom:10px;font:14px system-ui,sans-serif;color:${slideNumberColor(background)};opacity:.6;pointer-events:none;user-select:none}` : '';
  const style = `html,body{margin:0;padding:0;height:100%;background:${background}}body{overflow:${parts.fitToWindow ? 'hidden' : 'auto'}}canvas{display:block;position:absolute}${numberStyle}`;
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta name="generator" content="${APP_NAME}">`,
    `<title>${title}</title>`,
    `<style>${style}</style>`,
    '</head>',
    '<body>',
    `<canvas id="${HTML_CANVAS_ID}" role="img" aria-label="${title}"></canvas>`,
    ...(number ? [`<div id="${HTML_SLIDE_NUMBER_ID}" aria-live="polite"></div>`] : []),
    `<script type="application/json" id="${HTML_MOVIE_SCRIPT_ID}">${scriptSafeJson(parts.movie)}</script>`,
    `<script>${parts.player}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
