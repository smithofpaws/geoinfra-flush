// A fiação dos quadros com o App: traduz cada gesto da grade de quadros e da régua (FrameAction) e cada comando (F5, F6, F7, Shift+F5, Shift+F6,
// Cut, Copy, Paste, Clear e Select All Frames, Reverse Frames e os itens de Insert, Modify, Edit > Timeline e do menu da célula) em chamadas ao core
// (core/frames.ts e core/frameClipboard.ts), grava o passo de Desfazer antes de mudar o documento, guarda o clipboard de quadros (estado do programa, fora do
// Desfazer) e o aviso da pasta. Nenhuma regra mora aqui: o que cada gesto faz está e é testado em
// core/frames.test.ts, core/frameClipboard.test.ts.
// Precedente: timelineActions.ts (useTimelineActions).
import { useRef, useState } from 'react';
import { contextPressCell, planClipboardCommand, planFrameLabel, selectAllFrames, type ClipboardCommand, type FramesClipboard, type FrameMenuItem, type LabelEdit } from '../core/frameClipboard';
import { endScrub, rulerPress, scrubTo } from '../core/playback';
import type { SoundActions } from './soundActions';
import { planResizeSpan } from '../core/resizeSpan';
import { planSoundEdit, soundField, type SoundEdit } from '../core/frameSound';
import { keyframeForDrag, planTweenCommand, planTweenEdit, tweenField, type TweenCommand, type TweenEdit } from '../core/tweenFrames';
import type { Doc } from '../core/document';
import type { PlacedSelection } from '../core/selection';
import type { StepAction } from '../core/historyPanel';
import {
  applyCellPick,
  applyFrames,
  doubleClickCell,
  dragSelectCells,
  planFramesCommand,
  planMoveFrames,
  pressCell,
  type Cell,
  type CellPick,
  type FrameCommand,
  type FramesDrop,
  type FramesStageState,
} from '../core/frames';
import type { LayerDialogState } from './components/LayerDialogs';
import type { CheckpointBefore } from './components/StageArea';

export type { FrameCommand };

/** O que a grade de quadros e a régua pedem ao App: só o gesto (as regras são de core/frames.ts). Cell.layer = índice em timeline.layers. */
export type FrameAction =
  | { kind: 'press'; at: Cell; modifier: 'none' | 'shift' | 'ctrl' } // aperto numa célula fora da seleção, ou com Shift/Ctrl
  | { kind: 'dragSelect'; from: Cell; to: Cell } // o mouse entrou noutra célula com o botão apertado (seleção ao vivo)
  | { kind: 'pressInSelection'; at: Cell } // soltou sem sair da célula, numa célula já selecionada
  | { kind: 'drop'; from: Cell; to: FramesDrop; copy: boolean } // soltou o arraste de uma seleção noutra célula (Alt no soltar)
  | { kind: 'double'; at: Cell }
  | { kind: 'resizePress'; at: Cell } // Ctrl apertado numa alça de trecho (resizeHandleAt): seleciona só a célula e guarda o estado de antes
  | { kind: 'resize'; from: Cell; to: Cell } // soltou noutra célula: Resize Span
  | { kind: 'resizeCancel' } // soltou na mesma célula ou o ponteiro foi cancelado: fica o que o aperto selecionou
  | { kind: 'ruler'; frame: number; shift: boolean } // aperto na régua (quadro do mouse, sem limite): rulerPress decide se agarrou a marca
  | { kind: 'rulerDrag'; frame: number; shift: boolean } // o mouse passou para outro quadro da régua com o botão apertado
  | { kind: 'rulerShift'; shift: boolean } // o Shift mudou no meio do arraste da régua
  | { kind: 'rulerRelease' }
  | { kind: 'context'; at: Cell } // botão direito numa célula (contextPressCell), antes do menu
  | { kind: 'menu'; item: FrameMenuItem }; // item do menu da célula

/** O texto do aviso de pasta, em palavras próprias com o sentido do do original: quadros não vão para a linha de uma pasta. */
const FOLDER_DROP_TEXT = 'Frames cannot be moved onto a folder layer.';
/** O texto do aviso de colar numa linha de pasta (palavras próprias, só OK). */
const FOLDER_PASTE_TEXT = 'Frames cannot be pasted onto a folder layer.';

