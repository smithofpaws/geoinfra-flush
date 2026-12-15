// A regra de cada propriedade do Properties do texto e do menu Text (puro): os limites, a troca de tipo, aplicar uma mudança no campo
// inteiro, num trecho ou no estilo pendente do cursor, Bold/Italic que alternam juntos em vários campos, Letter Spacing, os atalhos e o passo de
// Desfazer de cada mudança.; os valores vêm.
import type { GroupElement } from '../document';
import type { StepAction } from '../historyPanel';
import { canonicalColor } from '../color';
import { tidyRuns, type PendingAttrs, type TextEditSession } from './edit';
import {
  DEVICE_FONT_KIND, isSingleFormat, textOf, type CharacterPosition, type TextAlignment, type TextField, type TextLineType, type TextOrientation, type TextRenderingMode, type TextRun, type TextType,
} from './field';
import { faceInFamily, faceStyleName, isDeviceName, isFontSymbolRef, type FontEnvironment } from './fonts';
import type { FontFaceInfo } from './sfnt';
import { refreshTextArea, runFace, type TextToolAttributes } from './textTool';

/** Limites do original. */
export const FONT_SIZE_RANGE = [0, 2500] as const;
export const LETTER_SPACING_RANGE = [-60, 60] as const;
export const INDENT_RANGE = [-720, 720] as const; // recuo e margens, px
export const LINE_SPACING_RANGE = [-360, 720] as const; // pt
export const AA_THICKNESS_RANGE = [-200, 200] as const; // não conferido
export const AA_SHARPNESS_RANGE = [-400, 400] as const;
export const LETTER_SPACING_STEP = 1;

const clampTo = (v: number, [lo, hi]: readonly [number, number]): number => Math.min(hi, Math.max(lo, v));
/** Vigésimos de ponto (12,37 → 12,35). */
const toTwentieth = (v: number): number => Math.round(v * 20) / 20;

/** Corta no limite e leva à grade de vigésimos (12,37 → 12,35; 3000 → 2500; −5 → 0). NaN = null (o campo volta ao valor de antes). */
export function clampFontSize(size: number): number | null {
  return Number.isFinite(size) ? toTwentieth(clampTo(size, FONT_SIZE_RANGE)) : null;
}
/** Letter spacing: de −60 a 60, aceita fração (1,55 fica). */
export function clampLetterSpacing(v: number): number | null {
  return Number.isFinite(v) ? clampTo(Math.round(v * 100) / 100, LETTER_SPACING_RANGE) : null;
}
export function clampParagraph(kind: 'indent' | 'leftMargin' | 'rightMargin' | 'lineSpacing', v: number): number | null {
  if (!Number.isFinite(v)) return null;
  return clampTo(Math.round(v * 20) / 20, kind === 'lineSpacing' ? LINE_SPACING_RANGE : INDENT_RANGE);
}
const clampAa = (v: number, range: readonly [number, number]): number => Math.round(clampTo(v, range));

/** Uma mudança do Properties, do menu Text, dos atalhos, da alça ou da cor (o que o renderer devolve). */
export type TextChange =
  | { readonly kind: 'textType'; readonly textType: TextType }
  /** `via`: a lista do Properties, o menu Text ou a Family digitada + Enter (o original grava a linha duas vezes). */
  | { readonly kind: 'family'; readonly face: string; readonly via: 'panel' | 'menu' | 'typed' }
  | { readonly kind: 'fontStyle'; readonly style: string; readonly via: 'panel' | 'menu'; readonly face?: string }
  /** Escolher o símbolo de fonte "Nome*" da Library: face da fonte real, PostScript = a referência, negrito e itálico da face (+ Faux). */
  | { readonly kind: 'fontSymbol'; readonly ref: string; readonly face: string; readonly bold: boolean; readonly italic: boolean; readonly via: 'panel' | 'menu' }
  | { readonly kind: 'size'; readonly size: number }
  | { readonly kind: 'letterSpacing'; readonly value: number }
  | { readonly kind: 'letterSpacingStep'; readonly step: 'increase' | 'decrease' | 'reset' }
  | { readonly kind: 'fillColor'; readonly color: string }
  | { readonly kind: 'autoKern'; readonly on: boolean }
  | { readonly kind: 'toggleBold' }
  | { readonly kind: 'toggleItalic' }
  | { readonly kind: 'toggleCharacterPosition'; readonly position: 'superscript' | 'subscript' }
  | { readonly kind: 'renderingMode'; readonly mode: TextRenderingMode; readonly thickness?: number; readonly sharpness?: number }
  | { readonly kind: 'selectable' | 'renderAsHTML' | 'border' | 'rotation'; readonly on: boolean }
  | { readonly kind: 'alignment'; readonly alignment: TextAlignment }
  | { readonly kind: 'indent' | 'leftMargin' | 'rightMargin' | 'lineSpacing'; readonly value: number }
  | { readonly kind: 'lineType'; readonly lineType: TextLineType }
  | { readonly kind: 'orientation'; readonly orientation: TextOrientation }
  | { readonly kind: 'url'; readonly url: string }
  | { readonly kind: 'target'; readonly target: string }
  | { readonly kind: 'variableName'; readonly name: string }
  | { readonly kind: 'instanceName'; readonly name: string }
  | { readonly kind: 'maxCharacters'; readonly value: number }
  | { readonly kind: 'scrollable'; readonly on: boolean }
  | { readonly kind: 'embedding'; readonly ranges: readonly number[]; readonly characters: string };

