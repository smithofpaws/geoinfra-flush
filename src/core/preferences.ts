// Edit > Preferences: o tipo das preferências do programa, a fábrica, a faixa do Undo levels, a leitura e a gravação do arquivo, a tabela
// das páginas da janela e o estado dela (abrir, trocar de página, mudar um controle, OK). Do programa, como no original: fora do documento, do Desfazer e
// do.nfl; o main só lê e grava o texto em userData/preferences.json. Puro e imutável.

import { FACTORY_HIGHLIGHT_COLORS, type HighlightColors } from './drawingObject';
import { DEFAULT_UNDO_LEVELS } from './history';
import type { TextOrientation } from './text/field';
import { entryByKey, entryStyles, fontFamilyEntries, type FontPreviewSize } from './text/fontMenus';
import type { FontStyleName } from './text/fonts';
import type { FontFaceInfo } from './text/sfnt';
import { checkMcpPort } from './mcp/settings';
import { checkRecoveryMinutes } from './autoRecovery';
import { FACTORY_EXTRA_PREFS, parseExtraPrefs, type FolderMode, type ExtraPrefs } from './extraOptions';
import type { InterfaceScale } from './interfaceScale';
import type { ThemePref, UiTheme } from './uiTheme';
import { FACTORY_ON_LAUNCH, ON_LAUNCH_VALUES, type OnLaunch } from './welcome';
import { APP_NAME } from './packaging';
import { UNAVAILABLE } from './unavailable';
import { INTEGER_ALERT, integerRangeAlert } from './fieldAlerts';

/** As nove categorias do original. */
export type BasePrefCategory = 'general' | 'actionscript' | 'autoFormat' | 'clipboard' | 'drawing' | 'text' | 'warnings' | 'psd' | 'ai';
/** Mais a categoria Flush, que só aparece com a caixa "Enable Flush specific options" marcada. */
export type PrefCategory = BasePrefCategory | 'extras';

export interface PrefCategoryInfo<Id extends PrefCategory = PrefCategory> {
  readonly id: Id;
  /** O texto da lista Category. */
  readonly label: string;
  /** false = a página das fora do escopo: abre, com todos os controles no valor de fábrica e desabilitados. */
  readonly inScope: boolean;
  /** O Reset to Defaults (embaixo à esquerda) só aparece em ActionScript e Auto Format; aqui desabilitado (fora do escopo). */
  readonly resetToDefaults: boolean;
}

/** As nove categorias na ordem da janela (a lista `categories`). */
export const PREF_CATEGORIES: readonly PrefCategoryInfo<BasePrefCategory>[] = [
  { id: 'general', label: 'General', inScope: true, resetToDefaults: false },
  { id: 'actionscript', label: 'ActionScript', inScope: false, resetToDefaults: true },
  { id: 'autoFormat', label: 'Auto Format', inScope: false, resetToDefaults: true },
  { id: 'clipboard', label: 'Clipboard', inScope: true, resetToDefaults: false },
  { id: 'drawing', label: 'Drawing', inScope: true, resetToDefaults: false },
  { id: 'text', label: 'Text', inScope: true, resetToDefaults: false },
  { id: 'warnings', label: 'Warnings', inScope: true, resetToDefaults: false },
  { id: 'psd', label: 'PSD File Importer', inScope: false, resetToDefaults: false },
  { id: 'ai', label: 'AI File Importer', inScope: false, resetToDefaults: false },
];

/** A categoria das funções que o original não tem; fora de PREF_CATEGORIES (que continua com as nove do original). */
export const EXTRA_CATEGORY: PrefCategoryInfo = { id: 'extras', label: APP_NAME, inScope: true, resetToDefaults: false };

/** A lista Category que a janela mostra: as nove do original e, com a caixa do rascunho marcada, Flush no fim. */
/** Com a caixa "Hide features unavailable" valendo no rascunho, sem as páginas de UNAVAILABLE.prefCategories (a lista muda na hora). */
export function prefCategoriesFor(draft: Preferences): readonly PrefCategoryInfo[] {
  const base = hideUnavailableOf(draft) ? PREF_CATEGORIES.filter((c) => !UNAVAILABLE.prefCategories.has(c.id)) : PREF_CATEGORIES;
  return draft.extras.enabled ? [...base, EXTRA_CATEGORY] : base;
}

export type ConnectLines = 'mustBeClose' | 'normal' | 'canBeDistant';
export type SmoothCurves = 'off' | 'rough' | 'normal' | 'smooth';
export type Recognize = 'off' | 'strict' | 'normal' | 'tolerant';
export type ClickAccuracy = 'strict' | 'normal' | 'tolerant';

/** As três caixas da Pen da página Drawing. */
export interface PenPrefs {
  readonly showPenPreview: boolean;
  readonly showSolidPoints: boolean;
  readonly showPreciseCursors: boolean;
}

/**
 * As cinco listas da página Drawing: Connect lines → `snapDistancesFor` (raio do Snap to Objects e das pontas do Pencil);
 * Click accuracy → `clickTolerancePx` (clique, Subselection, Snap Align); Smooth curves, Recognize lines e Recognize shapes →
 * `pencilShape(..., prefs)` (só o Straighten).
 */
export interface DrawingLists {
  readonly connectLines: ConnectLines;
  readonly smoothCurves: SmoothCurves;
  readonly recognizeLines: Recognize;
  readonly recognizeShapes: Recognize;
  readonly clickAccuracy: ClickAccuracy;
}

/**
 * O estado do original (registro Connect 1, Curve 0, Line 0, Shape 0, Tap 1): on foram gravados.
 * Só documentação e testes; a fábrica continua Normal (FACTORY_PREFERENCES.drawing).
 */
export const SESSION_DRAWING_LISTS: DrawingLists = {
  connectLines: 'mustBeClose',
  smoothCurves: 'off',
  recognizeLines: 'off',
  recognizeShapes: 'off',
  clickAccuracy: 'strict',
};

/** A página Text. */
export interface TextPrefs {
  /** Font mapping default: key de FontFamilyEntry; fábrica '_sans'. */
  readonly fontMappingDefault: string;
  /** O Style dela; '' com a de dispositivo. */
  readonly fontMappingDefaultStyle: FontStyleName | '';
  readonly showForMissingFonts: boolean;
  readonly defaultTextOrientation: boolean;
  readonly rightToLeftTextFlow: boolean;
  /** Guardado, sem efeito (nada como o original). */
  readonly noKerning: boolean;
  /** Input method: guardados, sem efeito (sem IME). */
  readonly inputJapaneseChinese: boolean;
  readonly inputKorean: boolean;
  readonly showFontNamesInEnglish: boolean;
  readonly showFontPreview: boolean;
  readonly fontPreviewSize: FontPreviewSize;
}