interface Args {
  /** doc, selection, subselection, pen, scope, layers, parked, frame e cells do App. */
  state: FramesStageState;
  setState: (next: FramesStageState) => void;
  /** O passo de Desfazer, gravado antes da mudança, com o estado de antes. */
  checkpoint: (action: StepAction, before?: CheckpointBefore) => void;
  endNudge: () => void;
  /** O símbolo editado (null na cena) e o aviso de ciclo: colar quadros que poriam um símbolo dentro de si. */
  host?: string | null;
  warnCycle?: () => void;
  /** Preferences > General > Span based selection (lida na hora do clique): o clique num quadro seleciona o trecho entre keyframes (pressCell com `spanBased`). */
  spanBased?: () => boolean;
  /** O documento da frente (o id de sessão): o clipboard de quadros guarda o documento de onde saiu e só cola nele. */
  documentId: number;
  /** Um Copy Frames ou Cut Frames valeu: a área de transferência mais nova é a de quadros. */
  onCopied?: () => void;
  /** O som do arraste da régua: o quadro em que o cursor entrou e o quadro segurado (o Shift o repete). */
  sounds?: Pick<SoundActions, 'scrubEnter' | 'scrubHold'>;
}

export interface FrameActions {
  onFrameAction: (action: FrameAction) => void;
  /** F5, F6, F7, Shift+F5, Shift+F6 e os itens de Insert, Modify e Edit > Timeline. */
  runCommand: (command: FrameCommand) => void;
  /** Ctrl+Alt+C/V/X, Alt+Backspace, Edit > Timeline e Modify > Timeline > Reverse Frames. */
  runClipboard: (command: ClipboardCommand) => void;
  /** Ctrl+Alt+A e Edit > Timeline > Select All Frames: as células de tudo (sem passo de Desfazer, decisão 1). */
  selectAll: () => void;
  /** Name e Type do rótulo no Properties (um passo "Frame Property"). */
  editLabel: (edit: LabelEdit) => void;
  /** Insert > Shape Tween, Create Shape Tween e Remove Tween (um passo cada, com o nome do original). */
  runTween: (command: TweenCommand) => void;
  /** Ease (Enter, perder o foco) e Blend do Properties: um passo "Frame Property" por mudança, mesmo sem mudar o valor. */
  editTween: (edit: TweenEdit) => void;
  /** O arraste do número do Ease: `begin` guarda o estado, `liveTween` muda ao vivo sem passo e `end` grava um passo só se o valor mudou. */
  dragTween: (phase: 'begin' | 'end') => void;
  liveTween: (edit: TweenEdit) => void;
  /** Name, Sync, Repeat/Loop e o número do som do keyframe (Enter, lista): um passo "Frame Property" por troca; a mesma escolha não grava. */
  editSound: (edit: SoundEdit) => void;
  /** O arraste do número do Repeat: `dragSound('begin')` guarda o estado, `liveSound` muda ao vivo sem passo e `end` grava um passo só se o valor mudou. */
  dragSound: (phase: 'begin' | 'end') => void;
  liveSound: (edit: SoundEdit) => void;
  /** O arraste da instância num quadro do meio de um Classic Tween: cria o keyframe ali (passo "Change Selection") e devolve o documento e a seleção para o arraste seguir como um Move. */
  dragKeyframe: (layer: number) => { doc: Doc; selection: PlacedSelection } | null;
  /** Há quadros copiados (Paste Frames habilita). */
  hasClipboard: boolean;
  /** Fechar o documento de origem esvazia o clipboard (colar noutro documento continua fora: ele só volta a valer no de origem). */
  forgetDocument: (id: number) => void;
  /** O aviso de pasta (kind 'notice'); o App o desenha e bloqueia o teclado. */
  dialog: LayerDialogState | null;
}

