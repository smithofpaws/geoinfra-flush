// Campos de texto do XFL: DOMStaticText, DOMDynamicText e DOMInputText → o FlaElement de texto que o leitor do .fla do original produz; o `textFromFla`
// faz o resto (campo, trechos, filtros). Total: nunca lança, número não finito = o padrão, tudo
// preso às faixas do .fla (área em i32, medidas do trecho em i16/u16).
import { canonicalColor, opaqueColor } from '../color';
import type { FlaElement, FlaText, FlaTextRun } from '../fla/elements';
import { DEVICE_FONT_KIND } from '../text/field';
import { isDeviceName } from '../text/fonts';
import { textOf, type XmlElement } from '../xml';
import { attr, boolAttr, clamp, kid, kids, numAttr } from './dom';
import type { XflExtraKind } from './elements';
import { xflFilters } from './filters';
import { pointOf, xflInstanceMatrix } from './instances';

type Text = Extract<FlaElement, { kind: 'text' }>;
type Count = (kind: XflExtraKind, n?: number) => void;

const SYSTEM_FONT_KIND = 0x40000000;
/** px → twips, preso à faixa de `[min, max]` twips. */
const twips = (px: number, min: number, max: number): number => clamp(Math.round(px * 20), min, max) + 0;
const i16 = (el: XmlElement, name: string, fallback: number): number => twips(numAttr(el, name, fallback), -32768, 32767);
/** Posição do campo: cada valor preso a ±50 milhões de px para a soma caber no i32 em twips. */
const place = (el: XmlElement, name: string): number => clamp(numAttr(el, name, 0), -50_000_000, 50_000_000);
/** Float de 32 bits como o .fla; o que não cabe nele (1e300) vale 0, como o não finito. */
const f32 = (el: XmlElement, name: string): number => {
  const v = Math.fround(numAttr(el, name, 0));
  return Number.isFinite(v) ? v + 0 : 0;
};

/** `fillColor` + `alpha` do trecho → '#rrggbb' (alfa 255) ou '#rrggbbaa'; byte do alfa = trunc(alpha × 255) & 0xff; cor inválida = '#000000'. */
export function xflRunColor(fillColor: string | undefined, alpha: number): string {
  const canonical = fillColor === undefined ? undefined : canonicalColor(fillColor);
  const rgb = canonical === undefined ? '#000000' : opaqueColor(canonical);
  const byte = Number.isFinite(alpha) ? Math.trunc(alpha * 255) & 0xff : 255;
  return byte === 255 ? rgb : rgb + byte.toString(16).padStart(2, '0');
}

const ALIGNMENTS: Readonly<Record<string, 0 | 1 | 2 | 3>> = { left: 0, right: 1, center: 2, justify: 3 };

/** Os atributos do campo que se repetem em todo trecho do .fla. */
interface FieldTraits {
  readonly vertical: boolean;
  readonly rightToLeft: boolean;
  readonly bitmapText: boolean;
  readonly mode: 0 | 1 | 2;
  readonly thickness: number;
  readonly sharpness: number;
}

function runOf(characters: string, a: XmlElement | undefined, traits: FieldTraits): FlaTextRun {
  const face = attr(a, 'face') ?? '';
  const url = attr(a, 'url') ?? '';
  const position = attr(a, 'characterPosition');
  return {
    characters,
    sizeTwips: twips(numAttr(a, 'size', 12), 0, 65535),
    face,
    postScript: face,
    fontKind: isDeviceName(face) ? DEVICE_FONT_KIND : SYSTEM_FONT_KIND,
    color: xflRunColor(attr(a, 'fillColor'), numAttr(a, 'alpha', 1)),
    pitchFamily: 0,
    charSet: 0,
    bold: boolAttr(a, 'bold', false),
    italic: boolAttr(a, 'italic', false),
    autoKern: boolAttr(a, 'autoKern', true),
    position: position === 'superscript' ? 1 : position === 'subscript' ? 2 : 0,
    align: ALIGNMENTS[attr(a, 'alignment') ?? 'left'] ?? 0,
    lineSpacing: a ? i16(a, 'lineSpacing', 2) : 40,
    indent: a ? i16(a, 'indent', 0) : 0,
    leftMargin: a ? i16(a, 'leftMargin', 0) : 0,
    rightMargin: a ? i16(a, 'rightMargin', 0) : 0,
    letterSpacing: a ? i16(a, 'letterSpacing', 0) : 0,
    url,
    vertical: traits.vertical,
    rightToLeft: traits.rightToLeft,
    rotate: boolAttr(a, 'rotation', false),
    bitmapText: traits.bitmapText,
    target: attr(a, 'target') ?? '',
    mode: traits.mode,
    thickness: traits.thickness,
    sharpness: traits.sharpness,
    url2: url,
  };
}

