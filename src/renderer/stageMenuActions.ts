// A fiação do menu de contexto do palco com o App: o estado do menu aberto, a lista do alvo, a habilitação e as marcas (derivadas das do menu principal) e o
// que cada item faz. Nenhuma regra mora aqui: está em core/stageContextMenu.ts e é testada em stageContextMenu.test.ts.
// Precedente: symbolEditActions.ts e frameActions.ts.
import { useState } from 'react';
import {
  STAGE_MENU_ROUTES,
  stageContextMenu,
  stageMenuChecked,
  stageMenuEnabled,
  type StageMenuEntry,
  type StageMenuItem,
  type StageMenuOwnState,
  type StageMenuTarget,
} from '../core/stageContextMenu';
import type { StepAction } from '../core/historyPanel';

export interface StageMenuDeps {
  /** O comando do menu principal pelo rótulo (App.runCommand): o portão da reprodução, o endNudge e o passo de Desfazer são dele. */
  readonly runCommand: (label: string) => void;
  /** Os mesmos Sets que o AppBar recebe: a habilitação e as marcas dos itens com comando vêm deles. */
  readonly disabledLabels: ReadonlySet<string>;
  readonly checkedLabels: ReadonlySet<string>;
  /** insertTweenMenu(...).removeTween (o mesmo do Insert): o primeiro item vira Remove Tween no keyframe de partida de um tween. */
  readonly removeTween: boolean;
  /** Os itens que a interface esconde (Unavailable.stageMenuItems). */
  readonly hidden: ReadonlySet<StageMenuItem>;
  readonly own: StageMenuOwnState;
  /** Edit: a edição isolada do símbolo da instância selecionada. */
  readonly editSymbol: () => void;
  /** Show in Library: seleciona o símbolo ou o bitmap na Library (sem passo). */
  readonly showInLibrary: () => void;
  readonly swapBitmap: () => void;
  /** Set e Reset Transformation Point: a linha vazia do History, nada mais (o original não muda o ponto). */
  readonly transformPoint: (action: Extract<StepAction, 'instance.setTransformPoint' | 'instance.resetTransformPoint'>) => void;
  /** Break Apart do menu de contexto: num grupo comum o original grava "Ungroup" (stageBreakApartAction). */
  readonly breakApart: () => void;
}

export interface StageMenuState {
  readonly at: { x: number; y: number };
  readonly target: StageMenuTarget;
}

export function useStageMenu(deps: StageMenuDeps): {
  readonly menu: StageMenuState | null;
  readonly open: (at: { x: number; y: number }, target: StageMenuTarget) => void;
  readonly close: () => void;
  readonly items: readonly StageMenuEntry[];
  readonly enabled: ReadonlySet<StageMenuItem>;
  readonly checked: ReadonlySet<StageMenuItem>;
  readonly pick: (item: StageMenuItem) => void;
} {
  const [menu, setMenu] = useState<StageMenuState | null>(null);
  const target: StageMenuTarget = menu?.target ?? 'empty';
  // O 1º item é Remove Tween só quando o Insert o mostra (tween no trecho da seleção); o menu do vazio não tem Create Motion Tween.
  const items = stageContextMenu(target, deps.removeTween && target !== 'empty', deps.hidden);
  const enabled = stageMenuEnabled(items, target, deps.disabledLabels, deps.own);
  const checked = stageMenuChecked(items, deps.checkedLabels);
  const close = () => setMenu(null);
  const pick = (item: StageMenuItem) => {
    setMenu(null);
    // Item desabilitado não faz nada (o botão já vem desabilitado; isto vale para quem chama o pick direto).
    if (!enabled.has(item)) return;
    const route = STAGE_MENU_ROUTES[item];
    if ('command' in route) {
      if (item === 'Break Apart') deps.breakApart();
      else deps.runCommand(route.command);
    } else if ('own' in route) {
      if (route.own === 'editSymbol') deps.editSymbol();
      else if (route.own === 'showInLibrary') deps.showInLibrary();
      else if (route.own === 'swapBitmap') deps.swapBitmap();
      else deps.transformPoint(route.own === 'setTransformPoint' ? 'instance.setTransformPoint' : 'instance.resetTransformPoint');
    }
    // outOfScope: nunca habilitado.
  };
  return { menu, open: (at, t) => setMenu({ at, target: t }), close, items, enabled, checked, pick };
}