/** O que a mudança atinge: a ferramenta, campos inteiros (um ou mais, de uma ou várias camadas) ou a edição (trecho ou cursor). */
export type TextTarget =
  | { readonly kind: 'tool'; readonly attrs: TextToolAttributes }
  | { readonly kind: 'fields'; readonly fields: readonly TextField[] }
  | { readonly kind: 'edit'; readonly field: TextField; readonly session: TextEditSession };

// ---- Estilos (Regular, Italic, Bold, Bold Italic) ----

/** Os flags de um nome de estilo conhecido; null = outro nome (Black, Light...), que só a face do catálogo sabe. */
export function styleFlagsOf(style: string): { bold: boolean; italic: boolean } | null {
  switch (style.toLowerCase()) {
    case 'regular':
    case 'normal':
      return { bold: false, italic: false };
    case 'italic':
    case 'oblique':
      return { bold: false, italic: true };
    case 'bold':
      return { bold: true, italic: false };
    case 'bold italic':
    case 'bold oblique':
      return { bold: true, italic: true };
    default:
      return null;
  }
}

// ---- Troca de tipo ----

const mapRuns = (field: TextField, fn: (r: TextRun) => TextRun): TextField => {
  let changed = false;
  const runs = field.runs.map((r) => {
    const n = fn(r);
    if (n !== r) changed = true;
    return n;
  });
  return changed ? { ...field, runs: tidyRuns(runs, field.runs[0]!) } : field;
};

/**
 * Troca de tipo: o que se perde e o que volta. Mesmo tipo = o mesmo campo. Para Dynamic o Selectable
 * liga; para Dynamic e Input a orientação vertical volta a horizontal; para Input o sobrescrito/subscrito volta ao normal e o Link some; do Input
 * para o Dynamic, Password vira Single line e Max chars 0; para o Static o Selectable desliga, HTML e Var somem. O nome e o Scrollable ficam
 * guardados no Static (voltam ao trocar de novo para Dynamic); Behavior e a borda também ficam.
 */
export function changeTextType(field: TextField, to: TextType): TextField {
  if (field.textType === to) return field;
  let next: TextField = { ...field, textType: to };
  if (to === 'static') {
    next = { ...next, selectable: false, renderAsHTML: false, variableName: '' };
  } else {
    next = { ...next, selectable: true, orientation: 'horizontal' };
    // O sobrescrito e o subscrito só existem no Static.
    next = mapRuns(next, (r) => (r.characterPosition === 'normal' ? r : { ...r, characterPosition: 'normal' }));
    if (to === 'input') next = mapRuns(next, (r) => (r.url === '' ? r : { ...r, url: '' }));
    if (to === 'dynamic' && field.textType === 'input') next = { ...next, lineType: next.lineType === 'password' ? 'singleLine' : next.lineType, maxCharacters: 0 };
  }
  return next;
}

// ---- Aplicar num campo ----

