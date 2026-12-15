// Um campo de texto vira definição de SWF. O Static vira DefineText (registros com fonte, cor, altura e, por letra, índice e avanço, tirados do
// layoutText); o Dynamic, o Input e o Static com link, Selectable, fonte de dispositivo ou fonte de símbolo viram DefineEditText com o texto sempre em
// HTML. Também diz que fontes e que letras cada campo pede (a união é de swfFont.ts). Puro.
import type { FontItem, GroupElement } from '../document';
import type { Box } from '../geometry';
import { parseColor } from '../color';
import type { ScriptVersion } from '../publish';
import type { SwfCsm, SwfEditTextDef, SwfTextDef, SwfTextRecord } from '../swfMovie';
import { drawModeOf, drawsInFirstFamily, hasEmbeddedCharacters, isHtmlStatic, type TextField, type TextRun } from './field';
import { faceKey, isFontSymbolRef, resolveFace, type FontEnvironment } from './fonts';
import { fontSymbolRef, fontSymbolSwfFont } from './fontSymbol';
import { layoutText, type PlacedGlyph, type TextLayout } from './layout';
import type { FontFaceInfo, FontFile } from './sfnt';

/** O que um campo pede de uma fonte: a chave, a face (null = dispositivo), o nome e as marcas da DefineFont3, os códigos e se desenha por contornos num DefineEditText. */
export interface SwfFontUse {
  /** "font:<nome>|<b>|<i>|<tamanho do Bitmap text>|<d>". */
  readonly key: string;
  readonly face: FontFaceInfo | null;
  readonly name: string;
  readonly bold: boolean;
  readonly italic: boolean;
  /** px do Bitmap text; null fora dele. */
  readonly bitmapSize: number | null;
  readonly codes: readonly number[];
  readonly editOutlines: boolean;
}

const twips = (px: number): number => Math.round(px * 20);

/** O Static com link, Selectable, fonte de dispositivo ou fonte de símbolo vira DefineEditText; o Dynamic e o Input sempre. */
export function isSwfEditText(field: TextField, _env?: FontEnvironment): boolean {
  if (field.textType !== 'static') return true;
  return isHtmlStatic(field) || field.selectable || field.runs.some((run) => drawModeOf(field, run) === 'device' || isFontSymbolRef(run.postScript));
}

