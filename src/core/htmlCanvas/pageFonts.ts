// Export HTML Canvas: as fontes do lado da página. O catálogo reduzido (só as faces que o texto do filme usa) e os bytes dos data URI viram o FontPayload e as fontes embutidas que o
// ambiente de fontes do desenho recebe (installFontPayload). Puro: nada lê arquivo.

import type { FontPayload } from '../exportJob';
import type { EmbeddedFont } from '../text/embeddedFonts';
import { fromDataUri } from './dataUri';
import type { HtmlFonts } from './movie';

/**
 * O que o ambiente de fontes da página recebe: o catálogo com as faces do sistema que o filme usa (a face sem bytes, `uri` vazia, fica no catálogo sem arquivo: o campo cai na substituta,
 * como na janela), o mapeamento e a fonte padrão de quem exportou, e as faces embutidas do documento (mandam no catálogo, como no .nfl).
 */
export function htmlFontPayload(fonts: HtmlFonts): { readonly payload: FontPayload; readonly embedded: readonly EmbeddedFont[] } {
  const faces: { info: HtmlFonts['faces'][number]['info']; bytes: Uint8Array }[] = [];
  for (const face of fonts.faces) {
    const bytes = fromDataUri(face.uri)?.bytes;
    if (bytes) faces.push({ info: face.info, bytes });
  }
  const embedded: EmbeddedFont[] = [];
  for (const font of fonts.embedded) {
    const bytes = fromDataUri(font.uri)?.bytes;
    if (bytes) embedded.push({ postScript: font.postScript, family: font.family, style: font.style, bytes });
  }
  return {
    payload: { catalog: fonts.faces.map((f) => f.info), mapping: fonts.mapping, defaultFont: fonts.defaultFont, defaultStyle: fonts.defaultStyle, faces },
    embedded,
  };
}