/** Aplica `fn` aos pedaços de [a, b) (os trechos são cortados nas pontas); tudo fora fica como estava. Campo vazio: o trecho único. */
function mapRange(field: TextField, a: number, b: number, fn: (r: TextRun) => TextRun): TextField {
  if (textOf(field) === '') return mapRuns(field, fn);
  const out: TextRun[] = [];
  let pos = 0;
  let changed = false;
  for (const run of field.runs) {
    const len = run.characters.length;
    const from = Math.min(Math.max(a - pos, 0), len);
    const to = Math.min(Math.max(b - pos, 0), len);
    if (to <= from) out.push(run);
    else {
      if (from > 0) out.push({ ...run, characters: run.characters.slice(0, from) });
      const mid = { ...run, characters: run.characters.slice(from, to) };
      const changedMid = fn(mid);
      if (changedMid !== mid) changed = true;
      out.push(changedMid);
      if (to < len) out.push({ ...run, characters: run.characters.slice(to) });
    }
    pos += len;
  }
  return changed ? { ...field, runs: tidyRuns(out, field.runs[0]!) } : field;
}

/** O trecho [a, b) dos parágrafos que o intervalo toca (cursor sem trecho = o parágrafo dele). */
export function paragraphRange(field: TextField, range: readonly [number, number]): readonly [number, number] {
  const text = textOf(field);
  const [a, b] = range;
  const start = a === 0 ? 0 : text.lastIndexOf('\r', a - 1) + 1;
  const last = a < b ? b - 1 : a;
  const cr = text.indexOf('\r', last);
  return [start, cr < 0 ? text.length : cr + 1];
}

const PARAGRAPH_KINDS = new Set<TextChange['kind']>(['alignment', 'indent', 'leftMargin', 'rightMargin', 'lineSpacing']);
/** A mudança é do trecho (letra) e não do campo nem do parágrafo? */
export const isCharacterChange = (c: TextChange): boolean =>
  ['family', 'fontStyle', 'fontSymbol', 'size', 'letterSpacing', 'letterSpacingStep', 'fillColor', 'autoKern', 'toggleBold', 'toggleItalic', 'toggleCharacterPosition', 'url', 'target'].includes(c.kind);
const isParagraphChange = (c: TextChange): boolean => PARAGRAPH_KINDS.has(c.kind);

/** O trecho que a mudança de família deixa: face e PostScript (o do estilo atual; sem ele a Regular) e o tipo de fonte (dispositivo ou não). */
function withFamily(run: TextRun, face: string, catalog: readonly FontFaceInfo[]): TextRun {
  if (isDeviceName(face)) return { ...run, face, postScript: face, fontKind: DEVICE_FONT_KIND };
  const hit = runFace(face, run.bold, run.italic, catalog);
  const fontKind = run.fontKind === DEVICE_FONT_KIND ? 0x40000000 : run.fontKind;
  return { ...run, face, postScript: hit?.postScript ?? '', fontKind };
}

/** Negrito e itálico de um trecho com o PostScript da face do catálogo (sem a face, o PostScript fica: o desenho sintetiza). */
function withStyleFlags(run: TextRun, bold: boolean, italic: boolean, catalog: readonly FontFaceInfo[]): TextRun {
  if (run.bold === bold && run.italic === italic) return run;
  if (isDeviceName(run.face)) return { ...run, bold, italic };
  const hit = catalog.find((f) => faceInFamily(f, run.face) && f.bold === bold && f.italic === italic);
  return { ...run, bold, italic, postScript: hit ? hit.postScript : run.postScript };
}

