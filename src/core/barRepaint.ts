// Swap colors e Black and white com seleção, como o original: a barra muda e a seleção é pintada com as cores dela, numa linha só do History.
// Fora de repaint.ts porque precisa de multiLayer.ts, que já importa repaint.ts. Puro e imutável.

import type { Doc } from './document';
import type { StepAction } from './historyPanel';
import { repaintStageSelection, type StageEdit } from './multiLayer';
import { toolbarAfterBlackWhite, toolbarAfterSwap, type PaintChange, type ToolbarPaint } from './repaint';
import type { PlacedSelection } from './selection';

export type BarCommand = 'swap' | 'blackWhite';

export interface BarCommandResult {
  readonly toolbar: ToolbarPaint;
  /** A seleção pintada com a barra nova; null = sem seleção, ou nada mudou: só a barra. */
  readonly edit: StageEdit | null;
  readonly action: StepAction;
}

const fillChange = (t: ToolbarPaint): PaintChange =>
  t.noFill
    ? { kind: 'noFill' }
    : t.fillBitmap
      ? { kind: 'fillBitmap', bitmap: t.fillBitmap }
      : t.fillGradient
        ? { kind: 'fillGradient', gradient: t.fillGradient, fit: 'refit', gesture: 'typeSwitch', solid: t.fillColor }
        : { kind: 'fillColor', color: t.fillColor };

const strokeChange = (t: ToolbarPaint): PaintChange =>
  t.noStroke
    ? { kind: 'noStroke' }
    : t.strokeBitmap
      ? { kind: 'strokeBitmap', bitmap: t.strokeBitmap }
      : t.strokeGradient
        ? { kind: 'strokeGradient', gradient: t.strokeGradient, fit: 'refit', gesture: 'typeSwitch' }
        : { kind: 'strokeColor', color: t.strokeColor };

/** O comando aplicado à barra e, com seleção, à seleção. Quem chama grava um checkpoint(action) antes de trocar o documento, só com `edit`. */
export function applyBarCommand(cmd: BarCommand, bar: ToolbarPaint, doc: Doc, sel: PlacedSelection | null): BarCommandResult {
  const toolbar = cmd === 'swap' ? toolbarAfterSwap(bar) : toolbarAfterBlackWhite(bar);
  const action: StepAction = cmd === 'swap' ? 'paint.swap' : 'paint.blackWhite';
  // "No color" apaga o atributo e solta a seleção: vai por último; nas duas caixas, a seleção não muda.
  const changes = toolbar.noFill && toolbar.noStroke ? [] : [fillChange(toolbar), strokeChange(toolbar)].sort((a, b) => Number(a.kind === 'noFill' || a.kind === 'noStroke') - Number(b.kind === 'noFill' || b.kind === 'noStroke'));
  let edit: StageEdit | null = null;
  for (const change of changes) {
    const on: PlacedSelection | null = edit ? edit.selection : sel;
    if (!on) break;
    const next = repaintStageSelection(edit ? edit.doc : doc, on, change);
    if (next) edit = next;
  }
  return { toolbar, edit, action };
}
