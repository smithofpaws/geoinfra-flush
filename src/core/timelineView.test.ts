// A vista da Timeline: tamanhos, linhas, Center Frame, coluna das camadas, preferência gravada, menu do painel e miniaturas.
import { describe, expect, it } from 'vitest';
import { blankKeyframe, createLayer, type Keyframe, type Layer, type Timeline } from './document';
import { rectangleShape } from './shape';
import {
  DEFAULT_TIMELINE_PREFS,
  DEFAULT_TIMELINE_VIEW,
  FRAME_SIZES,
  LAYER_COLUMN_PX,
  centerFrameFirst,
  clampLayerColumn,
  frameCellWidth,
  isPreviewSize,
  parseTimelinePrefs,
  pickTimelineMenu,
  previewKeyframes,
  serializeTimelinePrefs,
  thumbnailPlacement,
  timelineGridFrames,
  timelineMenuMarks,
  timelineRowPx,
} from './timelineView';

const RECT = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, { color: '#ff0000' }, null);

describe('timelineView: Center Frame', () => {
  it('centerFrameFirst põe o atual na coluna do pixel do meio e prende no quadro 1', () => {
    // 1106 px de área e células de 8 px: 69 quadros antes do atual; 806 px: 50.
    expect(centerFrameFirst(99, 1106, 8)).toBe(30);
    expect(centerFrameFirst(99, 806, 8)).toBe(49);
    expect(centerFrameFirst(4, 1106, 8)).toBe(0);
    expect(centerFrameFirst(0, 1106, 8)).toBe(0);
    expect(centerFrameFirst(197, 1106, 8)).toBe(128);
    expect(centerFrameFirst(199, 1106, 8)).toBe(130);
    // A mesma regra nos outros tamanhos (só 8 px foi medido).
    expect(centerFrameFirst(99, 1106, 24)).toBe(99 - 23);
  });

  it('timelineGridFrames estende a grade além do fim só quando a vista passa de 240', () => {
    expect(timelineGridFrames(20, 0, 1106, 8)).toBe(240);
    expect(timelineGridFrames(300, 0, 1106, 8)).toBe(300);
    // O Center Frame no quadro 200 de 200: a vista vai de 131 a 269, além dos 240.
    expect(timelineGridFrames(200, 130, 1106, 8)).toBe(130 + 139);
    expect(timelineGridFrames(10, 0, 1106, 4)).toBe(277);
  });
});

describe('timelineView: tamanhos e linhas', () => {
  it('FRAME_SIZES 4/6/8/16/24/40/40 e Button 36', () => {
    expect(FRAME_SIZES.map((s) => [s.label, s.px])).toEqual([['Tiny', 4], ['Small', 6], ['Normal', 8], ['Medium', 16], ['Large', 24], ['Preview', 40], ['Preview in Context', 40]]);
    expect(FRAME_SIZES.map((s) => frameCellWidth(s.size, null))).toEqual([4, 6, 8, 16, 24, 40, 40]);
    expect(FRAME_SIZES.map((s) => frameCellWidth(s.size, 'button'))).toEqual(Array(7).fill(36));
    expect(frameCellWidth('large', 'graphic')).toBe(24);
    expect(DEFAULT_TIMELINE_VIEW).toEqual({ size: 'normal', tinted: true });
  });

  it('timelineRowPx: 18, 15 com Short, 40 nos Preview, Short sem efeito no Preview', () => {
    expect(timelineRowPx('normal', false)).toBe(18);
    expect(timelineRowPx('tiny', true)).toBe(15);
    expect(timelineRowPx('large', true)).toBe(15);
    expect(timelineRowPx('preview', false)).toBe(40);
    expect(timelineRowPx('previewInContext', true)).toBe(40);
    expect(isPreviewSize('preview') && isPreviewSize('previewInContext') && !isPreviewSize('large')).toBe(true);
  });
});

describe('timelineView: a coluna das camadas e a preferência', () => {
  it('clampLayerColumn: mínimo 96 e máximo corpo − 23', () => {
    expect(clampLayerColumn(176, 1295)).toBe(176);
    expect(clampLayerColumn(10, 1295)).toBe(96);
    // A divisória em 102 no original é a coluna de 96 no Flush (divisória − 6); em 1278 sobram 10 px de quadros.
    expect(clampLayerColumn(5000, 1295)).toBe(1295 - 13 - 10);
    expect(clampLayerColumn(126.4, 1295)).toBe(126);
    // Painel estreito demais: o mínimo vence.
    expect(clampLayerColumn(300, 100)).toBe(96);
    expect(LAYER_COLUMN_PX).toEqual({ default: 176, min: 96, minFramesPx: 10 });
  });

  it('parseTimelinePrefs: padrão 176, inválido e outra versão voltam ao padrão, ida e volta', () => {
    expect(DEFAULT_TIMELINE_PREFS).toEqual({ layerColumnPx: 176 });
    expect(parseTimelinePrefs(null)).toEqual(DEFAULT_TIMELINE_PREFS);
    expect(parseTimelinePrefs('')).toEqual(DEFAULT_TIMELINE_PREFS);
    expect(parseTimelinePrefs('não é json')).toEqual(DEFAULT_TIMELINE_PREFS);
    expect(parseTimelinePrefs('{"version":2,"layerColumnPx":250}')).toEqual(DEFAULT_TIMELINE_PREFS);
    expect(parseTimelinePrefs('{"version":1,"layerColumnPx":"250"}')).toEqual(DEFAULT_TIMELINE_PREFS);
    expect(parseTimelinePrefs('{"version":1}')).toEqual(DEFAULT_TIMELINE_PREFS);
    expect(parseTimelinePrefs('{"version":1,"layerColumnPx":250.4}')).toEqual({ layerColumnPx: 250 });
    expect(parseTimelinePrefs('{"version":1,"layerColumnPx":20}')).toEqual({ layerColumnPx: 96 });
    expect(parseTimelinePrefs(serializeTimelinePrefs({ layerColumnPx: 250 }))).toEqual({ layerColumnPx: 250 });
    expect(JSON.parse(serializeTimelinePrefs({ layerColumnPx: 250 }))).toEqual({ version: 1, layerColumnPx: 250 });
  });
});

