// A fiação da Timeline com o App: recebe o estado do palco e do documento, roteia cada gesto do painel e cada comando de menu para o core
// (core/layers.ts), grava o passo de Desfazer antes de mudar o documento e guarda o estado das janelas (o aviso Yes/No e o Layer Properties).
// Com o estado ganha o cursor e as células (FramesStageState): o clique no nome seleciona os quadros da camada, o triângulo os da pasta, Insert Layer
// tira as células e Delete, Layer Properties e arrastar linhas as filtram.
// Nenhuma regra mora aqui: o que cada gesto faz está e é testado em core/layers.test.ts.
// Precedente: fileActions.ts (useFileActions).
import { useRef, useState } from 'react';
import type { Doc, Timeline } from '../core/document';
import { planDistributeToLayers } from '../core/distributeLayers';
import { addMotionGuide, toggleGuide } from '../core/guide';
import { showMasking, toggleMask } from '../core/mask';
import { cellStageSelection, cellsAfterLayers, folderCells, selectLayerByName, type FramesStageState } from '../core/frames';
import type { StepAction } from '../core/historyPanel';
import {
  applyTimelineEdit,
  deleteLayers,
  deleteNeedsConfirm,
  layerPropertiesOf,
  layerTypeOptions,
  layerDrop,
  pressSelected,
  propertiesNeedConfirm,
  selectLayers,
  setAllFoldersExpanded,
  setColumn,
  setFolderExpanded,
  setOthersOn,
  showAllLayers,
  toggleColumnHeader,
  type LayerMenuItem,
  type LayerProperties,
  type LayerSelection,
} from '../core/layers';
import { COLUMN_STEPS, planLayerCommand, type LayerCommand } from '../core/layerCommands';
import { INTERPOLATED_DRAW_TEXT, type InsertType } from '../core/layers';
import type { LayerDialogState } from './components/LayerDialogs';
import type { CheckpointBefore } from './components/StageArea';
import type { TimelineAction } from './components/TimelinePanel';

/** Os textos das perguntas, em palavras próprias com o sentido das do original. */
const BLOCKED_DRAW_TEXT = 'The current layer is locked or hidden. Do you want to unlock and show it?';
const DELETE_FOLDER_TEXT = 'Deleting this folder will also delete every layer inside it. Do you want to delete it?';
const TYPE_FOLDER_TEXT = 'Turning this layer into a folder will erase everything drawn on it. Do you want to continue?';

interface Args {
  /** doc, selection, subselection, pen, scope, layers, parked, frame e cells do App. */
  state: FramesStageState;
  setState: (next: FramesStageState) => void;
  /** O passo de Desfazer, gravado antes da mudança; `before` troca o que gravar no lugar do atual (o aperto no nome que começa um arraste). */
  checkpoint: (action: StepAction, before?: CheckpointBefore) => void;
  /** O commit do App: na cena solta a seleção e devolve o documento já fundido. */
  commit: () => Doc;
  endNudge: () => void;
}

const timelineOf = (s: FramesStageState): Timeline => s.doc.timelines[0]!;

export interface TimelineActions {
  onAction: (action: TimelineAction) => void;
  /** Insert > Timeline > Layer / Layer Folder e Modify > Timeline > Layer Properties... */
  runMenuCommand: (label: 'Layer' | 'Layer Folder' | 'Layer Properties...') => void;
  /** Modify > Timeline > Distribute to Layers (Ctrl+Shift+D): cada elemento e parte ligada da forma solta selecionados vai para uma camada nova (um passo "Distribute to Layers"). */
  distribute: () => void;
  /** O palco pediu o aviso de camada travada ou escondida (o aperto de uma ferramenta de desenho). */
  onBlockedDraw: () => void;
  /** O palco pediu o aviso do quadro interpolado de um Shape Tween (só OK; nada é desenhado nem gravado). */
  onInterpolatedDraw: () => void;
  /** A janela aberta; o App a desenha e bloqueia o teclado enquanto não for null. */
  dialog: LayerDialogState | null;
}

