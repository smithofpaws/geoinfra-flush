// As regras do painel Color com gradiente: a lista Type, a edição de ponteiros, as amostras de gradiente
// do Swatches e do seletor das caixas e a pintura que o Color mostra. Código puro; a interface só chama estas funções.

import type { BarBitmap } from './bitmapFill';
import { DEFAULT_GRADIENT, gradientLook, withKind, type Gradient } from './gradient';
import { IDENTITY } from './affine';
import type { MediaItem, SymbolItem } from './document';
import type { FirstPaints } from './drawingObject';
import { DEFAULT_HATCH, HATCH_PRESETS, HATCH_PRESET_LABELS } from './hatch';
import { colorChangeFor, type GradientGesture, type PaintChange, type PaintTarget, type ToolbarPaint } from './repaint';
import { hatchFill, sameHatchSource, type Fill, type HatchSource } from './shape';
import { compareLibraryNames } from './symbol';

export type PaintType = 'none' | 'solid' | 'linear' | 'radial' | 'bitmap' | 'hatch';

/** A ordem da lista Type: a do original e o Hatch (do Flush) no fim. */
export const PAINT_TYPES: readonly PaintType[] = ['none', 'solid', 'linear', 'radial', 'bitmap', 'hatch'];

/** O Type que a pintura mostrada tem: null = None (sem cor). */
export function paintTypeOf(p: Fill | null): PaintType {
  if (!p) return 'none';
  if (p.bitmap) return 'bitmap';
  if (p.hatch) return 'hatch';
  return p.gradient ? p.gradient.kind : 'solid';
}

const gradientChange = (target: PaintTarget, gradient: Gradient, fit: 'refit' | 'keep', gesture: GradientGesture): PaintChange => ({
  kind: target === 'fill' ? 'fillGradient' : 'strokeGradient',
  gradient: gradientLook(gradient),
  fit,
  gesture,
});

/**
 * A lista Type do Color: Bitmap, Hatch (os dois têm caminho próprio) e o tipo já mostrado não mudam nada (null); None apaga; Solid devolve a cor sólida guardada do
 * preenchimento (a mesma para as duas caixas, `ssolid`); Linear e Radial vindos de gradiente mantêm ponteiros, Overflow
 * e Linear RGB; vindos de Solid ou None partem do último gradiente do painel (de fábrica preto → branco).
 */
export function typeChange(target: PaintTarget, type: PaintType, shown: Fill | null, t: ToolbarPaint): PaintChange | null {
  if (type === 'bitmap' || type === 'hatch' || type === paintTypeOf(shown)) return null;
  if (type === 'none') return colorChangeFor(target, null);
  if (type === 'solid') return colorChangeFor(target, t.fillColor);
  if (shown?.gradient) return gradientChange(target, withKind(shown.gradient, type), 'refit', 'typeSwitch');
  return gradientChange(target, withKind(t.lastGradient ?? DEFAULT_GRADIENT, type), 'refit', 'typeFromSolid');
}

// ---------- Type Bitmap ----------

/** Um item da lista de bitmaps do Color: o bitmap da barra e o nome que a Library mostra. */
export interface BitmapChoice extends BarBitmap {
  readonly name: string;
}

/** Os bitmaps da Library para a lista do Color: nome crescente (como a Library), desempate pelo id. Só os itens bitmap. */
export function colorBitmapList(media: readonly MediaItem[]): readonly BitmapChoice[] {
  return media
    .flatMap((m): BitmapChoice[] => (m.kind === 'bitmap' ? [{ mediaId: m.id, width: m.width, height: m.height, name: m.name }] : []))
    .sort((a, b) => compareLibraryNames(a.name, b.name) || a.mediaId.localeCompare(b.mediaId));
}

/** O que o Type Bitmap escolhe: o último lembrado (t.lastBitmap) se ainda está na lista, senão o primeiro; undefined com a lista vazia. */
export function chosenBitmap(t: ToolbarPaint, list: readonly BitmapChoice[]): BitmapChoice | undefined {
  return list.find((b) => b.mediaId === t.lastBitmap) ?? list[0];
}

const bitmapChange = (b: BarBitmap): PaintChange => ({ kind: 'fillBitmap', bitmap: { mediaId: b.mediaId, width: b.width, height: b.height } });

export type BitmapTypeStep = { readonly kind: 'change'; readonly change: PaintChange } | { readonly kind: 'import' };