export const FACTORY_TEXT_PREFS: TextPrefs = {
  fontMappingDefault: '_sans',
  fontMappingDefaultStyle: '',
  showForMissingFonts: true,
  defaultTextOrientation: false,
  rightToLeftTextFlow: false,
  noKerning: false,
  inputJapaneseChinese: true,
  inputKorean: false,
  showFontNamesInEnglish: false,
  showFontPreview: true,
  fontPreviewSize: 'small',
};

export interface Preferences {
  /** O que o programa faz ao abrir (a lista On launch da General; fábrica Welcome Screen). */
  readonly onLaunch: OnLaunch;
  /** 2 a 300 (UNDO_LEVELS_RANGE). */
  readonly undoLevels: number;
  readonly openTestMovieInTabs: boolean;
  readonly autoCollapseIconPanels: boolean;
  readonly shiftSelect: boolean;
  readonly showTooltips: boolean;
  readonly contactSensitive: boolean;
  readonly spanBasedSelection: boolean;
  readonly useLayerColor: boolean;
  /** As cinco amostras; drawingPrimitives é guardada e inerte (primitivos fora do escopo). */
  readonly highlight: HighlightColors;
  readonly pen: PenPrefs;
  readonly drawing: DrawingLists;
  /** Preferences > Text. */
  readonly text: TextPrefs;
  /** A orientação com que a ferramenta Text começa ao abrir o programa (gravada pelo OK das Preferences e pela troca no Properties). */
  readonly textToolOrientation: TextOrientation;
  /** A caixa "Enable Flush specific options" e as funções do Flush. */
  readonly extras: ExtraPrefs;
}

/**
 * A fábrica salvo pen.showPenPreview = true: no Flush a Show pen preview vem marcada (no
 * O original vem desmarcada). Todo o resto é o de fábrica do original.
 */
export const FACTORY_PREFERENCES: Preferences = {
  onLaunch: FACTORY_ON_LAUNCH,
  undoLevels: DEFAULT_UNDO_LEVELS,
  openTestMovieInTabs: false,
  autoCollapseIconPanels: true,
  shiftSelect: true,
  showTooltips: true,
  contactSensitive: true,
  spanBasedSelection: false,
  useLayerColor: false,
  highlight: FACTORY_HIGHLIGHT_COLORS,
  pen: { showPenPreview: true, showSolidPoints: false, showPreciseCursors: false },
  drawing: { connectLines: 'normal', smoothCurves: 'normal', recognizeLines: 'normal', recognizeShapes: 'normal', clickAccuracy: 'normal' },
  text: FACTORY_TEXT_PREFS,
  textToolOrientation: 'horizontal',
  extras: FACTORY_EXTRA_PREFS,
};

// ---- Undo levels ----

export const UNDO_LEVELS_RANGE = { min: 2, max: 300 } as const;

export const PREFS_ALERTS = {
  undoRange: integerRangeAlert('2', '300'),
  undoInteger: INTEGER_ALERT,
} as const;

/**
 * O texto do campo Undo levels: inteiro na faixa → ok; inteiro fora (0, 1, 301, 999, -3) → o aviso da faixa; vazio, texto ou decimal
 * (abc, 1,5, 2.5) → "Type a whole number.". Espaços nas pontas são ignorados.
 */
export function checkUndoLevels(text: string): { ok: true; levels: number } | { ok: false; alert: string } {
  const t = text.trim();
  if (!/^[+-]?\d+$/.test(t)) return { ok: false, alert: PREFS_ALERTS.undoInteger };
  const n = Number(t);
  return n >= UNDO_LEVELS_RANGE.min && n <= UNDO_LEVELS_RANGE.max ? { ok: true, levels: n } : { ok: false, alert: PREFS_ALERTS.undoRange };
}

// ---- O arquivo ----

const PREFS_VERSION = 1;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const bool = (v: unknown, factory: boolean): boolean => (typeof v === 'boolean' ? v : factory);
const color = (v: unknown, factory: string): string => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : factory);
const pick = <T extends string>(v: unknown, allowed: readonly T[], factory: T): T => (allowed.includes(v as T) ? (v as T) : factory);

const TEXT_STYLES: readonly (FontStyleName | '')[] = ['', 'Regular', 'Italic', 'Bold', 'Bold Italic'];
const PREVIEW_SIZES: readonly FontPreviewSize[] = ['small', 'medium', 'large', 'extraLarge', 'huge'];
const ORIENTATIONS: readonly TextOrientation[] = ['horizontal', 'verticalRightToLeft', 'verticalLeftToRight'];

const CONNECT_LINES: readonly ConnectLines[] = ['mustBeClose', 'normal', 'canBeDistant'];
const SMOOTH_CURVES: readonly SmoothCurves[] = ['off', 'rough', 'normal', 'smooth'];
const RECOGNIZE: readonly Recognize[] = ['off', 'strict', 'normal', 'tolerant'];
const CLICK_ACCURACY: readonly ClickAccuracy[] = ['strict', 'normal', 'tolerant'];

