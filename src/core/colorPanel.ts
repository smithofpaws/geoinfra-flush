// As regras do painel Color com gradiente: a lista Type, a edição de ponteiros, as amostras de gradiente
// do Swatches e do seletor das caixas e a pintura que o Color mostra. Código puro; a interface só chama estas funções.

import { DEFAULT_GRADIENT, gradientLook, withKind, type Gradient } from './gradient';
import type { FirstPaints } from './drawingObject';
import { colorChangeFor, type GradientGesture, type PaintChange, type PaintTarget, type ToolbarPaint } from './repaint';
import type { Fill } from './shape';

export type PaintType = 'none' | 'solid' | 'linear' | 'radial' | 'bitmap';

/** A ordem da lista Type do original. */
export const PAINT_TYPES: readonly PaintType[] = ['none', 'solid', 'linear', 'radial', 'bitmap'];

/** O Type que a pintura mostrada tem: null = None (sem cor). */
export function paintTypeOf(p: Fill | null): PaintType {
  if (!p) return 'none';
  return p.gradient ? p.gradient.kind : 'solid';
}

const gradientChange = (target: PaintTarget, gradient: Gradient, fit: 'refit' | 'keep', gesture: GradientGesture): PaintChange => ({
  kind: target === 'fill' ? 'fillGradient' : 'strokeGradient',
  gradient: gradientLook(gradient),
  fit,
  gesture,
});

/**
 * A lista Type do Color: Bitmap e o tipo já mostrado não mudam nada (null); None apaga; Solid devolve a cor sólida guardada do
 * preenchimento (a mesma para as duas caixas, `ssolid`); Linear e Radial vindos de gradiente mantêm ponteiros, Overflow
 * e Linear RGB; vindos de Solid ou None partem do último gradiente do painel (de fábrica preto → branco).
 */
export function typeChange(target: PaintTarget, type: PaintType, shown: Fill | null, t: ToolbarPaint): PaintChange | null {
  if (type === 'bitmap' || type === paintTypeOf(shown)) return null;
  if (type === 'none') return colorChangeFor(target, null);
  if (type === 'solid') return colorChangeFor(target, t.fillColor);
  if (shown?.gradient) return gradientChange(target, withKind(shown.gradient, type), 'refit', 'typeSwitch');
  return gradientChange(target, withKind(t.lastGradient ?? DEFAULT_GRADIENT, type), 'refit', 'typeFromSolid');
}

/** Edição de ponteiro, Overflow ou Linear RGB do gradiente mostrado: a aparência nova, cada alvo mantém a própria matriz. */
export function gradientEditChange(target: PaintTarget, look: Gradient, gesture: GradientGesture): PaintChange {
  return gradientChange(target, look, 'keep', gesture);
}

/** Amostra de gradiente da lista do Swatches: sempre no preenchimento; null com o preenchimento em "sem cor" (como a amostra sólida). */
export function gradientSwatchChange(fillShown: Fill | null, gradient: Gradient): PaintChange | null {
  return fillShown === null ? null : gradientChange('fill', gradient, 'refit', 'sample');
}

/** Amostra da fileira de gradientes do seletor aberto pela caixa `target`: na barra dessa caixa e na seleção. */
export function pickerGradientChange(target: PaintTarget, gradient: Gradient): PaintChange {
  return gradientChange(target, gradient, 'refit', 'sample');
}

/** O que o Color mostra: a pintura da seleção quando ela tem o atributo, senão a da barra para a ferramenta ativa. */
export function colorPanelPaint(target: PaintTarget, selection: FirstPaints | null, bar: Fill | null): Fill | null {
  const own = selection ? selection[target] : null;
  return own ?? bar;
}

// ---------- Modo RGB/HSB, preferência e menu do painel ----------

export type ColorMode = 'rgb' | 'hsb';
/** O modo é preferência do programa (fora do documento e do Desfazer). */
export interface ColorPanelPrefs {
  readonly mode: ColorMode;
}
/** Fábrica não como o original: RGB (o do original). */
export const FACTORY_COLOR_PANEL_PREFS: ColorPanelPrefs = { mode: 'rgb' };

/** O texto de color-panel.json → preferência; null, JSON estragado, versão diferente de 1 ou modo desconhecido → fábrica. */
export function parseColorPanelPrefs(text: string | null): ColorPanelPrefs {
  if (text === null) return FACTORY_COLOR_PANEL_PREFS;
  try {
    const o = JSON.parse(text) as { version?: unknown; mode?: unknown } | null;
    if (!o || typeof o !== 'object' || o.version !== 1) return FACTORY_COLOR_PANEL_PREFS;
    return o.mode === 'rgb' || o.mode === 'hsb' ? { mode: o.mode } : FACTORY_COLOR_PANEL_PREFS;
  } catch {
    return FACTORY_COLOR_PANEL_PREFS;
  }
}

/** { "version": 1, "mode": ... } */
export const serializeColorPanelPrefs = (p: ColorPanelPrefs): string => JSON.stringify({ version: 1, mode: p.mode }, null, 2);

export type ColorMenuCommand = 'rgb' | 'hsb' | 'addSwatch';
/** Rótulo do menu → comando; Help fica inerte, Close e Close Group são do DockArea. */
export const COLOR_MENU_COMMANDS: Readonly<Record<string, ColorMenuCommand>> = { RGB: 'rgb', HSB: 'hsb', 'Add Swatch': 'addSwatch' };

/** A marca no modo atual; com `shown` null (Type None) RGB, HSB e Add Swatch ficam cinza e nenhum leva marca (Help, Close e Close Group seguem). */
export function colorMenuMarks(mode: ColorMode, shown: Fill | null): { readonly disabled: ReadonlySet<string>; readonly checked: ReadonlySet<string> } {
  if (shown === null) return { disabled: new Set(['RGB', 'HSB', 'Add Swatch']), checked: new Set() };
  return { disabled: new Set(), checked: new Set([mode === 'rgb' ? 'RGB' : 'HSB']) };
}
