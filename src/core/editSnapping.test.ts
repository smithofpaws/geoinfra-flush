// A janela Edit Snapping e os valores avançados do Snap Align no documento.
import { describe, expect, it } from 'vitest';
import { createDocument } from './document';
import {
  FACTORY_SNAP_ALIGN_SETTINGS,
  SNAPPING_ALERTS,
  SNAP_ALIGN_FIELD_RANGE,
  applySnappingToDocument,
  checkSnapAlignField,
  confirmEditSnapping,
  openEditSnapping,
  setSnapAlignSettings,
  snapAlignSettingsOf,
  type SnappingFlags,
} from './editSnapping';
import { FACTORY_GRID_SETTINGS, gridSettingsOf, setGridSettings } from './grid';
import { FACTORY_GUIDE_SETTINGS, guideSettingsOf } from './guides';

const FLAGS: SnappingFlags = { snapAlign: true, grid: false, guides: true, pixels: false, objects: true };

describe('Edit Snapping', () => {
  it('checkSnapAlignField: inteiros 0 a 1440 truncados (0.5 → 0, 1.5 → 1); -1 e abc avisam', () => {
    const px = (t: string) => {
      const r = checkSnapAlignField(t);
      return r.ok ? r.px : r.alert;
    };
    expect(SNAP_ALIGN_FIELD_RANGE).toEqual({ min: 0, max: 1440 });
    expect(px('0')).toBe(0);
    expect(px('0.5')).toBe(0);
    expect(px('1.5')).toBe(1);
    expect(px('288')).toBe(288);
    expect(px('289')).toBe(289);
    expect(px('1000')).toBe(1000);
    expect(px('1440')).toBe(1440);
    expect(px('10 px')).toBe(10);
    // A faixa é testada depois do truncamento (-0.5 → 0 aceito).
    expect(px('-0.5')).toBe(0);
    expect(px('-1')).toBe(SNAPPING_ALERTS.range);
    expect(px('1441')).toBe(SNAPPING_ALERTS.range);
    expect(SNAPPING_ALERTS.range).toBe('Type a number from 0.00 to 1440.00 px.');
    expect(px('abc')).toBe(SNAPPING_ALERTS.invalid);
  });

  it('openEditSnapping, confirmEditSnapping e applySnappingToDocument: as cinco caixas são o estado do menu, os valores avançados vão ao documento, aviso mantém a janela', () => {
    const doc = createDocument();
    const d = openEditSnapping(FLAGS, snapAlignSettingsOf(doc), false);
    // Fábrica: Align, Guides e Objects ligados; 0, 0 e 0; centros desmarcados; Basic.
    expect(d).toEqual({ flags: FLAGS, stageBorder: '0 px', spacingH: '0 px', spacingV: '0 px', hCenter: false, vCenter: false, advanced: false });
    const r = confirmEditSnapping({ ...d, flags: { ...FLAGS, grid: true, pixels: true, guides: false }, stageBorder: '7', spacingH: '10', spacingV: '12', hCenter: true });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.flags).toEqual({ snapAlign: true, grid: true, guides: false, pixels: true, objects: true });
      expect(r.align).toEqual({ stageBorder: 7, spacingH: 10, spacingV: 12, hCenter: true, vCenter: false });
      const out = applySnappingToDocument(doc, r.flags, r.align);
      expect(out.gridSettings).toEqual({ ...FACTORY_GRID_SETTINGS, snap: true });
      expect(guideSettingsOf(out)).toEqual({ ...FACTORY_GUIDE_SETTINGS, snap: false });
      expect(out.snapAlignSettings).toEqual(r.align);
      // Reabrindo, os três campos mostram o que o documento guarda.
      expect(openEditSnapping(r.flags, snapAlignSettingsOf(out), true)).toMatchObject({ stageBorder: '7 px', spacingH: '10 px', spacingV: '12 px', hCenter: true, advanced: true });
      // Tudo de fábrica de novo: os campos somem do documento.
      const back = applySnappingToDocument(out, FLAGS, FACTORY_SNAP_ALIGN_SETTINGS);
      expect('gridSettings' in back).toBe(false);
      expect('guideSettings' in back).toBe(false);
      expect('snapAlignSettings' in back).toBe(false);
    }
    // O OK sem nenhuma mudança devolve o mesmo documento.
    const same = confirmEditSnapping(d);
    expect(same.ok && applySnappingToDocument(doc, same.flags, same.align)).toBe(doc);
    // Os avisos: Stage border, depois Horizontal, depois Vertical; também no modo básico.
    expect(confirmEditSnapping({ ...d, stageBorder: '-1', spacingH: 'abc' })).toEqual({ ok: false, alert: SNAPPING_ALERTS.range, field: 'stageBorder' });
    expect(confirmEditSnapping({ ...d, spacingH: 'abc', spacingV: '-1' })).toEqual({ ok: false, alert: SNAPPING_ALERTS.invalid, field: 'spacingH' });
    expect(confirmEditSnapping({ ...d, spacingV: '2000' })).toEqual({ ok: false, alert: SNAPPING_ALERTS.range, field: 'spacingV' });
  });

  it('setSnapAlignSettings: a fábrica some do objeto e o mesmo objeto se nada muda', () => {
    const doc = createDocument();
    expect(snapAlignSettingsOf(doc)).toBe(FACTORY_SNAP_ALIGN_SETTINGS);
    expect(setSnapAlignSettings(doc, FACTORY_SNAP_ALIGN_SETTINGS)).toBe(doc);
    const a = setSnapAlignSettings(doc, { ...FACTORY_SNAP_ALIGN_SETTINGS, vCenter: true });
    expect(a.snapAlignSettings).toEqual({ ...FACTORY_SNAP_ALIGN_SETTINGS, vCenter: true });
    expect(setSnapAlignSettings(a, { ...FACTORY_SNAP_ALIGN_SETTINGS, vCenter: true })).toBe(a);
    expect('snapAlignSettings' in setSnapAlignSettings(a, FACTORY_SNAP_ALIGN_SETTINGS)).toBe(false);
    expect(doc.snapAlignSettings).toBeUndefined();
    // O grid snap continua o do documento: Snap to grid ligado pelo OK vai para o mesmo campo do menu.
    expect(gridSettingsOf(setGridSettings(doc, { ...FACTORY_GRID_SETTINGS, snap: true })).snap).toBe(true);
  });
});
