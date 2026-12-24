import { describe, expect, it } from 'vitest';
import { BITMAP_CELL_PX, BITMAP_THUMB_PX, COLOR_MENU_COMMANDS, FACTORY_COLOR_PANEL_PREFS, PAINT_TYPES, bitmapCellChange, bitmapThumbBox, bitmapTypeStep, chosenBitmap, chosenHatch, colorBitmapList, colorHatchList, colorMenuMarks, hatchCellChange, hatchCellFill, hatchColorChange, hatchListShown, hatchTypeOption, hatchTypeStep, importedBitmapChange, markedBitmapCell, colorPanelPaint, gradientEditChange, gradientSwatchChange, mixerColorOf, mixerFieldsShown, paintTypeOf, parseColorPanelPrefs, pickerGradientChange, serializeColorPanelPrefs, typeChange } from './colorPanel';
import { HATCH_PRESETS } from './hatch';
import { DEFAULT_GRADIENT, gradientLook, withMatrix } from './gradient';
import type { MediaItem, SymbolItem } from './document';
import { DEFAULT_TOOLBAR, toolbarAfter, toolbarStyle, type ToolbarPaint } from './repaint';
import { bitmapFill, gradientFill, hatchFill } from './shape';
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

  it('Type Bitmap vale nas duas caixas', () => {
    const list = colorBitmapList(library);
    const bitmap = { mediaId: 'media-1', width: 120, height: 80 };
    expect(bitmapTypeStep('stroke', { color: '#ff0000' }, bar, list)).toEqual({ kind: 'change', change: { kind: 'strokeBitmap', bitmap } });
    expect(bitmapTypeStep('stroke', { color: '#ff0000' }, bar, [])).toEqual({ kind: 'import' });
    expect(bitmapCellChange('stroke', list[0]!)).toEqual({ kind: 'strokeBitmap', bitmap });
  });

  it('o importado vai para a caixa em que o Type foi escolhido', () => {
    const list = colorBitmapList(library);
    expect(importedBitmapChange('stroke', list, ['media-1'])).toMatchObject({ kind: 'strokeBitmap' });
    expect(importedBitmapChange('fill', list, ['media-1'])).toMatchObject({ kind: 'fillBitmap' });
  });

  it('a célula marcada na caixa do traço', () => {
    const next = toolbarAfter(bar, { kind: 'strokeBitmap', bitmap: { mediaId: 'media-2', width: 48, height: 96 } });
    expect(markedBitmapCell('stroke', null, next)).toBe('media-2');
    expect(markedBitmapCell('fill', null, next)).toBeUndefined();
  });

  it('o importado escolhido é o primeiro dos novos na ordem da lista', () => {
    const list = colorBitmapList([...library, media('media-5', 'grade.png'), media('media-4', 'Barras.png')]);
    expect(importedBitmapChange('fill', list, ['media-5', 'media-4'])).toEqual({ kind: 'fillBitmap', bitmap: { mediaId: 'media-4', width: 120, height: 80 } });
    expect(importedBitmapChange('fill', list, ['media-9', 'media-5'])).toMatchObject({ bitmap: { mediaId: 'media-5' } });
    // Nenhum é bitmap (um som, um símbolo): nada a escolher.
    expect(importedBitmapChange('fill', list, ['symbol-1', 'media-3'])).toBeNull();
    expect(importedBitmapChange('fill', list, [])).toBeNull();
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

  it('markedBitmapCell: a barra marca o último escolhido na lista, não o bitmap pego pelo Eyedropper; a seleção marca o dela', () => {
    const faixas = { mediaId: 'media-2', width: 48, height: 96 };
    const azulejo = { mediaId: 'media-1', width: 120, height: 80 };
    // Escolhido na lista ou pelo Type: a barra e o último escolhido são o mesmo item.
    const fromList = toolbarAfter(bar, { kind: 'fillBitmap', bitmap: faixas });
    expect(markedBitmapCell('fill', null, fromList)).toBe('media-2');
    // O Eyedropper pôs o azulejo na barra sem mexer no último escolhido: a célula marcada é a de antes (nenhuma, se nenhuma foi clicada).
    expect(markedBitmapCell('fill', null, { ...fromList, fillBitmap: azulejo })).toBe('media-2');
    expect(markedBitmapCell('fill', null, { ...bar, fillBitmap: azulejo })).toBeUndefined();
    // Sem bitmap na barra não há lista; a caixa sem bitmap não marca.
    expect(markedBitmapCell('fill', null, { ...bar, lastBitmap: 'media-2' })).toBeUndefined();
    expect(markedBitmapCell('stroke', null, fromList)).toBeUndefined();
    // Mostrando a seleção: o bitmap dela, qualquer que seja a barra.
    const selected = { fill: bitmapFill({ mediaId: 'media-1', matrix: IDENTITY }), stroke: null };
    expect(markedBitmapCell('fill', selected, fromList)).toBe('media-1');
    // A seleção sem preenchimento mostra a barra; com preenchimento sólido, nada.
    expect(markedBitmapCell('fill', { fill: null, stroke: { color: '#000000' } }, fromList)).toBe('media-2');
    expect(markedBitmapCell('fill', { fill: { color: '#112233' }, stroke: null }, fromList)).toBeUndefined();
    expect(markedBitmapCell('stroke', selected, fromList)).toBeUndefined();
  });

  it('Add Swatch fica cinza com Type Bitmap', () => {
    const shown = bitmapFill({ mediaId: 'media-1', matrix: IDENTITY });
    expect([...colorMenuMarks('rgb', shown).disabled]).toEqual(['Add Swatch']);
    expect([...colorMenuMarks('rgb', shown).checked]).toEqual(['RGB']);
    expect([...colorMenuMarks('hsb', { color: '#ff0000' }).disabled]).toEqual([]);
    expect(paintTypeOf(shown)).toBe('bitmap');
  });
});

