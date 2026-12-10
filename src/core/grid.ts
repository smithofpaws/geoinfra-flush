// Grade e Snap to Grid: o modelo da grade, as linhas que o palco desenha, a grade de pixels, o snap montado a partir do documento
// e a janela Edit Grid. Como o original (WIN 10,0,2,566). Puro e imutável: o `StageArea` só
// desenha e converte o mouse; nenhum gesto daqui é passo de Desfazer nem linha do History.
// Todas recebem e devolvem o documento RAIZ (como guides.ts).

import { canonicalColor } from './color';
import type { Doc, GridAccuracy, GridSettings } from './document';
import { DOCPROPS_ALERTS, formatMeasure, parseMeasure, truncToTwip } from './documentProperties';
import type { Box, Point } from './geometry';
import type { GridSnap } from './snap';
import { numberRangeAlert } from './fieldAlerts';

export type { GridAccuracy, GridSettings } from './document';

// ---- Valores ----

/** De fábrica: #949494, tudo desmarcado, 10 × 10 px, Normal. */
export const FACTORY_GRID_SETTINGS: GridSettings = { color: '#949494', show: false, snap: false, horizontal: 10, vertical: 10, accuracy: 'normal' };

/** Na ordem da lista do original; `px` = gruda se a distância de tela num eixo é menor; null = Always Snap. */
export const GRID_ACCURACY_ITEMS: readonly { readonly id: GridAccuracy; readonly label: string; readonly px: number | null }[] = [
  { id: 'mustBeClose', label: 'Must be close', px: 4 },
  { id: 'normal', label: 'Normal', px: 10 },
  { id: 'canBeDistant', label: 'Can be distant', px: 16 },
  { id: 'alwaysSnap', label: 'Always Snap', px: null },
];

export const GRID_SPACING_RANGE = { min: 1, max: 288 } as const;

export const gridSettingsOf = (doc: Doc): GridSettings => doc.gridSettings ?? FACTORY_GRID_SETTINGS;

export const sameGridSettings = (a: GridSettings, b: GridSettings): boolean =>
  a.color === b.color && a.show === b.show && a.snap === b.snap && a.horizontal === b.horizontal && a.vertical === b.vertical && a.accuracy === b.accuracy;

/** Grava os valores (cor na forma canônica; inválida volta à de fábrica); igual à fábrica some do objeto. Mesmo objeto se nada muda. */
export function setGridSettings(doc: Doc, s: GridSettings): Doc {
  const color = canonicalColor(s.color) ?? FACTORY_GRID_SETTINGS.color;
  const next = color === s.color ? s : { ...s, color };
  if (sameGridSettings(next, gridSettingsOf(doc))) return doc;
  if (sameGridSettings(next, FACTORY_GRID_SETTINGS)) {
    const { gridSettings: _factory, ...rest } = doc;
    return rest;
  }
  return { ...doc, gridSettings: next };
}

// ---- Desfazer ----

/** O Desfazer não mexe na grade nem nos valores avançados da Edit Snapping: `restored` com os de `present`. Mesmo objeto se igual. */
export function keepGrid(present: Doc, restored: Doc): Doc {
  let doc = setGridSettings(restored, gridSettingsOf(present));
  const a = present.snapAlignSettings;
  const b = doc.snapAlignSettings;
  const same = a === b || (!!a && !!b && a.stageBorder === b.stageBorder && a.spacingH === b.spacingH && a.spacingV === b.spacingV && a.hCenter === b.hCenter && a.vCenter === b.vCenter);
  if (!same) {
    if (a) doc = { ...doc, snapAlignSettings: a };
    else {
      const { snapAlignSettings: _none, ...rest } = doc;
      doc = rest;
    }
  }
  return doc;
}

/** O que cada gesto da grade faz com o "*" do documento. Nenhum grava passo nem linha do History. */
export type GridGesture = 'showGrid' | 'snapToGrid' | 'snapToPixels' | 'snapAlign' | 'gridOk' | 'snappingOk';

