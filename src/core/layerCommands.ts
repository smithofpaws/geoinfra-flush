// Os comandos da lista de camadas como planos puros: Insert Layer/Folder, Delete Layer, renomear, olho, cadeado e contorno, o OK do Layer
// Properties e soltar o arraste de linhas. Era composição dentro do hook timelineActions.ts; virou core para a Timeline e o MCP chamarem o mesmo plano.
// Cada plano devolve a linha do History e o estado de depois; quem chama grava o passo (com o estado de ANTES) e aplica. Puro e imutável.
import { commitStageSelection } from './multiLayer';
import { cellStageSelection, cellsAfterLayers, type FramesStageState } from './frames';
import type { StepAction } from './historyPanel';
import {
  applyLayerProperties,
  applyTimelineEdit,
  deleteLayers,
  insertLayer,
  moveLayers,
  renameLayer,
  setColumn,
  singleLayer,
  toggleColumn,
  type ColumnModifier,
  type InsertType,
  type LayerColumn,
  type LayerDrop,
  type LayerProperties,
  type LayerSelection,
  type TimelineEdit,
} from './layers';
import type { Timeline } from './document';

/** A linha do History de cada coluna (o cadeado e o contorno têm a sua; o olho é Hide Layers também ao mostrar). */
export const COLUMN_STEPS: Readonly<Record<LayerColumn, StepAction>> = { eye: 'layer.visibility', lock: 'layer.lock', outline: 'layer.outline' };

/** Os comandos da lista de camadas que gravam passo. */
export type LayerCommand =
  /** Insert Layer / Insert Layer Folder acima da linha `at` (a atual, na interface), no nível dela. */
  | { readonly kind: 'insert'; readonly type: InsertType; readonly at: number }
  /** Delete Layer: as linhas de `layers.selected` (pastas com as de dentro). A pergunta da pasta fica com quem chama (deleteNeedsConfirm). */
  | { readonly kind: 'delete'; readonly layers: LayerSelection }
  | { readonly kind: 'rename'; readonly index: number; readonly name: string }
  /** O clique no ponto da coluna (toggleColumn com o modificador). */
  | { readonly kind: 'column'; readonly index: number; readonly column: LayerColumn; readonly modifier: ColumnModifier }
  /** A coluna com um valor dado (setColumn: a linha e, se pasta, as de dentro). */
  | { readonly kind: 'setColumn'; readonly index: number; readonly column: LayerColumn; readonly on: boolean }
  /** O OK do Layer Properties (applyLayerProperties); grava também sem mudança, como a janela. A pergunta do tipo Folder fica com quem chama. */
  | { readonly kind: 'properties'; readonly index: number; readonly props: LayerProperties }
  /** Soltar o arraste de linhas: `layers` = as de depois do aperto (pressSelected). */
  | { readonly kind: 'move'; readonly layers: LayerSelection; readonly dragged: number; readonly drop: LayerDrop };

export interface LayerPlan {
  /** A linha do History: layer.insert / layer.insertFolder / layer.delete / layer.rename / layer.visibility|lock|outline / layer.properties / layer.move. */
  readonly action: StepAction;
  /** O estado depois, pronto para o setState do App (o passo é gravado com o estado de ANTES, o que o chamador tem). */
  readonly next: FramesStageState;
}

const timelineOf = (s: FramesStageState): Timeline => s.doc.timelines[0]!;

/** Na cena solta a seleção (funde no documento) e devolve o estado sem ela; na edição no lugar a seleção de dentro do grupo fica. */
function released(state: FramesStageState): FramesStageState {
  return state.scope || !state.selection ? state : { ...state, doc: commitStageSelection(state.doc, state.selection), selection: null };
}

/** A lista nova no estado: seleção guardada, índices e edição acertados por applyTimelineEdit; as células perdem as linhas que já não existem. */
function applied(from: FramesStageState, timeline: Timeline, layers: LayerSelection): FramesStageState {
  return { ...from, ...applyTimelineEdit(from, timeline, layers, from.frame), cells: cellsAfterLayers(timeline, from.cells) };
}

function planned(action: StepAction, from: FramesStageState, edit: TimelineEdit, after?: (next: FramesStageState) => FramesStageState): LayerPlan {
  const next = applied(from, edit.timeline, edit.layers);
  return { action, next: after ? after(next) : next };
}

/**
 * O plano de um comando da lista, o mesmo que o hook timelineActions aplicava: insert, delete e move soltam antes a seleção do palco (na cena:
 * commitStageSelection; na edição no lugar ela fica); rename, colunas e Properties agem sobre o estado como está. Insert tira as células; o move,
 * fora da edição no lugar, refaz a seleção do palco pelas células (cellStageSelection). null = nada muda e nada é gravado (insertLayer null,
 * deleteLayers null, renameLayer null, coluna igual, moveLayers null). Puro, não muta o estado.
 */
export function planLayerCommand(state: FramesStageState, command: LayerCommand): LayerPlan | null {
  const t = timelineOf(state);
  switch (command.kind) {
    case 'insert': {
      const from = released(state);
      const edit = insertLayer(timelineOf(from), singleLayer(command.at), command.type);
      // Insert Folder com uma mascarada atual está desabilitado no original: não faz nada.
      if (!edit) return null;
      // Uma camada nova tira as células (frm-menus-new-layer).
      return planned(command.type === 'folder' ? 'layer.insertFolder' : 'layer.insert', from, edit, (next) => ({ ...next, cells: null }));
    }
    case 'delete': {
      const from = released(state);
      const edit = deleteLayers(timelineOf(from), command.layers);
      return edit ? planned('layer.delete', from, edit) : null;
    }
    case 'rename': {
      const next = renameLayer(t, command.index, command.name);
      return next ? planned('layer.rename', state, { timeline: next, layers: state.layers }) : null;
    }
    case 'column': {
      const next = toggleColumn(t, command.index, command.column, command.modifier);
      return next === t ? null : planned(COLUMN_STEPS[command.column], state, { timeline: next, layers: state.layers });
    }
    case 'setColumn': {
      const next = setColumn(t, [command.index], command.column, command.on);
      return next === t ? null : planned(COLUMN_STEPS[command.column], state, { timeline: next, layers: state.layers });
    }
    case 'properties':
      // O OK grava o passo "Layer Properties" também sem mudança, como o original.
      return planned('layer.properties', state, { timeline: applyLayerProperties(t, command.index, command.props) ?? t, layers: state.layers });
    case 'move': {
      const from = released(state);
      const edit = moveLayers(timelineOf(from), command.layers, command.dragged, command.drop);
      return edit
        ? planned('layer.move', from, edit, (next) => ({
            ...next,
            selection: next.scope ? next.selection : cellStageSelection(next.doc, next.cells, next.frame, next.layers.current, false),
          }))
        : null;
    }
  }
}
