// A fiação do painel Transform, da janela Scale and Rotate e do cadeado do W/H com o App: guarda o Constrain (estado do programa, desligado de partida),
// a memória do painel (o que os campos mostram e o que o Duplicate repete, chaveada pela identidade da seleção), o rádio e a memória da janela (só da sessão,
// sem disco: o original não grava os valores ao sair) e entrega ao App o resultado pronto do core. Nenhuma regra mora aqui: o que cada campo e botão faz está em
// é testado no core. Precedente: alignActions.ts.
import { useRef, useState } from 'react';
import type { Doc } from '../core/document';
import type { StepAction } from '../core/historyPanel';
import type { StageEdit } from '../core/multiLayer';
import type { PlacedSelection } from '../core/selection';
import {
  FACTORY_SCALE_ROTATE,
  INITIAL_PANEL_MEMORY,
  memoryAfterDuplicate,
  memoryAfterEdit,
  settledPanelValues,
  nextPanelMemory,
  parseTransformField,
  readScaleRotateFields,
  scaleAndRotateStage,
  scaleRotateText,
  targetValues,
  transformPanelButtons,
  transformPanelDuplicate,
  transformPanelEdit,
  transformPanelRemove,
  transformPanelReset,
  transformPanelView,
  type ScaleRotateMemory,
  type TransformField,
  type TransformPanelMemory,
  type TransformPanelView,
  type TransformRadio,
  type TransformValues,
} from '../core/transformPanel';

/** O estado de antes de um passo: o retrato que o Ctrl+Z devolve (o do começo de um arraste, ou o da cópia no Duplicate). */
export interface StepBefore {
  doc: Doc;
  selection: PlacedSelection | null;
}

interface Args {
  /** A vista das ferramentas (o documento que o palco mostra), a seleção e o quadro atual. */
  state: { view: Doc; selection: PlacedSelection | null; frame: number };
  /** O App grava `checkpoint(action, before)`, põe a vista e a seleção do resultado e segue a camada atual. */
  apply: (action: StepAction, edit: StageEdit, before?: StepBefore) => void;
  /** Põe a vista e a seleção do resultado SEM passo (o arraste do número, ao vivo). */
  live: (edit: StageEdit) => void;
  /** O portão da reprodução (gate('stageCommand')): false = o gesto não age. */
  gate: () => boolean;
  endNudge: () => void;
}

export interface TransformPanelActions {
  view: TransformPanelView;
  memory: TransformPanelMemory;
  constrain: boolean;
  buttons: ReturnType<typeof transformPanelButtons>;
  /** O rádio Rotate/Skew: só a memória do painel; não é passo nem muda o documento. */
  setRadio: (r: TransformRadio) => void;
  /** Liga e desliga o Constrain (o cadeado do W/H do Properties lê o mesmo); estado do programa, sem passo. */
  toggleConstrain: () => void;
  /** Enter, Tab ou clique fora num dos cinco campos. */
  commitField: (field: TransformField, text: string) => void;
  /** O arraste do número: ao vivo sem passo; 'end' grava um passo com o estado do 'begin' (nenhum se nada mudou). */
  scrub: (field: TransformField, phase: 'begin' | 'move' | 'end', value?: number) => void;
  reset: () => void;
  remove: () => void;
  duplicate: () => void;
  /** A janela Scale and Rotate: abre com a memória da sessão; null = fechada. */
  dialog: { scale: string; rotate: string } | null;
  openScaleRotate: () => void;
  closeDialog: () => void;
  /** null = aplicou e fechou; texto = aviso, a janela fica. */
  scaleRotateOk: (scaleText: string, rotateText: string) => string | null;
}