export const GRID_GESTURE_MARKS_CHANGED: Readonly<Record<GridGesture, boolean>> = {
  showGrid: false,
  snapToGrid: false,
  snapToPixels: false,
  snapAlign: false,
  // O OK marca também sem mudança nenhuma.
  gridOk: true,
  snappingOk: true,
};

// ---- As linhas na tela ----

interface StageSize {
  readonly width: number;
  readonly height: number;
}

/** Os índices k (inteiros) de k·step (em twips) dentro de [lo, hi] (px), de `from` até o limite `max` (twips; `strict`: k·step < max). */
function steps(stepTwips: number, maxTwips: number, strict: boolean, lo: number | undefined, hi: number | undefined): number[] {
  const out: number[] = [];
  if (stepTwips <= 0) return out;
  const last = strict ? Math.ceil(maxTwips / stepTwips) - 1 : Math.floor(maxTwips / stepTwips);
  let from = 1;
  let to = last;
  if (lo !== undefined) from = Math.max(from, Math.ceil(lo * 20 / stepTwips - 1e-9));
  if (hi !== undefined) to = Math.min(to, Math.floor(hi * 20 / stepTwips + 1e-9));
  for (let k = from; k <= to; k++) out.push((k * stepTwips) / 20);
  return out;
}

/**
 * As linhas da grade em px do palco: verticais k·H (k ≥ 1, k·H ≤ largura: a da borda direita aparece), horizontais k·V (k ≥ 1, k·V < altura: a
 * da borda de baixo não); só as que caem em `visible` (px do palco), se dado (zoom de 100% e de 50%).
 */
export function gridLines(
  s: Pick<GridSettings, 'horizontal' | 'vertical'>,
  stage: StageSize,
  visible?: Box,
): { readonly vertical: readonly number[]; readonly horizontal: readonly number[] } {
  return {
    vertical: steps(Math.round(s.horizontal * 20), Math.round(stage.width * 20), false, visible?.minX, visible?.maxX),
    horizontal: steps(Math.round(s.vertical * 20), Math.round(stage.height * 20), true, visible?.minY, visible?.maxY),
  };
}

/** A grade de pixels: a partir de 400% e só com o Snap to Pixels (grid-pixels-399/400). `zoom` em porcentagem, como o zoom da vista (400 = 400%). */
export const PIXEL_GRID_MIN_ZOOM = 400;
export const showsPixelGrid = (zoom: number, snapToPixels: boolean): boolean => snapToPixels && zoom >= PIXEL_GRID_MIN_ZOOM - 1e-9;

/** Uma linha por pixel do documento, da borda do palco: x = 0..largura, y = 0..altura, recortadas por `visible`. */
export function pixelGridLines(stage: StageSize, visible?: Box): { readonly vertical: readonly number[]; readonly horizontal: readonly number[] } {
  const range = (max: number, lo: number | undefined, hi: number | undefined): number[] => {
    const out: number[] = [];
    const from = Math.max(0, lo === undefined ? 0 : Math.ceil(lo - 1e-9));
    const to = Math.min(Math.floor(max + 1e-9), hi === undefined ? Infinity : Math.floor(hi + 1e-9));
    for (let v = from; v <= to; v++) out.push(v);
    return out;
  };
  return { vertical: range(stage.width, visible?.minX, visible?.maxX), horizontal: range(stage.height, visible?.minY, visible?.maxY) };
}

/** O Snap to Grid de um gesto: null com Snap to grid desligado (vale com a grade escondida). `origin` = o canto do palco na vista; raio = px × `pixel`. */
export function gridSnapOf(s: GridSettings, origin: Point, pixel: number): GridSnap | null {
  if (!s.snap) return null;
  const px = GRID_ACCURACY_ITEMS.find((i) => i.id === s.accuracy)!.px;
  return { origin, horizontal: s.horizontal, vertical: s.vertical, radius: px === null ? null : px * pixel };
}

// ---- Janela Edit Grid ----