/** Um trecho depois de uma mudança de caractere; o mesmo objeto quando nada muda. `value` = o valor decidido de um toggle (vários campos). */
export function applyToRun(run: TextRun, change: TextChange, catalog: readonly FontFaceInfo[], value?: boolean): TextRun {
  switch (change.kind) {
    case 'family':
      return run.face === change.face ? run : withFamily(run, change.face, catalog);
    case 'fontStyle': {
      const base = change.face !== undefined && change.face !== run.face ? withFamily(run, change.face, catalog) : run;
      const info = catalog.find((f) => faceInFamily(f, base.face) && faceStyleName(f).toLowerCase() === change.style.toLowerCase());
      const flags = info ? { bold: info.bold, italic: info.italic } : styleFlagsOf(change.style);
      if (!flags) return base;
      const next = info ? { ...base, bold: info.bold, italic: info.italic, postScript: info.postScript } : withStyleFlags(base, flags.bold, flags.italic, catalog);
      return next.bold === run.bold && next.italic === run.italic && next.postScript === run.postScript && next.face === run.face ? run : next;
    }
    case 'fontSymbol': {
      const fontKind = isDeviceName(change.face) ? DEVICE_FONT_KIND : run.fontKind === DEVICE_FONT_KIND ? 0x40000000 : run.fontKind;
      return run.face === change.face && run.postScript === change.ref && run.bold === change.bold && run.italic === change.italic && run.fontKind === fontKind
        ? run
        : { ...run, face: change.face, postScript: change.ref, bold: change.bold, italic: change.italic, fontKind };
    }
    case 'size': {
      const size = clampFontSize(change.size);
      return size === null || size === run.size ? run : { ...run, size };
    }
    case 'letterSpacing': {
      const v = clampLetterSpacing(change.value);
      return v === null || v === run.letterSpacing ? run : { ...run, letterSpacing: v };
    }
    case 'letterSpacingStep': {
      const v = change.step === 'reset' ? 0 : clampLetterSpacing(run.letterSpacing + (change.step === 'increase' ? LETTER_SPACING_STEP : -LETTER_SPACING_STEP));
      return v === null || v === run.letterSpacing ? run : { ...run, letterSpacing: v };
    }
    case 'fillColor': {
      const color = canonicalColor(change.color);
      return color === undefined || color === run.fillColor ? run : { ...run, fillColor: color };
    }
    case 'autoKern':
      return run.autoKern === change.on ? run : { ...run, autoKern: change.on };
    case 'toggleBold':
      return withStyleFlags(run, value ?? !run.bold, run.italic, catalog);
    case 'toggleItalic':
      return withStyleFlags(run, run.bold, value ?? !run.italic, catalog);
    case 'toggleCharacterPosition': {
      const to: CharacterPosition = (value ?? run.characterPosition !== change.position) ? change.position : 'normal';
      return to === run.characterPosition ? run : { ...run, characterPosition: to };
    }
    case 'url':
      return run.url === change.url ? run : { ...run, url: change.url };
    case 'target':
      return run.target === change.target ? run : { ...run, target: change.target };
    case 'rotation':
      return run.rotation === change.on ? run : { ...run, rotation: change.on };
    case 'alignment':
      return run.alignment === change.alignment ? run : { ...run, alignment: change.alignment };
    case 'indent':
    case 'leftMargin':
    case 'rightMargin':
    case 'lineSpacing': {
      const v = clampParagraph(change.kind, change.value);
      return v === null || v === run[change.kind] ? run : { ...run, [change.kind]: v };
    }
    default:
      return run;
  }
}

/** Bold/Italic/Sub/Super em vários: o valor que todos recebem (nem todos têm → true; todos têm → false). Para Sub/Super, o 1º campo decide. */
export function toggledValue(
  fields: readonly TextField[],
  change: Extract<TextChange, { kind: 'toggleBold' | 'toggleItalic' | 'toggleCharacterPosition' }>,
  range?: readonly [number, number],
): boolean {
  const has = (f: TextField): boolean => {
    const run = firstRunIn(f, range);
    return change.kind === 'toggleBold' ? run.bold : change.kind === 'toggleItalic' ? run.italic : run.characterPosition === change.position;
  };
  if (change.kind === 'toggleCharacterPosition') return fields.length === 0 ? true : !has(fields[0]!);
  return !fields.every(has);
}

/** O 1º trecho do intervalo (ou do campo). */
function firstRunIn(field: TextField, range?: readonly [number, number] | null): TextRun {
  if (!range || range[0] === range[1]) {
    if (!range) return field.runs[0]!;
    // Cursor: o trecho do caractere antes dele (ou o 1º).
    let pos = 0;
    let hit = field.runs[0]!;
    for (const run of field.runs) {
      if (pos < range[0]) hit = run;
      pos += run.characters.length;
    }
    return hit;
  }
  let pos = 0;
  for (const run of field.runs) {
    pos += run.characters.length;
    if (pos > range[0]) return run;
  }
  return field.runs[field.runs.length - 1]!;
}

/**
 * Aplica num campo: `range` null = o campo inteiro; [a, b] com a < b = os trechos de [a, b) (caractere) ou os parágrafos que o tocam (parágrafo);
 * mudanças do campo ignoram o range. Devolve o mesmo objeto quando nada muda (o chamador não grava passo). Valores cortados de novo por segurança.
 * `value` é o valor decidido de Bold/Italic/Sub/Super quando há vários campos (toggledValue).
 */
