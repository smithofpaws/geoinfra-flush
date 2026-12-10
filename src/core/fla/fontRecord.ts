// O símbolo de fonte da Library no Contents: uma lista própria no bloco do `CQTAudioSettings` (E + 17: u32 quantos e os registros), lida e escrita pelo mesmo
// código. Cada registro é o bloco de atributos do trecho de texto com o nome, o `n`, a data e o lugar na Library. Layout e o que o original aceita.
import type { FontItem } from '../document';
import { fontItemFlags } from '../text/fontSymbol';
import { isDeviceName } from '../text/fonts';
import { ArchiveReader, FlaReadError } from './archive';
import type { FlaItemId } from './contents';
import { readPlace, writePlace } from './placeRecord';
import { type FlaTextAttributes, readTextRunAttributes, writeTextRunAttributes } from './textRecord';
import { type ArchiveWriter, FlaWriteError } from './write/archiveWriter';
import { FLA_FONT_TAIL } from './write/flaTemplates';

/** Um símbolo de fonte como o Contents o guarda. */
export interface FlaFontEntry {
  /** Sem o caminho da pasta. */
  readonly name: string;
  /** u16, a ordem de criação (livre). */
  readonly n: number;
  /** u32, segundos desde 1970 (livre). */
  readonly time: number;
  readonly attributes: FlaTextAttributes;
  /** '' = a raiz. */
  readonly folder: FlaItemId;
  readonly id: FlaItemId;
}

/** O teto de símbolos de fonte que o leitor aceita (um arquivo estragado não faz o leitor correr atrás de uma contagem absurda). */
const MAX_FONTS = 4096;

/**
 * A lista em E + 17 (E = o fim do nome CQTAudioSettings): u32 quantos e os registros. Devolve as entradas na ordem do arquivo (a mais nova primeiro) e onde a lista acaba.
 * Lista ilegível (contagem acima de 4096, registro que não fecha): `{ fonts: [], end: at + 4 }`, o arquivo abre como antes; nunca lança.
 */
export function readFontList(contents: Uint8Array, at: number): { readonly fonts: readonly FlaFontEntry[]; readonly end: number } {
  const fallback = { fonts: [] as readonly FlaFontEntry[], end: at + 4 };
  if (at < 0 || at + 4 > contents.length) return fallback;
  const r = new ArchiveReader(contents);
  r.pos = at;
  try {
    const count = r.u32();
    if (count > MAX_FONTS) return fallback;
    const fonts: FlaFontEntry[] = [];
    for (let i = 0; i < count; i++) {
      r.expect(0x03);
      const name = r.cstring();
      const n = r.u16();
      const time = r.u32();
      const attributes = readTextRunAttributes(r);
      const { folder, id } = readPlace(r);
      r.skip(FLA_FONT_TAIL.length);
      fonts.push({ name, n, time, attributes, folder, id });
    }
    return { fonts, end: r.pos };
  } catch (e) {
    if (e instanceof FlaReadError) return fallback;
    throw e;
  }
}

/** O registro: `03`, nome, n, data, o bloco de atributos, o bloco de lugar e o fim fixo do original. */
export function writeFontRecord(w: ArchiveWriter, f: FlaFontEntry): void {
  if (!Number.isInteger(f.n) || f.n < 0 || f.n > 0xffff) throw new FlaWriteError('Itens demais na Library para o número de item do arquivo.');
  w.u8(0x03);
  w.cstring(f.name);
  w.u16(f.n);
  w.u32(f.time);
  writeTextRunAttributes(w, f.attributes);
  writePlace(w, f.folder, f.id);
  w.bytes(FLA_FONT_TAIL);
}

/** A lista inteira (u32 quantos e os registros, na ordem dada): o espelho de readFontList. */
export function writeFontList(w: ArchiveWriter, fonts: readonly FlaFontEntry[]): void {
  w.u32(fonts.length);
  for (const f of fonts) writeFontRecord(w, f);
}

/** O bloco de atributos de um item de fonte: os campos dados e o resto como o original grava (0x40000000, #000000, Auto kern, entrelinha 40, modo 1, 0 ou vazio). */
export function fontRecordAttributes(f: {
  readonly face: string;
  readonly postScript: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly bitmapText: boolean;
  readonly sizeTwips: number;
}): FlaTextAttributes {
  return {
    sizeTwips: f.sizeTwips,
    face: f.face,
    postScript: f.postScript,
    fontKind: 0x40000000,
    color: '#000000', // doc-color
    pitchFamily: 0,
    charSet: 0,
    bold: f.bold,
    italic: f.italic,
    autoKern: true,
    position: 0,
    align: 0,
    lineSpacing: 40,
    indent: 0,
    leftMargin: 0,
    rightMargin: 0,
    letterSpacing: 0,
    url: '',
    vertical: false,
    rightToLeft: false,
    rotate: false,
    bitmapText: f.bitmapText,
    target: '',
    mode: 1,
    thickness: 0,
    sharpness: 0,
    url2: '',
  };
}

/**
 * Do item: Size × 20, família, PostScript (`font`), `0x40000000` (também nas de dispositivo, como o original), cor #000000, pitch 0, negrito e itálico = fontItemFlags, Auto kern,
 * entrelinha 40, Bitmap text, modo 1; o resto 0 ou vazio (o bloco de fn-def). Tamanho, cor e pitch são livres no original.
 */
export function flaFontAttributesOf(item: FontItem): FlaTextAttributes {
  return fontRecordAttributes({ face: item.family, postScript: item.font, ...fontItemFlags(item), bitmapText: item.bitmapText, sizeTwips: Math.round(item.size * 20) });
}

/** A entrada que o gravador escreve para o item (n = a ordem de criação a partir de 1; a data é a do item, 0 sem ela). */
export function flaFontEntryOf(item: FontItem, n: number, folder: FlaItemId, id: FlaItemId): FlaFontEntry {
  const time = Math.min(0xffffffff, Math.max(0, Math.trunc(item.modified ?? 0)));
  return { name: item.name, n, time, attributes: flaFontAttributesOf(item), folder, id };
}

/** O estilo que o registro diz: pelos flags de negrito e itálico; '' nas fontes de dispositivo. */
export function fontStyleFromFlags(attributes: Pick<FlaTextAttributes, 'face' | 'postScript' | 'bold' | 'italic'>): string {
  if (isDeviceName(attributes.postScript) || isDeviceName(attributes.face)) return '';
  return attributes.bold ? (attributes.italic ? 'Bold Italic' : 'Bold') : attributes.italic ? 'Italic' : 'Regular';
}
