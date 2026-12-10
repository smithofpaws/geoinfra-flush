// A grade e a janela Edit Grid: o modelo, as linhas que o palco desenha, a grade de pixels, o snap pelo documento, o Desfazer e a
// janela.
import { describe, expect, it } from 'vitest';
import { createDocument, setFrameContent } from './document';
import { exportSource } from './exportImage';
import {
  FACTORY_GRID_SETTINGS,
  GRID_ACCURACY_ITEMS,
  GRID_ALERTS,
  GRID_GESTURE_MARKS_CHANGED,
  PIXEL_GRID_MIN_ZOOM,
  checkGridSpacing,
  confirmGridDialog,
  gridDialogDefaults,
  gridLines,
  gridSettingsOf,
  gridSnapOf,
  keepGrid,
  newDocumentGrid,
  openGridDialog,
  pixelGridLines,
  setGridSettings,
  showsPixelGrid,
  type GridDialog,
} from './grid';
import { FACTORY_SNAP_ALIGN_SETTINGS, setSnapAlignSettings } from './editSnapping';
import { lineShape, mergeShapes, rectangleShape } from './shape';
import { buildSwfMovie } from './swfMovie';

describe('gridLines', () => {
  const stage = { width: 550, height: 400 };
  it('gridLines: k·H e k·V a partir do canto, sem linha em 0, x = largura sim e y = altura não, recortadas pelo visível', () => {
    const g = gridLines({ horizontal: 10, vertical: 10 }, stage);
    expect(g.vertical[0]).toBe(10);
    expect(g.vertical).toHaveLength(55);
    expect(g.vertical.at(-1)).toBe(550);
    expect(g.horizontal[0]).toBe(10);
    expect(g.horizontal).toHaveLength(39);
    expect(g.horizontal.at(-1)).toBe(390);
    expect(g.vertical).not.toContain(0);
    expect(g.horizontal).not.toContain(0);
    // Só as do visível (inclusive nas pontas).
    const v = gridLines({ horizontal: 10, vertical: 10 }, stage, { minX: 95, minY: 205, maxX: 120, maxY: 230 });
    expect(v.vertical).toEqual([100, 110, 120]);
    expect(v.horizontal).toEqual([210, 220, 230]);
    // O visível fora do palco não traz linha.
    const out = gridLines({ horizontal: 10, vertical: 10 }, stage, { minX: -50, minY: -50, maxX: -1, maxY: -1 });
    expect(out.vertical).toEqual([]);
    expect(out.horizontal).toEqual([]);
  });
  it('gridLines 50 × 30: ↔ é a distância das verticais e ↕ a das horizontais', () => {
    const g = gridLines({ horizontal: 50, vertical: 30 }, stage);
    expect(g.vertical.slice(0, 3)).toEqual([50, 100, 150]);
    expect(g.vertical).toHaveLength(11);
    expect(g.horizontal.slice(0, 3)).toEqual([30, 60, 90]);
    // 400 / 30 = 13,33: a última é 390.
    expect(g.horizontal.at(-1)).toBe(390);
  });
  it('espaçamento não inteiro no twip (12.35): sem o resto do ponto flutuante', () => {
    const g = gridLines({ horizontal: 12.35, vertical: 1 }, { width: 50, height: 5 });
    expect(g.vertical).toEqual([12.35, 24.7, 37.05, 49.4]);
    expect(g.horizontal).toEqual([1, 2, 3, 4]);
  });
  it('espaçamento de 1 px: só as linhas do visível, sem limite de densidade', () => {
    const g = gridLines({ horizontal: 1, vertical: 1 }, { width: 2880, height: 2880 }, { minX: 10, minY: 10, maxX: 14, maxY: 12 });
    expect(g.vertical).toEqual([10, 11, 12, 13, 14]);
    expect(g.horizontal).toEqual([10, 11, 12]);
  });
  it('a grade fica fora da exportação e do Test Movie: buildSwfMovie e exportSource iguais com e sem gridSettings', () => {
    let doc = createDocument();
    const stroke = { color: '#000000', thickness: 1 };
    doc = setFrameContent(doc, 0, 0, { shape: mergeShapes(rectangleShape({ left: 10, top: 10, right: 50, bottom: 50 }, { color: '#ff0000' }, stroke), lineShape([0, 0], [100, 100], stroke)), elements: [] });
    const gridded = setGridSettings(doc, { ...FACTORY_GRID_SETTINGS, show: true, color: '#ff0000' });
    expect(gridded).not.toBe(doc);
    expect(exportSource(gridded, null, 0)).toEqual(exportSource(doc, null, 0));
    const opts = { includeHiddenLayers: false, player: 10 } as const;
    expect(buildSwfMovie(gridded, opts)).toEqual(buildSwfMovie(doc, opts));
  });
});