export function applyTextChange(field: TextField, change: TextChange, wanted: readonly [number, number] | null, catalog: readonly FontFaceInfo[], value?: boolean): TextField {
  if (isCharacterChange(change)) {
    // O Dynamic sem Render as HTML guarda um formato só: com trecho ou com o cursor a mudança de letra vale para o campo inteiro.
    const range = isSingleFormat(field) ? null : wanted;
    const v = change.kind === 'toggleBold' || change.kind === 'toggleItalic' || change.kind === 'toggleCharacterPosition' ? (value ?? toggledValue([field], change, range ?? undefined)) : undefined;
    if (!range || range[0] === range[1]) return mapRuns(field, (r) => applyToRun(r, change, catalog, v));
    return mapRange(field, range[0], range[1], (r) => applyToRun(r, change, catalog, v));
  }
  const range = wanted;
  if (isParagraphChange(change)) {
    if (!range) return mapRuns(field, (r) => applyToRun(r, change, catalog));
    const [a, b] = paragraphRange(field, range);
    if (a === b) {
      // Parágrafo vazio no fim (depois do último '\r'): o último trecho o leva.
      const last = field.runs.length - 1;
      return mapRunsAt(field, last, (r) => applyToRun(r, change, catalog));
    }
    return mapRange(field, a, b, (r) => applyToRun(r, change, catalog));
  }
  switch (change.kind) {
    case 'textType':
      return changeTextType(field, change.textType);
    case 'renderingMode': {
      const thickness = change.thickness === undefined ? field.antiAliasThickness : clampAa(change.thickness, AA_THICKNESS_RANGE);
      const sharpness = change.sharpness === undefined ? field.antiAliasSharpness : clampAa(change.sharpness, AA_SHARPNESS_RANGE);
      if (field.renderingMode === change.mode && field.antiAliasThickness === thickness && field.antiAliasSharpness === sharpness) return field;
      return { ...field, renderingMode: change.mode, antiAliasThickness: thickness, antiAliasSharpness: sharpness };
    }
    case 'selectable':
      return field.textType === 'input' || field.selectable === change.on ? field : { ...field, selectable: change.on };
    case 'renderAsHTML':
      return field.renderAsHTML === change.on ? field : { ...field, renderAsHTML: change.on };
    case 'border':
      return field.border === change.on ? field : { ...field, border: change.on };
    case 'rotation':
      return mapRuns(field, (r) => applyToRun(r, change, catalog));
    case 'lineType': {
      if (field.lineType === change.lineType) return field;
      // O Static aceita só Single line e Multiline; Password é do Input.
      if (field.textType === 'static' && (change.lineType === 'multilineNoWrap' || change.lineType === 'password')) return field;
      if (change.lineType === 'password' && field.textType !== 'input') return field;
      return { ...field, lineType: change.lineType };
    }
    case 'orientation':
      return field.textType !== 'static' || field.orientation === change.orientation ? field : { ...field, orientation: change.orientation };
    case 'variableName':
      return field.textType === 'static' || field.variableName === change.name ? field : { ...field, variableName: change.name };
    case 'instanceName':
      return field.textType === 'static' || field.name === change.name ? field : { ...field, name: change.name };
    case 'maxCharacters': {
      const v = Math.max(0, Math.trunc(Number.isFinite(change.value) ? change.value : 0));
      return field.textType !== 'input' || field.maxCharacters === v ? field : { ...field, maxCharacters: v };
    }
    case 'scrollable':
      return field.textType === 'static' || field.scrollable === change.on ? field : { ...field, scrollable: change.on };
    case 'embedding': {
      if (field.textType === 'static') return field;
      const ranges = [...new Set(change.ranges)].sort((x, y) => x - y);
      const same = ranges.length === field.embedRanges.length && ranges.every((r, i) => r === field.embedRanges[i]);
      return same && change.characters === field.embeddedCharacters ? field : { ...field, embedRanges: ranges, embeddedCharacters: change.characters };
    }
    default:
      return field;
  }
}

function mapRunsAt(field: TextField, index: number, fn: (r: TextRun) => TextRun): TextField {
  const run = field.runs[index];
  if (!run) return field;
  const next = fn(run);
  return next === run ? field : { ...field, runs: field.runs.map((r, i) => (i === index ? next : r)) };
}

// ---- A ferramenta (o próximo campo) ----