describe('Type Hatch', () => {
  const sym = (id: string, name: string, hatch = true): SymbolItem => ({ id, name, symbolType: 'graphic', ...(hatch ? { hatch: true as const } : {}), timeline: { name, layers: [] } });
  const library = [sym('sym-3', 'Xadrez'), sym('sym-1', 'bolinhas'), sym('sym-2', 'Botão', false), sym('sym-4', 'Alpha')];
  const grid = hatchFill({ source: { preset: 'grid' }, matrix: IDENTITY, color: '#336699' });
  const bySymbol = hatchFill({ source: { symbolId: 'sym-1' }, matrix: IDENTITY });

  it('o Type tem Hatch depois de Bitmap só na caixa do preenchimento', () => {
    expect(PAINT_TYPES).toEqual(['none', 'solid', 'linear', 'radial', 'bitmap', 'hatch']);
    expect(paintTypeOf(grid)).toBe('hatch');
    expect(paintTypeOf(bySymbol)).toBe('hatch');
    expect(hatchTypeOption('fill', true, null)).toBe('enabled');
    expect(hatchTypeOption('stroke', true, null)).toBe('absent');
    expect(hatchTypeOption('stroke', true, grid)).toBe('absent');
    // O Type escolhido não vira mudança pelo typeChange: o caminho é próprio, como o do Bitmap.
    expect(typeChange('fill', 'hatch', { color: '#ff0000' }, bar)).toBeNull();
    expect(typeChange('fill', 'solid', grid, bar)).toEqual({ kind: 'fillColor', color: '#ff0000' });
    expect(typeChange('fill', 'linear', grid, bar)).toMatchObject({ kind: 'fillGradient', gesture: 'typeFromSolid' });
  });

  it('com as opções do Flush desligadas o Type não oferece Hatch e só mostra a que já está', () => {
    expect(hatchTypeOption('fill', false, null)).toBe('absent');
    expect(hatchTypeOption('fill', false, { color: '#ff0000' })).toBe('absent');
    expect(hatchTypeOption('fill', false, grid)).toBe('disabled');
    expect(hatchTypeOption('fill', false, bySymbol)).toBe('disabled');
    expect(hatchTypeOption('stroke', false, grid)).toBe('absent');
    const list = colorHatchList(library);
    expect(hatchTypeStep('fill', null, bar, list, false)).toBeNull();
    expect(hatchCellChange('fill', list[0]!, null, bar, false)).toBeNull();
    // A lista no pé só aparece com a hachura mostrada e as opções ligadas.
    expect(hatchListShown(grid, true)).toBe(true);
    expect(hatchListShown(grid, false)).toBe(false);
    expect(hatchListShown({ color: '#ff0000' }, true)).toBe(false);
    expect(hatchListShown(null, true)).toBe(false);
    // A cor do Color dá sólido com a caixa desmarcada.
    expect(hatchColorChange({ kind: 'fillColor', color: '#00ff00' }, grid, false)).toEqual({ kind: 'fillColor', color: '#00ff00' });
  });

  it('a lista de hachuras traz as oito prontas e depois os símbolos Hatch por nome', () => {
    const list = colorHatchList(library);
    expect(list.slice(0, 8).map((c) => c.name)).toEqual(['Diagonal', 'Diagonal Reverse', 'Crosshatch', 'Horizontal', 'Vertical', 'Grid', 'Dots', 'Brick']);
    expect(list.slice(0, 8).map((c) => c.source)).toEqual(HATCH_PRESETS.map((preset) => ({ preset })));
    // Só os símbolos com a marca, por nome (sem diferenciar maiúsculas), desempate pelo id.
    expect(list.slice(8)).toEqual([
      { source: { symbolId: 'sym-4' }, name: 'Alpha' },
      { source: { symbolId: 'sym-1' }, name: 'bolinhas' },
      { source: { symbolId: 'sym-3' }, name: 'Xadrez' },
    ]);
    expect(colorHatchList([sym('b', 'a'), sym('a', 'a')]).slice(8).map((c) => c.source)).toEqual([{ symbolId: 'a' }, { symbolId: 'b' }]);
    expect(colorHatchList([])).toHaveLength(8);
  });

  it('Type Hatch escolhe a última hachura ou Diagonal', () => {
    const list = colorHatchList(library);
    expect(chosenHatch(bar, list).source).toEqual({ preset: 'diagonal' });
    expect(chosenHatch({ ...bar, lastHatch: { preset: 'brick' } }, list).source).toEqual({ preset: 'brick' });
    expect(chosenHatch({ ...bar, lastHatch: { symbolId: 'sym-1' } }, list).name).toBe('bolinhas');
    // A que saiu da lista (símbolo apagado) cai em Diagonal.
    expect(chosenHatch({ ...bar, lastHatch: { symbolId: 'sym-9' } }, list).source).toEqual({ preset: 'diagonal' });
    // O passo: a pronta pega a cor da barra; o símbolo não leva cor; nada na caixa do traço nem com Hatch já mostrado.
    expect(hatchTypeStep('fill', { color: '#ff0000' }, bar, list, true)).toEqual({ kind: 'fillHatch', source: { preset: 'diagonal' }, color: '#ff0000' });
    expect(hatchTypeStep('fill', null, { ...bar, lastHatch: { symbolId: 'sym-1' } }, list, true)).toEqual({ kind: 'fillHatch', source: { symbolId: 'sym-1' } });
    expect(hatchTypeStep('stroke', { color: '#ff0000' }, bar, list, true)).toBeNull();
    expect(hatchTypeStep('fill', grid, bar, list, true)).toBeNull();
    // Vindo de gradiente ou de bitmap também escolhe.
    expect(hatchTypeStep('fill', gradientFill(DEFAULT_GRADIENT), bar, list, true)).toMatchObject({ kind: 'fillHatch' });
  });

  it('a célula de uma pronta pega a cor da barra ou a da pronta mostrada', () => {
    const list = colorHatchList(library);
    const dots = list.find((c) => c.name === 'Dots')!;
    // Sem pronta mostrada: a cor da barra.
    expect(hatchCellFill(dots, { color: '#123456' }, bar)).toEqual(hatchFill({ source: { preset: 'dots' }, matrix: IDENTITY, color: '#ff0000' }));
    expect(hatchCellFill(dots, null, bar).hatch!.color).toBe('#ff0000');
    // Com uma pronta mostrada: a cor dela.
    expect(hatchCellFill(dots, grid, bar)).toEqual(hatchFill({ source: { preset: 'dots' }, matrix: IDENTITY, color: '#336699' }));
    // Com a de símbolo mostrada (sem cor): a da barra. O símbolo da lista não leva cor, com o que estiver mostrado.
    expect(hatchCellFill(dots, bySymbol, bar).hatch!.color).toBe('#ff0000');
    const symbolCell = list.find((c) => c.name === 'Xadrez')!;
    expect(hatchCellFill(symbolCell, grid, bar)).toEqual(hatchFill({ source: { symbolId: 'sym-3' }, matrix: IDENTITY }));
    // A mudança da célula: a fonte e a cor da miniatura.
    expect(hatchCellChange('fill', dots, grid, bar, true)).toEqual({ kind: 'fillHatch', source: { preset: 'dots' }, color: '#336699' });
    expect(hatchCellChange('fill', symbolCell, grid, bar, true)).toEqual({ kind: 'fillHatch', source: { symbolId: 'sym-3' } });
    expect(hatchCellChange('stroke', dots, grid, bar, true)).toBeNull();
  });

  it('com uma pronta mostrada a cor do Color recolore as linhas', () => {
    const asFill = (color: string) => ({ kind: 'fillColor', color }) as const;
    expect(hatchColorChange(asFill('#00ff00'), grid, true)).toEqual({ kind: 'fillHatch', source: { preset: 'grid' }, color: '#00ff00' });
    // A cor com alfa vai inteira.
    expect(hatchColorChange(asFill('#00ff0080'), grid, true)).toEqual({ kind: 'fillHatch', source: { preset: 'grid' }, color: '#00ff0080' });
    // O resto volta igual: sem pronta mostrada, com a de símbolo, com sólido, e as outras mudanças.
    expect(hatchColorChange(asFill('#00ff00'), bySymbol, true)).toEqual(asFill('#00ff00'));
    expect(hatchColorChange(asFill('#00ff00'), { color: '#ff0000' }, true)).toEqual(asFill('#00ff00'));
    expect(hatchColorChange(asFill('#00ff00'), null, true)).toEqual(asFill('#00ff00'));
    expect(hatchColorChange({ kind: 'strokeColor', color: '#00ff00' }, grid, true)).toEqual({ kind: 'strokeColor', color: '#00ff00' });
    expect(hatchColorChange({ kind: 'noFill' }, grid, true)).toEqual({ kind: 'noFill' });
  });

  it('a hachura de símbolo esconde os campos de cor', () => {
    expect(mixerFieldsShown(grid)).toBe(true);
    expect(mixerColorOf(grid)).toBe('#336699');
    expect(mixerColorOf(hatchFill({ source: { preset: 'dots' }, matrix: IDENTITY }))).toBe('#000000');
    expect(mixerFieldsShown(bySymbol)).toBe(false);
    expect(mixerColorOf(bySymbol)).toBeNull();
    // O bitmap segue sem campos; o sólido e o gradiente, como hoje; None não tem cor.
    const bitmap = bitmapFill({ mediaId: 'media-1', matrix: IDENTITY });
    expect(mixerFieldsShown(bitmap)).toBe(false);
    expect(mixerColorOf(bitmap)).toBeNull();
    expect(mixerFieldsShown({ color: '#ff0000' })).toBe(true);
    expect(mixerColorOf({ color: '#ff0000' })).toBe('#ff0000');
    expect(mixerFieldsShown(null)).toBe(false);
    expect(mixerColorOf(null)).toBeNull();
    expect(mixerColorOf(gradientFill(DEFAULT_GRADIENT))).toBe(gradientFill(DEFAULT_GRADIENT).color);
  });

  it('Add Swatch fica cinza com Type Hatch', () => {
    expect([...colorMenuMarks('rgb', grid).disabled]).toEqual(['Add Swatch']);
    expect([...colorMenuMarks('hsb', bySymbol).disabled]).toEqual(['Add Swatch']);
    expect([...colorMenuMarks('rgb', grid).checked]).toEqual(['RGB']);
  });
});
