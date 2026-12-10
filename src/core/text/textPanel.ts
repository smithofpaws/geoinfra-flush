// O que o Properties do texto mostra (puro): cabeçalho, habilitação por tipo, valores misturados ("-" ou vazio), as listas Family e Style,
// o Variable pela versão de ActionScript e o Target cinza sem Link. O componente só mostra o `TextPanelView` e devolve `TextChange`.
//; as capturas
import type { ScriptVersion } from '../publish';
import { selectionRange } from './edit';
import { autoFillCharacters } from './embedding';
import { DEVICE_FONT_KIND, type TextAlignment, type TextField, type TextLineType, type TextOrientation, type TextRenderingMode, type TextRun, type TextType } from './field';
import { entryByKey, entryStyles, fontFamilyEntries, type FontListOptions } from './fontMenus';
import { fontFamilyLabel, isDeviceName, isFontSymbolRef, substituteFonts, type FontEnvironment } from './fonts';
import type { FontFaceInfo } from './sfnt';
import type { TextTarget } from './textProps';
import { type TextToolAttributes } from './textTool';

/** Um valor mostrado: `null` = misturado (o campo fica vazio, ou "-" nos números); `enabled` = a caixa responde. */
export type Shown<T> = { readonly value: T | null; readonly enabled: boolean };

export interface TextPanelView {
  readonly header: 'tool' | 'field';
  readonly textType: TextType | null; // null = tipos misturados (lista vazia)
  readonly instanceName: Shown<string> | null; // só Dynamic/Input sozinho
  readonly position: boolean; // POSITION AND SIZE (não na Text Tool)
  readonly character: {
    readonly family: Shown<string>;
    readonly familyLabel: string; // fontFamilyLabel (fonte que falta: "(PS) System Default Font")
    readonly style: Shown<string>;
    readonly styles: readonly string[];
    readonly size: Shown<number>;
    readonly sizeText: string;
    readonly letterSpacing: Shown<number>;
    readonly letterSpacingText: string;
    readonly color: Shown<string>;
    readonly autoKern: Shown<boolean>;
    readonly renderingMode: Shown<TextRenderingMode>;
    readonly selectable: Shown<boolean>;
    readonly renderAsHTML: Shown<boolean>;
    readonly border: Shown<boolean>;
    readonly superscript: Shown<boolean>;
    readonly subscript: Shown<boolean>;
    readonly embeddingButton: boolean; // Dynamic e Input
  };
  readonly paragraph: {
    readonly alignment: Shown<TextAlignment>;
    readonly vertical: boolean; // os ícones do Format viram os do vertical
    readonly indent: Shown<number>;
    readonly lineSpacing: Shown<number>;
    readonly leftMargin: Shown<number>;
    readonly rightMargin: Shown<number>;
    readonly lineType: Shown<TextLineType>;
    readonly lineTypes: readonly TextLineType[]; // Dynamic: 3; Input: 4; Static: o guardado, cinza
    readonly orientation: Shown<TextOrientation>;
    readonly rotate: Shown<boolean> | null; // null = sem o botão (horizontal)
  };
  readonly options: {
    readonly link: Shown<string> | null;
    readonly target: Shown<string> | null;
    readonly variable: Shown<string> | null; // AS3: { value: '', enabled: false } (o valor fica no campo)
    readonly maxChars: Shown<number> | null; // Input
  } | null; // null na Text Tool
  readonly filters: boolean; // a seção FILTERS de todo campo escolhido (Static, Dynamic e Input); a Text sem nada escolhido não tem
  /** O que as janelas Custom Anti-Aliasing e Character Embedding mostram ao abrir (o 1º campo); a Text não tem Character Embedding. */
  readonly dialogs: { readonly thickness: number; readonly sharpness: number; readonly embedRanges: readonly number[]; readonly embeddedCharacters: string; readonly autoFill: string };
}

/** O valor comum de todos (ou null se diferem). */
function common<T>(values: readonly T[]): T | null {
  if (values.length === 0) return null;
  return values.every((v) => v === values[0]) ? values[0]! : null;
}

/** "20.0" (uma casa, ponto, meio sobe: 12,35 → 12.4); "-" para null. Serve para Size e Letter spacing. */
export function formatTextNumber(v: number | null): string {
  if (v === null) return '-';
  const tenths = Math.round(Math.round(v * 20) / 2);
  return (tenths / 10).toFixed(1);
}

/** O 1º trecho do intervalo [a, b) (o do caractere antes do cursor quando não há trecho); o campo vazio tem o único. */
function runsIn(field: TextField, range: readonly [number, number] | null): readonly TextRun[] {
  if (!range) return field.runs;
  const [a, b] = range;
  const out: TextRun[] = [];
  let pos = 0;
  let before: TextRun = field.runs[0]!;
  for (const run of field.runs) {
    const len = run.characters.length;
    if (a === b) {
      if (pos < a) before = run;
    } else if (pos < b && pos + len > a) out.push(run);
    pos += len;
  }
  return a === b ? [before] : out.length ? out : [field.runs[0]!];
}

