import { describe, expect, it } from 'vitest';
import { BITMAP_CELL_PX, BITMAP_THUMB_PX, COLOR_MENU_COMMANDS, FACTORY_COLOR_PANEL_PREFS, bitmapCellChange, bitmapThumbBox, bitmapTypeEnabled, bitmapTypeStep, chosenBitmap, colorBitmapList, colorMenuMarks, importedBitmapChange, colorPanelPaint, gradientEditChange, gradientSwatchChange, paintTypeOf, parseColorPanelPrefs, pickerGradientChange, serializeColorPanelPrefs, typeChange } from './colorPanel';
import { DEFAULT_GRADIENT, gradientLook, withMatrix } from './gradient';
import type { MediaItem } from './document';
import { DEFAULT_TOOLBAR, toolbarAfter, toolbarStyle, type ToolbarPaint } from './repaint';
import { bitmapFill, gradientFill } from './shape';
import { GRADIENT_SWATCHES } from './swatches';
import { IDENTITY } from './affine';

const bar: ToolbarPaint = { ...DEFAULT_TOOLBAR, fillColor: '#ff0000', strokeColor: '#00ff00' };

describe('Type', () => {
  it('Type: Solid → Linear usa o último gradiente (de fábrica preto → branco); Linear ↔ Radial mantém; gradiente → Solid devolve a cor sólida guardada do preenchimento; Bitmap e o mesmo tipo não mudam nada', () => {
    const fromSolid = typeChange('fill', 'linear', { color: '#ff0000' }, bar);
    expect(fromSolid).toMatchObject({ kind: 'fillGradient', fit: 'refit', gesture: 'typeFromSolid' });
    expect(fromSolid && 'gradient' in fromSolid && fromSolid.gradient).toEqual(DEFAULT_GRADIENT);
    const last = { ...DEFAULT_GRADIENT, overflow: 'reflect' as const, linearRGB: true };
    const fromNone = typeChange('stroke', 'radial', null, { ...bar, lastGradient: last });
    expect(fromNone).toMatchObject({ kind: 'strokeGradient', gesture: 'typeFromSolid' });
    expect(fromNone && 'gradient' in fromNone && fromNone.gradient).toMatchObject({ kind: 'radial', overflow: 'reflect', linearRGB: true });
    const shown = gradientFill({ ...last, stops: [...last.stops, { color: '#0000ff', position: 255 }].slice(0, 2), kind: 'linear' });
    const toRadial = typeChange('fill', 'radial', shown, bar);
    expect(toRadial).toMatchObject({ kind: 'fillGradient', gesture: 'typeSwitch' });
    expect(toRadial && 'gradient' in toRadial && toRadial.gradient).toMatchObject({ kind: 'radial', overflow: 'reflect', linearRGB: true });
    // Gradiente → Solid: a cor sólida guardada do PREENCHIMENTO, para as duas caixas.
    expect(typeChange('stroke', 'solid', shown, bar)).toEqual({ kind: 'strokeColor', color: '#ff0000' });
    expect(typeChange('fill', 'solid', shown, bar)).toEqual({ kind: 'fillColor', color: '#ff0000' });
    expect(typeChange('fill', 'none', shown, bar)).toEqual({ kind: 'noFill' });
    expect(typeChange('fill', 'bitmap', shown, bar)).toBeNull();
    expect(typeChange('fill', 'linear', shown, bar)).toBeNull();
    expect(typeChange('fill', 'solid', { color: '#123456' }, bar)).toBeNull();
    expect(typeChange('fill', 'none', null, bar)).toBeNull();
    expect(paintTypeOf(null)).toBe('none');
    expect(paintTypeOf({ color: '#fff' })).toBe('solid');
    expect(paintTypeOf(shown)).toBe('linear');
  });

  it('a edição de ponteiros mantém a matriz de cada alvo (keep) e grava a aparência com identidade', () => {
    const moved = withMatrix(DEFAULT_GRADIENT, { ...IDENTITY, tx: 50 });
    const change = gradientEditChange('fill', moved, 'dragStop');
    expect(change).toMatchObject({ kind: 'fillGradient', fit: 'keep', gesture: 'dragStop' });
    expect(change.kind === 'fillGradient' && change.gradient.matrix).toEqual(IDENTITY);
  });
});

