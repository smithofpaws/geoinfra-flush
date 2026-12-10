// A fiação das janelas Advanced Smooth e Advanced Straighten com o App: abre a janela com a memória da sessão, guarda a base (o documento
// visível e a seleção da abertura), calcula o palco do Preview, grava o passo do OK e a linha desfeita que o Cancel deixa depois de um Preview.
// Nenhuma regra mora aqui: o ajuste é de core/advancedAdjust.ts, a janela de core/advancedDialog.ts e a linha desfeita de core/history.ts
//. Precedente: symbolActions.ts e stageClipboardActions.ts.
import { useMemo, useRef, useState } from 'react';
import type { Doc } from '../core/document';
import {
  FACTORY_ADVANCED_MEMORY,
  NO_PREVIEW,
  advancedParams,
  confirmPreview,
  openAdvancedDialog,
  rememberAdvanced,
  type AdvancedDialogFields,
  type AdvancedKind,
  type AdvancedMemory,
  type AdvancedPreview,
} from '../core/advancedDialog';
import { recordUndone, type History } from '../core/history';
import { adjustStepAction, stepRecord, type StepAction } from '../core/historyPanel';
import { advancedStageSelection, stageSelectionHasShape } from '../core/multiLayer';
import type { PlaybackGesture } from '../core/playback';
import type { StageSelection } from './components/StageArea';

export interface AdvancedDialogState {
  /** O que a janela abriu (o componente guarda os campos dele a partir daqui). */
  readonly fields: AdvancedDialogFields;
  /** O documento visível e a seleção da abertura: o OK e o Preview partem sempre daqui (o documento de verdade não muda com a janela aberta). */
  readonly base: { readonly view: Doc; readonly selection: StageSelection };
  readonly preview: AdvancedPreview;
}

export interface AdvancedActions {
  dialog: AdvancedDialogState | null;
  /** Modify > Shape > Advanced ... e o atalho: com a seleção que habilita (stageSelectionHasShape) e gate('stageCommand'); senão nada. */
  open: (kind: AdvancedKind) => void;
  /** O que o palco mostra com a janela aberta: o resultado de `preview.shown`, ou null = o de sempre. */
  stage: { doc: Doc; selection: StageSelection | null } | null;
  /** Uma confirmação (campo deixado, slider fechado, caixa de ângulo, Preview): roda o Preview. */
  confirm: (fields: AdvancedDialogFields) => void;
  /** O OK: guarda a memória, grava o passo e aplica os valores da janela na hora do OK (não os do último Preview). */
  ok: (fields: AdvancedDialogFields) => void;
  /** Cancel e Esc: o desenho volta ao original; um Preview que rodou com força >= 1 deixa a linha desfeita no lugar do refazer. */
  cancel: () => void;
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
}

export function useAdvancedActions<S>(args: Args<S>): AdvancedActions {
  const [dialog, setDialog] = useState<AdvancedDialogState | null>(null);
  // O que as janelas lembram do último OK: preferência do programa (a sessão inteira, fora do documento e do Desfazer).
  const memory = useRef<AdvancedMemory>(FACTORY_ADVANCED_MEMORY);
  const latest = useRef(args);
  latest.current = args;

  const open = (kind: AdvancedKind): void => {
    const a = latest.current;
    if (!a.selection || !stageSelectionHasShape(a.view, a.selection) || !a.gate('stageCommand')) return;
    setDialog({ fields: openAdvancedDialog(kind, memory.current), base: { view: a.view, selection: a.selection }, preview: NO_PREVIEW });
  };

  const shown = dialog?.preview.shown ?? null;
  const base = dialog?.base ?? null;
  const stage = useMemo(() => {
    if (!shown || !base) return null;
    const edit = advancedStageSelection(base.view, base.selection, shown);
    return edit ? { doc: edit.doc, selection: edit.selection } : null;
  }, [shown, base]);

  const confirm = (fields: AdvancedDialogFields): void => setDialog((d) => (d ? { ...d, preview: confirmPreview(d.preview, fields) } : d));

  const ok = (fields: AdvancedDialogFields): void => {
    const a = latest.current;
    if (!dialog) return;
    memory.current = rememberAdvanced(memory.current, fields);
    const edit = advancedStageSelection(dialog.base.view, dialog.base.selection, advancedParams(fields));
    setDialog(null);
    // Um passo por OK, também sem mudança, com a seleção de antes (o documento de verdade é o da abertura).
    a.endNudge();
    a.checkpoint(adjustStepAction(fields.kind));
    if (!edit) return;
    if (edit.doc !== a.view) a.setView(edit.doc);
    a.setSelection(edit.selection);
  };

  const cancel = (): void => {
    const a = latest.current;
    const run = dialog?.preview.lastRun ?? null;
    const base0 = dialog?.base ?? null;
    setDialog(null);
    // Sem Preview que rodou com força >= 1 o History não muda. Com ele, o último Preview vira a linha desfeita (cinza) no lugar do refazer.
    if (!run || !base0) return;
    const edit = advancedStageSelection(base0.view, base0.selection, run);
    if (!edit) return;
    const after = a.snapshotWith(edit.doc, edit.selection);
    a.setHistory((h) => recordUndone(h, after, stepRecord(adjustStepAction(run.kind))));
    // No Flush todo desfazer liga o asterisco do arquivo.
    a.markChanged();
  };

  return { dialog, open, stage, confirm, ok, cancel };
}