/** null, JSON inválido ou version diferente de 1 (antiga ou mais nova) → fábrica; um campo inválido volta sozinho ao de fábrica. */
export function parsePreferences(text: string | null): Preferences {
  if (text === null) return FACTORY_PREFERENCES;
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return FACTORY_PREFERENCES;
  }
  if (!isObject(root) || root.version !== PREFS_VERSION) return FACTORY_PREFERENCES;
  const f = FACTORY_PREFERENCES;
  const h = isObject(root.highlight) ? root.highlight : {};
  const p = isObject(root.pen) ? root.pen : {};
  const d = isObject(root.drawing) ? root.drawing : {};
  const t = isObject(root.text) ? root.text : {};
  const undo = root.undoLevels;
  return {
    onLaunch: pick(root.onLaunch, ON_LAUNCH_VALUES, f.onLaunch),
    undoLevels: typeof undo === 'number' && Number.isInteger(undo) && undo >= UNDO_LEVELS_RANGE.min && undo <= UNDO_LEVELS_RANGE.max ? undo : f.undoLevels,
    openTestMovieInTabs: bool(root.openTestMovieInTabs, f.openTestMovieInTabs),
    autoCollapseIconPanels: bool(root.autoCollapseIconPanels, f.autoCollapseIconPanels),
    shiftSelect: bool(root.shiftSelect, f.shiftSelect),
    showTooltips: bool(root.showTooltips, f.showTooltips),
    contactSensitive: bool(root.contactSensitive, f.contactSensitive),
    spanBasedSelection: bool(root.spanBasedSelection, f.spanBasedSelection),
    useLayerColor: bool(root.useLayerColor, f.useLayerColor),
    highlight: {
      drawingObjects: color(h.drawingObjects, f.highlight.drawingObjects),
      drawingPrimitives: color(h.drawingPrimitives, f.highlight.drawingPrimitives),
      groups: color(h.groups, f.highlight.groups),
      symbols: color(h.symbols, f.highlight.symbols),
      otherElements: color(h.otherElements, f.highlight.otherElements),
    },
    pen: {
      showPenPreview: bool(p.showPenPreview, f.pen.showPenPreview),
      showSolidPoints: bool(p.showSolidPoints, f.pen.showSolidPoints),
      showPreciseCursors: bool(p.showPreciseCursors, f.pen.showPreciseCursors),
    },
    drawing: {
      connectLines: pick(d.connectLines, CONNECT_LINES, f.drawing.connectLines),
      smoothCurves: pick(d.smoothCurves, SMOOTH_CURVES, f.drawing.smoothCurves),
      recognizeLines: pick(d.recognizeLines, RECOGNIZE, f.drawing.recognizeLines),
      recognizeShapes: pick(d.recognizeShapes, RECOGNIZE, f.drawing.recognizeShapes),
      clickAccuracy: pick(d.clickAccuracy, CLICK_ACCURACY, f.drawing.clickAccuracy),
    },
    text: {
      fontMappingDefault: typeof t.fontMappingDefault === 'string' && t.fontMappingDefault !== '' ? t.fontMappingDefault : f.text.fontMappingDefault,
      fontMappingDefaultStyle: pick(t.fontMappingDefaultStyle, TEXT_STYLES, f.text.fontMappingDefaultStyle),
      showForMissingFonts: bool(t.showForMissingFonts, f.text.showForMissingFonts),
      defaultTextOrientation: bool(t.defaultTextOrientation, f.text.defaultTextOrientation),
      rightToLeftTextFlow: bool(t.rightToLeftTextFlow, f.text.rightToLeftTextFlow),
      noKerning: bool(t.noKerning, f.text.noKerning),
      inputJapaneseChinese: bool(t.inputJapaneseChinese, f.text.inputJapaneseChinese),
      inputKorean: bool(t.inputKorean, f.text.inputKorean),
      showFontNamesInEnglish: bool(t.showFontNamesInEnglish, f.text.showFontNamesInEnglish),
      showFontPreview: bool(t.showFontPreview, f.text.showFontPreview),
      fontPreviewSize: pick(t.fontPreviewSize, PREVIEW_SIZES, f.text.fontPreviewSize),
    },
    textToolOrientation: pick(root.textToolOrientation, ORIENTATIONS, f.textToolOrientation),
    extras: parseExtraPrefs(root.extras),
  };
}

/** JSON com `version: 1` e todos os campos, 2 espaços e `\n` no fim (como serializeDocumentPrefs). */
export function serializePreferences(p: Preferences): string {
  return (
    JSON.stringify(
      {
        version: PREFS_VERSION,
        onLaunch: p.onLaunch,
        undoLevels: p.undoLevels,
        openTestMovieInTabs: p.openTestMovieInTabs,
        autoCollapseIconPanels: p.autoCollapseIconPanels,
        shiftSelect: p.shiftSelect,
        showTooltips: p.showTooltips,
        contactSensitive: p.contactSensitive,
        spanBasedSelection: p.spanBasedSelection,
        useLayerColor: p.useLayerColor,
        highlight: p.highlight,
        pen: p.pen,
        drawing: p.drawing,
        text: p.text,
        textToolOrientation: p.textToolOrientation,
        extras: p.extras,
      },
      null,
      2,
    ) + '\n'
  );
}

// ---- As páginas ----

export type PrefControlKind = 'check' | 'list' | 'field' | 'swatch' | 'button' | 'label' | 'grid' | 'slider';

export interface PrefControl {
  /** Chave estável: o campo de `Preferences` ('shiftSelect', 'pen.showSolidPoints', 'highlight.groups') ou, nos inertes, 'warn.symbolConversion', 'clipboard.colorDepth'. */
  readonly id: string;
  readonly kind: PrefControlKind;
  /**
   * O texto do original, sem "&". Nas caixas e botões, o texto ao lado; nas listas, campos e barras, o rótulo da coluna da
   * esquerda ("On launch:", "Connect lines:"; '' se não tem); no swatch, o nome ("Groups"); no label, o próprio texto.
   */
  readonly label: string;
  /** Só caixas e botões: o rótulo da coluna da esquerda ("Selection:", "Pen tool:"), no primeiro controle do grupo. */
  readonly group?: string;
  /** Texto depois do campo, lista ou barra ("levels", "Kb", "dpi"). */
  readonly suffix?: string;
  readonly items?: readonly string[];
  /** Nas listas: o valor guardado de cada item (mesma ordem de `items`). Ausente nas inertes. */
  readonly values?: readonly string[];
  /** O valor mostrado quando o controle é inerte. */
  readonly factory?: boolean | number | string;
  /** Visível e inerte (fora do escopo): desenhado desabilitado com `factory`, o clique não muda nada. */
  readonly disabled?: true;
}

const lb = (label: string): PrefControl => ({ id: `label.${label}`, kind: 'label', label });
const ck = (id: string, label: string, factory: boolean, group?: string): PrefControl => ({ id, kind: 'check', label, ...(group ? { group } : {}), factory });
const bt = (id: string, label: string, group?: string): PrefControl => ({ id, kind: 'button', label, ...(group ? { group } : {}) });
const ls = (id: string, label: string, items: readonly string[], factory: string, values?: readonly string[]): PrefControl => ({ id, kind: 'list', label, items, ...(values ? { values } : {}), factory });
const fd = (id: string, label: string, factory: string, suffix?: string): PrefControl => ({ id, kind: 'field', label, ...(suffix ? { suffix } : {}), factory });
const sl = (id: string, label: string, suffix: string): PrefControl => ({ id, kind: 'slider', label, suffix, factory: '0' });
const gd = (id: string, label: string): PrefControl => ({ id, kind: 'grid', label });
const sw = (id: string, label: string, group?: string): PrefControl => ({ id, kind: 'swatch', label, ...(group ? { group } : {}) });