/** O rótulo de cada item de menu de quadros → o comando; Insert > Timeline > Frame, Keyframe e Blank Keyframe, Modify > Timeline e Edit > Timeline > Remove Frames. */
export const FRAME_MENU_COMMANDS: Readonly<Record<string, FrameCommand>> = {
  Frame: 'insertFrame',
  Keyframe: 'insertKeyframe',
  'Blank Keyframe': 'insertBlankKeyframe',
  'Convert to Keyframes': 'convertKeyframes',
  'Convert to Blank Keyframes': 'convertBlankKeyframes',
  'Clear Keyframe': 'clearKeyframe',
  'Remove Frames': 'removeFrames',
  // Os itens do menu da célula e de Edit > Timeline têm o rótulo inteiro.
  'Insert Frame': 'insertFrame',
  'Insert Keyframe': 'insertKeyframe',
  'Insert Blank Keyframe': 'insertBlankKeyframe',
};

/** Os itens de menu dos tweens (Insert > Shape Tween, Classic Tween e Remove Tween, menu da célula) → o comando. */
export const TWEEN_MENU_COMMANDS: Readonly<Record<string, TweenCommand>> = {
  'Shape Tween': 'createShapeTween',
  'Create Shape Tween': 'createShapeTween',
  'Classic Tween': 'createClassicTween',
  'Create Classic Tween': 'createClassicTween',
  'Remove Tween': 'removeTween',
};

/** O rótulo de cada item de menu do clipboard de quadros: Edit > Timeline, Modify > Timeline > Reverse Frames e o menu da célula. */
export const CLIPBOARD_MENU_COMMANDS: Readonly<Record<string, ClipboardCommand>> = {
  'Cut Frames': 'cutFrames',
  'Copy Frames': 'copyFrames',
  'Paste Frames': 'pasteFrames',
  'Clear Frames': 'clearFrames',
  'Reverse Frames': 'reverseFrames',
  'Synchronize Symbols': 'synchronizeSymbols',
};