describe('amostras de gradiente', () => {
  it('GRADIENT_SWATCHES são os 7 do original; Swatches sempre no preenchimento; seletor na caixa dele', () => {
    expect(GRADIENT_SWATCHES).toHaveLength(7);
    expect(GRADIENT_SWATCHES.map((g) => g.kind)).toEqual(['linear', 'radial', 'radial', 'radial', 'radial', 'linear', 'linear']);
    expect(GRADIENT_SWATCHES[5]!.stops).toHaveLength(6);
    expect(GRADIENT_SWATCHES[6]!.stops.map((s) => s.position)).toEqual([0, 42, 93, 127, 170, 212, 255]);
    expect(GRADIENT_SWATCHES.every((g) => g.overflow === 'extend' && !g.linearRGB && g.matrix === IDENTITY)).toBe(true);
    const sw = gradientSwatchChange({ color: '#ff0000' }, GRADIENT_SWATCHES[2]!);
    expect(sw).toMatchObject({ kind: 'fillGradient', fit: 'refit', gesture: 'sample' });
    expect(gradientSwatchChange(null, GRADIENT_SWATCHES[2]!)).toBeNull();
    expect(pickerGradientChange('stroke', GRADIENT_SWATCHES[3]!)).toMatchObject({ kind: 'strokeGradient', gesture: 'sample' });
    expect(pickerGradientChange('fill', GRADIENT_SWATCHES[3]!)).toMatchObject({ kind: 'fillGradient', gesture: 'sample' });
  });

  it('a barra guarda a aparência do gradiente; trocar para cor sólida tira o gradiente; o Color mostra a seleção antes da barra', () => {
    const t = toolbarAfter(bar, { kind: 'fillGradient', gradient: withMatrix(DEFAULT_GRADIENT, { ...IDENTITY, tx: 9 }), fit: 'refit', gesture: 'sample' });
    expect(t.fillGradient).toEqual(gradientLook(DEFAULT_GRADIENT));
    expect(t.lastGradient).toEqual(DEFAULT_GRADIENT);
    expect('fillGradient' in toolbarAfter(t, { kind: 'fillColor', color: '#0000ff' })).toBe(false);
    expect(colorPanelPaint('fill', { fill: { color: '#111111' }, stroke: null }, { color: '#222222' })).toEqual({ color: '#111111' });
    expect(colorPanelPaint('stroke', { fill: { color: '#111111' }, stroke: null }, { color: '#222222' })).toEqual({ color: '#222222' });
    expect(colorPanelPaint('fill', null, null)).toBeNull();
  });
});