/** Página inteira fora do escopo: ids com o prefixo da página e todo controle (menos os textos) desabilitado. */
const inert = (prefix: string, controls: readonly PrefControl[]): readonly PrefControl[] =>
  controls.map((c) => (c.kind === 'label' ? c : { ...c, id: `${prefix}.${c.id}`, disabled: true as const }));
/** Um controle da página que continua visível e inerte (fábrica, sem efeito). */
const off = (c: PrefControl): PrefControl => ({ ...c, disabled: true });

const GENERAL: readonly PrefControl[] = [
  ls('onLaunch', 'On launch:', ['No Document', 'New Document', 'Last Documents Open', 'Welcome Screen'], 'Welcome Screen', ON_LAUNCH_VALUES),
  off(ls('undoKind', 'Undo:', ['Document-level Undo', 'Object-level Undo'], 'Document-level Undo')),
  { id: 'undoLevels', kind: 'field', label: '', suffix: 'levels' },
  ck('openTestMovieInTabs', 'Open test movie in tabs', false, 'Workspace:'),
  ck('autoCollapseIconPanels', 'Auto-Collapse Icon Panels', true),
  ck('shiftSelect', 'Shift select', true, 'Selection:'),
  ck('showTooltips', 'Show tooltips', true),
  ck('contactSensitive', 'Contact-sensitive Selection and Lasso tools', true),
  off(ck('show3dAxes', 'Show axes for 3d movie clips', true)),
  ck('spanBasedSelection', 'Span based selection', false, 'Timeline:'),
  off(ck('namedAnchor', 'Named anchor on Scene', false)),
  ck('useLayerColor', 'Use layer color', false, 'Highlight color:'),
  sw('highlight.drawingObjects', 'Drawing objects'),
  off({ ...sw('highlight.drawingPrimitives', 'Drawing primitives'), factory: FACTORY_HIGHLIGHT_COLORS.drawingPrimitives }),
  sw('highlight.groups', 'Groups'),
  sw('highlight.symbols', 'Symbols'),
  sw('highlight.otherElements', 'Other elements'),
  off(ck('versionCue', 'Enable Version Cue', false, 'Version Cue:')),
  off(ck('postScript', 'Disable PostScript', false, 'Printing:')),
];

const DRAWING: readonly PrefControl[] = [
  ck('pen.showPenPreview', 'Show pen preview', true, 'Pen tool:'),
  ck('pen.showSolidPoints', 'Show solid points', false),
  ck('pen.showPreciseCursors', 'Show precise cursors', false),
  ls('drawing.connectLines', 'Connect lines:', ['Must be close', 'Normal', 'Can be distant'], 'Normal', CONNECT_LINES),
  ls('drawing.smoothCurves', 'Smooth curves:', ['Off', 'Rough', 'Normal', 'Smooth'], 'Normal', SMOOTH_CURVES),
  ls('drawing.recognizeLines', 'Recognize lines:', ['Off', 'Strict', 'Normal', 'Tolerant'], 'Normal', RECOGNIZE),
  ls('drawing.recognizeShapes', 'Recognize shapes:', ['Off', 'Strict', 'Normal', 'Tolerant'], 'Normal', RECOGNIZE),
  ls('drawing.clickAccuracy', 'Click accuracy:', ['Strict', 'Normal', 'Tolerant'], 'Normal', CLICK_ACCURACY),
  off(ck('autoSetTransformationPoint', 'Auto Set Transformation Point', true, 'IK Bone tool:')),
];

/**
 * Os controles de cada página, de cima para baixo, como › pages (a ordem e os textos são os do original; o rótulo da coluna da esquerda
 * vira `group` ou `label`, o texto depois do campo vira `suffix`); o PreferencesDialog só os percorre. Warnings e Clipboard são inertes (as 20
 * caixas e os campos de fábrica, sem efeito); as páginas fora do escopo também.
 */
