// A fiação do painel History com o App: a escolha de linhas, o modo do View, a pergunta Yes/No e o aviso, e o menu do painel. Nenhuma regra mora
// aqui: o que cada coisa faz está em core/historyReplay.ts. Precedente: stageClipboardActions.ts.
import { useRef, useState } from 'react';
import { historyRows, type History } from '../core/history';
import type { StepAction } from '../core/historyPanel';
import {
  HISTORY_TEXTS,
  NO_PICK,
  canReplay,
  chooseHistoryView,
  historyMenuItems,
  historyRowTexts,
  historyViewOfLabel,
  pickRange,
  pickRow,
  planReplay,
  visiblePick,
  type HistoryMenuItem,
  type HistoryPick,
  type HistoryView,
  type ReplayPlan,
} from '../core/historyReplay';
import type { ReplayOp } from '../core/replayOp';
import type { HistoryPanelProps } from './components/HistoryPanel';
import type { LayerDialogState } from './components/LayerDialogs';
import type { PanelMenu } from './components/PanelBody';
import type { MenuEntry } from './menus';

interface Args {
  history: History<unknown>;
  pick: HistoryPick;
  setPick: (p: HistoryPick) => void;
  /** Roda o plano: o App grava checkpoint(action, { replay: ops }), aplica runReplay e devolve se faltou seleção. */
  replay: (ops: readonly ReplayOp[], action: StepAction) => { missingSelection: boolean };
  copySteps: (ops: readonly ReplayOp[]) => void;
  /** Clear History confirmado (Yes): esvazia a pilha e a escolha, sem marcar o documento. */
  clear: () => void;
}

export interface HistoryActions {
  view: HistoryView;
  dialog: LayerDialogState | null;
  panel: Pick<HistoryPanelProps, 'rows' | 'pick' | 'canReplay' | 'onPickRow' | 'onPickRange' | 'onReplay' | 'onCopy'>;
  menu: PanelMenu;
  /** O aviso de passo sem seleção (o Ctrl+V de passos copiados o pede). */
  notifyNeedsSelection: () => void;
}

/** Os itens do core como entradas do menu do painel (o submenu e o cinza); as marcas saem num conjunto de rótulos. */
function entriesOf(items: readonly HistoryMenuItem[], checked: Set<string>): MenuEntry[] {
  return items.map((item): MenuEntry => {
    if (item === 'separator') return 'separator';
    if (item.checked) checked.add(item.label);
    return {
      label: item.label,
      ...(item.disabled ? { disabled: true as const } : {}),
      ...(item.submenu ? { submenu: entriesOf(item.submenu, checked) } : {}),
    };
  });
}

export function useHistoryActions(args: Args): HistoryActions {
  // O modo do View é do programa durante a execução: sobrevive a fechar e reabrir o painel e a trocar de documento (decisão 6).
  const [view, setView] = useState<HistoryView>('default');
  const [dialog, setDialog] = useState<LayerDialogState | null>(null);
  // As perguntas respondem depois do evento que as abriu: lêem sempre o estado de agora.
  const latest = useRef(args);
  latest.current = args;

  const rows = historyRows(args.history);
  const pick = visiblePick(args.pick, rows.length);
  const can = canReplay(rows, pick);

  /** Replay e Copy Steps: o plano da escolha; com linhas puladas, a pergunta Yes/No antes (No não faz nada). */
  const withPlan = (go: (plan: ReplayPlan) => void) => {
    const plan = planReplay(rows, pick);
    if (!plan) return;
    if (plan.skipped === 0) {
      go(plan);
      return;
    }
    setDialog({
      kind: 'alert',
      text: HISTORY_TEXTS.skip,
      defaultAnswer: 'yes',
      answer: (yes) => {
        setDialog(null);
        if (yes) go(plan);
      },
    });
  };
  const doReplay = () =>
    withPlan((plan) => {
      const result = latest.current.replay(plan.ops, plan.action);
      // Um aviso só por Replay, mesmo com mais de um passo sem seleção (decisão 3).
      if (result.missingSelection) setDialog({ kind: 'notice', text: HISTORY_TEXTS.needsSelection, ok: () => setDialog(null) });
    });
  const doCopy = () => withPlan((plan) => latest.current.copySteps(plan.ops));
  const askClear = () =>
    setDialog({
      kind: 'alert',
      text: HISTORY_TEXTS.clear,
      defaultAnswer: 'yes',
      answer: (yes) => {
        setDialog(null);
        if (yes) latest.current.clear();
      },
    });

  const checked = new Set<string>();
  const entries = entriesOf(historyMenuItems(can, view), checked);
  const menu: PanelMenu = {
    entries,
    checked,
    onPick: (label) => {
      const picked = historyViewOfLabel(label);
      if (picked) setView((current) => chooseHistoryView(current, picked));
      else if (label === 'Replay Steps') doReplay();
      else if (label === 'Copy Steps') doCopy();
      else if (label === 'Clear History') askClear();
      // Save As Command... e Help: inertes.
    },
  };

  return {
    view,
    dialog,
    panel: {
      rows: rows.map((row) => ({ ...row, ...historyRowTexts(row, view) })),
      pick,
      canReplay: can,
      onPickRow: (index, mods) => args.setPick(index === null ? NO_PICK : pickRow(pick, index, mods)),
      onPickRange: (from, to) => args.setPick(pickRange(from, to)),
      onReplay: doReplay,
      onCopy: doCopy,
    },
    menu,
    notifyNeedsSelection: () => setDialog({ kind: 'notice', text: HISTORY_TEXTS.needsSelection, ok: () => setDialog(null) }),
  };
}