describe('showsPixelGrid e pixelGridLines', () => {
  it('showsPixelGrid e pixelGridLines: a partir de 400%, só com o Snap to Pixels, da borda do palco', () => {
    expect(PIXEL_GRID_MIN_ZOOM).toBe(400);
    expect(showsPixelGrid(400, true)).toBe(true);
    expect(showsPixelGrid(800, true)).toBe(true);
    expect(showsPixelGrid(399, true)).toBe(false);
    expect(showsPixelGrid(100, true)).toBe(false);
    expect(showsPixelGrid(200, true)).toBe(false);
    expect(showsPixelGrid(400, false)).toBe(false);
    const l = pixelGridLines({ width: 120, height: 90 });
    expect(l.vertical[0]).toBe(0);
    expect(l.vertical.at(-1)).toBe(120);
    expect(l.vertical).toHaveLength(121);
    expect(l.horizontal[0]).toBe(0);
    expect(l.horizontal.at(-1)).toBe(90);
    const v = pixelGridLines({ width: 120, height: 90 }, { minX: 9.5, minY: -5, maxX: 12.2, maxY: 2 });
    expect(v.vertical).toEqual([10, 11, 12]);
    expect(v.horizontal).toEqual([0, 1, 2]);
  });
});

describe('gridSnapOf', () => {
  it('gridSnapOf: null com Snap to grid desligado, vale com a grade escondida, raio 4/10/16 × pixel e null no Always Snap', () => {
    expect(gridSnapOf(FACTORY_GRID_SETTINGS, [0, 0], 1)).toBeNull();
    const on = { ...FACTORY_GRID_SETTINGS, snap: true, show: false, horizontal: 50, vertical: 30 };
    expect(gridSnapOf(on, [0, 0], 1)).toEqual({ origin: [0, 0], horizontal: 50, vertical: 30, radius: 10 });
    expect(gridSnapOf({ ...on, accuracy: 'mustBeClose' }, [0, 0], 0.5)?.radius).toBe(2);
    expect(gridSnapOf({ ...on, accuracy: 'canBeDistant' }, [3, 4], 2)).toEqual({ origin: [3, 4], horizontal: 50, vertical: 30, radius: 32 });
    expect(gridSnapOf({ ...on, accuracy: 'alwaysSnap' }, [0, 0], 1)?.radius).toBeNull();
    expect(GRID_ACCURACY_ITEMS.map((i) => [i.label, i.px])).toEqual([['Must be close', 4], ['Normal', 10], ['Can be distant', 16], ['Always Snap', null]]);
  });
});

describe('keepGrid e as marcas', () => {
  it('keepGrid: o Desfazer não volta a grade nem a Edit Snapping; GRID_GESTURE_MARKS_CHANGED só nos dois OK', () => {
    const base = createDocument();
    const gridded = setSnapAlignSettings(setGridSettings(base, { ...FACTORY_GRID_SETTINGS, show: true, snap: true, horizontal: 20 }), { ...FACTORY_SNAP_ALIGN_SETTINGS, stageBorder: 5, hCenter: true });
    // O Desfazer traz um estado de antes (sem grade): a grade de agora fica.
    const kept = keepGrid(gridded, base);
    expect(kept.gridSettings).toEqual(gridded.gridSettings);
    expect(kept.snapAlignSettings).toEqual(gridded.snapAlignSettings);
    // Ao contrário: o estado de antes tinha grade e o de agora não: o Refazer não a devolve.
    const none = keepGrid(base, gridded);
    expect(none.gridSettings).toBeUndefined();
    expect('snapAlignSettings' in none).toBe(false);
    // Igual: o mesmo objeto.
    expect(keepGrid(base, base)).toBe(base);
    expect(keepGrid(gridded, gridded)).toBe(gridded);
    expect(GRID_GESTURE_MARKS_CHANGED).toEqual({ showGrid: false, snapToGrid: false, snapToPixels: false, snapAlign: false, gridOk: true, snappingOk: true });
  });
});