describe('menu e modo do Color', () => {
  it('colorMenuMarks: marca no modo atual (RGB e HSB); com Type None RGB, HSB e Add Swatch cinza e sem marca; COLOR_MENU_COMMANDS', () => {
    const solid = { color: '#123456' };
    expect([...colorMenuMarks('rgb', solid).checked]).toEqual(['RGB']);
    expect([...colorMenuMarks('hsb', solid).checked]).toEqual(['HSB']);
    expect(colorMenuMarks('hsb', solid).disabled.size).toBe(0);
    // Gradiente também marca (a caixa tem pintura).
    expect([...colorMenuMarks('hsb', gradientFill(DEFAULT_GRADIENT)).checked]).toEqual(['HSB']);
    for (const mode of ['rgb', 'hsb'] as const) {
      const none = colorMenuMarks(mode, null);
      expect([...none.disabled].sort()).toEqual(['Add Swatch', 'HSB', 'RGB']);
      expect(none.checked.size).toBe(0);
      expect(none.disabled.has('Help') || none.disabled.has('Close') || none.disabled.has('Close Group')).toBe(false);
    }
    expect(COLOR_MENU_COMMANDS).toEqual({ RGB: 'rgb', HSB: 'hsb', 'Add Swatch': 'addSwatch' });
  });

  it('parseColorPanelPrefs: null, estragado, versão 2 e modo desconhecido → rgb; serializeColorPanelPrefs ida e volta', () => {
    expect(FACTORY_COLOR_PANEL_PREFS).toEqual({ mode: 'rgb' });
    expect(parseColorPanelPrefs(null)).toEqual({ mode: 'rgb' });
    expect(parseColorPanelPrefs('{nao json')).toEqual({ mode: 'rgb' });
    expect(parseColorPanelPrefs('null')).toEqual({ mode: 'rgb' });
    expect(parseColorPanelPrefs('{"version":2,"mode":"hsb"}')).toEqual({ mode: 'rgb' });
    expect(parseColorPanelPrefs('{"version":1,"mode":"cmyk"}')).toEqual({ mode: 'rgb' });
    for (const mode of ['rgb', 'hsb'] as const) expect(parseColorPanelPrefs(serializeColorPanelPrefs({ mode }))).toEqual({ mode });
    expect(JSON.parse(serializeColorPanelPrefs({ mode: 'hsb' }))).toEqual({ version: 1, mode: 'hsb' });
  });
});

