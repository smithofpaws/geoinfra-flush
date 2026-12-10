// Edit Snapping: os valores avançados do Snap Align no documento (Stage border, Object spacing, centros) e a janela Edit Snapping.
// Como o original (WIN 10,0,2,566). Puro e imutável: o `App` liga os cinco estados ao menu.

import type { Doc, SnapAlignSettings } from './document';
import { DOCPROPS_ALERTS, formatMeasure, parseMeasure } from './documentProperties';
import { gridSettingsOf, setGridSettings } from './grid';
import { guideSettingsOf, setGuideSettings } from './guides';
import { numberRangeAlert } from './fieldAlerts';

export type { SnapAlignSettings } from './document';

/** De fábrica: 0 px, 0 e 0, centros desmarcados. */
export const FACTORY_SNAP_ALIGN_SETTINGS: SnapAlignSettings = { stageBorder: 0, spacingH: 0, spacingV: 0, hCenter: false, vCenter: false };

/** Os campos são inteiros em px de 0 a 1440 (truncados). */
export const SNAP_ALIGN_FIELD_RANGE = { min: 0, max: 1440 } as const;

export const snapAlignSettingsOf = (doc: Doc): SnapAlignSettings => doc.snapAlignSettings ?? FACTORY_SNAP_ALIGN_SETTINGS;

export const sameSnapAlignSettings = (a: SnapAlignSettings, b: SnapAlignSettings): boolean =>
  a.stageBorder === b.stageBorder && a.spacingH === b.spacingH && a.spacingV === b.spacingV && a.hCenter === b.hCenter && a.vCenter === b.vCenter;

/** Grava os valores; igual à fábrica some do objeto. Mesmo objeto se nada muda. */
export function setSnapAlignSettings(doc: Doc, s: SnapAlignSettings): Doc {
  if (sameSnapAlignSettings(s, snapAlignSettingsOf(doc))) return doc;
  if (sameSnapAlignSettings(s, FACTORY_SNAP_ALIGN_SETTINGS)) {
    const { snapAlignSettings: _factory, ...rest } = doc;
    return rest;
  }
  return { ...doc, snapAlignSettings: s };
}

// ---- A janela ----

/** As cinco caixas do submenu View > Snapping (o mesmo estado do menu). */
export interface SnappingFlags {
  readonly snapAlign: boolean;
  readonly grid: boolean;
  readonly guides: boolean;
  readonly pixels: boolean;
  readonly objects: boolean;
}

export interface EditSnappingDialog {
  readonly flags: SnappingFlags;
  readonly stageBorder: string;
  readonly spacingH: string;
  readonly spacingV: string;
  readonly hCenter: boolean;
  readonly vCenter: boolean;
  /** Advanced (true) ou Basic; preferência do programa, a janela abre no último. */
  readonly advanced: boolean;
}

export const SNAPPING_ALERTS = {
  range: numberRangeAlert(SNAP_ALIGN_FIELD_RANGE.min.toFixed(2), `${SNAP_ALIGN_FIELD_RANGE.max.toFixed(2)} px`),
  // Getter: o documentProperties entra num ciclo de imports (via nfl) e ainda não existe quando este módulo é avaliado.
  get invalid(): string {
    return DOCPROPS_ALERTS.invalidMeasure;
  },
} as const;

export function openEditSnapping(flags: SnappingFlags, align: SnapAlignSettings, advanced: boolean): EditSnappingDialog {
  return {
    flags,
    stageBorder: formatMeasure(align.stageBorder, 'pixels'),
    spacingH: formatMeasure(align.spacingH, 'pixels'),
    spacingV: formatMeasure(align.spacingV, 'pixels'),
    hCenter: align.hCenter,
    vCenter: align.vCenter,
    advanced,
  };
}

/** parseMeasure(text, 'pixels') → Math.trunc → faixa 0..1440 (testada depois do truncamento: -0.5 vale 0). */
export function checkSnapAlignField(text: string): { readonly ok: true; readonly px: number } | { readonly ok: false; readonly alert: string } {
  const px = parseMeasure(text, 'pixels');
  if (px === null) return { ok: false, alert: SNAPPING_ALERTS.invalid };
  const t = Math.trunc(px + 1e-9 * Math.sign(px)) + 0;
  if (t < SNAP_ALIGN_FIELD_RANGE.min || t > SNAP_ALIGN_FIELD_RANGE.max) return { ok: false, alert: SNAPPING_ALERTS.range };
  return { ok: true, px: t };
}

type Confirmed =
  | { readonly ok: true; readonly flags: SnappingFlags; readonly align: SnapAlignSettings }
  | { readonly ok: false; readonly alert: string; readonly field: 'stageBorder' | 'spacingH' | 'spacingV' };

/** OK (e Save Default): confere Stage border, Horizontal e Vertical, nessa ordem, também no modo básico (os campos escondidos têm o valor de antes). */
export function confirmEditSnapping(d: EditSnappingDialog): Confirmed {
  const border = checkSnapAlignField(d.stageBorder);
  if (!border.ok) return { ok: false, alert: border.alert, field: 'stageBorder' };
  const h = checkSnapAlignField(d.spacingH);
  if (!h.ok) return { ok: false, alert: h.alert, field: 'spacingH' };
  const v = checkSnapAlignField(d.spacingV);
  if (!v.ok) return { ok: false, alert: v.alert, field: 'spacingV' };
  return { ok: true, flags: d.flags, align: { stageBorder: border.px, spacingH: h.px, spacingV: v.px, hCenter: d.hCenter, vCenter: d.vCenter } };
}

/** A parte do documento do OK: Snap to grid (gridSettings.snap), Snap to Guides (guideSettings.snap) e os valores avançados. Snap Align, Pixels e Objects são do App. */
export function applySnappingToDocument(doc: Doc, flags: SnappingFlags, align: SnapAlignSettings): Doc {
  const withGrid = setGridSettings(doc, { ...gridSettingsOf(doc), snap: flags.grid });
  const withGuides = setGuideSettings(withGrid, { ...guideSettingsOf(withGrid), snap: flags.guides });
  return setSnapAlignSettings(withGuides, align);
}
