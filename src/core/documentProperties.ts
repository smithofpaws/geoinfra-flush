// Document Properties: a regra da janela Modify > Document..., do FPS, do Size e do Stage do Properties e do fps da Timeline.
// Unidades das réguas, leitura e validação dos campos, modelo da janela, Match Contents e a mudança aplicada ao documento. Puro e imutável;
// regra completa e.

import type { Point } from './geometry';
import type { Box } from './geometry';
import { quantize } from './geometry';
import { opaqueColor } from './color';
import {
  rulerUnitOf,
  type DocumentDefaults,
  type Doc,
  type FrameElement,
  type Keyframe,
  type Layer,
  type RulerUnit,
  type Timeline,
} from './document';
import { IMAGE_CONTENT_BOX, timelineContentBox } from './exportImage';
import { translateGroup } from './group';
import { isFolder } from './layers';
import { translateShape } from './shape';
import { clampScroll } from './view';
import { pageSetupOf, printableSize } from './pageSetup';
import { MEASUREMENT_ALERT, NUMBER_ALERT, numberRangeAlert } from './fieldAlerts';

// ---- Unidades ----

export interface RulerUnitInfo {
  readonly id: RulerUnit;
  /** O texto da lista Ruler units. */
  readonly label: string;
  /** O que vai depois do número no campo ('7.64 "'). */
  readonly suffix: string;
  /** Quantos pixels vale uma unidade (1 cm = 28.5 px, 1 mm = 2.85 px: como o original). */
  readonly px: number;
}

/** As seis entradas da lista, na ordem do original. Inches e Inches (decimal) são iguais na janela. */
export const RULER_UNITS: readonly RulerUnitInfo[] = [
  { id: 'inches', label: 'Inches', suffix: '"', px: 72 },
  { id: 'inchesDecimal', label: 'Inches (decimal)', suffix: '"', px: 72 },
  { id: 'points', label: 'Points', suffix: 'pt', px: 1 },
  { id: 'centimeters', label: 'Centimeters', suffix: 'cm', px: 28.5 },
  { id: 'millimeters', label: 'Millimeters', suffix: 'mm', px: 2.85 },
  { id: 'pixels', label: 'Pixels', suffix: 'px', px: 1 },
];

const unitInfo = (unit: RulerUnit): RulerUnitInfo => RULER_UNITS.find((u) => u.id === unit)!;

/** Faixa do tamanho do palco, em px (validada só no OK). */
export const STAGE_SIZE_RANGE = { min: 1, max: 2880 } as const;
/** Faixa do fps. */
export const FRAME_RATE_RANGE = { min: 0.01, max: 120 } as const;

const fixed2 = (v: number) => v.toFixed(2);

export const DOCPROPS_ALERTS = {
  /** Em pixels: "Type a number from 1.00 to 2880.00 px."; noutra unidade, a faixa convertida com 2 casas e o sufixo (não conferido). */
  sizeRange: (unit: RulerUnit): string => {
    const u = unitInfo(unit);
    return numberRangeAlert(fixed2(STAGE_SIZE_RANGE.min / u.px), `${fixed2(STAGE_SIZE_RANGE.max / u.px)} ${u.suffix}`);
  },
  invalidMeasure: MEASUREMENT_ALERT,
  frameRateRange: numberRangeAlert('0.01', '120'),
  frameRateNumber: NUMBER_ALERT,
} as const;

/** Trunca para baixo no twip (300.99 → 300.95), com folga contra o ponto flutuante (300.05 · 20 dá 6000.999…). */
export function truncToTwip(px: number): number {
  return Math.floor(px * 20 + 1e-9) / 20;
}

/** O valor (px) cai na grade de twips: |px·20 − round(px·20)| ≤ 1e-6. Falso para NaN e ±Infinity. */
export function isOnTwip(px: number): boolean {
  if (!Number.isFinite(px)) return false;
  const t = px * 20;
  return Math.abs(t - Math.round(t)) <= 1e-6;
}