/** A ferramenta Text: os atributos novos (ou os mesmos). O que a Text não guarda (nome, Var, Link, Scrollable, Character Embedding) devolve os mesmos. */
export function applyToToolAttributes(attrs: TextToolAttributes, change: TextChange, catalog: readonly FontFaceInfo[]): TextToolAttributes {
  const asRun: TextRun = {
    characters: '', face: attrs.face, postScript: attrs.postScript, fontKind: isDeviceName(attrs.face) ? DEVICE_FONT_KIND : 0x40000000, pitchFamily: 0, size: attrs.size, bold: attrs.bold,
    italic: attrs.italic, fillColor: '#000000', letterSpacing: attrs.letterSpacing, lineSpacing: attrs.lineSpacing, alignment: attrs.alignment, indent: attrs.indent,
    leftMargin: attrs.leftMargin, rightMargin: attrs.rightMargin, autoKern: attrs.autoKern, characterPosition: attrs.characterPosition, rotation: attrs.rotation, url: '', target: '',
  };
  if (isCharacterChange(change) || isParagraphChange(change) || change.kind === 'rotation') {
    if (change.kind === 'fillColor' || change.kind === 'url' || change.kind === 'target' || change.kind === 'letterSpacingStep') return attrs;
    const r = applyToRun(asRun, change, catalog);
    if (r === asRun) return attrs;
    // O PostScript vazio faz o campo novo escolher a face pela família e pelo estilo (runFace); o de dispositivo é o próprio nome.
    const postScript = isFontSymbolRef(r.postScript) ? r.postScript : isDeviceName(r.face) ? r.face : r.face === attrs.face && r.bold === attrs.bold && r.italic === attrs.italic ? attrs.postScript : r.postScript;
    return {
      ...attrs, face: r.face, postScript, size: r.size, bold: r.bold, italic: r.italic, letterSpacing: r.letterSpacing, lineSpacing: r.lineSpacing, alignment: r.alignment, indent: r.indent,
      leftMargin: r.leftMargin, rightMargin: r.rightMargin, autoKern: r.autoKern, characterPosition: r.characterPosition, rotation: r.rotation,
    };
  }
  switch (change.kind) {
    case 'textType': {
      if (attrs.textType === change.textType) return attrs;
      const probe: TextField = {
        textType: attrs.textType, area: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, autoExpand: true, orientation: attrs.orientation, lineType: attrs.lineType, renderingMode: attrs.renderingMode,
        antiAliasThickness: attrs.antiAliasThickness, antiAliasSharpness: attrs.antiAliasSharpness, selectable: attrs.selectable, renderAsHTML: attrs.renderAsHTML, border: attrs.border,
        scrollable: false, name: '', variableName: '', maxCharacters: 0, embedRanges: [], embeddedCharacters: '', runs: [asRun],
      };
      const n = changeTextType(probe, change.textType);
      return { ...attrs, textType: n.textType, selectable: n.selectable, orientation: n.orientation, lineType: n.lineType, renderAsHTML: n.renderAsHTML, characterPosition: n.runs[0]!.characterPosition };
    }
    case 'renderingMode': {
      const thickness = change.thickness === undefined ? attrs.antiAliasThickness : clampAa(change.thickness, AA_THICKNESS_RANGE);
      const sharpness = change.sharpness === undefined ? attrs.antiAliasSharpness : clampAa(change.sharpness, AA_SHARPNESS_RANGE);
      return attrs.renderingMode === change.mode && attrs.antiAliasThickness === thickness && attrs.antiAliasSharpness === sharpness
        ? attrs
        : { ...attrs, renderingMode: change.mode, antiAliasThickness: thickness, antiAliasSharpness: sharpness };
    }
    case 'selectable':
      return attrs.textType === 'input' || attrs.selectable === change.on ? attrs : { ...attrs, selectable: change.on };
    case 'renderAsHTML':
      return attrs.renderAsHTML === change.on ? attrs : { ...attrs, renderAsHTML: change.on };
    case 'border':
      return attrs.border === change.on ? attrs : { ...attrs, border: change.on };
    case 'lineType': {
      if (attrs.lineType === change.lineType) return attrs;
      if (attrs.textType === 'static' && (change.lineType === 'multilineNoWrap' || change.lineType === 'password')) return attrs;
      if (change.lineType === 'password' && attrs.textType !== 'input') return attrs;
      return { ...attrs, lineType: change.lineType };
    }
    case 'orientation':
      return attrs.textType !== 'static' || attrs.orientation === change.orientation ? attrs : { ...attrs, orientation: change.orientation };
    default:
      return attrs;
  }
}

// ---- Cursor sem trecho ----