describe('Type Bitmap', () => {
  const media = (id: string, name: string, kind: 'bitmap' | 'sound' = 'bitmap'): MediaItem =>
    kind === 'bitmap'
      ? { kind: 'bitmap', id, name, width: id === 'media-2' ? 48 : 120, height: id === 'media-2' ? 96 : 80, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(1) } }
      : { kind: 'sound', id, name, rate: 3, bits: 16, stereo: false, sampleCount: 0, samples: new Uint8Array(0) };
  const library = [media('media-3', 'som.wav', 'sound'), media('media-2', 'faixas.png'), media('media-1', 'Azulejo.png')];

  it('a lista do Color tem só os bitmaps da Library, por nome', () => {
    const list = colorBitmapList(library);
    expect(list.map((b) => b.name)).toEqual(['Azulejo.png', 'faixas.png']);
    expect(list[0]).toEqual({ mediaId: 'media-1', width: 120, height: 80, name: 'Azulejo.png' });
    expect(list[1]).toEqual({ mediaId: 'media-2', width: 48, height: 96, name: 'faixas.png' });
    // Nome igual: o id desempata; Library sem bitmap: lista vazia.
    expect(colorBitmapList([media('media-9', 'a.png'), media('media-4', 'a.png')]).map((b) => b.mediaId)).toEqual(['media-4', 'media-9']);
    expect(colorBitmapList([media('media-3', 'som.wav', 'sound')])).toEqual([]);
    expect(colorBitmapList([])).toEqual([]);
  });

  it('Type Bitmap escolhe o último bitmap lembrado ou o primeiro da lista', () => {
    const list = colorBitmapList(library);
    expect(chosenBitmap(bar, list)).toBe(list[0]);
    expect(chosenBitmap({ ...bar, lastBitmap: 'media-2' }, list)).toBe(list[1]);
    // O lembrado que saiu da Library cai no primeiro.
    expect(chosenBitmap({ ...bar, lastBitmap: 'media-7' }, list)).toBe(list[0]);
    expect(chosenBitmap(bar, [])).toBeUndefined();
    const step = bitmapTypeStep('fill', { color: '#ff0000' }, { ...bar, lastBitmap: 'media-2' }, list);
    expect(step).toEqual({ kind: 'change', change: { kind: 'fillBitmap', bitmap: { mediaId: 'media-2', width: 48, height: 96 } } });
    // Vindo de gradiente ou de None também escolhe; com o Bitmap já mostrado não muda nada.
    expect(bitmapTypeStep('fill', gradientFill(DEFAULT_GRADIENT), bar, list)).toMatchObject({ kind: 'change' });
    expect(bitmapTypeStep('fill', null, bar, list)).toMatchObject({ kind: 'change' });
    expect(bitmapTypeStep('fill', bitmapFill({ mediaId: 'media-1', matrix: IDENTITY }), bar, list)).toBeNull();
    // A barra com o bitmap escolhido dá a base 1:1 centrada na origem.
    const change = (step as { change: Parameters<typeof toolbarAfter>[1] }).change;
    const next = toolbarAfter(bar, change);
    expect(toolbarStyle(next, 'rectangle').fill!.bitmap).toEqual({ mediaId: 'media-2', matrix: { a: 1, b: 0, c: 0, d: 1, tx: -24, ty: -48 } });
    expect(paintTypeOf(toolbarStyle(next, 'rectangle').fill)).toBe('bitmap');
    // A célula grava o bitmap dela.
    expect(bitmapCellChange('fill', list[0]!)).toEqual({ kind: 'fillBitmap', bitmap: { mediaId: 'media-1', width: 120, height: 80 } });
  });

  it('Type Bitmap com a Library sem bitmaps pede o Import', () => {
    expect(bitmapTypeStep('fill', { color: '#ff0000' }, bar, [])).toEqual({ kind: 'import' });
    expect(bitmapTypeStep('fill', null, bar, [])).toEqual({ kind: 'import' });
  });

  it('a caixa do traço não oferece Bitmap', () => {
    const list = colorBitmapList(library);
    expect(bitmapTypeEnabled('fill')).toBe(true);
    expect(bitmapTypeEnabled('stroke')).toBe(false);
    expect(bitmapTypeStep('stroke', { color: '#ff0000' }, bar, list)).toBeNull();
    expect(bitmapTypeStep('stroke', { color: '#ff0000' }, bar, [])).toBeNull();
    expect(bitmapCellChange('stroke', list[0]!)).toBeNull();
  });

  it('o importado escolhido é o primeiro dos novos na ordem da lista', () => {
    const list = colorBitmapList([...library, media('media-5', 'grade.png'), media('media-4', 'Barras.png')]);
    expect(importedBitmapChange(list, ['media-5', 'media-4'])).toEqual({ kind: 'fillBitmap', bitmap: { mediaId: 'media-4', width: 120, height: 80 } });
    expect(importedBitmapChange(list, ['media-9', 'media-5'])).toMatchObject({ bitmap: { mediaId: 'media-5' } });
    // Nenhum é bitmap (um som, um símbolo): nada a escolher.
    expect(importedBitmapChange(list, ['symbol-1', 'media-3'])).toBeNull();
    expect(importedBitmapChange(list, [])).toBeNull();
  });

  it('a miniatura cabe em 26 por 26 com a proporção, centrada', () => {
    expect(BITMAP_CELL_PX).toBe(28);
    expect(BITMAP_THUMB_PX).toBe(26);
    expect(bitmapThumbBox(120, 80)).toEqual({ x: 0, y: 4, w: 26, h: 17 });
    expect(bitmapThumbBox(48, 96)).toEqual({ x: 6, y: 0, w: 13, h: 26 });
    expect(bitmapThumbBox(40, 40)).toEqual({ x: 0, y: 0, w: 26, h: 26 });
    // Um lado de 1 px não some.
    expect(bitmapThumbBox(1000, 1)).toEqual({ x: 0, y: 12, w: 26, h: 1 });
    expect(bitmapThumbBox(2, 2000)).toEqual({ x: 12, y: 0, w: 1, h: 26 });
  });

  it('Add Swatch fica cinza com Type Bitmap', () => {
    const shown = bitmapFill({ mediaId: 'media-1', matrix: IDENTITY });
    expect([...colorMenuMarks('rgb', shown).disabled]).toEqual(['Add Swatch']);
    expect([...colorMenuMarks('rgb', shown).checked]).toEqual(['RGB']);
    expect([...colorMenuMarks('hsb', { color: '#ff0000' }).disabled]).toEqual([]);
    expect(paintTypeOf(shown)).toBe('bitmap');
  });
});