/**
 * Type > Bitmap: nada (null) na caixa do traço, que ainda não aceita bitmap, ou com o Bitmap já mostrado; com a Library sem
 * bitmaps abre o Import ('import'); senão o bitmap escolhido (o lembrado ou o primeiro) vai para o preenchimento.
 */
export function bitmapTypeStep(target: PaintTarget, shown: Fill | null, t: ToolbarPaint, list: readonly BitmapChoice[]): BitmapTypeStep | null {
  if (!bitmapTypeEnabled(target) || shown?.bitmap) return null;
  const choice = chosenBitmap(t, list);
  return choice ? { kind: 'change', change: bitmapChange(choice) } : { kind: 'import' };
}

/** Clique numa célula da lista: o preenchimento com aquele bitmap; null na caixa do traço. */
export const bitmapCellChange = (target: PaintTarget, choice: BitmapChoice): PaintChange | null => (bitmapTypeEnabled(target) ? bitmapChange(choice) : null);

/** Depois do Import to Library aberto pela Library vazia: o primeiro dos itens novos (`added`) na ordem da lista; null se nenhum é bitmap. */
export function importedBitmapChange(list: readonly BitmapChoice[], added: readonly string[]): PaintChange | null {
  const first = list.find((b) => added.includes(b.mediaId));
  return first ? bitmapChange(first) : null;
}

/** O item Bitmap da lista Type: só na caixa do preenchimento (o traço ainda não guarda bitmap). */
export const bitmapTypeEnabled = (target: PaintTarget): boolean => target === 'fill';

/** A célula da lista, em px (o original: 28 de lado, miniatura em 26 dentro dela). */
export const BITMAP_CELL_PX = 28;
export const BITMAP_THUMB_PX = 26;

/** A miniatura em 26×26 com a proporção, centrada: caixa em px inteiros a partir do canto da área de 26 (nenhum lado some). */
export function bitmapThumbBox(width: number, height: number): { x: number; y: number; w: number; h: number } {
  const scale = Math.min(BITMAP_THUMB_PX / width, BITMAP_THUMB_PX / height);
  const w = Math.min(BITMAP_THUMB_PX, Math.max(1, Math.round(width * scale)));
  const h = Math.min(BITMAP_THUMB_PX, Math.max(1, Math.round(height * scale)));
  return { x: Math.floor((BITMAP_THUMB_PX - w) / 2), y: Math.floor((BITMAP_THUMB_PX - h) / 2), w, h };
}

// ---------- Type Hatch (função do Flush) ----------

/** Um item da lista de hachuras do Color: a fonte e o nome (o rótulo da pronta ou o nome do símbolo Hatch da Library). */
export interface HatchChoice {
  readonly source: HatchSource;
  readonly name: string;
}

/** O item Hatch da lista Type: só na caixa do preenchimento; com as opções do Flush ligadas 'enabled'; desligadas, 'disabled' só enquanto a pintura mostrada já é hachura (mostra o valor), senão 'absent'. */
export type HatchTypeOption = 'enabled' | 'disabled' | 'absent';
export function hatchTypeOption(target: PaintTarget, hatchOn: boolean, shown: Fill | null): HatchTypeOption {
  if (target !== 'fill') return 'absent';
  if (hatchOn) return 'enabled';
  return shown?.hatch ? 'disabled' : 'absent';
}

/** As oito prontas (os rótulos) e depois os símbolos Hatch da Library por nome (como a Library), desempate pelo id. */
export function colorHatchList(library: readonly SymbolItem[]): readonly HatchChoice[] {
  const presets = HATCH_PRESETS.map((preset): HatchChoice => ({ source: { preset }, name: HATCH_PRESET_LABELS[preset] }));
  const symbols = library
    .filter((i) => i.hatch)
    .sort((a, b) => compareLibraryNames(a.name, b.name) || a.id.localeCompare(b.id))
    .map((i): HatchChoice => ({ source: { symbolId: i.id }, name: i.name }));
  return [...presets, ...symbols];
}

/** O que o Type Hatch escolhe: a última hachura (t.lastHatch) se ainda está na lista, senão Diagonal. */
export function chosenHatch(t: ToolbarPaint, list: readonly HatchChoice[]): HatchChoice {
  return (t.lastHatch && list.find((c) => sameHatchSource(c.source, t.lastHatch!))) || list.find((c) => sameHatchSource(c.source, DEFAULT_HATCH)) || list[0]!;
}

/**
 * O preenchimento que a célula põe, com a identidade: a pronta leva a cor da pronta mostrada (trocar de pronta mantém a cor) e, sem pronta mostrada, a da barra; o símbolo
 * não tem cor. A miniatura da célula desenha este.
 */
