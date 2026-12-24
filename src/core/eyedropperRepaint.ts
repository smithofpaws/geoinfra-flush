// O Eyedropper com uma seleção no palco repinta a seleção com o que pegou, como o original: um preenchimento pego muda só os preenchimentos
// selecionados, um traço pego só os traços, e cada linha do History é um passo de Desfazer. Puro e imutável.

import { MISSING_BITMAP_FILL_COLOR, type BitmapSizes } from './bitmapFill';
import type { Doc } from './document';
import { gradientLook } from './gradient';
import { paintStepAction, type StepAction } from './historyPanel';
import { repaintStageSelection, stageSelectionHas } from './multiLayer';
import type { PickedStyle } from './paint';
import { solidOfPicked, toolbarStroke, type PaintChange, type RepaintTarget, type ToolbarPaint } from './repaint';
import type { PlacedSelection } from './selection';
import { sameStrokeStyle, withStrokePaint, type Fill, type Stroke } from './shape';

export interface PickContext {
  /** A barra ANTES do clique: decide o "Edit Stroke" e o `solid` de um gradiente que não o traga. */
  readonly bar: ToolbarPaint;
  readonly hatchOn: boolean;
  readonly bitmaps: BitmapSizes;
}

export interface PickedChange {
  readonly change: PaintChange;
  readonly only: RepaintTarget;
  /** 'always': grava a linha se a seleção tem o que ela pinta, mesmo sem mudar nada; 'changed': só se algo mudou. */
  readonly records: 'always' | 'changed';
}

/** A cor sólida: o texto numa linha própria, antes da das formas. */
const solidChanges = (color: string): PickedChange[] => [
  { change: { kind: 'fillColor', color }, only: 'text', records: 'always' },
  { change: { kind: 'fillColor', color }, only: 'shapes', records: 'changed' },
];

const shapes = (change: PaintChange): PickedChange => ({ change, only: 'shapes', records: 'changed' });

function fillChanges(fill: Fill, ctx: PickContext): PickedChange[] {
  if (fill.bitmap) {
    const size = ctx.bitmaps(fill.bitmap.mediaId);
    if (!size) return solidChanges(MISSING_BITMAP_FILL_COLOR);
    return [shapes({ kind: 'fillBitmap', bitmap: { mediaId: fill.bitmap.mediaId, width: size.width, height: size.height }, fit: 'others' })];
  }
  // Cada região recebe o gradiente ajustado à própria caixa, não a matriz da origem (que vai só para o Lock Fill). A cor sólida lembrada vai junto
  // com o da origem; a barra responde só por um gradiente que não a tenha.
  if (fill.gradient) return [shapes({ kind: 'fillGradient', gradient: gradientLook(fill.gradient), fit: 'others', gesture: 'sample', solid: fill.solid ?? ctx.bar.fillColor })];
  const { hatch } = fill;
  if (hatch && ctx.hatchOn) return [shapes({ kind: 'fillHatch', source: hatch.source, ...(hatch.color !== undefined ? { color: hatch.color } : {}) })];
  return solidChanges(hatch?.color ?? fill.color);
}

/** A cor (ou o gradiente) sempre; o estilo inteiro em seguida só se o da barra era outro (a comparação é com a barra, não com a seleção). */
function strokeChanges(stroke: Stroke, ctx: PickContext): PickedChange[] {
  // Traço de bitmap: nunca a amostra transparente. Sem o item, o vermelho dele.
  const size = stroke.bitmap ? ctx.bitmaps(stroke.bitmap.mediaId) : undefined;
  if (stroke.bitmap && !size) return strokeChanges(withStrokePaint(stroke, { color: MISSING_BITMAP_FILL_COLOR }), ctx);
  const paint: PaintChange = stroke.bitmap
    ? { kind: 'strokeBitmap', bitmap: { mediaId: stroke.bitmap.mediaId, width: size!.width, height: size!.height } }
    : stroke.gradient
      ? { kind: 'strokeGradient', gradient: stroke.gradient, fit: 'refit', gesture: 'sample' }
      : { kind: 'strokeColor', color: stroke.color };
  const out: PickedChange[] = [{ change: paint, only: 'shapes', records: 'always' }];
  if (!sameStrokeStyle(toolbarStroke(ctx.bar), stroke)) {
    const whole = stroke.gradient ? { ...stroke, gradient: gradientLook(stroke.gradient) } : stroke;
    out.push({ change: { kind: 'wholeStroke', stroke: whole }, only: 'shapes', records: 'always' });
  }
  return out;
}

/** As mudanças de um clique, na ordem das linhas do History. Não olha a seleção. */
export function pickedChanges(picked: PickedStyle, shift: boolean, ctx: PickContext): readonly PickedChange[] {
  // Com o Shift a mesma cor vai aos preenchimentos e depois aos traços, sem espessura nem estilo.
  if (shift) {
    const color = solidOfPicked(picked);
    return [...solidChanges(color), { change: { kind: 'strokeColor', color }, only: 'shapes', records: 'always' }];
  }
  if (picked.kind === 'stroke') return strokeChanges(picked.stroke, ctx);
  if (picked.kind === 'fill') return fillChanges(picked.fill, ctx);
  return solidChanges(picked.color);
}

/** Uma linha gravada, com o estado DEPOIS dela. */
export interface RepaintStep {
  readonly action: StepAction;
  readonly change: PaintChange;
  readonly doc: Doc;
  readonly selection: PlacedSelection;
}

/** As linhas que o clique grava na seleção do palco (uma camada ou várias), encadeadas; [] = nada a repintar. A seleção continua. Não muta. */
export function repaintWithPicked(doc: Doc, sel: PlacedSelection, picked: PickedStyle, shift: boolean, ctx: PickContext): readonly RepaintStep[] {
  const steps: RepaintStep[] = [];
  let current = doc;
  let selection = sel;
  for (const { change, only, records } of pickedChanges(picked, shift, ctx)) {
    if (records === 'always' && !stageSelectionHas(current, selection, only === 'text' ? 'text' : 'stroke')) continue;
    const edit = repaintStageSelection(current, selection, change, only);
    if (edit) {
      current = edit.doc;
      selection = edit.selection ?? selection;
    } else if (records === 'changed') continue;
    steps.push({ action: paintStepAction(change), change, doc: current, selection });
  }
  return steps;
}
