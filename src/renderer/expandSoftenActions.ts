// A fiação de Modify > Shape > Expand Fill... e Soften Fill Edges... com o App: abre a janela com o que ela lembra do último OK (arquivo
// expand-soften.json), confere o OK pelo core, grava a memória, grava o passo e aplica. Cancel e Esc só fecham. Nenhuma regra mora aqui: a geometria é de
// core/expandSoften.ts (pelo laço de camadas de core/multiLayer.ts) e as janelas de core/expandSoftenDialog.ts. Precedente: modifyShapeActions.ts.
import { useEffect, useRef, useState } from 'react';
import {
  checkExpandFields,
  checkSoftenFields,
  FACTORY_EXPAND_SOFTEN_MEMORY,
  openExpandDialog,
  openSoftenDialog,
  parseExpandSoftenPrefs,
  rememberExpand,
  rememberSoften,
  serializeExpandSoftenPrefs,
  type ExpandFields,
  type ExpandSoftenMemory,
  type SoftenFields,
} from '../core/expandSoftenDialog';
import type { Doc } from '../core/document';
import type { StepAction } from '../core/historyPanel';
import { expandStageSelection, softenStageSelection, stageSelectionHasShape } from '../core/multiLayer';
import type { PlaybackGesture } from '../core/playback';
import type { StageSelection } from './components/StageArea';

export type ExpandSoftenDialogState =
  | { readonly kind: 'expand'; readonly fields: ExpandFields }
  | { readonly kind: 'soften'; readonly fields: SoftenFields };

export interface ExpandSoftenActions {
  dialog: ExpandSoftenDialogState | null;
  /** Expand Fill... e Soften Fill Edges...: com stageSelectionHasShape e gate('stageCommand'); senão nada. Abre com a memória. */
  open: (kind: 'expand' | 'soften') => void;
  /**
   * OK: confere os campos; recusado → devolve { alert, field } e a janela fica aberta (nada muda). Aceito → grava a memória e o arquivo, fecha, aplica
   * pelo core e grava o passo (também quando a forma some, só o traço é apagado ou nada muda); null do core → nada. Devolve null.
   */
  okExpand: (f: ExpandFields) => { readonly alert: string; readonly field: 'distance' } | null;
  okSoften: (f: SoftenFields) => { readonly alert: string; readonly field: 'steps' | 'distance' } | null;
  /** Cancel e Esc: só fecha (nem memória nem passo). */
  cancel: () => void;
}

interface Args {
  view: Doc;
  selection: StageSelection | null;
  gate: (gesture: PlaybackGesture) => boolean;
  checkpoint: (action: StepAction, edit: { doc: Doc; selection: StageSelection | null; current: number | null }) => void;
  setView: (doc: Doc) => void;
  setSelection: (selection: StageSelection | null) => void;
  endNudge: () => void;
  followCurrent: (current: number | null) => void;
}

export function useExpandSoftenActions(args: Args): ExpandSoftenActions {
  const [dialog, setDialog] = useState<ExpandSoftenDialogState | null>(null);
  // O que as janelas lembram do último OK: preferência do programa (vem do arquivo da pasta de dados, fábrica sem ele; fora do documento e do Desfazer).
  const memory = useRef<ExpandSoftenMemory>(FACTORY_EXPAND_SOFTEN_MEMORY);
  const latest = useRef(args);
  latest.current = args;

  useEffect(() => {
    let alive = true;
    void window.host
      ?.getExpandSoftenPrefs?.()
      .then((text) => {
        if (alive) memory.current = parseExpandSoftenPrefs(text);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const open = (kind: 'expand' | 'soften'): void => {
    const a = latest.current;
    if (!a.selection || !stageSelectionHasShape(a.view, a.selection) || !a.gate('stageCommand')) return;
    setDialog(kind === 'expand' ? { kind, fields: openExpandDialog(memory.current) } : { kind, fields: openSoftenDialog(memory.current) });
  };

  const remember = (next: ExpandSoftenMemory): void => {
    memory.current = next;
    window.host?.setExpandSoftenPrefs?.(serializeExpandSoftenPrefs(next));
  };

  /** Aplica o resultado do core: um passo por OK (a seleção de antes), documento e seleção novos e a camada atual. */
  const apply = (edit: { doc: Doc; selection: StageSelection | null; current: number | null } | null, action: StepAction): void => {
    const a = latest.current;
    if (!edit) return;
    a.endNudge();
    a.checkpoint(action, edit);
    if (edit.doc !== a.view) a.setView(edit.doc);
    a.setSelection(edit.selection);
    a.followCurrent(edit.current);
  };

  const okExpand = (f: ExpandFields): { readonly alert: string; readonly field: 'distance' } | null => {
    const a = latest.current;
    const r = checkExpandFields(f);
    if (!r.ok) return { alert: r.alert, field: r.field };
    remember(rememberExpand(memory.current, r.params));
    setDialog(null);
    if (a.selection) apply(expandStageSelection(a.view, a.selection, r.params), 'shape.expandFill');
    return null;
  };

  const okSoften = (f: SoftenFields): { readonly alert: string; readonly field: 'steps' | 'distance' } | null => {
    const a = latest.current;
    const r = checkSoftenFields(f);
    if (!r.ok) return { alert: r.alert, field: r.field };
    remember(rememberSoften(memory.current, r.params));
    setDialog(null);
    if (a.selection) apply(softenStageSelection(a.view, a.selection, r.params), 'shape.softenFillEdges');
    return null;
  };

  return { dialog, open, okExpand, okSoften, cancel: () => setDialog(null) };
}