describe('setGridSettings', () => {
  it('fábrica some do objeto, mesmo objeto se nada muda, cor canônica', () => {
    const doc = createDocument();
    expect(gridSettingsOf(doc)).toBe(FACTORY_GRID_SETTINGS);
    expect(setGridSettings(doc, FACTORY_GRID_SETTINGS)).toBe(doc);
    const a = setGridSettings(doc, { ...FACTORY_GRID_SETTINGS, show: true, color: '#FF0000FF' });
    expect(a.gridSettings).toEqual({ ...FACTORY_GRID_SETTINGS, show: true, color: '#ff0000' });
    expect(setGridSettings(a, a.gridSettings!)).toBe(a);
    const back = setGridSettings(a, FACTORY_GRID_SETTINGS);
    expect('gridSettings' in back).toBe(false);
    // Cor inválida volta à de fábrica.
    expect(setGridSettings(doc, { ...FACTORY_GRID_SETTINGS, color: 'azul' })).toBe(doc);
    // O documento original não muda.
    expect(doc.gridSettings).toBeUndefined();
  });
});

describe('Edit Grid', () => {
  it('checkGridSpacing: 1 a 288 truncado no twip (17.37 → 17.35, 2.999 → 2.95, 288.01 → 288, 33.33 → 33.3), \'1 in\' = 72, \'20px\', faixa e medida inválida', () => {
    const px = (t: string) => {
      const r = checkGridSpacing(t);
      return r.ok ? r.px : r.alert;
    };
    expect(px('17.37')).toBe(17.35);
    expect(px('17.39')).toBe(17.35);
    expect(px('2.999')).toBe(2.95);
    expect(px('288.01')).toBe(288);
    expect(px('33.33')).toBe(33.3);
    expect(px('1 in')).toBe(72);
    expect(px('20px')).toBe(20);
    expect(px('20 px')).toBe(20);
    expect(px('1')).toBe(1);
    expect(px('288')).toBe(288);
    for (const t of ['0', '0.5', '0.99', '289', '400', '401', '1000', '2880', '5000', '-3']) expect(px(t), t).toBe(GRID_ALERTS.range);
    expect(GRID_ALERTS.range).toBe('Type a number from 1.00 to 288.00 px.');
    for (const t of ['abc', '', '12,5']) expect(px(t), t).toBe(GRID_ALERTS.invalid);
  });

  it('confirmGridDialog: OK aplica tudo; aviso devolve o campo e não toca no documento; Cancel não chama nada', () => {
    const doc = createDocument();
    const d = openGridDialog(doc);
    expect(d).toEqual({ color: '#949494', show: false, snap: false, horizontal: '10 px', vertical: '10 px', accuracy: 'normal' });
    const ok = confirmGridDialog(doc, { ...d, show: true, snap: true, horizontal: '37', vertical: '23.77', color: '#FF0000', accuracy: 'canBeDistant' });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.doc.gridSettings).toEqual({ color: '#ff0000', show: true, snap: true, horizontal: 37, vertical: 23.75, accuracy: 'canBeDistant' });
    // OK sem nenhuma mudança: aceito, mesmo documento (o "*" é do App).
    const same = confirmGridDialog(doc, d);
    expect(same.ok && same.doc).toBe(doc);
    // O aviso: ↔ antes de ↕, e a janela devolve o campo.
    const bad = confirmGridDialog(doc, { ...d, horizontal: '300', vertical: 'abc' });
    expect(bad).toEqual({ ok: false, alert: GRID_ALERTS.range, field: 'horizontal' });
    const bad2 = confirmGridDialog(doc, { ...d, vertical: 'abc' });
    expect(bad2).toEqual({ ok: false, alert: GRID_ALERTS.invalid, field: 'vertical' });
    // A janela reabre com o que está no documento.
    const reopened = openGridDialog(ok.ok ? ok.doc : doc);
    expect(reopened).toMatchObject({ horizontal: '37 px', vertical: '23.75 px', accuracy: 'canBeDistant', show: true, snap: true });
  });

  it('gridDialogDefaults e newDocumentGrid: Save Default sem Snap to grid; o documento novo com o último Snap to grid', () => {
    const d: GridDialog = { color: '#00FF00', show: true, snap: true, horizontal: '12.35', vertical: '1', accuracy: 'alwaysSnap' };
    const r = gridDialogDefaults(d);
    expect(r).toEqual({ ok: true, defaults: { color: '#00ff00', show: true, horizontal: 12.35, vertical: 1, accuracy: 'alwaysSnap' } });
    expect('snap' in (r.ok ? r.defaults : {})).toBe(false);
    if (r.ok) {
      expect(newDocumentGrid(r.defaults, false)).toEqual({ color: '#00ff00', show: true, snap: false, horizontal: 12.35, vertical: 1, accuracy: 'alwaysSnap' });
      expect(newDocumentGrid(r.defaults, true).snap).toBe(true);
    }
    // Campo inválido: o aviso do OK e nada é gravado.
    expect(gridDialogDefaults({ ...d, vertical: '0' })).toEqual({ ok: false, alert: GRID_ALERTS.range, field: 'vertical' });
  });
});