export const PREF_PAGES: Readonly<Record<BasePrefCategory, readonly PrefControl[]>> = {
  general: GENERAL,
  actionscript: inert('as', [
    ck('automaticIndentation', 'Automatic indentation', true, 'Editing:'),
    fd('tabSize', 'Tab size:', '4'),
    ck('codeHints', 'Code hints', true),
    sl('delay', 'Delay:', '0 seconds'),
    ls('font', 'Font:', ['Courier New'], 'Courier New'),
    ls('fontSize', '', ['8', '9', '10', '11', '12', '14', '16', '18', '20', '22', '24', '26', '28', '36', '48', '72'], '10'),
    ls('style', 'Style:', ['Regular', 'Italic', 'Bold', 'Bold Italic'], 'Regular'),
    ck('useDynamicFontMapping', 'Use dynamic font mapping', false),
    ls('openImport', 'Open/Import:', ['UTF-8 Encoding', 'Default Encoding'], 'UTF-8 Encoding'),
    ls('saveExport', 'Save/Export:', ['UTF-8 Encoding', 'Default Encoding'], 'UTF-8 Encoding'),
    ls('reloadModifiedFiles', 'Reload modified files:', ['Always', 'Never', 'Prompt'], 'Prompt'),
    ck('codeColoring', 'Code coloring', true, 'Syntax colors:'),
    lb('Foreground:'),
    lb('Background:'),
    lb('Keywords:'),
    lb('Comments:'),
    lb('Identifiers:'),
    lb('Strings:'),
    bt('actionScript20Settings', 'ActionScript 2.0 Settings...', 'Language:'),
    bt('actionScript30Settings', 'ActionScript 3.0 Settings...'),
  ]),
  autoFormat: inert('af', [
    ck('insertOnLineAfterIfForSwitchWhileEtc', 'Insert { on line after if, for, switch, while, etc.', false),
    ck('insertOnLineAfterFunctionClassAndInterfaceKeywords', 'Insert { on line after function, class, and interface keywords', false),
    ck('dontCuddleAndElse', 'Don\'t cuddle } and else', false),
    ck('insertSpaceAfterFunctionNameInFunctionCalls', 'Insert space after function name in function calls', false),
    ck('insertSpacesAroundOperators', 'Insert spaces around operators', false),
    ck('dontFormatMulitlineComments', 'Don\'t format mulitline comments', false),
    lb('Preview:'),
  ]),
  clipboard: inert('clipboard', [
    lb('Bitmaps:'),
    ls('colorDepth', 'Color depth:', ['Match screen', '4 bit color', '8 bit color', '16 bit color', '24 bit color', '32 bit color w/ alpha'], 'Match screen'),
    { ...ls('resolution', 'Resolution:', ['Screen', '72', '150', '300'], 'Screen'), suffix: 'dpi' },
    fd('sizeLimit', 'Size limit:', '250', 'Kb'),
    ck('smooth', 'Smooth', true),
    ls('gradientQuality', 'Gradient quality:', ['None', 'Fast', 'Normal', 'Best'], 'Normal'),
    ck('maintainAsBlocks', 'Maintain as blocks', true, 'FreeHand text:'),
  ]),
  drawing: DRAWING,
  text: [
    // Font mapping default e Style: a lista vem do catálogo (prefListItems); o controle só guarda o valor.
    ls('text.fontMappingDefault', 'Font mapping default:', [], '_sans'),
    ls('text.fontMappingDefaultStyle', 'Style:', [], ''),
    ck('text.showForMissingFonts', 'Show for missing fonts', true, 'Font mapping dialog:'),
    ck('text.defaultTextOrientation', 'Default text orientation', false, 'Vertical text:'),
    ck('text.rightToLeftTextFlow', 'Right to left text flow', false),
    ck('text.noKerning', 'No kerning', false),
    ck('text.inputJapaneseChinese', 'Japanese and Chinese', true, 'Input method:'),
    ck('text.inputKorean', 'Korean', false),
    ck('text.showFontNamesInEnglish', 'Show font names in English', false, 'Font menus:'),
    ck('text.showFontPreview', 'Show font preview', true),
    ls('text.fontPreviewSize', '', ['Small', 'Medium', 'Large', 'Extra Large', 'Huge'], 'Small', PREVIEW_SIZES),
  ],
  warnings: inert('warn', [
    ck('saveForCs3Compatibility', 'Warn on save for CS3 compatibility', true),
    ck('urlChangesInLaunchAndEdit', 'Warn on URL changes in launch and edit', true),
    ck('readingGeneratorContent', 'Warn on reading Generator content', true),
    ck('insertingFramesWhenImportingContent', 'Warn on inserting frames when importing content', true),
    ck('encodingConflictsWhenExportingActionScriptFiles', 'Warn on encoding conflicts when exporting ActionScript files', true),
    ck('conversionOfEffectGraphicObjects', 'Warn on conversion of effect graphic objects', true),
    ck('sitesWithOverlappedRootFolder', 'Warn on sites with overlapped root folder', true),
    ck('behaviorSymbolConversion', 'Warn on behavior symbol conversion', true),
    ck('symbolConversion', 'Warn on symbol conversion', true),
    ck('automaticallyConvertingFromDrawingObjectToGroup', 'Warn on automatically converting from drawing object to group', true),
    ck('automaticallyConvertingObjectToDrawingObject', 'Warn on automatically converting object to drawing object', true),
    ck('showIncompatibilityWarningsOnFeatureControls', 'Show incompatibility warnings on feature controls', true),
    ck('automaticallyGeneratingActionScriptClassesForTimelines', 'Warn on automatically generating ActionScript classes for timelines', true),
    ck('compiledClipsDefiningActionScriptClassesForSymbols', 'Warn on compiled clips defining ActionScript classes for symbols', true),
    ck('convertingMultipleSelectionToSymbolForTween', 'Warn on converting multiple selection to symbol for tween', true),
    ck('convertSelectionToSymbolForTween', 'Warn on convert selection to symbol for tween', true),
    ck('replacingCurrentTweenTarget', 'Warn on replacing current tween target', true),
    ck('motionFrameContainsActionScript', 'Warn on motion frame contains ActionScript', true),
    ck('motionTargetObjectContainsActionScript', 'Warn on motion target object contains ActionScript', true),
    ck('ikBonesNotShowing', 'Warn on IK bones not showing', true),
  ]),
  psd: inert('psd', [
    lb('Defaults used when importing Photoshop files.'),
    ck('bitmapImagesWithEditableLayerStyles', 'Bitmap images with editable layer styles', false, 'Import image layers as:'),
    ck('flattenedBitmapImages', 'Flattened bitmap images', true),
    ck('createMovieClips', 'Create movie clips', false),
    ck('editableText', 'Editable text', false, 'Import text layers as:'),
    ck('vectorOutlines', 'Vector outlines', false),
    ck('flattenedBitmapImages2', 'Flattened bitmap images', true),
    ck('createMovieClips2', 'Create movie clips', false),
    ck('editablePathsAndLayerStyles', 'Editable paths and layer styles', false, 'Import shape layers as:'),
    ck('flattenedBitmapImages3', 'Flattened bitmap images', true),
    ck('createMovieClips3', 'Create movie clips', false),
    ck('createMovieClips4', 'Create movie clips', false, 'Layer groups:'),
    ck('createMovieClips5', 'Create movie clips', false, 'Merged bitmaps:'),
    gd('movieClipRegistration', 'Movie clip registration:'),
    lb('Publish settings'),
    ls('compression', 'Compression:', ['Lossy', 'Lossless'], 'Lossy'),
    ck('usePublishSetting', 'Use publish setting', true, 'Quality:'),
    fd('field90', '', '90'),
    ck('custom', 'Custom:', false),
  ]),
  ai: inert('ai', [
    lb('Defaults used when importing Illustrator files.'),
    ck('showImportDialogBox', 'Show import dialog box', true, 'General:'),
    ck('excludeObjectsOutsideArtboard', 'Exclude objects outside artboard', true),
    ck('importHiddenLayers', 'Import hidden layers', false),
    ck('editableText', 'Editable text', true, 'Import text as:'),
    ck('vectorOutlines', 'Vector outlines', false),
    ck('bitmaps', 'Bitmaps', false),
    ck('createMovieClips', 'Create movie clips', false),
    ck('editablePaths', 'Editable paths', true, 'Import paths as:'),
    ck('bitmaps2', 'Bitmaps', false),
    ck('createMovieClips2', 'Create movie clips', false),
    ck('flattenBitmapsToMaintainAppearance', 'Flatten bitmaps to maintain appearance', false, 'Images:'),
    ck('createMovieClips3', 'Create movie clips', false),
    ck('importAsBitmaps', 'Import as bitmaps', false, 'Groups:'),
    ck('createMovieClips4', 'Create movie clips', false),
    ck('importAsBitmaps2', 'Import as bitmaps', false, 'Layers:'),
    ck('createMovieClips5', 'Create movie clips', false),
    gd('movieClipRegistration', 'Movie clip registration:'),
  ]),
};

const ALL_CONTROLS: readonly PrefControl[] = Object.values(PREF_PAGES).flat();