/** O número com até 2 casas, sem zeros à direita ("550", "300.7", "7.64"). */
export function formatMeasureNumber(value: number): string {
  const n = Math.round(value * 100 + 1e-9 * Math.sign(value)) / 100;
  return String(n === 0 ? 0 : n);
}

/** O campo da janela: px convertido para a unidade + sufixo ("550 px", '7.64 "'). */
export function formatMeasure(px: number, unit: RulerUnit): string {
  const u = unitInfo(unit);
  return `${formatMeasureNumber(px / u.px)} ${u.suffix}`;
}

const MEASURE = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*(in|"|pt|cm|mm|px)?\s*$/i;
const SUFFIX_UNIT: Readonly<Record<string, RulerUnit>> = { in: 'inches', '"': 'inches', pt: 'points', cm: 'centimeters', mm: 'millimeters', px: 'pixels' };

/** Texto do campo → px (sem truncar). Aceita sinal, ponto decimal (não vírgula nem expoente) e um sufixo opcional; sem sufixo vale `unit`. null = não é medida. */
export function parseMeasure(text: string, unit: RulerUnit): number | null {
  const m = MEASURE.exec(text);
  if (!m) return null;
  const value = Number(m[1]);
  if (!Number.isFinite(value)) return null;
  const used = m[2] ? SUFFIX_UNIT[m[2].toLowerCase()]! : unit;
  return value * unitInfo(used).px;
}

/** O tamanho do OK: o aviso (medida inválida antes de faixa; a faixa é testada no valor digitado) ou o px truncado no twip. */
export function checkStageSize(text: string, unit: RulerUnit): { ok: true; px: number } | { ok: false; alert: string } {
  const px = parseMeasure(text, unit);
  if (px === null) return { ok: false, alert: DOCPROPS_ALERTS.invalidMeasure };
  if (px < STAGE_SIZE_RANGE.min || px > STAGE_SIZE_RANGE.max) return { ok: false, alert: DOCPROPS_ALERTS.sizeRange(unit) };
  return { ok: true, px: truncToTwip(px) };
}

/** Valor dos painéis na unidade: Properties 2 casas, Info 3. */
export function formatRulerValue(px: number, unit: RulerUnit, decimals = 2): string {
  return (px / unitInfo(unit).px).toFixed(decimals);
}

/** Texto digitado num X/Y/W/H → px (o número na unidade, ou com sufixo); null = volta ao valor de antes. */
export function parseRulerValue(text: string, unit: RulerUnit): number | null {
  return parseMeasure(text, unit);
}

/** A linha Size do Properties do documento: "550 x 400 px", "300.7 x 400 px", '7.64 x 5.56 "'. */
export function formatSizeLine(doc: Doc): string {
  const unit = rulerUnitOf(doc);
  const u = unitInfo(unit);
  return `${formatMeasureNumber(doc.width / u.px)} x ${formatMeasureNumber(doc.height / u.px)} ${u.suffix}`;
}

// ---- Frame rate ----

const clampFps = (v: number): number => Math.min(FRAME_RATE_RANGE.max, Math.max(FRAME_RATE_RANGE.min, v));

/** fps com 2 casas; o meio centésimo vai para baixo (12.345 → 12.34, 12.346 → 12.35 frameRateDialog). */
export function roundFrameRate(v: number): number {
  return Math.ceil(v * 100 - 0.5) / 100;
}

const LEADING_NUMBER = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;

/** O número do começo do texto, como o atof do original ("24,5" → 24); null = não começa com número. */
export function parseFrameRateText(text: string): number | null {
  const m = LEADING_NUMBER.exec(text);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

/** O OK da janela: sem número, o aviso de número; fora de 0.01–120 (no valor digitado), o de faixa; senão o fps com 2 casas. */
export function checkFrameRate(text: string): { ok: true; fps: number } | { ok: false; alert: string } {
  const n = parseFrameRateText(text);
  if (n === null) return { ok: false, alert: DOCPROPS_ALERTS.frameRateNumber };
  if (n < FRAME_RATE_RANGE.min || n > FRAME_RATE_RANGE.max) return { ok: false, alert: DOCPROPS_ALERTS.frameRateRange };
  return { ok: true, fps: roundFrameRate(n) };
}

/** Enter ou Tab no texto clicável: o número arredondado e preso a 0.01–120, sem aviso; o que não é número vale 0.01. */
export function hotTextFrameRate(text: string): number {
  const n = parseFrameRateText(text);
  return n === null ? FRAME_RATE_RANGE.min : clampFps(roundFrameRate(n));
}

/** O arraste do texto clicável: round(início + dx − dy) preso a 0.01–120 (px de tela; direita e cima sobem). */
export function scrubFrameRate(start: number, dxPx: number, dyPx: number): number {
  return clampFps(Math.round(start + dxPx - dyPx));
}

/**
 * Se o Enter (ou Tab) no texto do fps grava um passo "Modify FLA Document": o da Timeline grava sempre, também sem mudança (
 * 7 linhas para 7 Enter, o -1 sobre 0.01 incluso); o do Properties só se o valor mudou.
 */
export const frameRateRecords = (source: 'timeline' | 'properties', before: number, after: number): boolean => source === 'timeline' || before !== after;

export const formatPropertiesFps = (fps: number): string => fps.toFixed(2);
export const formatTimelineFps = (fps: number): string => `${fps.toFixed(1)}fps`;
export const formatDialogFps = (fps: number): string => String(roundFrameRate(fps));

/** O tempo da barra da Timeline: (quadro a partir de 0) / fps com 1 casa + "s". */
export function formatElapsed(frame: number, fps: number): string {
  return `${(frame / fps).toFixed(1)}s`;
}

// ---- Match Contents ----

export interface ContentsMatch {
  /** A caixa, com meio traço, de todos os quadros de todas as cenas (camadas que não são pasta, Guide nem escondidas). */
  readonly box: Box;
  /** Largura e altura truncadas no twip. */
  readonly width: number;
  readonly height: number;
  /** O quanto o conteúdo anda: −box.min no twip mais perto; [0, 0] se a caixa já começa em (0,0). */
  readonly offset: Point;
}

const unionBox = (a: Box | null, b: Box | null): Box | null =>
  !a ? b : !b ? a : { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) };

/** Meio twip para cima, com folga contra o ponto flutuante (a mesma de shape.ts › transformPoint). */
const roundToTwip = (v: number): number => Math.floor(v * 20 + 0.5 + 1e-7) / 20;

/**
 * O Match Contents do documento; null sem conteúdo (o rádio fica desabilitado). As quatro bordas da caixa vão ao twip mais perto: o original conta
 * o grupo girado com os pontos já no twip (248.5 e não 248.487 + 1 do traço).
 */
export function contentsMatch(doc: Doc): ContentsMatch | null {
  let raw: Box | null = null;
  for (const t of doc.timelines) raw = unionBox(raw, timelineContentBox(t, doc.library ?? [], { ...IMAGE_CONTENT_BOX, skipHidden: true }));
  if (!raw) return null;
  const box: Box = { minX: roundToTwip(raw.minX), minY: roundToTwip(raw.minY), maxX: roundToTwip(raw.maxX), maxY: roundToTwip(raw.maxY) };
  const [dx, dy] = quantize([-box.minX, -box.minY]);
  return { box, width: truncToTwip(box.maxX - box.minX), height: truncToTwip(box.maxY - box.minY), offset: [dx + 0, dy + 0] };
}

const shiftHints = (k: Keyframe, dx: number, dy: number): Keyframe =>
  k.hints ? { ...k, hints: k.hints.map((h) => ({ start: [h.start[0] + dx, h.start[1] + dy] as Point, end: [h.end[0] + dx, h.end[1] + dy] as Point })) } : k;

function translateLayer(layer: Layer, dx: number, dy: number): Layer {
  if (isFolder(layer) || layer.layerType === 'guide') return layer;
  return {
    ...layer,
    keyframes: layer.keyframes.map((k) => shiftHints({ ...k, shape: translateShape(k.shape, dx, dy), elements: k.elements.map((e): FrameElement => translateGroup(e, dx, dy)) }, dx, dy)),
  };
}

const translateTimeline = (t: Timeline, dx: number, dy: number): Timeline => ({ ...t, layers: t.layers.map((l) => translateLayer(l, dx, dy)) });

/**
 * Todo o conteúdo do documento (todas as cenas, camadas que não são pasta nem Guide, escondidas também) deslocado. Não funde nada (o mesmo
 * deslocamento para tudo) e não toca nos símbolos da Library (as instâncias andam pela matriz). Mesmo objeto com (0, 0).
 */
export function translateDocumentContent(doc: Doc, dx: number, dy: number): Doc {
  if (dx === 0 && dy === 0) return doc;
  // Num documento de telas o conteúdo de cada tela está em coordenadas locais dela; só a raiz anda (a matriz dela põe tudo no palco).
  if (doc.screens) {
    const [root, ...rest] = doc.screens.screens;
    if (!root) return doc;
    const moved = { ...root, matrix: { ...root.matrix, tx: root.matrix.tx + dx, ty: root.matrix.ty + dy } };
    return { ...doc, screens: { ...doc.screens, screens: [moved, ...rest] } };
  }
  return { ...doc, timelines: doc.timelines.map((t) => translateTimeline(t, dx, dy)) };
}

// ---- A mudança ----

/** O que um gesto muda (janela, FPS, Stage, fps da Timeline). Campos ausentes não mudam. */
export interface DocumentPropertiesChange {
  readonly width?: number;
  readonly height?: number;
  readonly frameRate?: number;
  readonly backgroundColor?: string;
  readonly rulerUnits?: RulerUnit;
  /** Embed fonts (só do Flush). */
  readonly embedFonts?: boolean;
  /** Match Contents: o conteúdo anda por este deslocamento (já em twips). */
  readonly moveContent?: Point;
}

/** Aplica a mudança. `rulerUnits: 'pixels'` tira o campo; o fundo é sempre opaco. Imutável. */
export function applyDocumentProperties(doc: Doc, change: DocumentPropertiesChange): Doc {
  let next: Doc = { ...doc };
  if (change.moveContent) next = translateDocumentContent(next, change.moveContent[0], change.moveContent[1]);
  if (change.width !== undefined) next.width = change.width;
  if (change.height !== undefined) next.height = change.height;
  if (change.frameRate !== undefined) next.frameRate = change.frameRate;
  if (change.backgroundColor !== undefined) next.backgroundColor = opaqueColor(change.backgroundColor);
  if (change.rulerUnits !== undefined) {
    if (change.rulerUnits === 'pixels') delete next.rulerUnits;
    else next.rulerUnits = change.rulerUnits;
  }
  if (change.embedFonts !== undefined) {
    if (change.embedFonts) next.embedFonts = true;
    else delete next.embedFonts;
  }
  return next;
}

// ---- A janela ----

export interface DocPropsControl {
  readonly id: 'width' | 'height' | 'perspective3d' | 'printer' | 'contents' | 'default' | 'background' | 'frameRate' | 'rulerUnits' | 'embedFonts' | 'makeDefault' | 'ok' | 'cancel';
  readonly kind: 'edit' | 'check' | 'radio' | 'color' | 'combo' | 'button';
  /** O texto do rótulo (sem o "&" do atalho do Windows). */
  readonly label: string;
  /** Visível e inerte: a caixa de 3D (fora do escopo). */
  readonly disabled?: true;
  /** Marcada ao abrir. */
  readonly checked?: true;
}

/** Os controles da janela de cima para baixo, do original; o DocumentPropertiesDialog os percorre. */
export const DOC_PROPS_CONTROLS: readonly DocPropsControl[] = [
  { id: 'width', kind: 'edit', label: 'Dimensions:' },
  { id: 'height', kind: 'edit', label: '(height)' },
  { id: 'perspective3d', kind: 'check', label: 'Adjust 3D Perspective Angle to preserve current stage projection', disabled: true, checked: true },
  { id: 'printer', kind: 'radio', label: 'Printer' },
  { id: 'contents', kind: 'radio', label: 'Contents' },
  { id: 'default', kind: 'radio', label: 'Default' },
  { id: 'background', kind: 'color', label: 'Background color:' },
  { id: 'frameRate', kind: 'edit', label: 'Frame rate:' },
  { id: 'rulerUnits', kind: 'combo', label: 'Ruler units:' },
  { id: 'embedFonts', kind: 'check', label: 'Embed fonts' },
  { id: 'makeDefault', kind: 'button', label: 'Make Default' },
  { id: 'ok', kind: 'button', label: 'OK' },
  { id: 'cancel', kind: 'button', label: 'Cancel' },
];

/** A janela aberta: os campos como texto (o texto é o valor; o OK lê o texto). */
export interface DocPropsDialog {
  readonly widthText: string;
  readonly heightText: string;
  readonly match: 'printer' | 'contents' | 'default' | null;
  /** A área útil do Page Setup do documento quando a janela abriu (papel menos margens, em px; Match Printer). */
  readonly printer: { readonly width: number; readonly height: number };
  /** O Contents do documento quando a janela abriu (null = rádio desabilitado). */
  readonly contents: ContentsMatch | null;
  readonly background: string;
  readonly fpsText: string;
  /** O último fps válido (o do documento ao abrir): o campo volta a ele depois do aviso de faixa. */
  readonly fpsFallback: number;
  readonly unit: RulerUnit;
  /** A caixa Embed fonts. */
  readonly embedFonts: boolean;
}

/**
 * Abre a janela com os valores do documento. O rádio Match é calculado (o original o mostra assim nos três casos vistos; se é lembrado não foi isolado):
 * Contents se há conteúdo, ele já começa em (0,0) e o tamanho é o dele; senão Default se o tamanho é o do padrão; senão nenhum.
 */
export function openDocPropsDialog(doc: Doc, defaults: DocumentDefaults): DocPropsDialog {
  const unit = rulerUnitOf(doc);
  const contents = contentsMatch(doc);
  const atOrigin = !!contents && contents.offset[0] === 0 && contents.offset[1] === 0 && contents.width === doc.width && contents.height === doc.height;
  const match = atOrigin ? 'contents' : doc.width === defaults.width && doc.height === defaults.height ? 'default' : null;
  return {
    widthText: formatMeasure(doc.width, unit),
    heightText: formatMeasure(doc.height, unit),
    match,
    printer: printableSize(pageSetupOf(doc)),
    contents,
    background: doc.backgroundColor,
    fpsText: formatDialogFps(doc.frameRate),
    fpsFallback: doc.frameRate,
    unit,
    embedFonts: doc.embedFonts === true,
  };
}

/** Troca da lista: cada campo de tamanho passa pelo twip e vai para a unidade nova (texto que não é medida fica como está). */
export function selectDialogUnit(d: DocPropsDialog, unit: RulerUnit): DocPropsDialog {
  const convert = (text: string): string => {
    const px = parseMeasure(text, d.unit);
    return px === null ? text : formatMeasure(truncToTwip(px), unit);
  };
  return { ...d, widthText: convert(d.widthText), heightText: convert(d.heightText), unit };
}

/** Marcar ou desmarcar Embed fonts. */
export const setDialogEmbedFonts = (d: DocPropsDialog, on: boolean): DocPropsDialog => ({ ...d, embedFonts: on });

/** Rádio: Printer põe a área útil do Page Setup; Contents (só com conteúdo) o tamanho dele; Default o do padrão. */
export function pickDialogMatch(d: DocPropsDialog, match: 'printer' | 'contents' | 'default', defaults: DocumentDefaults): DocPropsDialog {
  if (match === 'printer') return { ...d, match, widthText: formatMeasure(d.printer.width, d.unit), heightText: formatMeasure(d.printer.height, d.unit) };
  if (match === 'contents') {
    if (!d.contents) return d;
    return { ...d, match, widthText: formatMeasure(d.contents.width, d.unit), heightText: formatMeasure(d.contents.height, d.unit) };
  }
  return { ...d, match, widthText: formatMeasure(defaults.width, d.unit), heightText: formatMeasure(defaults.height, d.unit) };
}

/** Digitar num campo de tamanho: o texto novo e os rádios desmarcados. */
export function editDialogSize(d: DocPropsDialog, axis: 'width' | 'height', text: string): DocPropsDialog {
  return axis === 'width' ? { ...d, widthText: text, match: null } : { ...d, heightText: text, match: null };
}

type Checked = { ok: true; width: number; height: number; fps: number } | { ok: false; alert: string; dialog: DocPropsDialog };

/** Largura, altura e fps nessa ordem; o primeiro erro vira o aviso. No fps de faixa o campo volta ao último valor válido; nos outros o texto fica. */
function checkDialog(d: DocPropsDialog): Checked {
  const w = checkStageSize(d.widthText, d.unit);
  if (!w.ok) return { ok: false, alert: w.alert, dialog: d };
  const h = checkStageSize(d.heightText, d.unit);
  if (!h.ok) return { ok: false, alert: h.alert, dialog: d };
  const f = checkFrameRate(d.fpsText);
  if (!f.ok) return { ok: false, alert: f.alert, dialog: f.alert === DOCPROPS_ALERTS.frameRateRange ? { ...d, fpsText: formatDialogFps(d.fpsFallback) } : d };
  return { ok: true, width: w.px, height: h.px, fps: f.fps };
}

/** O OK: a mudança completa (sempre grava passo, também igual ao documento) ou o aviso e a janela como fica. */
export function confirmDocProps(d: DocPropsDialog): { ok: true; change: DocumentPropertiesChange } | { ok: false; alert: string; dialog: DocPropsDialog } {
  const c = checkDialog(d);
  if (!c.ok) return c;
  const moves = d.match === 'contents' && d.contents && (d.contents.offset[0] !== 0 || d.contents.offset[1] !== 0);
  return {
    ok: true,
    change: {
      width: c.width,
      height: c.height,
      frameRate: c.fps,
      backgroundColor: d.background,
      rulerUnits: d.unit,
      embedFonts: d.embedFonts,
      ...(moves ? { moveContent: d.contents!.offset } : {}),
    },
  };
}

/** Make Default: os valores da janela como padrão do documento novo (a mesma validação do OK); a janela continua aberta. */
export function dialogDefaults(d: DocPropsDialog): { ok: true; defaults: DocumentDefaults } | { ok: false; alert: string; dialog: DocPropsDialog } {
  const c = checkDialog(d);
  if (!c.ok) return c;
  return { ok: true, defaults: { width: c.width, height: c.height, frameRate: c.fps, backgroundColor: opaqueColor(d.background), rulerUnits: d.unit, embedFonts: d.embedFonts } };
}

// ---- A vista ----

/**
 * A rolagem de um eixo depois de o palco mudar de tamanho: a mesma (o canto do palco fica parado na tela, como no original), presa à faixa nova.
 * `stagePx` é o tamanho novo do palco na tela.
 */
export function scrollAfterResize(scroll: number, view: number, stagePx: number, scale: number): number {
  return clampScroll(scroll, view, stagePx, scale);
}
