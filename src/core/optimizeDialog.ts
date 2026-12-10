// O modelo da janela Optimize Curves, sem DOM: campo (o mesmo do Advanced Smooth), caixas, o que a janela lembra do último OK, a
// sessão do Preview e o texto da mensagem de totais. O componente só traduz teclas e cliques em chamadas daqui.
// ` › ac1`). O campo, o slider e a faixa são os de advancedDialog.ts (nenhuma cópia).

import { advancedField, type AdvancedField } from './advancedDialog';
import type { OptimizeTotals } from './optimizeCurves';

/** O que a janela lembra do último OK (preferência do programa: arquivo optimize-curves.json, fora do documento e do Desfazer). */
export interface OptimizeMemory {
  readonly totals: boolean;
  readonly preview: boolean;
}
/** De fábrica (o estado do original): as duas marcadas. */
export const FACTORY_OPTIMIZE_MEMORY: OptimizeMemory = { totals: true, preview: true };

const PREFS_VERSION = 1;

/** O texto do arquivo de preferências (null, inválido, de outra versão ou com campo que não é booleano → fábrica). */
export function parseOptimizePrefs(text: string | null): OptimizeMemory {
  if (!text) return FACTORY_OPTIMIZE_MEMORY;
  try {
    const json = JSON.parse(text) as { version?: unknown; totals?: unknown; preview?: unknown } | null;
    if (!json || json.version !== PREFS_VERSION || typeof json.totals !== 'boolean' || typeof json.preview !== 'boolean') return FACTORY_OPTIMIZE_MEMORY;
    return { totals: json.totals, preview: json.preview };
  } catch {
    return FACTORY_OPTIMIZE_MEMORY;
  }
}
export const serializeOptimizePrefs = (m: OptimizeMemory): string => JSON.stringify({ version: PREFS_VERSION, totals: m.totals, preview: m.preview });

/** O estado da janela aberta. */
export interface OptimizeDialogFields {
  readonly strength: AdvancedField;
  readonly totals: boolean;
  readonly preview: boolean;
}

/** A janela abre com a memória e a força em 0 (a força volta sempre a 0). */
export function openOptimizeDialog(memory: OptimizeMemory): OptimizeDialogFields {
  return { strength: advancedField(0), totals: memory.totals, preview: memory.preview };
}

/** A força que o OK e o Preview usam: parte inteira (12.5 = 12, como), presa em 0..100. */
export function optimizeStrength(fields: OptimizeDialogFields): number {
  return Math.max(0, Math.min(100, Math.trunc(fields.strength.value)));
}

/** O OK: grava as duas caixas (a força não). Cancel e Esc não chamam. */
export function rememberOptimize(fields: OptimizeDialogFields): OptimizeMemory {
  return { totals: fields.totals, preview: fields.preview };
}

/** A sessão do Preview: a força que o palco mostra e a do último Preview que rodou com força >= 1 (a linha desfeita que o Cancel deixa). */
export interface OptimizePreview {
  readonly shown: number | null;
  readonly lastRun: number | null;
}
export const NO_OPTIMIZE_PREVIEW: OptimizePreview = { shown: null, lastRun: null };

/**
 * Uma confirmação (campo deixado, slider fechado, Preview clicado; a caixa de totais não confirma), com os campos já mudados: Preview
 * desligado ou força 0 → `shown` null (o original) e `lastRun` igual; senão `shown` = `lastRun` = a força.
 */
export function confirmOptimizePreview(preview: OptimizePreview, fields: OptimizeDialogFields): OptimizePreview {
  const strength = optimizeStrength(fields);
  if (!fields.preview || strength < 1) return { shown: null, lastRun: preview.lastRun };
  return { shown: strength, lastRun: strength };
}

/** P = parte inteira de 100·(N−M)/N (0 com N = 0). */
export function reductionPercent(t: OptimizeTotals): number {
  return t.original === 0 ? 0 : Math.floor((100 * (t.original - t.optimized)) / t.original);
}

/** As três frases da mensagem do original, em parágrafos. */
export function optimizeTotalsMessage(t: OptimizeTotals): string {
  return [
    `Curves before: ${t.original}.`,
    `Curves after: ${t.optimized}.`,
    `Reduction: ${reductionPercent(t)}%.`,
  ].join('\n\n');
}