export function useTransformPanel(args: Args): TransformPanelActions {
  const [constrain, setConstrain] = useState(false);
  const [dialog, setDialog] = useState<{ scale: string; rotate: string } | null>(null);
  const [, redraw] = useState(0);
  const memoryRef = useRef<TransformPanelMemory>(INITIAL_PANEL_MEMORY);
  /** O que a janela lembra: o último OK, só nesta sessão (fechar o programa volta a 100 e 0). */
  const dialogMemory = useRef<ScaleRotateMemory>(FACTORY_SCALE_ROTATE);
  /** `last` = o último valor do 'move': o 'end' (solto sem valor) grava o que o campo mostrava, não 0. */
  const scrubBase = useRef<{ doc: Doc; selection: PlacedSelection; memory: TransformPanelMemory; last: number | null } | null>(null);
  const latest = useRef(args);
  latest.current = args;

  const { view: doc, selection, frame } = args.state;
  // O painel só age na seleção do quadro atual (com vários quadros ela é do cursor, com o keyframe de cada parte).
  const sel = selection && selection.frame === frame ? selection : null;
  const view = transformPanelView(doc, sel);
  memoryRef.current = nextPanelMemory(memoryRef.current, sel, view);
  const memory = memoryRef.current;
  const buttons = transformPanelButtons(view, memory.shown);

  const now = () => {
    const { state, apply, live, gate, endNudge } = latest.current;
    const s = state.selection && state.selection.frame === state.frame ? state.selection : null;
    return { doc: state.view, sel: s, apply, live, gate, endNudge, view: transformPanelView(state.view, s) };
  };
  const shownOf = (v: TransformPanelView): TransformValues | null => (v.kind === 'none' ? null : (memoryRef.current.shown ?? v.values));

  const commitField = (field: TransformField, text: string): void => {
    const n = now();
    if (!n.sel || n.view.kind === 'none' || !n.gate()) return;
    const target = targetValues(shownOf(n.view)!, field, parseTransformField(field, text), constrain);
    const edit = transformPanelEdit(n.doc, n.sel, target);
    if (!edit) {
      // Mesmo valor (ou nada que mude): o campo mostra o digitado, sem passo.
      memoryRef.current = memoryAfterEdit(memoryRef.current, n.sel, target);
      redraw((v) => v + 1);
      return;
    }
    n.endNudge();
    memoryRef.current = memoryAfterEdit(memoryRef.current, edit.selection, settledPanelValues(edit.selection, target));
    n.apply('transformPanel.edit', edit);
  };

  const scrub = (field: TransformField, phase: 'begin' | 'move' | 'end', given?: number): void => {
    const n = now();
    if (phase === 'begin') {
      if (n.sel && n.view.kind !== 'none' && n.gate()) scrubBase.current = { doc: n.doc, selection: n.sel, memory: memoryRef.current, last: null };
      return;
    }
    const base = scrubBase.current;
    if (!base) return;
    const value = given ?? base.last;
    if (value === null) {
      // Soltou sem nunca ter movido: nada a gravar.
      if (phase === 'end') scrubBase.current = null;
      return;
    }
    base.last = value;
    const baseView = transformPanelView(base.doc, base.selection);
    if (baseView.kind === 'none') return;
    const target = targetValues(base.memory.shown ?? baseView.values, field, value, constrain);
    const edit = transformPanelEdit(base.doc, base.selection, target);
    if (phase === 'move') {
      // Ao vivo: o resultado a partir do estado do aperto, sem passo; o campo mostra o valor do mouse.
      n.live(edit ?? { doc: base.doc, selection: base.selection, current: null });
      memoryRef.current = memoryAfterEdit(base.memory, edit ? edit.selection : base.selection, target);
      redraw((v) => v + 1);
      return;
    }
    scrubBase.current = null;
    if (!edit) {
      n.live({ doc: base.doc, selection: base.selection, current: null });
      memoryRef.current = memoryAfterEdit(base.memory, base.selection, target);
      redraw((v) => v + 1);
      return;
    }
    n.endNudge();
    memoryRef.current = memoryAfterEdit(base.memory, edit.selection, settledPanelValues(edit.selection, target));
    n.apply('transformPanel.edit', edit, { doc: base.doc, selection: base.selection });
  };

  const reset = (): void => {
    const n = now();
    if (!n.sel || n.view.kind === 'none' || !n.gate()) return;
    const shown = shownOf(n.view)!;
    const edit = transformPanelReset(n.doc, n.sel, shown);
    if (!edit) return;
    n.endNudge();
    memoryRef.current = memoryAfterEdit(memoryRef.current, edit.selection, settledPanelValues(edit.selection, { ...shown, width: 100, height: 100 }));
    n.apply('transformPanel.reset', edit);
  };

  const remove = (): void => {
    const n = now();
    if (!n.sel || !n.gate()) return;
    const edit = transformPanelRemove(n.doc, n.sel);
    if (!edit) return;
    n.endNudge();
    // Depois do Remove o painel mostra a decomposição de novo.
    memoryRef.current = { ...memoryRef.current, selection: null, shown: null, repeat: null };
    n.apply('transformPanel.remove', edit);
  };

  const duplicate = (): void => {
    const n = now();
    if (!n.sel || n.view.kind === 'none' || !n.gate()) return;
    const mem = memoryRef.current;
    const out = transformPanelDuplicate(n.doc, n.sel, mem.repeat ?? n.view.values);
    if (!out) return;
    n.endNudge();
    // Duas linhas no History: a cópia ("Duplicate") e depois a transformação dela ("Transform"), esta com a cópia como estado de antes.
    n.apply('transformPanel.duplicate', out.duplicated);
    n.apply('transformPanel.edit', out.transformed, { doc: out.duplicated.doc, selection: out.duplicated.selection });
    memoryRef.current = memoryAfterDuplicate(mem, out.transformed.selection, transformPanelView(out.transformed.doc, out.transformed.selection));
  };

  const openScaleRotate = (): void => {
    const n = now();
    if (!n.sel || n.view.kind === 'none' || !n.gate()) return;
    setDialog({ scale: scaleRotateText(dialogMemory.current.scale), rotate: scaleRotateText(dialogMemory.current.rotate) });
  };

  const scaleRotateOk = (scaleText: string, rotateText: string): string | null => {
    const read = readScaleRotateFields(scaleText, rotateText);
    if (!read.ok) return read.alert;
    // O último OK é o que a janela lembra (Scale 0 volta como 0.2), mesmo quando a conta não muda nada.
    dialogMemory.current = { scale: read.scale, rotate: read.rotate };
    setDialog(null);
    const n = now();
    if (!n.sel || !n.gate()) return null;
    const edit = scaleAndRotateStage(n.doc, n.sel, read.scale, read.rotate);
    if (!edit) return null;
    n.endNudge();
    // O painel mostra o que a seleção tem agora (a seleção de um elemento sozinho é o mesmo objeto).
    memoryRef.current = { ...memoryRef.current, selection: null, shown: null, repeat: null };
    n.apply('transform.scaleAndRotate', edit);
    return null;
  };

  return {
    view,
    memory,
    constrain,
    buttons,
    setRadio: (r) => {
      memoryRef.current = { ...memoryRef.current, radio: r };
      redraw((v) => v + 1);
    },
    toggleConstrain: () => setConstrain((c) => !c),
    commitField,
    scrub,
    reset,
    remove,
    duplicate,
    dialog,
    openScaleRotate,
    closeDialog: () => setDialog(null),
    scaleRotateOk,
  };
}