export function hatchCellFill(choice: HatchChoice, shown: Fill | null, t: ToolbarPaint): Fill {
  if (!('preset' in choice.source)) return hatchFill({ source: choice.source, matrix: IDENTITY });
  const own = shown?.hatch && 'preset' in shown.hatch.source ? shown.hatch.color : undefined;
  return hatchFill({ source: choice.source, matrix: IDENTITY, color: own ?? t.fillColor });
}

const hatchChange = (fill: Fill): PaintChange => ({ kind: 'fillHatch', source: fill.hatch!.source, ...(fill.hatch!.color !== undefined ? { color: fill.hatch!.color } : {}) });

/** Type > Hatch: nada (null) na caixa do traço, com Hatch já mostrado ou com as opções do Flush desligadas; senão a hachura escolhida no preenchimento. */
export function hatchTypeStep(target: PaintTarget, shown: Fill | null, t: ToolbarPaint, list: readonly HatchChoice[], hatchOn: boolean): PaintChange | null {
  if (target !== 'fill' || !hatchOn || shown?.hatch) return null;
  return hatchChange(hatchCellFill(chosenHatch(t, list), shown, t));
}

/** Clique numa célula da lista: a hachura daquela (a cor por hatchCellFill); null na caixa do traço ou com as opções do Flush desligadas. */
export function hatchCellChange(target: PaintTarget, choice: HatchChoice, shown: Fill | null, t: ToolbarPaint, hatchOn: boolean): PaintChange | null {
  if (target !== 'fill' || !hatchOn) return null;
  return hatchChange(hatchCellFill(choice, shown, t));
}

/** A cor que o Color pede vira a cor das linhas quando uma pronta está mostrada (opções do Flush ligadas); o resto volta igual (as desligadas dão sólido). */
export function hatchColorChange(change: PaintChange, shown: Fill | null, hatchOn: boolean): PaintChange {
  if (change.kind !== 'fillColor' || !hatchOn || !shown?.hatch || !('preset' in shown.hatch.source)) return change;
  return { kind: 'fillHatch', source: shown.hatch.source, color: change.color };
}

/** A cor dos campos R, G, B, Alpha e hex: a das linhas da pronta (preto sem cor); nenhuma na hachura de símbolo, no bitmap e em None; senão a da pintura. */
export function mixerColorOf(p: Fill | null): string | null {
  if (!p || p.bitmap) return null;
  if (p.hatch) return 'preset' in p.hatch.source ? (p.hatch.color ?? '#000000') : null; // doc-color: a pronta sem cor desenha em preto
  return p.color;
}

/** R, G, B, Alpha, hex e o seletor aparecem: não com bitmap, com hachura de símbolo nem com None. */
export const mixerFieldsShown = (p: Fill | null): boolean => mixerColorOf(p) !== null;

/** A lista de hachuras no pé do painel: a pintura mostrada é hachura e as opções do Flush estão ligadas. */
export const hatchListShown = (p: Fill | null, hatchOn: boolean): boolean => !!p?.hatch && hatchOn;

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

/**
 * A célula marcada da lista do Type Bitmap: mostrando a seleção (o `target` dela tem pintura), o bitmap dela; mostrando a barra em bitmap, o último escolhido na lista
 * (`lastBitmap`), não o bitmap que está na barra (o Eyedropper muda a barra e não a célula marcada); undefined = nenhuma. A caixa do traço não tem bitmap.
 */
export function markedBitmapCell(target: PaintTarget, selection: FirstPaints | null, t: ToolbarPaint): string | undefined {
  const own = selection ? selection[target] : null;
  if (own) return own.bitmap?.mediaId;
  return target === 'fill' && t.fillBitmap ? t.lastBitmap : undefined;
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

/** A marca no modo atual; com `shown` null (Type None) RGB, HSB e Add Swatch ficam cinza e nenhum leva marca; com Bitmap ou Hatch só o Add Swatch cinza (somaria a amostra transparente). Help, Close e Close Group seguem. */
export function colorMenuMarks(mode: ColorMode, shown: Fill | null): { readonly disabled: ReadonlySet<string>; readonly checked: ReadonlySet<string> } {
  if (shown === null) return { disabled: new Set(['RGB', 'HSB', 'Add Swatch']), checked: new Set() };
  return { disabled: new Set(shown.bitmap || shown.hatch ? ['Add Swatch'] : []), checked: new Set([mode === 'rgb' ? 'RGB' : 'HSB']) };
}