/** O que a janela mostra num controle: o valor do rascunho (check: boolean; list: o valor guardado; swatch: #rrggbb; field: o texto) ou, nos inertes, `factory`. */
export function prefControlValue(p: Preferences, c: PrefControl): boolean | number | string | undefined {
  if (c.disabled || c.id === 'undoLevels') return c.id === 'undoLevels' ? String(p.undoLevels) : c.factory;
  const [a, b] = c.id.split('.') as [string, string | undefined];
  const root = p as unknown as Record<string, unknown>;
  const v = b === undefined ? root[a] : (root[a] as Record<string, unknown> | undefined)?.[b];
  return v as boolean | string | undefined;
}

// ---- A janela ----

export interface PrefsDialog {
  readonly page: PrefCategory;
  /** O que a janela mostra: começa igual ao estado de agora (o verdadeiro, inclusive as caixas da Pen). */
  readonly draft: Preferences;
  /** O texto do Undo levels (o OK o valida). */
  readonly undoText: string;
  /** O texto do campo Port da página Flush (o OK o valida). */
  readonly portText: string;
  /** O texto do intervalo do Auto-Recovery (o OK o valida). */
  readonly recoveryText: string;
}

/** Sempre na página General (qualquer que tenha sido a última), com o estado de agora: o defeito do original com as caixas da Pen não é reproduzido. */
export function openPrefsDialog(p: Preferences): PrefsDialog {
  return { page: 'general', draft: p, undoText: String(p.undoLevels), portText: String(p.extras.options.mcp.port), recoveryText: String(p.extras.options.autoRecovery.minutes) };
}

/** Trocar de categoria não aplica nada. */
export function selectPrefsPage(d: PrefsDialog, page: PrefCategory): PrefsDialog {
  if (page === 'extras' && !d.draft.extras.enabled) return d;
  if (!prefCategoriesFor(d.draft).some((c) => c.id === page)) return d;
  return page === d.page ? d : { ...d, page };
}

type FolderKey = 'openFolder' | 'exportFolder';

/** A caixa do topo: muda só `draft.extras.enabled`; desmarcar com a página Flush aberta volta para General. */
export function setExtrasEnabled(d: PrefsDialog, on: boolean): PrefsDialog {
  if (d.draft.extras.enabled === on) return d;
  return withValidPage({ ...d, draft: { ...d.draft, extras: { ...d.draft.extras, enabled: on } } });
}

/** A página aberta que saiu da lista Category (Flush ao desmarcar a caixa do topo; as escondidas ao valer a caixa nova) volta para General. */
const withValidPage = (d: PrefsDialog): PrefsDialog => (prefCategoriesFor(d.draft).some((c) => c.id === d.page) ? d : { ...d, page: 'general' });

/** A caixa efetiva: a nova só vale com "Enable Flush specific options" marcada (false com ela desmarcada; o valor fica guardado). */
export const hideUnavailableOf = (p: Pick<Preferences, 'extras'>): boolean => p.extras.enabled && p.extras.options.hideUnavailable;

/** O seletor de tema da barra aparece: a caixa nova marcada e "Enable Flush specific options" marcada (o tema só vale com ela). O valor fica guardado com ela desmarcada. */
export const themeSwitcherOf = (p: Pick<Preferences, 'extras'>): boolean => p.extras.enabled && p.extras.options.themeSwitcher;

/**
 * O Hinting padrão do traço novo vale: a caixa "Stroke hinting on by default" marcada e "Enable Flush specific options" marcada (o original nasce
 * sem Hinting). O valor fica guardado com a do Flush desmarcada.
 */
export const strokeHintingOf = (p: Pick<Preferences, 'extras'>): boolean => p.extras.enabled && p.extras.options.strokeHinting;

/**
 * O Hinting que a barra passa a ter depois de as preferências mudarem. Na partida (a primeira leitura do arquivo, ou o primeiro OK antes dela) é sempre o
 * efetivo de `next`, porque a barra nasce sem Hinting. Depois, só quando o efetivo muda (a caixa ou "Enable Flush specific options"); null = a barra
 * fica como está, e o que se escolheu no Properties continua valendo.
 */
export function strokeHintingAfterPrefs(prev: Pick<Preferences, 'extras'>, next: Pick<Preferences, 'extras'>, startup: boolean): boolean | null {
  const now = strokeHintingOf(next);
  return startup || now !== strokeHintingOf(prev) ? now : null;
}

/**
 * Lote e e2e (LaunchInfo.originalInterface) partem na interface do original: "Hide features unavailable", "Show theme switcher" e "Stroke hinting on by
 * default" desmarcadas no que foi lido (o arquivo não muda). Fora deles, ou com as três já desmarcadas, o mesmo objeto.
 */
export function runOriginalInterface(p: Preferences, originalInterface: boolean): Preferences {
  const o = p.extras.options;
  if (!originalInterface || (!o.hideUnavailable && !o.themeSwitcher && !o.strokeHinting)) return p;
  return { ...p, extras: { ...p.extras, options: { ...o, hideUnavailable: false, themeSwitcher: false, strokeHinting: false } } };
}

/** A caixa "Stroke hinting on by default" (muda só o rascunho). O mesmo objeto se não muda. */
export function setStrokeHintingDefault(d: PrefsDialog, on: boolean): PrefsDialog {
  const nf = d.draft.extras;
  if (nf.options.strokeHinting === on) return d;
  return { ...d, draft: { ...d.draft, extras: { ...nf, options: { ...nf.options, strokeHinting: on } } } };
}

/** A caixa "Show theme switcher in the application bar" (muda só o rascunho). O mesmo objeto se não muda. */
export function setThemeSwitcher(d: PrefsDialog, on: boolean): PrefsDialog {
  const nf = d.draft.extras;
  if (nf.options.themeSwitcher === on) return d;
  return { ...d, draft: { ...d.draft, extras: { ...nf, options: { ...nf.options, themeSwitcher: on } } } };
}

/** A caixa "Hide features unavailable in Flush" (muda só o rascunho; a página aberta que deixa de existir volta para General). O mesmo objeto se não muda. */
export function setHideUnavailable(d: PrefsDialog, on: boolean): PrefsDialog {
  const nf = d.draft.extras;
  if (nf.options.hideUnavailable === on) return d;
  return withValidPage({ ...d, draft: { ...d.draft, extras: { ...nf, options: { ...nf.options, hideUnavailable: on } } } });
}