const escapeText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string): string => escapeText(s).replace(/"/g, '&quot;');

interface FontAttrs {
  readonly face: string;
  readonly size: number;
  readonly color: string;
  readonly letterSpacing: number;
  readonly kerning: boolean;
  /** A letra saiu de uma fonte de símbolo e a face é a da substituta: o original escreve o <font face> dela mesmo quando igual à do pai. */
  readonly substitute: boolean;
}

const attrsOf = (r: TextRun, face: string = r.face, substitute = false): FontAttrs => ({ face, size: r.size, color: r.fillColor.slice(0, 7), letterSpacing: r.letterSpacing, kerning: r.autoKern, substitute });
const fontTag = (a: FontAttrs, parent: FontAttrs | null): string => {
  const parts: string[] = [];
  if (!parent || a.face !== parent.face || a.substitute) parts.push(`face="${escapeAttr(a.face)}"`);
  if (!parent || a.size !== parent.size) parts.push(`size="${a.size}"`);
  if (!parent || a.color !== parent.color) parts.push(`color="${a.color}"`);
  if (!parent || a.letterSpacing !== parent.letterSpacing) parts.push(`letterSpacing="${a.letterSpacing.toFixed(6)}"`);
  if (!parent || a.kerning !== parent.kerning) parts.push(`kerning="${a.kerning ? 1 : 0}"`);
  return `<font ${parts.join(' ')}>`;
};
const sameAttrs = (a: FontAttrs, b: FontAttrs): boolean => a.face === b.face && a.substitute === b.substitute && a.size === b.size && a.color === b.color && a.letterSpacing === b.letterSpacing && a.kerning === b.kerning;
const ALIGN = { left: 0, right: 1, center: 2, justify: 3 } as const;

/**
 * O HTML que o original grava no DefineEditText (sempre, com Render as HTML ou não): um <p align> por parágrafo, o primeiro trecho com todos os atributos num
 * <font> e cada trecho seguinte num <font> aninhado só com o que muda; voltar a um conjunto de atributos de antes fecha os <font> de dentro. Negrito, itálico e
 * link envolvem só o texto do trecho (<b>, <i>, <a href target>).
 *
 * `layout` (opcional) dá a família de cada letra como o original a escreve: no Static com link e no Dynamic com Render as HTML a do 1º trecho do parágrafo vale
 * para o parágrafo todo, e a letra que saiu de uma fonte de símbolo (`substitute` do glifo) leva a da substituta; os trechos são cortados onde a família muda.
 * Sem `layout` cada trecho leva a própria família.
 */
export function editTextHtml(field: TextField, layout?: TextLayout): string {
  // Os trechos por parágrafo ('\r' separa), cada pedaço com a posição da 1ª letra em textOf(field).
  const paragraphs: { run: TextRun; text: string; start: number }[][] = [[]];
  let base = 0;
  for (const run of field.runs) {
    let at = 0;
    run.characters.split('\r').forEach((part, i) => {
      if (i > 0) paragraphs.push([]);
      if (part !== '' || (field.runs.length === 1 && paragraphs.length === 1)) paragraphs[paragraphs.length - 1]!.push({ run, text: part, start: base + at });
      at += part.length + 1;
    });
    base += run.characters.length;
  }
  const first = field.runs[0]!;
  const byIndex = layout ? new Map(layout.glyphs.map((g) => [g.index, g])) : null;
  const inFirstFamily = drawsInFirstFamily(field);
  return paragraphs
    .map((par) => {
      const align = Object.keys(ALIGN).find((k) => ALIGN[k as keyof typeof ALIGN] === ALIGN[(par[0]?.run ?? first).alignment]) ?? 'left';
      const nonEmpty = par.filter((p) => p.text !== '');
      if (!nonEmpty.length) return `<p align="${align}"></p>`;
      // A família de cada letra: a substituta quando a letra saiu de uma fonte de símbolo, senão a do 1º trecho do parágrafo onde ela manda, senão a do próprio trecho.
      const family = par[0]!.run.face;
      const parts = byIndex
        ? nonEmpty.flatMap((p) => {
            const pieces: { run: TextRun; text: string; face: string; substitute: boolean }[] = [];
            for (let k = 0; k < p.text.length; k++) {
              const glyph = byIndex.get(p.start + k);
              const substitute = glyph?.substitute !== undefined;
              const face = glyph?.substitute ?? (inFirstFamily ? family : p.run.face);
              const last = pieces[pieces.length - 1];
              if (last && last.face === face && last.substitute === substitute) last.text += p.text[k];
              else pieces.push({ run: p.run, text: p.text[k]!, face, substitute });
            }
            return pieces;
          })
        : nonEmpty.map((p) => ({ run: p.run, text: p.text, face: p.run.face, substitute: false }));
      let out = `<p align="${align}">`;
      const stack: FontAttrs[] = [];
      for (const { run, text, face, substitute } of parts) {
        const a = attrsOf(run, face, substitute);
        const at = stack.findIndex((s) => sameAttrs(s, a));
        if (at >= 0) while (stack.length - 1 > at) (stack.pop(), (out += '</font>'));
        else {
          out += fontTag(a, stack[stack.length - 1] ?? null);
          stack.push(a);
        }
        let body = escapeText(text);
        if (run.url !== '') body = `<a href="${escapeAttr(run.url)}"${run.target !== '' ? ` target = "${escapeAttr(run.target)}"` : ''}>${body}</a>`;
        if (run.italic) body = `<i>${body}</i>`;
        if (run.bold) body = `<b>${body}</b>`;
        out += body;
      }
      while (stack.length) (stack.pop(), (out += '</font>'));
      return `${out}</p>`;
    })
    .join('');
}

/** Os membros de cada faixa do Character Embedding (ids de EMBED_RANGES); as de Uppercase a Basic Latin foram como o original, as outras são o bloco Unicode do rótulo. */
const RANGE_CODES: readonly (readonly (readonly [number, number])[])[] = [
  [], // 0 All: tudo o que a fonte tem
  [[32, 32], [65, 90]],
  [[32, 32], [97, 122]],
  [[46, 46], [48, 57]],
  [[32, 47], [58, 64], [91, 96], [123, 126], [710, 710], [732, 732], [8211, 8212], [8216, 8218], [8220, 8222], [8224, 8226], [8230, 8230], [8240, 8240], [8249, 8250], [8364, 8364], [8482, 8482]],
  [[32, 126]],
  [[0x3000, 0x3002], [0x3041, 0x3096], [0x3099, 0x30ff], [0xff61, 0xff9f]],
  [[0x4e00, 0x9fff]],
  [[0x3000, 0x30ff], [0x4e00, 0x9fff], [0xff00, 0xffef]],
  [[0x3131, 0x318e], [0xac00, 0xd7a3]],
  [[0x1100, 0x11ff], [0x3131, 0x318e], [0xac00, 0xd7a3]],
  [[0x4e00, 0x9fff]],
  [[0x4e00, 0x9fff], [0x3100, 0x312f]],
  [[0x4e00, 0x9fff]],
  [[0x4e00, 0x9fff], [0x3100, 0x312f]],
  [[0xe01, 0xe5b]],
  [[0x900, 0x97f]],
  [[32, 126], [0xa0, 0xff]],
  [[0x100, 0x17f]],
  [[0x180, 0x24f]],
  [[0x1e00, 0x1eff]],
  [[0x370, 0x3ff]],
  [[0x400, 0x4ff]],
  [[0x530, 0x58f]],
  [[0x600, 0x6ff], [0xfb50, 0xfeff]],
  [[0x590, 0x5ff]],
  [[0x4e00, 0x9fff]],
];

/** Os códigos que o Character Embedding põe na fonte: as faixas mais os caracteres digitados, só os que a fonte tem, sem repetir, em ordem crescente. */
export function embeddedCodes(field: TextField, font: FontFile | null): readonly number[] {
  const out = new Set<number>();
  const has = (code: number): boolean => !font || font.glyphOf(code) !== 0;
  for (const id of field.embedRanges) {
    if (id === 0) {
      if (font) for (let code = 1; code <= 0xffff; code++) if (font.glyphOf(code) !== 0) out.add(code);
      continue;
    }
    for (const [from, to] of RANGE_CODES[id] ?? []) for (let code = from; code <= to; code++) if (has(code)) out.add(code);
  }
  for (let i = 0; i < field.embeddedCharacters.length; i++) {
    const code = field.embeddedCharacters.charCodeAt(i);
    if (code !== 13 && has(code)) out.add(code);
  }
  return [...out].sort((a, b) => a - b);
}

function csmOf(field: TextField, gridFit: 1 | 2): SwfCsm | undefined {
  if (field.renderingMode === 'advanced') return { gridFit, thickness: 0, sharpness: 0 };
  if (field.renderingMode === 'customThicknessSharpness') return { gridFit, thickness: field.antiAliasThickness, sharpness: field.antiAliasSharpness };
  return undefined;
}

interface FontRef {
  readonly key: string;
  readonly name: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly bitmapSize: number | null;
  readonly device: boolean;
  readonly face: FontFaceInfo | null;
}

const refKey = (name: string, bold: boolean, italic: boolean, bitmapSize: number | null, device: boolean): string => `font:${name}|${bold ? 'b' : ''}|${italic ? 'i' : ''}|${bitmapSize ?? ''}|${device ? 'd' : ''}`;

/** A fonte do SWF que um trecho (e, no Static, a face da letra) pede. */
function fontRef(field: TextField, run: TextRun, face: FontFaceInfo | null, synthetic: { bold: boolean; italic: boolean }, fontItems: readonly FontItem[], env: FontEnvironment): FontRef {
  const device = field.textType === 'static' && drawModeOf(field, run) === 'device';
  if (device) return { key: refKey(run.face, run.bold, run.italic, null, true), name: run.face, bold: run.bold, italic: run.italic, bitmapSize: null, device: true, face: null };
  const symbol = isFontSymbolRef(run.postScript) ? fontItems.find((it) => fontSymbolRef(it) === run.postScript) : undefined;
  if (symbol) {
    const s = fontSymbolSwfFont(symbol, env.catalog);
    return { key: refKey(s.name, s.bold, s.italic, null, false), name: s.name, bold: s.bold, italic: s.italic, bitmapSize: null, device: false, face: s.face ?? face };
  }
  const name = face?.family ?? run.face;
  const bold = (face?.bold ?? run.bold) || synthetic.bold;
  const italic = (face?.italic ?? run.italic) || synthetic.italic;
  const bitmapSize = field.textType === 'static' && drawModeOf(field, run) === 'bitmap' ? run.size : null;
  const shown = bitmapSize === null ? name : `${name}_${bitmapSize}pt_st`;
  return { key: refKey(shown, bold, italic, bitmapSize, false), name: shown, bold, italic, bitmapSize, device: false, face };
}

/**
 * A definição do campo (nas coordenadas do campo; a matriz do elemento vai na colocação) e as fontes que ela usa. `fontItems` = os FontItem de doc.media: o campo
 * com "Nome*" usa o nome, o estilo e a face do símbolo (fontSymbolSwfFont) e as letras que o próprio campo traz (a união dá fontSymbolGlyphCodes).
 */
export function swfTextOf(e: GroupElement, env: FontEnvironment, script: ScriptVersion, fontItems: readonly FontItem[] = []): { readonly def: SwfTextDef | SwfEditTextDef; readonly fonts: readonly SwfFontUse[]; readonly fontKey: string } {
  const field = e.text!;
  const layout = layoutText(field, env);
  const first = field.runs[0]!;
  const originX = twips(field.area.minX);
  const originY = twips(field.area.minY);
  const edit = isSwfEditText(field, env);
  const uses = new Map<string, { ref: FontRef; codes: Set<number>; editOutlines: boolean }>();
  const useOf = (ref: FontRef, outlines: boolean): { codes: Set<number> } => {
    let u = uses.get(ref.key);
    if (!u) uses.set(ref.key, (u = { ref, codes: new Set(), editOutlines: false }));
    u.editOutlines ||= outlines;
    return u;
  };
  const resolved = (run: TextRun): FontFaceInfo | null => resolveFace(run, env)?.info ?? null;

  // O que cada letra pede (Static e o texto de Static dentro do DefineEditText: os contornos vêm do layout).
  const refOfGlyph = (g: PlacedGlyph): FontRef => {
    const run = field.runs[g.run] ?? first;
    const info = env.files.get(g.face)?.info ?? null;
    return fontRef(field, run, info, { bold: g.syntheticBold, italic: g.syntheticItalic }, fontItems, env);
  };
  const glyphsWanted = field.textType === 'static' && !field.runs.some((r) => drawModeOf(field, r) === 'device' && !isFontSymbolRef(r.postScript));

  if (field.textType === 'static' && glyphsWanted) {
    for (const g of layout.glyphs) {
      const ref = refOfGlyph(g);
      if (g.code !== 13) useOf(ref, edit).codes.add(g.code);
    }
  }
  // Fonte do campo editável: a do primeiro trecho (com glifos só com Character Embedding ou, no Static, pelas letras acima). A 1ª letra que saiu de uma fonte de símbolo
  // abre o HTML com a face da substituta: é a fonte do campo.
  const firstGlyph = layout.glyphs[0];
  const baseRef = firstGlyph && (field.textType === 'static' || firstGlyph.substitute !== undefined) ? refOfGlyph(firstGlyph) : fontRef(field, first, resolved(first), { bold: false, italic: false }, fontItems, env);
  if (edit) {
    const outlines = field.textType === 'static' ? glyphsWanted : hasEmbeddedCharacters(field);
    const u = useOf(baseRef, outlines);
    if (field.textType !== 'static' && outlines && baseRef.face) {
      for (const code of embeddedCodes(field, env.files.get(faceKey(baseRef.face)) ?? null)) u.codes.add(code);
    }
  }

  const fonts: SwfFontUse[] = [...uses.values()].map((u) => ({ key: u.ref.key, face: u.ref.device ? null : u.ref.face, name: u.ref.name, bold: u.ref.bold, italic: u.ref.italic, bitmapSize: u.ref.bitmapSize, codes: [...u.codes].sort((a, b) => a - b), editOutlines: u.editOutlines }));

  if (edit) {
    const area = field.area;
    const bounds: Box = { minX: area.minX - 2, minY: area.minY - 2, maxX: area.maxX + 2, maxY: area.maxY + 2 };
    const isStatic = field.textType === 'static';
    const color = parseColor(first.fillColor) ?? { r: 0, g: 0, b: 0, a: 255 };
    const multiline = isStatic || field.lineType === 'multiline' || field.lineType === 'multilineNoWrap';
    const def: SwfEditTextDef = {
      kind: 'editText',
      bounds: isStatic ? { minX: layout.area.minX - 2, minY: layout.area.minY - 2, maxX: layout.area.maxX + 2, maxY: layout.area.maxY + 2 } : bounds,
      font: baseRef.key,
      height: twips(first.size),
      color: `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}${hex2(color.a)}`,
      wordWrap: !isStatic && field.lineType === 'multiline',
      multiline,
      password: field.lineType === 'password',
      readOnly: isStatic || field.textType === 'dynamic',
      noSelect: !field.selectable,
      border: !isStatic && field.border,
      wasStatic: isStatic,
      useOutlines: isStatic ? glyphsWanted : hasEmbeddedCharacters(field),
      ...(field.textType === 'input' && field.maxCharacters > 0 ? { maxLength: field.maxCharacters } : {}),
      layout: { align: ALIGN[first.alignment], leftMargin: twips(first.leftMargin), rightMargin: twips(first.rightMargin), indent: twips(first.indent), leading: twips(first.lineSpacing) },
      variableName: script === 3 ? '' : field.variableName,
      // O HTML leva o texto inteiro: o campo rolável corta as linhas de baixo do layout, e a família de cada letra vem dele.
      html: editTextHtml(field, field.scrollable && !isStatic ? layoutText({ ...field, scrollable: false }, env) : layout),
      ...optionalCsm(csmOf(field, isStatic ? 2 : 1)),
    };
    return { def, fonts, fontKey: baseRef.key };
  }

  // Static: os registros. Uma letra nova abre um registro quando muda a fonte, a cor, a altura ou a linha; x e y só quando o cursor não os leva até lá.
  const records: SwfTextRecord[] = [];
  let cursorX = 0;
  let cursorY = 0;
  let alpha = false;
  let open: { key: string; color: string; size: number; baseline: number; glyphs: { code: number; advance: number }[]; x?: number; y?: number } | null = null;
  const flush = (): void => {
    if (!open) return;
    records.push({ font: open.key, color: open.color, ...(open.x !== undefined ? { x: open.x } : {}), ...(open.y !== undefined ? { y: open.y } : {}), height: open.size, glyphs: open.glyphs });
    open = null;
  };
  for (const g of layout.glyphs) {
    if (g.code === 13) continue;
    const ref = refOfGlyph(g);
    const c = parseColor(g.color) ?? { r: 0, g: 0, b: 0, a: 255 };
    if (c.a !== 255) alpha = true;
    const color = `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}${c.a !== 255 ? hex2(c.a) : ''}`;
    const x = g.x - originX;
    const y = g.y - originY;
    if (!open || open.key !== ref.key || open.color !== color || open.size !== g.size || open.baseline !== g.y) {
      flush();
      open = { key: ref.key, color, size: g.size, baseline: g.y, glyphs: [], ...(x !== cursorX ? { x } : {}), ...(y !== cursorY ? { y } : {}) };
      cursorX = x;
      cursorY = y;
    }
    open.glyphs.push({ code: g.code, advance: g.advance });
    cursorX += g.advance;
  }
  flush();
  const area = layout.area;
  const def: SwfTextDef = { kind: 'text', bounds: area, matrix: { a: 1, b: 0, c: 0, d: 1, tx: field.area.minX, ty: field.area.minY }, alpha, records, ...optionalCsm(csmOf(field, 2)) };
  return { def, fonts, fontKey: baseRef.key };
}

const hex2 = (v: number): string => v.toString(16).padStart(2, '0');
const optionalCsm = (csm: SwfCsm | undefined): { csm?: SwfCsm } => (csm ? { csm } : {});