export function useTimelineActions(args: Args): TimelineActions {
  const [dialog, setDialog] = useState<LayerDialogState | null>(null);
  // As respostas das janelas chegam depois do evento que as abriu: leem sempre o estado de agora.
  const latest = useRef(args);
  latest.current = args;
  /**
   * O estado novo para o App e, já, para o próximo gesto: o arraste pela coluna manda vários gestos num evento só, e cada um tem de partir do que o
   * anterior deixou (o React só redesenha depois do evento).
   */
  const put = (next: FramesStageState) => {
    latest.current = { ...latest.current, state: next };
    args.setState(next);
  };

  /** Na cena solta a seleção (commit) e devolve o estado sem ela; na edição no lugar a seleção de dentro do grupo fica. */
  const released = (a: Args): FramesStageState => (a.state.scope || !a.state.selection ? a.state : { ...a.state, doc: a.commit(), selection: null });

  /**
   * Grava o passo (o estado de antes) e aplica a lista nova: a seleção guardada, os índices e a edição acertados por applyTimelineEdit; as células
   * perdem as linhas que já não existem (cellsAfterLayers).
   */
  const apply = (a: Args, action: StepAction, from: FramesStageState, timeline: Timeline, layers: LayerSelection, before?: CheckpointBefore, after?: (next: FramesStageState) => FramesStageState) => {
    a.checkpoint(action, before);
    const next: FramesStageState = { ...from, ...applyTimelineEdit(from, timeline, layers, from.frame), cells: cellsAfterLayers(timeline, from.cells) };
    put(after ? after(next) : next);
  };

  /** Clique no nome: a regra inteira (cena e edição no lugar) é selectLayerByName. */
  const select = (a: Args, index: number, modifier: 'none' | 'shift' | 'ctrl') => put(selectLayerByName(a.state, index, modifier));

  /** Um comando da lista pelo plano do core (o mesmo do MCP): grava o passo com o estado de agora e aplica o de depois; `before` troca o que gravar. null = nada. */
  const run = (a: Args, command: LayerCommand, before?: CheckpointBefore): boolean => {
    const plan = planLayerCommand(a.state, command);
    if (!plan) return false;
    a.checkpoint(plan.action, before);
    put(plan.next);
    return true;
  };

  const insert = (a: Args, type: InsertType) => {
    // Insert Folder com uma mascarada atual está desabilitado no original: o botão não faz nada, mas a seleção do palco se solta.
    if (!run(a, { kind: 'insert', type, at: a.state.layers.current })) put(released(a));
  };

  const performDelete = (a: Args) => {
    run(a, { kind: 'delete', layers: a.state.layers });
  };
  /** Delete Layer: pasta com filhas pergunta antes (Yes é o padrão); uma camada só não faz nada. */
  const remove = (a: Args) => {
    const s = a.state;
    if (!deleteLayers(timelineOf(s), s.layers)) return;
    if (!deleteNeedsConfirm(timelineOf(s), s.layers)) return performDelete(a);
    setDialog({
      kind: 'alert',
      text: DELETE_FOLDER_TEXT,
      defaultAnswer: 'yes',
      answer: (yes) => {
        setDialog(null);
        if (yes) performDelete(latest.current);
      },
    });
  };

  const applyProperties = (index: number, p: LayerProperties) => {
    // O OK grava o passo "Layer Properties" também sem mudança, como o original.
    run(latest.current, { kind: 'properties', index, props: p });
  };
  const confirmProperties = (index: number, p: LayerProperties) => {
    const t = timelineOf(latest.current.state);
    if (!propertiesNeedConfirm(t, index, p)) {
      setDialog(null);
      applyProperties(index, p);
      return;
    }
    // Type Folder numa camada com conteúdo: Yes aplica tudo (a camada vira pasta vazia); No aplica os outros campos e mantém o tipo e o conteúdo.
    const before = t.layers[index]!.layerType;
    setDialog({
      kind: 'alert',
      text: TYPE_FOLDER_TEXT,
      defaultAnswer: 'yes',
      answer: (yes) => {
        setDialog(null);
        applyProperties(index, yes ? p : { ...p, layerType: before });
      },
    });
  };
  const openProperties = (index: number) => {
    const t = timelineOf(latest.current.state);
    const layer = t.layers[index];
    if (!layer) return;
    setDialog({
      kind: 'properties',
      layerName: layer.name,
      props: layerPropertiesOf(layer),
      types: layerTypeOptions(t, index),
      ok: (p) => confirmProperties(index, p),
      cancel: () => setDialog(null),
    });
  };

  const menu = (a: Args, index: number, item: LayerMenuItem) => {
    const s = a.state;
    const t = timelineOf(s);
    const fixed = (action: StepAction, next: Timeline | null) => next && apply(a, action, s, next, s.layers);
    switch (item) {
      case 'Show All':
        return fixed('layer.showAll', showAllLayers(t));
      case 'Lock Others':
        return fixed('layer.lock', setOthersOn(t, index, 'lock'));
      case 'Hide Others':
        return fixed('layer.visibility', setOthersOn(t, index, 'eye'));
      case 'Insert Layer':
        return insert(a, 'normal');
      case 'Insert Folder':
        return insert(a, 'folder');
      case 'Delete Layer':
      case 'Delete Folder':
        return remove(a);
      case 'Expand Folder':
      case 'Collapse Folder':
        return fixed('layer.expand', setFolderExpanded(t, index, item === 'Expand Folder', false));
      case 'Expand All Folders':
      case 'Collapse All Folders':
        return fixed('layer.expandAll', setAllFoldersExpanded(t, item === 'Expand All Folders'));
      case 'Mask':
        return fixed('layer.mask', toggleMask(t, index));
      case 'Show Masking':
        return fixed('layer.showMasking', showMasking(t, index));
      case 'Guide':
        return fixed('layer.guide', toggleGuide(t, index));
      case 'Add Classic Motion Guide': {
        // A guia nasce acima e vira a atual; como o New Layer, tira as células.
        const r = released(a);
        const edit = addMotionGuide(timelineOf(r), index);
        if (edit) apply(a, 'layer.motionGuide', r, edit.timeline, edit.layers, undefined, (next) => ({ ...next, cells: null }));
        return;
      }
      case 'Properties...':
        return openProperties(index);
    }
  };

  const onAction = (action: TimelineAction) => {
    const a = latest.current;
    const s = a.state;
    const t = timelineOf(s);
    a.endNudge();
    switch (action.kind) {
      case 'select':
        return select(a, action.index, action.modifier);
      case 'rename':
        run(a, { kind: 'rename', index: action.index, name: action.name });
        return;
      case 'expand': {
        const r = released(a);
        const folder = timelineOf(r).layers[action.folder];
        const next = folder && setFolderExpanded(timelineOf(r), action.folder, !folder.expanded, action.nested);
        if (!next) return put(r);
        // O clique no triângulo também seleciona a pasta (fechada, com as filhas) e as células dela até o alcance (e as das filhas, fechada); fechada,
        // o conteúdo das filhas no cursor fica selecionado no palco.
        apply(a, 'layer.expand', r, next, selectLayers(next, r.layers, action.folder, 'none'), undefined, (n) => {
          const cells = folderCells(n.doc.timelines[0]!, action.folder);
          return { ...n, cells, selection: n.scope ? n.selection : cellStageSelection(n.doc, cells, n.frame, n.layers.current, false) };
        });
        return;
      }
      case 'column':
        run(a, { kind: 'column', index: action.index, column: action.column, modifier: action.modifier });
        return;
      case 'columnDrag': {
        // O passo do aperto vale para o gesto todo (como o arraste do slider de espessura): nenhum passo novo.
        const next = setColumn(t, [action.index], action.column, action.on);
        if (next !== t) put({ ...s, ...applyTimelineEdit(s, next, s.layers, s.frame) });
        return;
      }
      case 'header':
        return apply(a, COLUMN_STEPS[action.column], s, toggleColumnHeader(t, action.column), s.layers);
      case 'move': {
        // O aperto numa linha já selecionada entre várias a faz atual sem tirar a seleção; o Desfazer devolve assim.
        const pressed = pressSelected(t, s.layers, action.dragged);
        const r = released(a);
        const drop = layerDrop(timelineOf(r), action.hover, action.level);
        if (!run(a, { kind: 'move', layers: pressed, dragged: action.dragged, drop }, { layers: pressed })) put({ ...r, layers: pressed });
        return;
      }
      case 'insert':
        return insert(a, action.type);
      case 'delete':
        return remove(a);
      case 'properties':
        return openProperties(action.index);
      case 'menu':
        return menu(a, action.index, action.item);
    }
  };

  return {
    onAction,
    runMenuCommand: (label) => {
      const a = latest.current;
      a.endNudge();
      if (label === 'Layer') insert(a, 'normal');
      else if (label === 'Layer Folder') insert(a, 'folder');
      else openProperties(a.state.layers.current);
    },
    distribute: () => {
      const a = latest.current;
      a.endNudge();
      const plan = planDistributeToLayers(a.state);
      // Desabilitado (sem seleção, na edição de grupo, vários quadros): nada é gravado.
      if (!plan) return;
      a.checkpoint(plan.action);
      put(plan.next);
    },
    onInterpolatedDraw: () => setDialog({ kind: 'notice', text: INTERPOLATED_DRAW_TEXT, ok: () => setDialog(null) }),
    onBlockedDraw: () =>
      setDialog({
        kind: 'alert',
        text: BLOCKED_DRAW_TEXT,
        // O padrão é No (Enter responde No): o aviso existe para o gesto que não desenha.
        defaultAnswer: 'no',
        answer: (yes) => {
          setDialog(null);
          if (!yes) return;
          // Yes: a camada em que se desenharia (a editada, na edição no lugar) fica visível e destravada, e aquele gesto não desenha.
          const a = latest.current;
          const s = a.state;
          const t = timelineOf(s);
          const target = s.scope ? s.scope.layer : s.layers.current;
          const next = { ...t, layers: t.layers.map((l, i) => (i === target ? { ...l, visible: true, locked: false } : l)) };
          apply(a, 'layer.alertYes', s, next, s.layers);
        },
      }),
    dialog,
  };
}
