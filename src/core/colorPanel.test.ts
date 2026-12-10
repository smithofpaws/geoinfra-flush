import { describe, expect, it } from 'vitest';
import { COLOR_MENU_COMMANDS, FACTORY_COLOR_PANEL_PREFS, colorMenuMarks, colorPanelPaint, gradientEditChange, gradientSwatchChange, paintTypeOf, parseColorPanelPrefs, pickerGradientChange, serializeColorPanelPrefs, typeChange } from './colorPanel';
import { DEFAULT_GRADIENT, gradientLook, withMatrix } from './gradient';
import { DEFAULT_TOOLBAR, toolbarAfter, type ToolbarPaint } from './repaint';
import { gradientFill } from './shape';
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