/** O nome do Style de um trecho: o `style` da face do postScript; senão o dos flags (Regular, Italic, Bold, Bold Italic). */
export function runStyleName(run: TextRun, catalog: readonly FontFaceInfo[]): string {
  // O campo com o símbolo de fonte mostra o Style vazio.
  if (isFontSymbolRef(run.postScript)) return '';
  const info = run.postScript === '' ? undefined : catalog.find((f) => f.postScript === run.postScript);
  if (info && !isDeviceName(run.postScript)) return info.typographicStyle ?? info.style;
  return run.bold ? (run.italic ? 'Bold Italic' : 'Bold') : run.italic ? 'Italic' : 'Regular';
}

const STANDARD_STYLES = ['Regular', 'Italic', 'Bold', 'Bold Italic'] as const;

/** Os estilos da família: Regular, Italic, Bold, Bold Italic que ela tem e depois os outros (name ID 2) em ordem alfabética; dispositivo: os quatro. */
export function familyStyles(family: string, catalog: readonly FontFaceInfo[], opts: FontListOptions = { english: false }): readonly string[] {
  if (isDeviceName(family)) return STANDARD_STYLES;
  if (isFontSymbolRef(family)) return [];
  const entry = entryByKey(fontFamilyEntries(catalog, opts), family);
  return entry ? entryStyles(entry) : [];
}

/** A lista Family: as fontes (de dispositivo no topo, depois as instaladas) com o tipo de cada uma. */
export const familyList = (catalog: readonly FontFaceInfo[], opts: FontListOptions = { english: false }) => substituteFonts(catalog, opts);

/** Digitar completa pelo começo do nome (da lista mostrada), sem diferenciar maiúsculas; null = nenhuma família começa assim. Devolve a chave que vai no trecho. */
export function completeFamily(typed: string, catalog: readonly FontFaceInfo[], opts: FontListOptions = { english: false }): string | null {
  if (typed === '') return null;
  const t = typed.toLowerCase();
  return fontFamilyEntries(catalog, opts).find((f) => f.label.toLowerCase().startsWith(t))?.key ?? null;
}

const probeRun = (a: TextToolAttributes): TextRun => ({
  characters: '', face: a.face, postScript: a.postScript, fontKind: isDeviceName(a.face) ? DEVICE_FONT_KIND : 0x40000000, pitchFamily: 0, size: a.size, bold: a.bold, italic: a.italic,
  fillColor: '', letterSpacing: a.letterSpacing, lineSpacing: a.lineSpacing, alignment: a.alignment, indent: a.indent, leftMargin: a.leftMargin, rightMargin: a.rightMargin,
  autoKern: a.autoKern, characterPosition: a.characterPosition, rotation: a.rotation, url: '', target: '',
});

/** Os campos da Text vistos como um campo (para os valores comuns). */
const toolField = (a: TextToolAttributes): TextField => ({
  textType: a.textType, area: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, autoExpand: true, orientation: a.orientation, lineType: a.lineType, renderingMode: a.renderingMode,
  antiAliasThickness: a.antiAliasThickness, antiAliasSharpness: a.antiAliasSharpness, selectable: a.selectable, renderAsHTML: a.renderAsHTML, border: a.border, scrollable: false, name: '',
  variableName: '', maxCharacters: 0, embedRanges: [], embeddedCharacters: '', runs: [probeRun(a)],
});

const LINE_TYPES: Readonly<Record<TextType, readonly TextLineType[]>> = {
  static: [],
  dynamic: ['singleLine', 'multiline', 'multilineNoWrap'],
  input: ['singleLine', 'multiline', 'multilineNoWrap', 'password'],
};

/** Os campos do alvo (a Text vira um campo de mentira com os atributos dela). */
export const targetFields = (target: TextTarget): readonly TextField[] => (target.kind === 'tool' ? [toolField(target.attrs)] : target.kind === 'fields' ? target.fields : [target.field]);

/**
 * Os trechos que o Properties e o menu leem: os do campo inteiro, os do trecho escolhido na edição, o do caractere antes do cursor (com o estilo
 * pendente por cima) ou o único trecho da Text.
 */
export function targetRuns(target: TextTarget): readonly TextRun[] {
  const range = target.kind === 'edit' ? selectionRange(target.session) : null;
  const runs = targetFields(target).flatMap((f) => runsIn(f, range));
  return target.kind === 'edit' && target.session.pending ? runs.map((r) => ({ ...r, ...target.session.pending })) : runs;
}

