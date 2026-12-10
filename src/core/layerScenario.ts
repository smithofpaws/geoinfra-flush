// A fiação da Timeline sem interface: o estado, o Desfazer e um método por gesto, como o hook useTimelineActions do App. Só os testes usam este módulo. Os probes dão a lista de cada passo (nome, tipo, pai, cadeados.) e
// `withProbeLayers` põe o estado de camadas de um probe numa cena montada por script (o original não trava nem prende como o botão direito).
import { createLayer, frameContentAt, pickableLayers, type Doc, type Layer, type Timeline } from './document';
import { enterScope, settleRestored } from './editInPlace';
import type { Point } from './geometry';
import { emptyHistory, historyRows, record, redo, undo, type History } from './history';
import { stepRecord, type StepAction } from './historyPanel';
import {
  applyLayerProperties,
  applyTimelineEdit,
  checkLayerTree,
  columnOn,
  deleteLayers,
  deleteNeedsConfirm,
  insertLayer,
  keepCounters,
  layerDrop,
  layerPropertiesOf,
  layersAfterRestore,
  moveLayers,
  pressSelected,
  propertiesNeedConfirm,
  renameLayer,
  selectLayerContent,
  selectLayers,
  setAllFoldersExpanded,
  setColumn,
  setFolderExpanded,
  setOthersOn,
  showAllLayers,
  singleLayer,
  toggleColumn,
  toggleColumnHeader,
  type ColumnModifier,
  type DropHover,
  type InsertType,
  type LayerClickModifier,
  type LayerColumn,
  type LayerProperties,
  type LayerSelection,
  type LayerStageState,
} from './layers';
import { addMotionGuide, toggleGuide } from './guide';
import { showMasking, toggleMask } from './mask';
import { commitStageSelection } from './multiLayer';
import { lift, outlinePartsAt, partsAt } from './selection';

/** O quadro dos cenários (o primeiro). */
const FRAME = 0;

const ACTIONS: Record<LayerColumn, StepAction> = { eye: 'layer.visibility', lock: 'layer.lock', outline: 'layer.outline' };

/**
 * O App (hook useTimelineActions) sem a interface: o estado, o Desfazer e um método por gesto da Timeline. Cada gesto com passo grava o
 * estado de antes (o checkpoint) e aplica a lista nova por applyTimelineEdit; o que o original grava como seleção não é passo aqui.
 */
export class LayerSim {
  s: LayerStageState;
  h: History<LayerStageState> = emptyHistory();

  constructor(doc: Doc, layers: LayerSelection = singleLayer(0)) {
    this.s = { doc, selection: null, subselection: null, pen: null, scope: null, layers, parked: [] };
  }
  get t(): Timeline {
    return this.s.doc.timelines[0]!;
  }
  /** Nomes das linhas do History, da mais antiga à mais nova. */
  get names(): string[] {
    return historyRows(this.h).map((r) => r.name);
  }

  /** O commit() do App: solta a parte levantada da seleção no desenho. */
  private commit() {
    const sel = this.s.selection;
    // Na edição no lugar a seleção é a de dentro do grupo e fica (nenhum gesto da Timeline a solta).
    if (!sel || this.s.scope) return;
    this.s = { ...this.s, doc: commitStageSelection(this.s.doc, sel), selection: null };
  }
  private run(action: StepAction, timeline: Timeline, layers: LayerSelection, before: LayerStageState) {
    this.h = record(this.h, before, stepRecord(action));
    this.s = applyTimelineEdit(this.s, timeline, layers, FRAME);
  }