const PENDING_KEYS = ['face', 'postScript', 'fontKind', 'size', 'bold', 'italic', 'fillColor', 'letterSpacing', 'autoKern', 'characterPosition', 'url', 'target'] as const;

/**
 * Cursor sem trecho (a, não como o original): a mudança de caractere vira estilo pendente da sessão, que o próximo texto digitado leva.
 * As de parágrafo e de campo devolvem null (vão ao documento). Sem efeito = a mesma sessão.
 */
export function pendingAfter(session: TextEditSession, field: TextField, change: TextChange, catalog: readonly FontFaceInfo[] = []): TextEditSession | null {
  // No Dynamic sem Render as HTML não há estilo pendente: a mudança vale para o campo inteiro e vai ao documento.
  if (!isCharacterChange(change) || session.anchor !== session.caret || isSingleFormat(field)) return null;
  const inherited = firstRunIn(field, [session.caret, session.caret]);
  const base: TextRun = { ...inherited, ...(session.pending ?? {}) };
  const next = applyToRun(base, change, catalog);
  if (next === base) return session;
  const pending: Record<string, unknown> = { ...(session.pending ?? {}) };
  for (const k of PENDING_KEYS) if (next[k] !== base[k]) pending[k] = next[k];
  // O que volta ao valor do trecho de origem sai do pendente.
  for (const k of PENDING_KEYS) if (pending[k] === inherited[k]) delete pending[k];
  return { ...session, pending: pending as PendingAttrs };
}

// ---- O passo de Desfazer ----

/** O passo de Desfazer de cada mudança (a tabela do resumo). */
export function textChangeStep(change: TextChange): StepAction {
  switch (change.kind) {
    case 'size':
      return 'text.fontSize';
    case 'family':
    case 'fontStyle':
    case 'fontSymbol':
      return change.via === 'menu' ? 'text.removeItalic' : 'text.applyFont';
    case 'toggleBold':
    case 'toggleItalic':
      return 'text.applyFont';
    case 'fillColor':
      return 'text.fillColor';
    case 'autoKern':
      return 'text.autoKern';
    case 'renderingMode':
      return 'text.renderingMode';
    case 'instanceName':
      return 'text.instanceName';
    default:
      return 'text.property';
  }
}

/** A linha que o original repete logo depois da mudança na edição, sem mudar nada: a Family digitada + Enter grava Apply Font duas vezes. null = nenhuma. */
export function textChangeEcho(change: TextChange): StepAction | null {
  return change.kind === 'family' && change.via === 'typed' ? textChangeStep(change) : null;
}

// ---- Habilitação ----

const fieldsOf = (target: TextTarget): readonly TextField[] => (target.kind === 'fields' ? target.fields : target.kind === 'edit' ? [target.field] : []);
const typesOf = (target: TextTarget): readonly TextType[] => (target.kind === 'tool' ? [target.attrs.textType] : fieldsOf(target).map((f) => f.textType));

/** A mudança é possível para o alvo (Letter Spacing com 2+ campos, Scrollable sem Dynamic/Input, Sub/Super com Dynamic/Input...)? `null` = a Text (a ferramenta). */
export function textChangeEnabled(target: TextTarget | null, change: TextChange): boolean {
  if (!target) return !['letterSpacingStep', 'scrollable', 'url', 'target', 'variableName', 'instanceName', 'maxCharacters', 'embedding', 'fillColor'].includes(change.kind);
  const types = typesOf(target);
  switch (change.kind) {
    case 'letterSpacingStep':
      return target.kind !== 'tool' && fieldsOf(target).length === 1;
    case 'scrollable':
      return target.kind !== 'tool' && types.some((t) => t !== 'static');
    case 'toggleCharacterPosition':
      return types.every((t) => t === 'static');
    case 'url':
    case 'target':
    case 'variableName':
    case 'instanceName':
    case 'maxCharacters':
    case 'embedding':
    case 'fillColor':
      return target.kind !== 'tool';
    default:
      return true;
  }
}

/**
 * A área depois da mudança: o campo que cresce guarda a borda conforme o alinhamento do 1º parágrafo (direita fica, centro fica) — a regra vive em
 * `layoutText` (a área nova prende a borda da guardada) — e o campo rolável guarda a altura. Devolve o elemento com a área refeita.
 */
export function relayoutAfterChange(_before: GroupElement, after: GroupElement, env: FontEnvironment, editing: boolean): GroupElement {
  return refreshTextArea(after, env, editing);
}