export interface GridDialog {
  readonly color: string;
  readonly show: boolean;
  readonly snap: boolean;
  /** O texto dos dois campos ("10 px", "17.35 px"): só vira número no OK. */
  readonly horizontal: string;
  readonly vertical: string;
  readonly accuracy: GridAccuracy;
}

export const GRID_ALERTS = {
  range: numberRangeAlert(GRID_SPACING_RANGE.min.toFixed(2), `${GRID_SPACING_RANGE.max.toFixed(2)} px`),
  // Getter: o documentProperties entra num ciclo de imports (via nfl) e ainda não existe quando este módulo é avaliado.
  get invalid(): string {
    return DOCPROPS_ALERTS.invalidMeasure;
  },
} as const;

export function openGridDialog(doc: Doc): GridDialog {
  const s = gridSettingsOf(doc);
  return { color: s.color, show: s.show, snap: s.snap, horizontal: formatMeasure(s.horizontal, 'pixels'), vertical: formatMeasure(s.vertical, 'pixels'), accuracy: s.accuracy };
}

/** parseMeasure(text, 'pixels') → truncToTwip → faixa 1..288 depois do truncamento (288.01 vale 288; 0.99 vira 0.95 e é recusado). */
export function checkGridSpacing(text: string): { readonly ok: true; readonly px: number } | { readonly ok: false; readonly alert: string } {
  const px = parseMeasure(text, 'pixels');
  if (px === null) return { ok: false, alert: GRID_ALERTS.invalid };
  const t = truncToTwip(px);
  if (t < GRID_SPACING_RANGE.min || t > GRID_SPACING_RANGE.max) return { ok: false, alert: GRID_ALERTS.range };
  return { ok: true, px: t };
}

type Checked = { readonly ok: true; readonly horizontal: number; readonly vertical: number } | { readonly ok: false; readonly alert: string; readonly field: 'horizontal' | 'vertical' };

/** ↔ e depois ↕: o primeiro recusado dá o aviso e o campo. */
function checkFields(d: GridDialog): Checked {
  const h = checkGridSpacing(d.horizontal);
  if (!h.ok) return { ok: false, alert: h.alert, field: 'horizontal' };
  const v = checkGridSpacing(d.vertical);
  if (!v.ok) return { ok: false, alert: v.alert, field: 'vertical' };
  return { ok: true, horizontal: h.px, vertical: v.px };
}

/** OK: confere ↔ e depois ↕; aceito, grava. Recusado: o aviso e o campo, documento intocado (a janela fica aberta). Cancel e Esc: o chamador só fecha. */
export function confirmGridDialog(
  doc: Doc,
  d: GridDialog,
): { readonly ok: true; readonly doc: Doc } | { readonly ok: false; readonly alert: string; readonly field: 'horizontal' | 'vertical' } {
  const c = checkFields(d);
  if (!c.ok) return c;
  return { ok: true, doc: setGridSettings(doc, { color: d.color, show: d.show, snap: d.snap, horizontal: c.horizontal, vertical: c.vertical, accuracy: d.accuracy }) };
}

/** Save Default: tudo menos Snap to grid (é do programa: fica o último escolhido); os campos conferidos como no OK. */
export type GridDefaults = Omit<GridSettings, 'snap'>;

export function gridDialogDefaults(
  d: GridDialog,
): { readonly ok: true; readonly defaults: GridDefaults } | { readonly ok: false; readonly alert: string; readonly field: 'horizontal' | 'vertical' } {
  const c = checkFields(d);
  if (!c.ok) return c;
  return { ok: true, defaults: { color: canonicalColor(d.color) ?? FACTORY_GRID_SETTINGS.color, show: d.show, horizontal: c.horizontal, vertical: c.vertical, accuracy: d.accuracy } };
}

/** O documento novo: o Save Default e o último Snap to grid escolhido (menu, atalho ou janelas). */
export const newDocumentGrid = (defaults: GridDefaults, lastSnap: boolean): GridSettings => ({ ...defaults, snap: lastSnap });