describe('timelineView: o menu do painel', () => {
  it('timelineMenuMarks e pickTimelineMenu: uma escolha entre os sete, Short e Tinted alternam, Short cinza no Preview, Help nada', () => {
    const view = DEFAULT_TIMELINE_VIEW;
    const marks = timelineMenuMarks(view, false);
    expect([...marks.checked].sort()).toEqual(['Normal', 'Tinted Frames']);
    expect([...marks.disabled]).toEqual([]);
    expect([...timelineMenuMarks({ size: 'large', tinted: false }, true).checked].sort()).toEqual(['Large', 'Short']);

    // Uma escolha só entre os sete.
    const tiny = pickTimelineMenu(view, false, 'Tiny')!;
    expect(tiny).toEqual({ view: { size: 'tiny', tinted: true }, short: false });
    expect([...timelineMenuMarks(tiny.view, tiny.short).checked].sort()).toEqual(['Tinted Frames', 'Tiny']);

    // Short e Tinted Frames alternam.
    expect(pickTimelineMenu(view, false, 'Short')).toEqual({ view, short: true });
    expect(pickTimelineMenu(view, true, 'Short')).toEqual({ view, short: false });
    expect(pickTimelineMenu(view, false, 'Tinted Frames')).toEqual({ view: { size: 'normal', tinted: false }, short: false });

    // Preview: Short cinza e sem efeito; a marca de Short continua se estava ligado.
    const preview = pickTimelineMenu(view, true, 'Preview')!;
    expect(preview.short).toBe(true);
    expect([...timelineMenuMarks(preview.view, preview.short).disabled]).toEqual(['Short']);
    expect(pickTimelineMenu(preview.view, true, 'Short')).toBeNull();

    // Help, Close e o separador não mexem no estado.
    for (const label of ['Help', 'Close', 'Close Group', '-']) expect(pickTimelineMenu(view, false, label)).toBeNull();
  });
});

describe('timelineView: Preview', () => {
  const key = (start: number, duration: number, filled: boolean): Keyframe => ({ ...blankKeyframe(start, duration), ...(filled ? { shape: RECT } : {}) });
  const layer = (keys: Keyframe[], o: Partial<Layer> = {}): Layer => ({ ...createLayer(1), keyframes: keys, ...o });

  it('previewKeyframes pula keyframe vazio, pasta e quadros comuns', () => {
    const t: Timeline = {
      name: 'Scene 1',
      layers: [layer([key(0, 4, true), key(4, 4, false), key(8, 4, true)]), layer([], { layerType: 'folder' }), layer([key(0, 10, false)]), layer([key(0, 3, true)], { visible: false, locked: true })],
    };
    expect(previewKeyframes(t, 0)).toEqual([0, 8]);
    expect(previewKeyframes(t, 1)).toEqual([]);
    expect(previewKeyframes(t, 2)).toEqual([]);
    // Escondida e travada mostram a miniatura.
    expect(previewKeyframes(t, 3)).toEqual([0]);
    expect(previewKeyframes(t, 9)).toEqual([]);
  });

  it('thumbnailPlacement: Preview cabe o conteúdo centrado (largo vira faixa), Context cabe o palco e corta', () => {
    const stage = { width: 550, height: 400 };
    const cell = { width: 40, height: 39 };
    // 100×100: escala 0,39; centrado na horizontal.
    const square = thumbnailPlacement('preview', { minX: 100, minY: 100, maxX: 200, maxY: 200 }, stage, cell)!;
    expect(square.scale).toBeCloseTo(0.39, 10);
    expect(square.tx + square.scale * 100).toBeCloseTo(0.5, 10);
    expect(square.ty + square.scale * 100).toBeCloseTo(0, 10);
    expect(square.clip).toBeNull();
    // Largo 400×50: a largura manda (0,1) e vira uma faixa fina no meio da altura.
    const wide = thumbnailPlacement('preview', { minX: 0, minY: 0, maxX: 400, maxY: 50 }, stage, cell)!;
    expect(wide.scale).toBeCloseTo(0.1, 10);
    expect(wide.ty).toBeCloseTo((39 - 5) / 2, 10);
    // Reta: uma dimensão 0 usa só a outra.
    const line = thumbnailPlacement('preview', { minX: 0, minY: 0, maxX: 80, maxY: 0 }, stage, cell)!;
    expect(line.scale).toBeCloseTo(0.5, 10);
    // Context: o palco inteiro (550×400) cabe e o conteúdo fica no lugar, cortado no palco.
    const ctx = thumbnailPlacement('previewInContext', { minX: 100, minY: 100, maxX: 200, maxY: 200 }, stage, cell)!;
    expect(ctx.scale).toBeCloseTo(40 / 550, 10);
    expect(ctx.tx).toBeCloseTo(0, 10);
    expect(ctx.ty).toBeCloseTo((39 - 400 * (40 / 550)) / 2, 10);
    expect(ctx.clip).toEqual({ minX: 0, minY: 0, maxX: 550, maxY: 400 });
    // Sem conteúdo: sem miniatura.
    expect(thumbnailPlacement('preview', null, stage, cell)).toBeNull();
    expect(thumbnailPlacement('previewInContext', null, stage, cell)).toBeNull();
  });
});
