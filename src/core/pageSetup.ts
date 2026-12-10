// File > Page Setup: o Page Setup como dado do documento, a tabela de papéis, a área útil (Print e Match Printer) e a regra da janela.
// Puro e imutável.

import type { Box } from './geometry';
import type { Doc } from './document';
import { formatMeasureNumber, parseFrameRateText, parseMeasure, truncToTwip } from './documentProperties';
import { INTEGER_ALERT, MEASUREMENT_ALERT, NUMBER_ALERT, integerRangeAlert, numberRangeAlert } from './fieldAlerts';

export type PrintOrientation = 'portrait' | 'landscape';
export type PrintFrames = 'first' | 'all';
export type PrintLayout = 'actual' | 'fit' | 'boxes' | 'grid' | 'blank';

/** Polegadas, ≥ 0, cortadas em centésimos (0.126 → 0.12). */
export interface PageMargins {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export interface PageSetup {
  readonly margins: PageMargins;
  readonly centerH: boolean;
  readonly centerV: boolean;
  /** Um `PaperSize.name`. */
  readonly paper: string;
  readonly orientation: PrintOrientation;
  readonly frames: PrintFrames;
  readonly layout: PrintLayout;
  /** %, 10 a 1600, guardado em 1/65536 da fração (33.3 → 33.29925537109375, mostrado "33.2992553710938"). */
  readonly scale: number;
  /** Inteiro, 1 a 128. */
  readonly framesAcross: number;
  /** px (= pt na impressão), 0 a 288. */
  readonly frameMargin: number;
  readonly labelFrames: boolean;
}

/** Documento novo: A4, margens de 0.25 in, First Frame Only, Actual Size a 100 %. */
export const FACTORY_PAGE_SETUP: PageSetup = {
  margins: { left: 0.25, right: 0.25, top: 0.25, bottom: 0.25 },
  centerH: true,
  centerV: true,
  paper: 'A4',
  orientation: 'portrait',
  frames: 'first',
  layout: 'actual',
  scale: 100,
  framesAcross: 3,
  frameMargin: 9,
  labelFrames: false,
};

// ---- Papéis ----

/** Tamanho físico em pt, retrato: round(polegadas × 600) × 0.12 (o papel em pontos de 600 dpi: A4 = 595.32 × 841.92, Letter = 612 × 792). */
export interface PaperSize {
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

const inch = (w: number, h: number): readonly [number, number] => [w, h];
const mm = (w: number, h: number): readonly [number, number] => [w / 25.4, h / 25.4];
const dots = (v: number): number => Math.round(Math.round(v * 600) * 0.12 * 100) / 100;

/**
 * Os 84 papéis do Microsoft Print to PDF, na ordem e com o texto exato da lista do original (inclusive o espaço inicial dos " 10x15in").
 * Só A4 e Letter foram conferidos (MediaBox dos PDFs); o resto tem as medidas dos padrões.
 */
const PAPER_TABLE: readonly (readonly [string, readonly [number, number]])[] = [
  [' 10x15in', inch(10, 15)],
  [' 114x162mm', mm(114, 162)],
  [' 120x176mm', mm(120, 176)],
  [' 12x16in', inch(12, 16)],
  [' 13x22in', inch(13, 22)],
  [' 142x205mm', mm(142, 205)],
  [' 16x20in', inch(16, 20)],
  [' 17x24in', inch(17, 24)],
  [' 18x22in', inch(18, 22)],
  [' 20x30in', inch(20, 30)],
  [' 215x345mm', mm(215, 345)],
  [' 250x353mm', mm(250, 353)],
  [' 257x364mm', mm(257, 364)],
  [' 300x900mm', mm(300, 900)],
  [' 30x40in', inch(30, 40)],
  [' 324x458mm', mm(324, 458)],
  [' 353x500mm', mm(353, 500)],
  [' 364x515mm', mm(364, 515)],
  [' 458x648mm', mm(458, 648)],
  [' 500x707mm', mm(500, 707)],
  [' 515x728mm', mm(515, 728)],
  [' 648x917mm', mm(648, 917)],
  [' 707x1000mm', mm(707, 1000)],
  [' 917x1297mm', mm(917, 1297)],
  [' 98x148mm', mm(98, 148)],
  ['A2', mm(420, 594)],
  ['A3', mm(297, 420)],
  ['A4', mm(210, 297)],
  ['A5', mm(148, 210)],
  ['A6', mm(105, 148)],
  ['Architecture ASheet', inch(9, 12)],
  ['Architecture BSheet', inch(12, 18)],
  ['Architecture CSheet', inch(18, 24)],
  ['Architecture DSheet', inch(24, 36)],
  ['Architecture E1Sheet', inch(30, 42)],
  ['Architecture ESheet', inch(36, 48)],
  ['ASMEFSheet', inch(28, 40)],
  ['B4 (JIS)', mm(257, 364)],
  ['B5 (JIS)', mm(182, 257)],
  ['Business Card 2x 3 5', inch(2, 3.5)],
  ['Business Card 55x 85mm', mm(55, 85)],
  ['Business Card 55x 91mm', mm(55, 91)],
  ['C size sheet', inch(17, 22)],
  ['Credit Card', mm(54, 86)],
  ['D size sheet', inch(22, 34)],
  ['E size sheet', inch(34, 44)],
  ['English 14x 17', inch(14, 17)],
  ['English Photo L', inch(3.5, 5)],
  ['Envelope #10', inch(4.125, 9.5)],
  ['Envelope #9', inch(3.875, 8.875)],
  ['Envelope B5', mm(176, 250)],
  ['Envelope C4', mm(229, 324)],
  ['Envelope C5', mm(162, 229)],
  ['Envelope DL', mm(110, 220)],
  ['Envelope Monarch', inch(3.875, 7.5)],
  ['Executive', inch(7.25, 10.5)],
  ['ISOA0', mm(841, 1189)],
  ['ISOA1', mm(594, 841)],
  ['Japan Chou 40 Envelope', mm(90, 225)],
  ['Japan Envelope You #4', mm(105, 235)],
  ['Japan Kaku 4 Envelope', mm(197, 267)],
  ['Japan Kaku 5 Envelope', mm(190, 240)],
  ['Japan Kaku 8 Envelope', mm(119, 197)],
  ['Japan You 6 Envelope', mm(98, 190)],
  ['Japanese Envelope Chou #3', mm(120, 235)],
  ['Japanese Envelope Chou #4', mm(90, 205)],
  ['Japanese Envelope Kaku #2', mm(240, 332)],
  ['Japanese Envelope Kaku #3', mm(216, 277)],
  ['Japanese Postcard', mm(100, 148)],
  ['Legal', inch(8.5, 14)],
  ['Letter', inch(8.5, 11)],
  ['Metric Photo L', mm(89, 127)],
  ['North America 3x 5', inch(3, 5)],
  ['North America 4x 6', inch(4, 6)],
  ['North America 5x 7', inch(5, 7)],
  ['North America 5x 8', inch(5, 8)],
  ['North America 8x 10', inch(8, 10)],
  ['North America Super B', inch(13, 19)],
  ['Photo 10x 12', inch(10, 12)],
  ['Photo 4x 4', inch(4, 4)],
  ['Photo 5x 5', inch(5, 5)],
  ['Photo 89x 89mm', mm(89, 89)],
  ['Statement', inch(5.5, 8.5)],
  ['Tabloid', inch(11, 17)],
];

export const PAPER_SIZES: readonly PaperSize[] = PAPER_TABLE.map(([name, [w, h]]) => ({ name, width: dots(w), height: dots(h) }));

export const FRAMES_LIST: readonly { readonly label: string; readonly value: PrintFrames }[] = [
  { label: 'First Frame Only', value: 'first' },
  { label: 'All frames', value: 'all' },
];
export const LAYOUT_LIST: readonly { readonly label: string; readonly value: PrintLayout }[] = [
  { label: 'Actual Size', value: 'actual' },
  { label: 'Fit On One Page', value: 'fit' },
  { label: 'Storyboard - Boxes', value: 'boxes' },
  { label: 'Storyboard - Grid', value: 'grid' },
  { label: 'Storyboard - Blank', value: 'blank' },
];

const paperByName = (name: string): PaperSize => PAPER_SIZES.find((p) => p.name === name) ?? PAPER_SIZES.find((p) => p.name === 'A4')!;

// ---- No documento ----

export const pageSetupOf = (doc: Doc): PageSetup => doc.pageSetup ?? FACTORY_PAGE_SETUP;

const MARGIN_KEYS = ['left', 'right', 'top', 'bottom'] as const;
const FIELDS = ['centerH', 'centerV', 'paper', 'orientation', 'frames', 'layout', 'scale', 'framesAcross', 'frameMargin', 'labelFrames'] as const;
const sameMargins = (a: PageMargins, b: PageMargins): boolean => MARGIN_KEYS.every((k) => a[k] === b[k]);
const same = (a: PageSetup, b: PageSetup): boolean => sameMargins(a.margins, b.margins) && FIELDS.every((k) => a[k] === b[k]);

/** Grava; igual à fábrica tira a chave; o mesmo `doc` se nada muda (o App só marca o asterisco quando muda). */
export function setPageSetup(doc: Doc, s: PageSetup): Doc {
  if (same(pageSetupOf(doc), s)) return doc;
  if (same(FACTORY_PAGE_SETUP, s)) {
    const { pageSetup: _off, ...rest } = doc;
    return rest;
  }
  return { ...doc, pageSetup: s };
}

/** O documento que o Desfazer/Refazer/History devolveu, com o Page Setup de agora (não é passo, como keepPublishSettings). */
export function keepPageSetup(present: Doc, restored: Doc): Doc {
  return setPageSetup(restored, pageSetupOf(present));
}

// ---- Arquivo .nfl ----

/** Só os campos diferentes da fábrica (margins inteiro se alguma margem difere); null = todos iguais. */
export function pageSetupToJson(s: PageSetup): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  if (!sameMargins(s.margins, FACTORY_PAGE_SETUP.margins)) out.margins = { ...s.margins };
  for (const k of FIELDS) if (s[k] !== FACTORY_PAGE_SETUP[k]) out[k] = s[k];
  return Object.keys(out).length ? out : null;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Sobre a fábrica; campo de tipo/valor inválido (papel desconhecido, fora de faixa) → { error } com o campo (o nfl.ts vira arquivo danificado). */
export function readPageSetup(raw: unknown): PageSetup | { readonly error: string } {
  if (raw === undefined) return FACTORY_PAGE_SETUP;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { error: 'pageSetup must be an object' };
  const o = raw as Record<string, unknown>;
  const out: Record<string, unknown> = { ...FACTORY_PAGE_SETUP };
  for (const [k, v] of Object.entries(o)) {
    const fail = (what: string) => ({ error: `pageSetup.${k} ${what}` });
    switch (k) {
      case 'margins': {
        if (typeof v !== 'object' || v === null || Array.isArray(v)) return fail('must be an object');
        const m: Record<string, number> = { ...FACTORY_PAGE_SETUP.margins };
        for (const side of MARGIN_KEYS) {
          const x = (v as Record<string, unknown>)[side];
          if (x === undefined) continue;
          if (!isNum(x) || x < 0 || x > 1000) return { error: `pageSetup.margins.${side} must be a number from 0 to 1000` };
          m[side] = x;
        }
        out.margins = m;
        break;
      }
      case 'centerH':
      case 'centerV':
      case 'labelFrames':
        if (typeof v !== 'boolean') return fail('must be true or false');
        out[k] = v;
        break;
      case 'paper':
        if (typeof v !== 'string' || !PAPER_SIZES.some((p) => p.name === v)) return fail('is not a known paper');
        out[k] = v;
        break;
      case 'orientation':
        if (v !== 'portrait' && v !== 'landscape') return fail('is not one of the known values');
        out[k] = v;
        break;
      case 'frames':
        if (!FRAMES_LIST.some((f) => f.value === v)) return fail('is not one of the known values');
        out[k] = v;
        break;
      case 'layout':
        if (!LAYOUT_LIST.some((f) => f.value === v)) return fail('is not one of the known values');
        out[k] = v;
        break;
      case 'scale':
        if (!isNum(v) || v < 10 || v > 1600) return fail('must be a number from 10 to 1600');
        out[k] = v;
        break;
      case 'framesAcross':
        if (!isNum(v) || !Number.isInteger(v) || v < 1 || v > 128) return fail('must be a whole number from 1 to 128');
        out[k] = v;
        break;
      case 'frameMargin':
        if (!isNum(v) || v < 0 || v > 288) return fail('must be a number from 0 to 288');
        out[k] = v;
        break;
      default:
        break; // campo de um Flush mais novo
    }
  }
  return same(out as unknown as PageSetup, FACTORY_PAGE_SETUP) ? FACTORY_PAGE_SETUP : (out as unknown as PageSetup);
}

// ---- Área útil ----

const oriented = (paper: string, orientation: PrintOrientation): { width: number; height: number } => {
  const p = paperByName(paper);
  return orientation === 'landscape' ? { width: p.height, height: p.width } : { width: p.width, height: p.height };
};

/** O papel orientado, em pt (paisagem troca largura e altura). */
export function paperOf(s: PageSetup): { readonly width: number; readonly height: number } {
  return oriented(s.paper, s.orientation);
}

/** O retângulo entre as margens, em pt a partir do canto de cima à esquerda do papel orientado. */
export function printableArea(s: PageSetup): Box {
  const p = paperOf(s);
  return { minX: s.margins.left * 72, minY: s.margins.top * 72, maxX: p.width - s.margins.right * 72, maxY: p.height - s.margins.bottom * 72 };
}

/** Match Printer: largura e altura de printableArea em px (1 pt = 1 px), cada uma truncToTwip (A4 0.25 → 559.3 × 805.9). */
export function printableSize(s: PageSetup): { readonly width: number; readonly height: number } {
  const a = printableArea(s);
  return { width: truncToTwip(a.maxX - a.minX), height: truncToTwip(a.maxY - a.minY) };
}

// ---- A janela ----

export type PageSetupText = 'left' | 'right' | 'top' | 'bottom' | 'scale' | 'framesAcross' | 'frameMargin';
export interface PageSetupDialog {
  readonly text: Readonly<Record<PageSetupText, string>>;
  readonly centerH: boolean;
  readonly centerV: boolean;
  readonly paper: string;
  readonly orientation: PrintOrientation;
  readonly frames: PrintFrames;
  readonly layout: PrintLayout;
  readonly labelFrames: boolean;
}

/** Textos: margens com até 2 casas ("0.25", "0", "1"), Scale com 15 algarismos sem zeros ("100", "33.2992553710938"), "N px" no Frame margin. */
export function openPageSetupDialog(s: PageSetup): PageSetupDialog {
  return {
    text: {
      left: formatMeasureNumber(s.margins.left),
      right: formatMeasureNumber(s.margins.right),
      top: formatMeasureNumber(s.margins.top),
      bottom: formatMeasureNumber(s.margins.bottom),
      scale: String(Number(s.scale.toPrecision(15))),
      framesAcross: String(s.framesAcross),
      frameMargin: `${formatMeasureNumber(s.frameMargin)} px`,
    },
    centerH: s.centerH,
    centerV: s.centerV,
    paper: s.paper,
    orientation: s.orientation,
    frames: s.frames,
    layout: s.layout,
    labelFrames: s.labelFrames,
  };
}

/** Os campos do Layout que aparecem: actual → scale; fit → nenhum; boxes/grid/blank → framesAcross, frameMargin, labelFrames. */
export function pageSetupFieldsShown(layout: PrintLayout): readonly ('scale' | 'framesAcross' | 'frameMargin' | 'labelFrames')[] {
  if (layout === 'actual') return ['scale'];
  if (layout === 'fit') return [];
  return ['framesAcross', 'frameMargin', 'labelFrames'];
}

export const PAGE_SETUP_ALERTS = {
  margins: 'The margins cross each other or go past the paper.\nChange the margin size.',
  scaleRange: numberRangeAlert('10', '1600'),
  scaleNumber: NUMBER_ALERT,
  acrossRange: integerRangeAlert('1', '128'),
  acrossInteger: INTEGER_ALERT,
  frameMarginRange: numberRangeAlert('0.00', '288.00 px'),
  frameMarginInvalid: MEASUREMENT_ALERT,
} as const;

/** Margem: o número do começo do texto (sem número ou negativo = 0), unidade ignorada, cortado em centésimos. */
function parseMargin(text: string): number {
  const n = parseFrameRateText(text);
  if (n === null || n < 0) return 0;
  return Math.floor(n * 100 + 1e-9) / 100;
}

/**
 * O OK. Margens: o número do começo do texto (sem número ou negativo = 0; unidade ignorada: "1 cm" = 1), cortado em centésimos;
 * sobreposição/fora do papel = aviso margins. Scale: número (senão scaleNumber), 10..1600 (scaleRange), guardado em 1/65536.
 * Frames across: inteiro (acrossInteger), 1..128 (acrossRange). Frame margin: parseMeasure(texto, 'pixels') (null = frameMarginInvalid),
 * 0..288 px (frameMarginRange). Ordem: margens, Scale, Frames across, Frame margin; só os campos mostrados pelo Layout são conferidos e
 * gravados (os escondidos ficam com o valor do documento). Aviso → { ok: false } com a janela como está (o texto errado fica).
 */
export function confirmPageSetup(d: PageSetupDialog, current: PageSetup): { ok: true; setup: PageSetup } | { ok: false; alert: string; dialog: PageSetupDialog } {
  const bad = (alert: string) => ({ ok: false as const, alert, dialog: d });
  const margins: PageMargins = { left: parseMargin(d.text.left), right: parseMargin(d.text.right), top: parseMargin(d.text.top), bottom: parseMargin(d.text.bottom) };
  const paper = oriented(d.paper, d.orientation);
  if (margins.left + margins.right >= paper.width / 72 || margins.top + margins.bottom >= paper.height / 72) return bad(PAGE_SETUP_ALERTS.margins);

  const shown = pageSetupFieldsShown(d.layout);
  let scale = current.scale;
  let framesAcross = current.framesAcross;
  let frameMargin = current.frameMargin;
  if (shown.includes('scale')) {
    const n = parseFrameRateText(d.text.scale);
    if (n === null) return bad(PAGE_SETUP_ALERTS.scaleNumber);
    if (n < 10 || n > 1600) return bad(PAGE_SETUP_ALERTS.scaleRange);
    scale = (Math.round((n / 100) * 65536) / 65536) * 100;
  }
  if (shown.includes('framesAcross')) {
    const n = parseFrameRateText(d.text.framesAcross);
    if (n === null || !Number.isInteger(n)) return bad(PAGE_SETUP_ALERTS.acrossInteger);
    if (n < 1 || n > 128) return bad(PAGE_SETUP_ALERTS.acrossRange);
    framesAcross = n;
  }
  if (shown.includes('frameMargin')) {
    const px = parseMeasure(d.text.frameMargin, 'pixels');
    if (px === null) return bad(PAGE_SETUP_ALERTS.frameMarginInvalid);
    if (px < 0 || px > 288) return bad(PAGE_SETUP_ALERTS.frameMarginRange);
    frameMargin = px;
  }
  return {
    ok: true,
    setup: {
      margins,
      centerH: d.centerH,
      centerV: d.centerV,
      paper: d.paper,
      orientation: d.orientation,
      frames: d.frames,
      layout: d.layout,
      scale,
      framesAcross,
      frameMargin,
      labelFrames: shown.includes('labelFrames') ? d.labelFrames : current.labelFrames,
    },
  };
}