/** O que o Properties mostra para o alvo. `script` = a versão de ActionScript do documento (Variable). */
export function textPanelView(target: TextTarget, catalog: readonly FontFaceInfo[], env: FontEnvironment, script: ScriptVersion): TextPanelView {
  const fields = targetFields(target);
  const shownRuns = targetRuns(target);
  const types = fields.map((f) => f.textType);
  const textType = common(types);
  const allIn = (...ok: TextType[]): boolean => types.every((t) => ok.includes(t));
  const shown = <T,>(values: readonly T[], enabled = true): Shown<T> => ({ value: common(values), enabled });
  const first = shownRuns[0]!;
  const single = fields.length === 1 && target.kind !== 'tool' ? fields[0]! : null;
  const device = fields.some((f) => f.renderingMode === 'device');
  const vertical = fields.some((f) => f.orientation !== 'horizontal');
  // O campo com o símbolo de fonte mostra "Nome*" na Family (a face do trecho é a da fonte real).
  const family = common(shownRuns.map((r) => (isFontSymbolRef(r.postScript) ? r.postScript : r.face)));
  const familyLabelOf = (r: TextRun) => fontFamilyLabel(r, env);
  const sizeValue = common(shownRuns.map((r) => r.size));
  const lsValue = common(shownRuns.map((r) => r.letterSpacing));
  const linkValue = common(shownRuns.map((r) => r.url));
  const optionsType = textType;

  const options: TextPanelView['options'] =
    target.kind === 'tool' || optionsType === null
      ? null
      : {
          link: optionsType === 'input' ? null : { value: linkValue, enabled: true },
          target: optionsType === 'input' ? null : { value: common(shownRuns.map((r) => r.target)), enabled: linkValue !== null && linkValue !== '' },
          // O valor fica no campo nos três casos; num documento ActionScript 3.0 a caixa fica cinza e vazia.
          variable: optionsType === 'static' ? null : { value: script === 3 ? '' : common(fields.map((f) => f.variableName)), enabled: script !== 3 },
          maxChars: optionsType === 'input' ? { value: common(fields.map((f) => f.maxCharacters)), enabled: true } : null,
        };

  return {
    header: target.kind === 'tool' ? 'tool' : 'field',
    textType,
    instanceName: single && single.textType !== 'static' ? { value: single.name, enabled: true } : null,
    position: target.kind !== 'tool',
    character: {
      family: { value: family, enabled: true },
      familyLabel: family === null ? '' : familyLabelOf(first),
      style: shown(shownRuns.map((r) => runStyleName(r, catalog))),
      styles: family === null ? [] : familyStyles(family, catalog),
      size: { value: sizeValue, enabled: true },
      sizeText: formatTextNumber(sizeValue),
      letterSpacing: { value: lsValue, enabled: true },
      letterSpacingText: formatTextNumber(lsValue),
      color: target.kind === 'tool' ? { value: null, enabled: true } : shown(shownRuns.map((r) => r.fillColor)),
      autoKern: shown(shownRuns.map((r) => r.autoKern), !device),
      renderingMode: shown(fields.map((f) => f.renderingMode)),
      selectable: shown(fields.map((f) => f.selectable), allIn('static', 'dynamic')),
      renderAsHTML: shown(fields.map((f) => f.renderAsHTML), allIn('dynamic', 'input')),
      border: shown(fields.map((f) => f.border), allIn('dynamic', 'input')),
      superscript: shown(shownRuns.map((r) => r.characterPosition === 'superscript'), allIn('static')),
      subscript: shown(shownRuns.map((r) => r.characterPosition === 'subscript'), allIn('static')),
      embeddingButton: target.kind !== 'tool' && fields.length === 1 && allIn('dynamic', 'input'),
    },
    paragraph: {
      alignment: shown(shownRuns.map((r) => r.alignment)),
      vertical,
      indent: shown(shownRuns.map((r) => r.indent)),
      lineSpacing: shown(shownRuns.map((r) => r.lineSpacing)),
      leftMargin: shown(shownRuns.map((r) => r.leftMargin)),
      rightMargin: shown(shownRuns.map((r) => r.rightMargin)),
      lineType: shown(fields.map((f) => f.lineType), allIn('dynamic', 'input')),
      lineTypes: textType === null ? [] : textType === 'static' ? [fields[0]!.lineType] : LINE_TYPES[textType],
      orientation: shown(fields.map((f) => f.orientation), allIn('static')),
      rotate: vertical ? shown(shownRuns.map((r) => r.rotation)) : null,
    },
    options,
    filters: target.kind !== 'tool',
    dialogs: {
      thickness: fields[0]!.antiAliasThickness,
      sharpness: fields[0]!.antiAliasSharpness,
      embedRanges: fields[0]!.embedRanges,
      embeddedCharacters: fields[0]!.embeddedCharacters,
      autoFill: autoFillCharacters(fields[0]!),
    },
  };
}