  // ---- Clique no nome, linhas, palco ----
  select(index: number, modifier: LayerClickModifier = 'none') {
    this.commit();
    const layers = selectLayers(this.t, this.s.layers, index, modifier);
    // Na edição no lugar o clique só leva o lápis: a seleção de dentro do grupo fica.
    this.s = { ...this.s, layers, selection: this.s.scope ? this.s.selection : selectLayerContent(this.s.doc, layers.current, FRAME) };
  }
  /** Duplo clique da Selection no grupo `index` da camada `layer`: entra na edição com todo o conteúdo do grupo selecionado. */
  enter(layer: number, index: number) {
    this.commit();
    const entered = enterScope(this.s.doc, null, { layer, frame: FRAME }, index, this.s.selection)!;
    this.s = { ...this.s, doc: entered.doc, scope: entered.scope, selection: entered.selection, layers: singleLayer(layer) };
  }
  /** Clique no palco com a Selection: pega o que está sob o ponto nas camadas clicáveis e a camada dele vira a atual. */
  click(p: Point) {
    this.commit();
    for (const i of pickableLayers(this.t, FRAME)) {
      const shape = frameContentAt(this.s.doc, i, FRAME)!.shape;
      const parts = this.t.layers[i]!.outline ? outlinePartsAt(shape, p, 3, 1, false) : partsAt(shape, p, 3, false);
      if (!parts) continue;
      this.s = { ...this.s, layers: singleLayer(i), selection: { layer: i, frame: FRAME, lifted: lift(shape, parts) } };
      return;
    }
  }
  /** Clique no vazio do palco: solta a seleção e as camadas selecionadas voltam a ser só a atual (como no original). */
  clickEmpty() {
    this.commit();
    this.s = { ...this.s, layers: singleLayer(this.s.layers.current) };
  }
  /** O aperto no nome que começa um arraste: a linha já selecionada entre várias só vira atual. */
  private press(index: number) {
    this.commit();
    const layers = pressSelected(this.t, this.s.layers, index);
    this.s = { ...this.s, layers, selection: layers.selected.length === 1 ? selectLayerContent(this.s.doc, layers.current, FRAME) : null };
  }
  drag(dragged: number, hover: DropHover, level?: number) {
    this.press(dragged);
    const edit = moveLayers(this.t, this.s.layers, dragged, layerDrop(this.t, hover, level));
    if (!edit) return;
    const before = this.s;
    this.run('layer.move', edit.timeline, edit.layers, before);
    this.s = { ...this.s, selection: selectLayerContent(this.s.doc, edit.layers.current, FRAME) };
  }
  expand(index: number, alt = false) {
    const before = this.s;
    this.commit();
    const timeline = setFolderExpanded(this.t, index, !this.t.layers[index]!.expanded, alt);
    if (!timeline) return;
    this.run('layer.expand', timeline, selectLayers(timeline, this.s.layers, index, 'none'), before);
    this.s = { ...this.s, selection: null };
  }
  rename(index: number, name: string) {
    this.select(index);
    const next = renameLayer(this.t, index, name);
    if (next) this.run('layer.rename', next, this.s.layers, this.s);
  }

  // ---- Botões ----
  insert(type: InsertType) {
    const before = this.s;
    this.commit();
    const edit = insertLayer(this.t, this.s.layers, type);
    if (!edit) return;
    this.run(type === 'folder' ? 'layer.insertFolder' : 'layer.insert', edit.timeline, edit.layers, before);
  }
  /** Delete Layer; `confirm` = a resposta à pergunta da pasta com filhas (a pergunta só abre se a pasta tem filhas). */
  del(confirm = true) {
    if (deleteNeedsConfirm(this.t, this.s.layers) && !confirm) return;
    const before = this.s;
    this.commit();
    const edit = deleteLayers(this.t, this.s.layers);
    if (edit) this.run('layer.delete', edit.timeline, edit.layers, before);
  }

  /** Yes no aviso de camada travada ou escondida: a atual fica visível e destravada (linha Undefined); o gesto que abriu o aviso não desenha. */
  alertYes() {
    const next = { ...this.t, layers: this.t.layers.map((l, i) => (i === this.s.layers.current ? { ...l, visible: true, locked: false } : l)) };
    this.run('layer.alertYes', next, this.s.layers, this.s);
  }

  // ---- Colunas ----
  column(index: number, column: LayerColumn, modifier: ColumnModifier = 'none') {
    const next = toggleColumn(this.t, index, column, modifier);
    if (next !== this.t) this.run(ACTIONS[column], next, this.s.layers, this.s);
  }
  header(column: LayerColumn) {
    this.run(ACTIONS[column], toggleColumnHeader(this.t, column), this.s.layers, this.s);
  }
  /** Aperta na coluna da linha `from` e arrasta até `to`: o estado da primeira em todas por onde passa, num passo só. */
  dragColumn(from: number, to: number, column: LayerColumn) {
    this.column(from, column);
    const on = columnOn(this.t.layers[from]!, column);
    for (let row = from + 1; row <= to; row++) this.s = applyTimelineEdit(this.s, setColumn(this.t, [row], column, on), this.s.layers, FRAME);
  }

  // ---- Menu de contexto (o botão direito já selecionou a linha) ----
  showAll() {
    const next = showAllLayers(this.t);
    if (next) this.run('layer.showAll', next, this.s.layers, this.s);
  }
  others(index: number, column: 'eye' | 'lock') {
    const next = setOthersOn(this.t, index, column);
    if (next) this.run(column === 'eye' ? 'layer.visibility' : 'layer.lock', next, this.s.layers, this.s);
  }
  allFolders(expanded: boolean) {
    const next = setAllFoldersExpanded(this.t, expanded);
    if (next) this.run('layer.expandAll', next, this.s.layers, this.s);
  }

  // ---- Layer Properties ----
  /** O OK da janela da linha `index` (o duplo clique no ícone já selecionou); `answer`: a resposta à confirmação do Type Folder. */
  properties(index: number, changes: Partial<LayerProperties>, answer: 'yes' | 'no' = 'yes') {
    this.select(index);
    let wanted: LayerProperties = { ...layerPropertiesOf(this.t.layers[index]!), ...changes };
    if (propertiesNeedConfirm(this.t, index, wanted) && answer === 'no') wanted = { ...wanted, layerType: this.t.layers[index]!.layerType };
    // O OK grava "Layer Properties" também sem mudança, como o original.
    this.run('layer.properties', applyLayerProperties(this.t, index, wanted) ?? this.t, this.s.layers, this.s);
  }