const withFolder = (d: PrefsDialog, key: FolderKey, change: Partial<{ mode: FolderMode; dir: string }>): PrefsDialog => {
  const nf = d.draft.extras;
  return { ...d, draft: { ...d.draft, extras: { ...nf, options: { ...nf.options, [key]: { ...nf.options[key], ...change } } } } };
};

/** O rádio de uma linha; o `dir` guardado não muda. */
export function setExtraFolderMode(d: PrefsDialog, key: FolderKey, mode: FolderMode): PrefsDialog {
  return d.draft.extras.options[key].mode === mode ? d : withFolder(d, key, { mode });
}

/** O Browse...: a pasta escolhida no campo (texto vazio devolve `d`). */
export function setExtraFolderDir(d: PrefsDialog, key: FolderKey, dir: string): PrefsDialog {
  return dir === '' || d.draft.extras.options[key].dir === dir ? d : withFolder(d, key, { dir });
}

/** A caixa "Enable MCP server" (o texto da porta digitado fica). */
export function setMcpEnabled(d: PrefsDialog, on: boolean): PrefsDialog {
  const nf = d.draft.extras;
  if (nf.options.mcp.enabled === on) return d;
  return { ...d, draft: { ...d.draft, extras: { ...nf, options: { ...nf.options, mcp: { ...nf.options.mcp, enabled: on } } } } };
}

/** O texto do campo Port. */
export function setMcpPortText(d: PrefsDialog, text: string): PrefsDialog {
  return text === d.portText ? d : { ...d, portText: text };
}

/** A caixa "Auto-Recovery:" (o texto digitado fica). O mesmo objeto se não muda. */
export function setAutoRecoveryEnabled(d: PrefsDialog, on: boolean): PrefsDialog {
  const nf = d.draft.extras;
  if (nf.options.autoRecovery.enabled === on) return d;
  return { ...d, draft: { ...d.draft, extras: { ...nf, options: { ...nf.options, autoRecovery: { ...nf.options.autoRecovery, enabled: on } } } } };
}

/** O texto do campo de minutos do Auto-Recovery. */
export function setAutoRecoveryText(d: PrefsDialog, text: string): PrefsDialog {
  return text === d.recoveryText ? d : { ...d, recoveryText: text };
}

/** A caixa "Check for updates automatically" (muda só o rascunho). O mesmo objeto se não muda. */
export function setUpdateCheck(d: PrefsDialog, on: boolean): PrefsDialog {
  const nf = d.draft.extras;
  if (nf.options.updates.checkAutomatically === on) return d;
  return { ...d, draft: { ...d.draft, extras: { ...nf, options: { ...nf.options, updates: { checkAutomatically: on } } } } };
}

// ---- o tema da interface ----

/** A legenda da linha e os textos da lista, na ordem de THEME_PREFS. */
export const THEME_CAPTION = 'Theme:';
export const THEME_LABELS: Readonly<Record<ThemePref, string>> = { dark: 'Dark', light: 'Light', system: 'Use system setting' };

/** A escolha efetiva: a do usuário com a caixa "Enable Flush specific options" marcada; Dark com ela desmarcada (a opção só vale com a caixa, regra). */
export const themePrefOf = (p: Pick<Preferences, 'extras'>): ThemePref => (p.extras.enabled ? p.extras.options.theme : 'dark');

/** O tema mostrado: dark e light fixos; system segue o sistema (`systemDark`, que o main lê do nativeTheme). */
export const effectiveTheme = (pref: ThemePref, systemDark: boolean): UiTheme => (pref === 'system' ? (systemDark ? 'dark' : 'light') : pref);

/** O lote (screenshot, compare, layout, swf-check, sonda) fica sempre no Dark, para as capturas serem comparáveis; o resto usa a escolha. */
export const runThemePref = (pref: ThemePref, batch: boolean): ThemePref => (batch ? 'dark' : pref);

/** A lista Theme da página Flush: muda só `draft.extras.options.theme` (o mesmo objeto se igual). O OK leva o rascunho inteiro, o Cancel o descarta. */
export function setExtraTheme(d: PrefsDialog, theme: ThemePref): PrefsDialog {
  const nf = d.draft.extras;
  if (nf.options.theme === theme) return d;
  return { ...d, draft: { ...d.draft, extras: { ...nf, options: { ...nf.options, theme } } } };
}

/** A escolha pelo seletor da barra: muda só `extras.options.theme` (nem a caixa do Flush, nem o resto), fora da janela. O mesmo objeto se igual. */
export function withThemePref(p: Preferences, theme: ThemePref): Preferences {
  if (p.extras.options.theme === theme) return p;
  return { ...p, extras: { ...p.extras, options: { ...p.extras.options, theme } } };
}

// ---- a escala da interface ----

/** A escala escolhida com a caixa "Enable Flush specific options" marcada; 100 com ela desmarcada. */
export const interfaceScaleOf = (p: Pick<Preferences, 'extras'>): InterfaceScale => (p.extras.enabled ? p.extras.options.interfaceScale : 100);

/** A escala da partida: 100 no lote (screenshot, compare, layout, swf-check, sonda) e no roteiro e2e (`forced`); senão a escolha. */
export const runInterfaceScale = (s: InterfaceScale, forced: boolean): InterfaceScale => (forced ? 100 : s);

/** A lista Interface scale da página Flush: muda só `draft.extras.options.interfaceScale` (o mesmo objeto se igual). O OK leva o rascunho, o Cancel o descarta. */
export function setExtraInterfaceScale(d: PrefsDialog, interfaceScale: InterfaceScale): PrefsDialog {
  const nf = d.draft.extras;
  if (nf.options.interfaceScale === interfaceScale) return d;
  return { ...d, draft: { ...d.draft, extras: { ...nf, options: { ...nf.options, interfaceScale } } } };
}

/** O que o OK manda ao main: a escala efetiva nova se ela mudou de `before` para `after`; null se não mudou. */
export function interfaceScaleChange(before: Pick<Preferences, 'extras'>, after: Pick<Preferences, 'extras'>): InterfaceScale | null {
  const a = interfaceScaleOf(after);
  return a === interfaceScaleOf(before) ? null : a;
}

export function setUndoText(d: PrefsDialog, text: string): PrefsDialog {
  return text === d.undoText ? d : { ...d, undoText: text };
}

/**
 * Muda um controle habilitado do rascunho (id de PREF_PAGES): boolean nas caixas, #rrggbb nas amostras, o valor guardado (ou o texto do item) nas
 * listas. Controle desabilitado, desconhecido, o campo do Undo (setUndoText) ou valor de outro tipo devolve `d`.
 */
