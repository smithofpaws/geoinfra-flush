// Os itens de fonte do XFL: `<fonts>` com DOMFontItem como FlaFontEntry, o mesmo registro que o leitor do original dá ao libraryFromFla.
// Regras como no original ("Item de fonte").
import { type FlaFontEntry, fontRecordAttributes } from '../fla/fontRecord';
import type { XmlElement } from '../xml';
import { attr, boolAttr, elementKids, kid, numAttr } from './dom';
import type { XflExtraKind } from './elements';
import { splitItemPath } from './library';

/** O Size de um item sem `size` (pt). */
const DEFAULT_SIZE = 12;

/**
 * `size` em pt → twips no u16 do sucessor: round(size × 20) módulo 65536 (−5 → 65436 = 3271,8 pt); não finito = o padrão 12 (240).
 */
export function xflFontSizeTwips(size: number): number {
  const pt = Number.isFinite(size) ? size : DEFAULT_SIZE;
  return (((Math.round(pt * 20) % 65536) + 65536) % 65536);
}

const u32 = (text: string | undefined): number => {
  if (text === undefined || !/^\d{1,15}$/.test(text.trim())) return 0;
  return Math.min(0xffffffff, Number(text.trim()));
};

/**
 * `<fonts>` do DOMDocument, na ordem do arquivo. Só `DOMFontItem` com `font` (vazio vale) e com `id` vira item; sem um deles, some sem contar (o sucessor). Nome vazio, outro
 * elemento e o que passa de `max` contam `libraryItem`. Cada item: name = folha do caminho normalizado, folder = o caminho da pasta ('' = raiz), id = `DOMDocument.xml#fonts/<i>`
 * (único: dois itens com o mesmo nome não se confundem), n = i + 1, time = `sourceLastImported` preso a u32 (inválido = 0). Nunca lança.
 */
export function readXflFonts(root: XmlElement, count: (kind: XflExtraKind, n?: number) => void, max: number): readonly FlaFontEntry[] {
  const out: FlaFontEntry[] = [];
  elementKids(kid(root, 'fonts')).forEach((el, i) => {
    if (el.local !== 'DOMFontItem') {
      count('libraryItem');
      return;
    }
    const font = attr(el, 'font');
    if (font === undefined || attr(el, 'id') === undefined) return;
    const path = (attr(el, 'name') ?? '').split('/').filter((s) => s !== '').join('/');
    if (path === '' || out.length >= max) {
      count('libraryItem');
      return;
    }
    const { folder, leaf } = splitItemPath(path);
    out.push({
      name: leaf,
      n: i + 1,
      time: u32(attr(el, 'sourceLastImported')),
      folder,
      id: `DOMDocument.xml#fonts/${i}`,
      attributes: fontRecordAttributes({
        face: font,
        postScript: font,
        bold: boolAttr(el, 'bold', false),
        italic: boolAttr(el, 'italic', false),
        bitmapText: boolAttr(el, 'bitmap', false),
        sizeTwips: xflFontSizeTwips(numAttr(el, 'size', DEFAULT_SIZE)),
      }),
    });
  });
  return out;
}