export function useFrameActions(args: Args): FrameActions {
  const [dialog, setDialog] = useState<LayerDialogState | null>(null);
  // O clipboard de quadros: do programa, fora do documento, do arquivo e do Desfazer. O ref é o valor na hora (o state só redesenha).
  // Guarda o documento de origem (`source`); em outro documento Paste Frames fica desabilitado e volta a valer no de origem.
  const [clipboard, setClipboard] = useState<{ clip: FramesClipboard; source: number } | null>(null);
  const clip = useRef<{ clip: FramesClipboard; source: number } | null>(null);
  const saveClipboard = (next: FramesClipboard | null) => {
    clip.current = next && { clip: next, source: args.documentId };
    setClipboard(clip.current);
  };
  const activeClip = (): FramesClipboard | null => (clip.current && clip.current.source === latest.current.documentId ? clip.current.clip : null);
  // A seleção do palco que o aperto na marca da régua agarrou: aparece de novo em todo quadro do mesmo keyframe durante o arraste.
  const held = useRef<PlacedSelection | null>(null);
  // O OK do aviso chega depois do evento que o abriu: lê sempre o estado de agora.
  const latest = useRef(args);
  latest.current = args;
  /** O estado novo para o App e, já, para o próximo gesto (o React só redesenha depois do evento). */
  const put = (next: FramesStageState) => {
    latest.current = { ...latest.current, state: next };
    args.setState(next);
  };

  const pick = (p: CellPick, stage: 'content' | 'none' | 'keep' = 'content') => put(applyCellPick(latest.current.state, p, stage));
  // O estado de antes do aperto do Resize Span: o Ctrl já seleciona a alça, e o Desfazer devolve a seleção, o cursor e a camada atual de antes dele.
  const resizeBefore = useRef<FramesStageState | null>(null);

  const onFrameAction = (action: FrameAction) => {
    const a = latest.current;
    const s = a.state;
    const t = s.doc.timelines[0]!;
    a.endNudge();
    switch (action.kind) {
      case 'press':
        return pick(pressCell(t, s.cells, s.layers, action.at, action.modifier, { spanBased: a.spanBased?.() === true }));
      case 'dragSelect':
        return pick(dragSelectCells(t, s.layers, action.from, action.to));
      case 'pressInSelection':
        return pick(pressCell(t, s.cells, s.layers, action.at, 'none'));
      case 'double':
        return pick(doubleClickCell(t, s.layers, action.at));
      case 'resizePress':
        resizeBefore.current = s;
        return pick(pressCell(t, s.cells, s.layers, action.at, 'ctrl'));
      case 'resizeCancel':
        resizeBefore.current = null;
        return;
      case 'resize': {
        const before = resizeBefore.current;
        resizeBefore.current = null;
        const plan = planResizeSpan(s, action.from, action.to);
        // Alça que não muda nada: só selecionar a célula apertada (o original grava Select Frames; o Flush não grava seleção como linha, regra).
        if (plan.kind === 'pick') return pick(plan.pick);
        a.checkpoint(plan.action, before ? { doc: before.doc, selection: before.selection, subselection: before.subselection, pen: before.pen, layers: before.layers, cells: before.cells, frame: before.frame } : {});
        put(applyFrames(plan.released, plan.result, plan.layers));
        return;
      }
      case 'ruler': {
        // Fora da marca a régua move o cursor (até o último quadro) e tira a seleção de quadros e a do palco; na marca só a agarra.
        const press = rulerPress(s, action.frame);
        held.current = press.held;
        put(press.state);
        // O aperto em cima da marca não toca nada; com Shift o pedaço do quadro começa a repetir.
        if (action.frame === s.frame) latest.current.sounds?.scrubHold({ frame: s.frame, shift: action.shift });
        return;
      }
      case 'rulerDrag': {
        const next = scrubTo(s, held.current, action.frame);
        put(next);
        if (next.frame !== s.frame) latest.current.sounds?.scrubEnter(next.frame);
        return latest.current.sounds?.scrubHold({ frame: next.frame, shift: action.shift });
      }
      case 'rulerShift':
        return latest.current.sounds?.scrubHold({ frame: s.frame, shift: action.shift });
      case 'rulerRelease': {
        latest.current.sounds?.scrubHold(null);
        const next = endScrub(s, held.current);
        held.current = null;
        return put(next);
      }
      case 'context': {
        // Botão direito: numa célula fora da seleção seleciona só ela (como o clique); dentro, mantém a faixa.
        const press = contextPressCell(t, s.cells, s.layers, action.at);
        return press ? pick(press) : undefined;
      }
      case 'menu':
        return runMenuItem(action.item);
      case 'drop': {
        const plan = planMoveFrames(s, action.from, action.to, action.copy);
        if (!plan) return;
        if (plan.kind === 'moved') {
          a.checkpoint(plan.action);
          put(applyFrames(plan.released, plan.result, plan.layers));
          return;
        }
        if (!plan.notice) return pick(plan.pick, plan.stage);
        // Pasta como destino: o aviso; nada muda, e o OK deixa a seleção de antes com o cursor no quadro do soltar e a pasta atual.
        setDialog({
          kind: 'notice',
          text: FOLDER_DROP_TEXT,
          ok: () => {
            setDialog(null);
            pick(plan.pick, 'keep');
          },
        });
      }
    }
  };

  const runCommand = (command: FrameCommand) => {
    const a = latest.current;
    a.endNudge();
    const plan = planFramesCommand(a.state, command);
    if (!plan) return;
    a.checkpoint(plan.action);
    put(applyFrames(plan.released, plan.result));
  };

  const runClipboard = (command: ClipboardCommand) => {
    const a = latest.current;
    a.endNudge();
    const plan = planClipboardCommand(a.state, command, activeClip(), a.host ?? null);
    if (!plan) return;
    if (plan.kind === 'cycle') {
      a.warnCycle?.();
      return;
    }
    if (plan.kind === 'folder') {
      // Linha de pasta no destino: o aviso; nada muda e nada é gravado.
      setDialog({ kind: 'notice', text: FOLDER_PASTE_TEXT, ok: () => setDialog(null) });
      return;
    }
    a.checkpoint(plan.action);
    saveClipboard(plan.clipboard);
    if (command === 'copyFrames' || command === 'cutFrames') a.onCopied?.();
    put(applyFrames(plan.released, plan.result, plan.layers));
  };

  const selectAll = () => {
    const a = latest.current;
    a.endNudge();
    const s = a.state;
    pick(selectAllFrames(s.doc.timelines[0]!, s.layers, s.frame));
  };

  const editLabel = (edit: LabelEdit) => {
    const a = latest.current;
    a.endNudge();
    const plan = planFrameLabel(a.state, edit);
    if (!plan) return;
    a.checkpoint(plan.action);
    put(applyFrames(plan.released, plan.result));
  };

  const runTween = (command: TweenCommand) => {
    const a = latest.current;
    a.endNudge();
    // `now`: o Date Modified dos símbolos "Tween N" que o Create Classic Tween cria, em segundos desde 1970.
    const plan = planTweenCommand(a.state, command, Math.floor(Date.now() / 1000));
    if (!plan) return;
    a.checkpoint(plan.action);
    put(applyFrames(plan.released, plan.result));
  };

  const editTween = (edit: TweenEdit) => {
    const a = latest.current;
    a.endNudge();
    const plan = planTweenEdit(a.state, edit);
    if (!plan) return;
    a.checkpoint(plan.action);
    put(applyFrames(plan.released, plan.result));
  };

  const editSound = (edit: SoundEdit) => {
    const a = latest.current;
    a.endNudge();
    const plan = planSoundEdit(a.state, edit);
    if (!plan) return;
    a.checkpoint(plan.action);
    put(applyFrames(plan.released, plan.result));
  };

  const soundDrag = useRef<FramesStageState | null>(null);
  const liveSound = (edit: SoundEdit) => {
    const a = latest.current;
    const plan = planSoundEdit(a.state, edit);
    if (plan) put(applyFrames(plan.released, plan.result));
  };
  const dragSound = (phase: 'begin' | 'end') => {
    const a = latest.current;
    if (phase === 'begin') {
      soundDrag.current = a.state;
      return;
    }
    const start = soundDrag.current;
    soundDrag.current = null;
    if (!start) return;
    const fieldOf = (s: FramesStageState) => JSON.stringify(soundField(s.doc.media ?? [], s.doc.timelines[0]!, s.cells));
    if (fieldOf(start) === fieldOf(a.state)) return;
    a.endNudge();
    a.checkpoint('frames.sound', { doc: start.doc });
  };

  const dragKeyframe = (layer: number) => {
    const a = latest.current;
    a.endNudge();
    const plan = keyframeForDrag(a.state, layer);
    if (!plan || !plan.state.selection) return null;
    a.checkpoint(plan.action);
    a.setState(plan.state);
    return { doc: plan.state.doc, selection: plan.state.selection };
  };

  const tweenDrag = useRef<FramesStageState | null>(null);
  const liveTween = (edit: TweenEdit) => {
    const a = latest.current;
    const plan = planTweenEdit(a.state, edit);
    if (plan) put(applyFrames(plan.released, plan.result));
  };
  const dragTween = (phase: 'begin' | 'end') => {
    const a = latest.current;
    if (phase === 'begin') {
      tweenDrag.current = a.state;
      return;
    }
    const start = tweenDrag.current;
    tweenDrag.current = null;
    if (!start) return;
    const fieldOf = (s: FramesStageState) => JSON.stringify(tweenField(s.doc.timelines[0]!, s.cells));
    if (fieldOf(start) === fieldOf(a.state)) return;
    a.endNudge();
    a.checkpoint('tween.ease', { doc: start.doc });
  };

  /** Um item do menu da célula: o mesmo gesto do atalho e do Edit/Modify > Timeline. Os itens de Motion e Actions (fora do escopo) não fazem nada. */
  function runMenuItem(item: FrameMenuItem) {
    if (item === 'Select All Frames') return selectAll();
    if (item in CLIPBOARD_MENU_COMMANDS) return runClipboard(CLIPBOARD_MENU_COMMANDS[item]!);
    if (item in FRAME_MENU_COMMANDS) return runCommand(FRAME_MENU_COMMANDS[item]!);
    if (item in TWEEN_MENU_COMMANDS) return runTween(TWEEN_MENU_COMMANDS[item]!);
  }

  return { onFrameAction, runCommand, runClipboard, selectAll, editLabel, runTween, editTween, dragTween, liveTween, editSound, dragSound, liveSound, dragKeyframe, hasClipboard: clipboard !== null && clipboard.source === args.documentId, forgetDocument: (id) => clip.current?.source === id && saveClipboard(null), dialog };
}
