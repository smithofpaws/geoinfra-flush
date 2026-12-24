// O campo de texto no sentido de gravar: o inverso de textFromFla. Do `TextField` do modelo ao registro `CPicText` (FlaText) que writeTextRecord escreve. Tabelas
// de marcas e de atributos ("O registro CPicText"); o que o original aceita (trechos de até 512 letras).
import type { TextAlignment, TextField, TextLineType, TextRun, TextType } from '../../text/field';
import type { FlaMatrix, FlaText, FlaTextRun } from '../elements';
import { splitFlaRuns } from '../textRecord';

/** Marcas do campo (u16): Dynamic e Input são campos de texto (`0x01`), só o Dynamic é de só leitura (`0x02`). */
const TYPE_MARKS: Readonly<Record<TextType, number>> = { static: 0, dynamic: 0x03, input: 0x01 };
/** Linhas: Multiline `0x18`, Multiline no wrap `0x10`, Password `0x04`; os dois bits de linha valem também no Static. */
const LINE_MARKS: Readonly<Record<TextLineType, number>> = { singleLine: 0, multiline: 0x18, multilineNoWrap: 0x10, password: 0x04 };
/** Faixas de caracteres embutidos 1 a 4: um bit cada (a CString leva todas). */
const RANGE_MARKS: readonly number[] = [0x0200, 0x0400, 0x0800, 0x1000];
const MARK_BORDER = 0x0040;
const MARK_NOT_SELECTABLE = 0x0080;
const MARK_EMBEDDED = 0x0100;
const MARK_EMBEDDED_CHARACTERS = 0x2000;
const MARK_EMPTY = 0x4000;
const MARK_HTML = 0x8000;
/** Marcas 2: Selectable (só o Static) e Use device fonts. */
const MARK2_SELECTABLE = 1;
const MARK2_DEVICE = 2;

const ALIGN: Readonly<Record<TextAlignment, 0 | 1 | 2 | 3>> = { left: 0, right: 1, center: 2, justify: 3 };
const POSITION = { normal: 0, superscript: 1, subscript: 2 } as const;
/** O modo de anti-alias do trecho: Readability 1, Custom 2, os outros 0 (o device e o Bitmap text vão em marcas próprias). */
const MODE = { device: 0, bitmap: 0, standard: 0, advanced: 1, customThicknessSharpness: 2 } as const;

const twips = (px: number): number => Math.round(px * 20);

/** A marca do que o campo traz embutido: 0x0100 com faixa ou letras, 0x2000 com letras, um bit por faixa de 1 a 4. */
function embeddedMarks(field: TextField): number {
  let marks = 0;
  if (field.embedRanges.length > 0 || field.embeddedCharacters !== '') marks |= MARK_EMBEDDED;
  if (field.embeddedCharacters !== '') marks |= MARK_EMBEDDED_CHARACTERS;
  for (const n of field.embedRanges) marks |= RANGE_MARKS[n - 1] ?? 0;
  return marks;
}

/**
 * O PostScript que o gravador escreve quando o trecho não tem um (texto vindo de um .fla do CS3, cujo registro só guarda a família e os flags):
 * o original deduz Negrito e Itálico do nome PostScript, então "Arial" com Negrito ligado voltaria regular. Estilo normal, fonte de dispositivo e fonte de
 * bitmap (sem nome PostScript: o original regrava o System negrito de um arquivo antigo como "System", e "System-Bold" abre o Font Mapping) gravam a família.
 */
const BITMAP_FONTS: ReadonlySet<string> = new Set(['System']);

export function derivedPostScript(face: string, bold: boolean, italic: boolean): string {
  if (face.startsWith('_') || (!bold && !italic) || BITMAP_FONTS.has(face)) return face;
  const style = `${bold ? 'Bold' : ''}${italic ? 'Italic' : ''}`;
  if (face === 'Arial') return `Arial-${style}MT`;
  if (face === 'Times New Roman') return `TimesNewRomanPS-${style}MT`;
  return `${face.replace(/ /g, '')}-${style}`;
}