export function setPrefControl(d: PrefsDialog, id: string, value: boolean | string): PrefsDialog {
  const c = ALL_CONTROLS.find((x) => x.id === id);
  if (!c || c.disabled) return d;
  let next: boolean | string;
  if (c.kind === 'check') {
    if (typeof value !== 'boolean') return d;
    next = value;
  } else if (c.kind === 'swatch') {
    if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) return d;
    next = value.toLowerCase();
  } else if (c.id === 'text.fontMappingDefaultStyle') {
    if (typeof value !== 'string' || !TEXT_STYLES.includes(value as FontStyleName | '')) return d;
    next = value;
  } else if (c.kind === 'list' && c.values) {
    const at = typeof value === 'string' ? (c.values.includes(value) ? c.values.indexOf(value) : (c.items ?? []).indexOf(value)) : -1;
    if (at < 0) return d;
    next = c.values[at]!;
  } else return d;
  const [a, b] = id.split('.') as [string, string | undefined];
  const root = d.draft as unknown as Record<string, unknown>;
  const draft = b === undefined ? { ...root, [a]: next } : { ...root, [a]: { ...(root[a] as Record<string, unknown>), [b]: next } };
  return { ...d, draft: draft as unknown as Preferences };
}

/** A orientação com que a ferramenta Text começa: horizontal sem Default text orientation; vertical (left to right, ou right to left com a caixa) com ela. */
export const startOrientationOf = (text: Pick<TextPrefs, 'defaultTextOrientation' | 'rightToLeftTextFlow'>): TextOrientation =>
  !text.defaultTextOrientation ? 'horizontal' : text.rightToLeftTextFlow ? 'verticalRightToLeft' : 'verticalLeftToRight';

const isDeviceKey = (key: string): boolean => key.startsWith('_');

/** A lista dinâmica de um controle (Font mapping default: as famílias; Style: os estilos dela); null nos outros. Separador entre os grupos. */
export function prefListItems(c: PrefControl, draft: Preferences, catalog: readonly FontFaceInfo[]): readonly { value: string; label: string; separatorBefore?: true }[] | null {
  const entries = fontFamilyEntries(catalog, { english: draft.text.showFontNamesInEnglish });
  if (c.id === 'text.fontMappingDefault') {
    return entries.map((e, i) => {
      const prev = entries[i - 1];
      return { value: e.key, label: e.label, ...(prev && (prev.group !== e.group || prev.script !== e.script) ? { separatorBefore: true as const } : {}) };
    });
  }
  if (c.id === 'text.fontMappingDefaultStyle') {
    const entry = entryByKey(entries, draft.text.fontMappingDefault);
    return entry && entry.kind !== 'device' ? entryStyles(entry).map((s) => ({ value: s, label: s })) : [];
  }
  return null;
}

/** Style desligada com a padrão de dispositivo; o tamanho da prévia desligado sem Show font preview. */
export function prefControlEnabled(c: PrefControl, draft: Preferences): boolean {
  if (c.disabled) return false;
  if (c.id === 'text.fontMappingDefaultStyle') return !isDeviceKey(draft.text.fontMappingDefault);
  if (c.id === 'text.fontPreviewSize') return draft.text.showFontPreview;
  return true;
}

/** Font mapping default: a família e o estilo (Regular, senão o primeiro; '' em dispositivo). */
export function setPrefFontMappingDefault(d: PrefsDialog, family: string, catalog: readonly FontFaceInfo[]): PrefsDialog {
  const entry = entryByKey(fontFamilyEntries(catalog, { english: d.draft.text.showFontNamesInEnglish }), family);
  const key = entry?.key ?? family;
  const styles = entry && entry.kind !== 'device' ? entryStyles(entry) : [];
  const first = styles.includes('Regular') ? 'Regular' : (styles[0] ?? '');
  const style = (TEXT_STYLES as readonly string[]).includes(first) ? (first as FontStyleName) : 'Regular';
  return { ...d, draft: { ...d.draft, text: { ...d.draft.text, fontMappingDefault: key, fontMappingDefaultStyle: styles.length === 0 ? '' : style } } };
}

/** O Don't show again da tela inicial grava o On launch fora da janela de Preferences (sem passo de Desfazer); o mesmo objeto se igual. */
export const setOnLaunch = (p: Preferences, onLaunch: OnLaunch): Preferences => (p.onLaunch === onLaunch ? p : { ...p, onLaunch });

/** A troca de orientação da ferramenta no Properties: a partida nova (as caixas da página continuam como estão). */
export const rememberToolOrientation = (p: Preferences, o: TextOrientation): Preferences => (p.textToolOrientation === o ? p : { ...p, textToolOrientation: o });

/** OK: valida o Undo levels (o aviso não fecha a janela nem muda nada); senão as preferências novas, as páginas todas de uma vez. */
export function confirmPrefsDialog(d: PrefsDialog): { ok: true; prefs: Preferences } | { ok: false; alert: string } {
  const undo = checkUndoLevels(d.undoText);
  if (!undo.ok) return undo;
  // A porta só é conferida com a caixa do Flush e "Enable MCP server" marcadas; senão o texto é descartado e a porta guardada fica.
  const nf = d.draft.extras;
  let extras = nf;
  if (nf.enabled && nf.options.mcp.enabled) {
    const port = checkMcpPort(d.portText);
    if (!port.ok) return port;
    if (port.port !== nf.options.mcp.port) extras = { ...nf, options: { ...nf.options, mcp: { ...nf.options.mcp, port: port.port } } };
  }
  // O intervalo do Auto-Recovery, igual: só com a caixa do Flush e a do Auto-Recovery marcadas.
  if (nf.enabled && nf.options.autoRecovery.enabled) {
    const rec = checkRecoveryMinutes(d.recoveryText);
    if (!rec.ok) return rec;
    if (rec.minutes !== nf.options.autoRecovery.minutes) extras = { ...extras, options: { ...extras.options, autoRecovery: { ...nf.options.autoRecovery, minutes: rec.minutes } } };
  }
  return { ok: true, prefs: { ...d.draft, extras, undoLevels: undo.levels, textToolOrientation: startOrientationOf(d.draft.text) } };
}

// ---- Efeitos que não têm casa melhor ----

/** O clique da Selection soma à seleção: com Shift apertado, ou sempre com Shift select desmarcada. */
export const clickAddsToSelection = (shift: boolean, p: Pick<Preferences, 'shiftSelect'>): boolean => shift || !p.shiftSelect;
