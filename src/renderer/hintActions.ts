// A fiação dos shape hints com o App: roda cada comando (Add Shape Hint, Remove Hint, Remove All Hints e o soltar de um arraste do marcador) pelo core
// (core/shapeHints.ts, planHintCommand), grava o passo de Desfazer antes de mudar o documento (menos o Add, que no original não é passo) e guarda o aviso do 27º.
// Nenhuma regra mora aqui: o que cada comando faz está e é testado em core/shapeHints.test.ts.
// Precedente: frameActions.ts (useFrameActions).
import { useRef, useState } from 'react';
import { applyFrames, type FramesStageState } from '../core/frames';
import type { StepAction } from '../core/historyPanel';
import { planHintCommand, type HintCommand } from '../core/shapeHints';
import type { LayerDialogState } from './components/LayerDialogs';
import type { CheckpointBefore } from './components/StageArea';

/** O aviso do 27º marcador, em palavras próprias (só OK.png mostra o do original, que não é copiado). */
export const HINT_LIMIT_TEXT = 'No more shape hints can be added: a tween can have at most 26 (a to z).';

interface HintArgs {
  /** doc, selection, subselection, pen, scope, layers, parked, frame e cells do App. */
  state: FramesStageState;
  setState: (next: FramesStageState) => void;
  /** O passo de Desfazer, gravado antes da mudança, com o estado de antes. */
  checkpoint: (action: StepAction, before?: CheckpointBefore) => void;
  endNudge: () => void;
  /** O Add: descarta os passos desfeitos (o Refazer não pode apagar o hint), sem gravar linha. */
  discardFuture: () => void;
  /** Marca o arquivo como alterado (o asterisco da aba). */
  markChanged: () => void;
  /** hintVisibility(…, 'add') no estado do App: pôr um hint liga o Show Shape Hints. */
  showHints: () => void;
}

export interface HintActions {
  /**
   * Add Shape Hint, Remove All Hints, Add Hint, Remove Hint e o soltar de um arraste: planHintCommand; com `action` grava checkpoint(action) antes; sem
   * `action` (Add) aplica com discardFuture, marca o arquivo e liga a exibição; 'full' abre o aviso; null não faz nada.
   */
  run: (command: HintCommand) => void;
  /** O aviso do 27º (kind 'notice'), desenhado pelo App como o de pasta. */
  dialog: LayerDialogState | null;
}

export function useHintActions(args: HintArgs): HintActions {
  const [dialog, setDialog] = useState<LayerDialogState | null>(null);
  // O OK do aviso chega depois do evento que o abriu: lê sempre o estado de agora.
  const latest = useRef(args);
  latest.current = args;

  const run = (command: HintCommand) => {
    const a = latest.current;
    a.endNudge();
    const plan = planHintCommand(a.state, command);
    if (plan === 'full') {
      setDialog({ kind: 'notice', text: HINT_LIMIT_TEXT, ok: () => setDialog(null) });
      return;
    }
    if (!plan) return;
    if (plan.action) a.checkpoint(plan.action);
    else {
      a.discardFuture();
      a.markChanged();
    }
    if (command.kind === 'add') a.showHints();
    const next = applyFrames(plan.released, plan.result);
    // O estado novo vale já para o comando seguinte (a tecla segurada manda vários Add antes de o React redesenhar).
    latest.current = { ...a, state: next };
    a.setState(next);
  };

  return { run, dialog };
}