/** Um trecho do modelo como o arquivo o guarda: px × 20 ao twip, orientação, Rotate, Bitmap text, modo e Custom pelo campo; PostScript vazio grava a família. */
function runOf(field: TextField, run: TextRun, characters: string): FlaTextRun {
  return {
    characters,
    sizeTwips: twips(run.size),
    face: run.face,
    postScript: run.postScript === '' ? derivedPostScript(run.face, run.bold, run.italic) : run.postScript,
    fontKind: run.fontKind,
    color: run.fillColor,
    pitchFamily: run.pitchFamily,
    charSet: run.charSet ?? 0,
    bold: run.bold,
    italic: run.italic,
    autoKern: run.autoKern,
    position: POSITION[run.characterPosition],
    align: ALIGN[run.alignment],
    lineSpacing: twips(run.lineSpacing),
    indent: twips(run.indent),
    leftMargin: twips(run.leftMargin),
    rightMargin: twips(run.rightMargin),
    letterSpacing: twips(run.letterSpacing),
    url: run.url,
    vertical: field.orientation !== 'horizontal',
    rightToLeft: field.orientation === 'verticalRightToLeft',
    rotate: run.rotation,
    bitmapText: field.renderingMode === 'bitmap',
    target: run.target,
    mode: MODE[field.renderingMode],
    thickness: field.antiAliasThickness,
    sharpness: field.antiAliasSharpness,
    url2: run.url,
  };
}

/**
 * O campo no registro: `matrix` já é a absoluta (a do elemento composta com a dos pais); a área vai × 20 arredondada ao twip; as marcas saem das tabelas acima (tipo, linhas,
 * borda, Selectable, HTML, embutidos, campo vazio); marcas 2 = Selectable (só no Static) e Use device fonts; a CString das faixas leva todas, em ordem crescente, com `|`; os
 * trechos saem cortados em 512 unidades (splitFlaRuns); campo vazio grava o bloco do primeiro trecho (`emptyStyle`) e nenhum trecho. Não muda `field`.
 */
export function flaTextOf(field: TextField, matrix: FlaMatrix): FlaText {
  const empty = field.runs.length > 0 && field.runs.every((r) => r.characters === '');
  const dynamicLike = field.textType !== 'static';
  let marks = TYPE_MARKS[field.textType] | LINE_MARKS[field.lineType] | embeddedMarks(field);
  if (field.border) marks |= MARK_BORDER;
  if (dynamicLike && !field.selectable) marks |= MARK_NOT_SELECTABLE;
  if (field.renderAsHTML) marks |= MARK_HTML;
  if (empty) marks |= MARK_EMPTY;
  const marks2 = (!dynamicLike && field.selectable ? MARK2_SELECTABLE : 0) | (field.renderingMode === 'device' ? MARK2_DEVICE : 0);
  const first = field.runs[0];
  const emptyStyle = empty && first ? runOf(field, first, '') : null;
  const runs = empty ? [] : splitFlaRuns(field.runs.filter((r) => r.characters !== '').map((r) => runOf(field, r, r.characters)));
  const { minX, minY, maxX, maxY } = field.area;
  return {
    matrix,
    area: [twips(minX), twips(maxX), twips(minY), twips(maxY)],
    autoExpand: field.autoExpand,
    marks,
    marks2,
    maxChars: Number.isFinite(field.maxCharacters) ? Math.min(0xffff, Math.max(0, Math.trunc(field.maxCharacters))) : 0,
    variable: field.variableName,
    embeddedChars: field.embeddedCharacters !== '' ? field.embeddedCharacters : null,
    emptyStyle,
    runs,
    name: field.name,
    accessibility: field.accessibility ?? null,
    scrollable: field.scrollable,
    ranges: field.embedRanges.join('|'),
    filters: field.filters ?? [],
  };
}
