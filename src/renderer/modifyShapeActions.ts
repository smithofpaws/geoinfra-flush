// A fiação de Modify > Shape > Optimize... e Convert Lines to Fills com o App: abre a janela Optimize Curves com o que ela lembra do último OK (arquivo
// optimize-curves.json), guarda a base (o documento visível e a seleção da abertura), calcula o palco do Preview, grava o passo do OK, mostra a mensagem de
// totais e deixa a linha desfeita que o Cancel deixa depois de um Preview. Nenhuma regra mora aqui: o ajuste é de core/optimizeCurves.ts e core/strokeToFill.ts
// (pelo laço de camadas de core/multiLayer.ts), a janela de core/optimizeDialog.ts e a linha desfeita de core/history.ts.
// Precedente: advancedActions.ts.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Doc } from '../core/document';
import { recordUndone, type History } from '../core/history';
import { stepRecord, type StepAction } from '../core/historyPanel';
import { convertStageSelection, optimizeStageSelection, stageSelectionHasShape } from '../core/multiLayer';
import {
  FACTORY_OPTIMIZE_MEMORY,
  NO_OPTIMIZE_PREVIEW,
  confirmOptimizePreview,
  openOptimizeDialog,
  optimizeStrength,
  optimizeTotalsMessage,
  parseOptimizePrefs,
  rememberOptimize,
  serializeOptimizePrefs,
  type OptimizeDialogFields,
  type OptimizeMemory,
  type OptimizePreview,
} from '../core/optimizeDialog';
import type { PlaybackGesture } from '../core/playback';
import type { StageSelection } from './components/StageArea';

export interface OptimizeDialogState {
  /** O que a janela abriu (o componente guarda os campos dele a partir daqui). */
  readonly fields: OptimizeDialogFields;
  /** O documento visível e a seleção da abertura: o OK e o Preview partem sempre daqui (o documento de verdade não muda com a janela aberta). */
  readonly base: { readonly view: Doc; readonly selection: StageSelection };
  readonly preview: OptimizePreview;
}

export interface ModifyShapeActions {
  dialog: OptimizeDialogState | null;
  /** Optimize... e Ctrl+Alt+Shift+C: com a seleção que habilita (stageSelectionHasShape) e gate('stageCommand'); senão nada. */
  openOptimize: () => void;
  /** O que o palco mostra com a janela aberta: o resultado de `preview.shown`, ou null = o de sempre. */
  stage: { doc: Doc; selection: StageSelection | null } | null;
  /** Uma confirmação (campo deixado, slider fechado, Preview): roda o Preview. */
  confirm: (fields: OptimizeDialogFields) => void;
  /**
   * O OK: guarda a memória, grava o passo (sempre, também sem mudança e com força 0) e aplica a força dos campos na hora do OK (não a do último
   * Preview); com "Show totals message", depois de pôr documento e seleção, abre a mensagem.
   */
  ok: (fields: OptimizeDialogFields) => void;
  /** Cancel e Esc: o desenho volta ao original; um Preview que rodou com força >= 1 deixa a linha desfeita no lugar do refazer. */
  cancel: () => void;
  /** Convert Lines to Fills: age na hora, sem janela; um passo só quando algo é convertido. */
  convertLinesToFills: () => void;
}

interface Args<S> {
  view: Doc;
  selection: StageSelection | null;
  gate: (gesture: PlaybackGesture) => boolean;
  checkpoint: (action: StepAction) => void;
  setView: (doc: Doc) => void;
  setSelection: (selection: StageSelection | null) => void;
  /** O Snapshot de agora com o documento visível `viewDoc` (levado ao root pela edição no lugar e pela lente de símbolo) e a seleção dada. */
  snapshotWith: (viewDoc: Doc, selection: StageSelection | null) => S;
  setHistory: (f: (h: History<S>) => History<S>) => void;
  markChanged: () => void;
  endNudge: () => void;
  /** A caixa de aviso do programa (só OK). */
  tell: (text: string) => Promise<void>;
}

export function useModifyShapeActions<S>(args: Args<S>): ModifyShapeActions {
  const [dialog, setDialog] = useState<OptimizeDialogState | null>(null);
  // O que a janela lembra do último OK: preferência do programa (vem do arquivo da pasta de dados, fábrica sem ele; fora do documento e do Desfazer).
  const memory = useRef<OptimizeMemory>(FACTORY_OPTIMIZE_MEMORY);
  const latest = useRef(args);
  latest.current = args;

  useEffect(() => {
    let alive = true;
    void window.host
      ?.getOptimizePrefs?.()
      .then((text) => {
        if (alive) memory.current = parseOptimizePrefs(text);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const enabled = (): boolean => {
    const a = latest.current;
    return !!a.selection && stageSelectionHasShape(a.view, a.selection) && a.gate('stageCommand');
  };

  const openOptimize = (): void => {
    const a = latest.current;
    if (!a.selection || !enabled()) return;
    setDialog({ fields: openOptimizeDialog(memory.current), base: { view: a.view, selection: a.selection }, preview: NO_OPTIMIZE_PREVIEW });
  };

  const shown = dialog?.preview.shown ?? null;
  const base = dialog?.base ?? null;
  const stage = useMemo(() => {
    if (shown === null || !base) return null;
    const r = optimizeStageSelection(base.view, base.selection, shown);
    return r ? { doc: r.edit.doc, selection: r.edit.selection } : null;
  }, [shown, base]);

  const confirm = (fields: OptimizeDialogFields): void => setDialog((d) => (d ? { ...d, preview: confirmOptimizePreview(d.preview, fields) } : d));

  const ok = (fields: OptimizeDialogFields): void => {
    const a = latest.current;
    if (!dialog) return;
    memory.current = rememberOptimize(fields);
    window.host?.setOptimizePrefs?.(serializeOptimizePrefs(memory.current));
    const r = optimizeStageSelection(dialog.base.view, dialog.base.selection, optimizeStrength(fields));
    setDialog(null);
    // Um passo por OK, também sem mudança e com força 0, com a seleção de antes (o documento de verdade é o da abertura).
    a.endNudge();
    a.checkpoint('shape.optimize');
    if (!r) return;
    if (r.edit.doc !== a.view) a.setView(r.edit.doc);
    a.setSelection(r.edit.selection);
    if (fields.totals) void a.tell(optimizeTotalsMessage(r.totals));
  };

  const cancel = (): void => {
    const a = latest.current;
    const run = dialog?.preview.lastRun ?? null;
    const base0 = dialog?.base ?? null;
    setDialog(null);
    // Sem Preview que rodou com força >= 1 o History não muda. Com ele, o último Preview vira a linha desfeita (cinza) no lugar do refazer.
    if (run === null || !base0) return;
    const r = optimizeStageSelection(base0.view, base0.selection, run);
    if (!r) return;
    const after = a.snapshotWith(r.edit.doc, r.edit.selection);
    a.setHistory((h) => recordUndone(h, after, stepRecord('shape.optimize')));
    // No Flush todo desfazer liga o asterisco do arquivo.
    a.markChanged();
  };

  const convertLinesToFills = (): void => {
    const a = latest.current;
    if (!a.selection || !enabled()) return;
    const edit = convertStageSelection(a.view, a.selection);
    // Sem traço selecionado nada muda e nenhuma linha é gravada.
    if (!edit) return;
    a.endNudge();
    a.checkpoint('shape.convertLinesToFills');
    if (edit.doc !== a.view) a.setView(edit.doc);
    a.setSelection(edit.selection);
  };

  return { dialog, openOptimize, stage, confirm, ok, cancel, convertLinesToFills };
}