/** O estilo de fábrica do campo sem trecho nenhum (Times New Roman 12), com os atributos do campo. */
const factoryStyle = (traits: FieldTraits): FlaTextRun => ({
  ...runOf('', undefined, traits),
  face: 'Times New Roman',
  postScript: 'TimesNewRomanPSMT',
});

/** DOMStaticText / DOMDynamicText / DOMInputText → o FlaElement de texto do .fla. Total (nunca lança): números não finitos = o padrão, presos às faixas do .fla. */
export function xflText(el: XmlElement, count: Count): Text {
  const textType = el.local === 'DOMDynamicText' ? 'dynamic' : el.local === 'DOMInputText' ? 'input' : 'static';
  const live = textType !== 'static';
  const matrix = xflInstanceMatrix(kid(el, 'matrix'));

  const mode = attr(el, 'fontRenderingMode') ?? 'advanced';
  const device = mode === 'device';
  const orientation = attr(el, 'orientation');
  const traits: FieldTraits = {
    vertical: orientation === 'vertical right to left' || orientation === 'vertical left to right',
    rightToLeft: orientation === 'vertical right to left',
    bitmapText: mode === 'bitmap',
    mode: mode === 'standard' || mode === 'bitmap' || device ? 0 : mode === 'customThicknessSharpness' ? 2 : 1,
    thickness: mode === 'customThicknessSharpness' ? f32(el, 'antiAliasThickness') : 0,
    sharpness: mode === 'customThicknessSharpness' ? f32(el, 'antiAliasSharpness') : 0,
  };

  // Trechos: o que não tem <textAttrs> fica fora (o sucessor pede Font Mapping e não desenha); o vazio entre outros some.
  const runs: FlaTextRun[] = [];
  let firstStyle: FlaTextRun | null = null;
  let lostRun = false;
  for (const r of kids(kid(el, 'textRuns'), 'DOMTextRun')) {
    const attrs = kid(kid(r, 'textAttrs'), 'DOMTextAttrs');
    if (!attrs) {
      lostRun = true;
      continue;
    }
    const chars = kid(r, 'characters');
    const characters = chars ? textOf(chars) : '';
    firstStyle ??= runOf('', attrs, traits);
    if (characters !== '') runs.push(runOf(characters, attrs, traits));
  }
  if (lostRun) count('text');
  const empty = runs.length === 0;

  let marks = textType === 'static' ? 0 : textType === 'dynamic' ? 0x0003 : 0x0001;
  let marks2 = 0;
  if (empty) marks |= 0x4000;
  if (live) {
    const lineType = attr(el, 'lineType');
    marks |= lineType === 'password' ? 0x0004 : lineType === 'multiline' ? 0x0008 : lineType === 'multiline no wrap' ? 0x0010 : 0;
    if (boolAttr(el, 'border', false)) marks |= 0x0040;
    if (textType === 'dynamic' && !boolAttr(el, 'isSelectable', true)) marks |= 0x0080;
    if (boolAttr(el, 'renderAsHTML', false)) marks |= 0x8000;
  } else if (boolAttr(el, 'isSelectable', true)) marks2 |= 1;
  if (device) marks2 |= 2;

  const accessible = live && boolAttr(el, 'hasAccessibleData', false);
  const record: FlaText = {
    matrix,
    area: [
      twips(place(el, 'left'), -2147483648, 2147483647),
      twips(place(el, 'left') + place(el, 'width'), -2147483648, 2147483647),
      twips(place(el, 'top'), -2147483648, 2147483647),
      twips(place(el, 'top') + place(el, 'height'), -2147483648, 2147483647),
    ],
    autoExpand: boolAttr(el, 'autoExpand', false),
    marks,
    marks2,
    maxChars: live ? u16(numAttr(el, 'maxCharacters', 0)) : 0,
    variable: live ? (attr(el, 'variableName') ?? '') : '',
    embeddedChars: null,
    emptyStyle: empty ? (firstStyle ?? factoryStyle(traits)) : null,
    runs,
    name: live ? (attr(el, 'name') ?? '') : '',
    accessibility: accessible
      ? { silent: boolAttr(el, 'silent', false), name: attr(el, 'accName') ?? '', description: attr(el, 'description') ?? '', shortcut: attr(el, 'shortcut') ?? '', tabIndex: attr(el, 'tabIndex') ?? '' }
      : null,
    scrollable: live && boolAttr(el, 'scrollable', false),
    ranges: '',
    filters: [],
  };
  const read = xflFilters(kid(el, 'filters'));
  if (read.lost) count('filters');
  return {
    kind: 'text',
    textType,
    length: runs[0]?.characters.length ?? 0,
    ...(record.name !== '' ? { name: record.name } : {}),
    record: { ...record, filters: read.filters },
    point: pointOf(el, matrix),
    locked: boolAttr(el, 'locked', false),
  };
}

/** Max chars: inteiro de 0 a 65535 (o u16 do .fla). */
const u16 = (v: number): number => clamp(Math.trunc(v), 0, 65535) + 0;