  // ---- Máscara ----
  /** Botão direito > Mask (o botão direito já selecionou a linha). */
  mask(index: number) {
    this.select(index);
    const next = toggleMask(this.t, index);
    if (next) this.run('layer.mask', next, this.s.layers, this.s);
  }
  /** Botão direito > Show Masking. */
  showMasking(index: number) {
    this.select(index);
    const next = showMasking(this.t, index);
    if (next) this.run('layer.showMasking', next, this.s.layers, this.s);
  }

  // ---- Guia ----
  /** Botão direito > Guide (o botão direito já selecionou a linha). */
  guide(index: number) {
    this.select(index);
    const next = toggleGuide(this.t, index);
    if (next) this.run('layer.guide', next, this.s.layers, this.s);
  }
  /** Botão direito > Add Classic Motion Guide. */
  motionGuide(index: number) {
    this.select(index);
    const before = this.s;
    this.commit();
    const edit = addMotionGuide(this.t, index);
    if (edit) this.run('layer.motionGuide', edit.timeline, edit.layers, before);
  }

  // ---- Desfazer ----
  private restore(r: { history: History<LayerStageState>; present: LayerStageState } | null) {
    if (!r) return;
    // Um passo dado dentro de um grupo e restaurado na cena sai da edição: o grupo fica selecionado (settleRestored); o nível atual não volta.
    const settled = settleRestored(r.present.doc, r.present.scope, r.present.selection, this.s.scope);
    const doc = keepCounters(this.s.doc, settled.doc);
    const layers = layersAfterRestore(this.s.doc, doc, this.s.layers, r.present.layers, settled.selection?.layer ?? null);
    this.h = r.history;
    this.s = { ...r.present, doc, selection: settled.selection, scope: this.s.scope, layers };
  }
  undo() {
    this.restore(undo(this.h, this.s));
  }
  redo() {
    this.restore(redo(this.h, this.s));
  }
}

// ---- Os probes ----

/** O que se compara com o probe do original: nome, tipo, pai (pelo nome), cor, olho, cadeado, contorno e altura de cada linha. */
export interface LayerRow {
  name: string;
  type: string;
  parent: string | null;
  color: string;
  visible: boolean;
  locked: boolean;
  outline: boolean;
  height: number;
}

export function layerRowsOf(t: Timeline): LayerRow[] {
  const names = new Map(t.layers.map((l) => [l.id, l.name]));
  return t.layers.map((l) => ({
    name: l.name,
    type: l.layerType,
    parent: l.parentId === null ? null : (names.get(l.parentId) ?? '?'),
    color: l.outlineColor,
    visible: l.visible,
    locked: l.locked,
    outline: l.outline,
    height: l.height,
  }));
}

interface ProbeLayer {
  name: string;
  locked: boolean;
  visible: boolean;
  outline: boolean;
  color: string;
  layerType: string;
  parent: string | null;
  height: number;
}

/** As linhas do probe do original (`layers`) no formato de layerRowsOf. */
export function probeRowsOf(probe: unknown): LayerRow[] {
  return (probe as { layers: ProbeLayer[] }).layers.map((l) => ({
    name: l.name,
    type: l.layerType,
    parent: l.parent,
    color: l.color,
    visible: l.visible,
    locked: l.locked,
    outline: l.outline,
    height: l.height,
  }));
}

/**
 * A cena com tipo, vínculo (pelo nome do pai), olho, cadeado e contorno de cada camada do probe (pelo nome), na ordem do probe. A camada que a
 * cena não tem (uma pasta criada pela interface) nasce vazia. Lança se a árvore fica inválida.
 */
export function withProbeLayers(doc: Doc, probe: unknown): Doc {
  const t = doc.timelines[0]!;
  const rows = (probe as { layers: ProbeLayer[] }).layers;
  const ids = new Map(rows.map((r, i) => [r.name, t.layers.find((l) => l.name === r.name)?.id ?? `probe-${i}`]));
  const layers = rows.map((r, i) => {
    const base = t.layers.find((l) => l.name === r.name) ?? { ...createLayer(i + 1), id: ids.get(r.name)!, name: r.name, outlineColor: r.color };
    const folder = r.layerType === 'folder';
    return {
      ...base,
      layerType: r.layerType as Layer['layerType'],
      parentId: r.parent === null ? null : (ids.get(r.parent) ?? null),
      visible: r.visible,
      locked: r.locked,
      outline: r.outline,
      ...(folder ? { keyframes: [] } : {}),
    };
  });
  const error = checkLayerTree(layers);
  if (error) throw new Error(`withProbeLayers: ${error}`);
  return { ...doc, timelines: [{ ...t, layers }, ...doc.timelines.slice(1)] };
}
