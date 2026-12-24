// Replay, Copy Steps e o menu do painel History: escolher linhas, o que dá para repetir, o plano e a execução do Replay sobre a
// seleção, o modo do View e os textos. Tudo puro e imutável; a interface só chama e aplica o resultado. Fatos como o original:
// (seção "Replay, Copy Steps, View e Clear History").
import { frameContentAt, setFrameContent, type Doc, type FrameContent } from './document';
import { frameSelectionOf, hasShapeParts, placeFrameSelection, type FrameEdit, type FrameSelection } from './group';
import { transformCommandOnFrame } from './groupTransform';
import type { HistoryRow } from './history';
import { stepLook, transformCommandStepAction, type StepAction } from './historyPanel';
import { moveStageSelection, repaintStageSelection, transformStageCommand } from './multiLayer';
import type { ReplayOp } from './replayOp';
import { toggleSelectedParts } from './repaint';
import { commitSelection, isMultiLayer, mainKeyFrame, placeStageSelection, stagePartFrame, stageParts, type PlacedSelection, type StagePart } from './selection';
import { settleLifted } from './smoothStraighten';

// ---------- Escolher linhas ----------

/** As linhas azuis do painel: posições na lista (0 = a mais antiga), em ordem crescente, sem repetição; `anchor` = a do último clique sem Shift. */
export interface HistoryPick {
  readonly rows: readonly number[];
  readonly anchor: number | null;
}
export const NO_PICK: HistoryPick = { rows: [], anchor: null };

const span = (a: number, b: number): number[] => {
  const lo = Math.min(a, b);
  return Array.from({ length: Math.abs(a - b) + 1 }, (_, i) => lo + i);
};

/**
 * Clique no nome da linha `index`: sem modificador, só ela; Ctrl alterna ela na escolha (a âncora passa a ser ela); Shift estende da âncora
 * até ela, trocando a escolha (sem âncora: só ela). A marca é por posição da lista, como no original.
 */
export function pickRow(pick: HistoryPick, index: number, mods: { ctrl: boolean; shift: boolean }): HistoryPick {
  if (mods.shift) return { rows: span(pick.anchor ?? index, index), anchor: pick.anchor ?? index };
  if (mods.ctrl) {
    const rows = pick.rows.includes(index) ? pick.rows.filter((r) => r !== index) : [...pick.rows, index].sort((a, b) => a - b);
    return { rows, anchor: index };
  }
  return { rows: [index], anchor: index };
}

/** Arrastar sobre os nomes do `from` ao `to` (qualquer ordem): a faixa contígua; a âncora é o `from`. */
export const pickRange = (from: number, to: number): HistoryPick => ({ rows: span(from, to), anchor: from });

/** As posições que ainda existem (`rowCount` linhas); devolve o mesmo objeto se nada saiu. */
export function visiblePick(pick: HistoryPick, rowCount: number): HistoryPick {
  const rows = pick.rows.filter((r) => r < rowCount);
  const anchor = pick.anchor !== null && pick.anchor >= rowCount ? null : pick.anchor;
  return rows.length === pick.rows.length && anchor === pick.anchor ? pick : { rows, anchor };
}

/** As linhas azuis depois de `removed` linhas saírem de cima: as que saíram somem, as outras sobem `removed`; âncora que saiu → null. 0: `pick`. */
export function shiftPick(pick: HistoryPick, removed: number): HistoryPick {
  if (removed <= 0) return pick;
  return { rows: pick.rows.filter((r) => r >= removed).map((r) => r - removed), anchor: pick.anchor !== null && pick.anchor >= removed ? pick.anchor - removed : null };
}

// ---------- O que dá para repetir ----------

/**
 * A linha se repete no Flush: sem o × do original (stepLook) e com `replay` não vazio. As linhas sem × e sem `replay` (Rectangle, Group,
 * Delete...) ainda não são repetidas aqui e se tratam como as do ×: entram na pergunta e são puladas.
 */
export const isReplayableRow = (row: HistoryRow): boolean => !stepLook(row.name).noReplay && !!row.replay && row.replay.length > 0;

const chosen = (rows: readonly HistoryRow[], pick: HistoryPick): number[] => pick.rows.filter((i) => i >= 0 && i < rows.length);

/** Replay, copiar, salvar e os três primeiros itens do menu: pelo menos uma linha escolhida repetível. */
export const canReplay = (rows: readonly HistoryRow[], pick: HistoryPick): boolean => chosen(rows, pick).some((i) => isReplayableRow(rows[i]!));

/** A ação que grava a linha de um op repetido sozinho, sem chave de soma. */
export function replayStepAction(op: ReplayOp): StepAction {
  if (op.kind === 'move') return 'selection.move';
  if (op.kind === 'fillColor') return 'paint.fillColor';
  return transformCommandStepAction(op.command);
}

/**
 * O que o Replay (e o Copy Steps) faz com a escolha. null = desabilitado (nenhuma repetível). `ops` = os replay das repetíveis na ordem da
 * lista, concatenados; `skipped` = quantas escolhidas são puladas (> 0: a pergunta Yes/No antes); `action` = a do passo repetido quando
 * é uma linha com um op só (mesmo nome e ícone), senão 'history.replay' (a linha Replay Steps).
 */
export interface ReplayPlan {
  readonly ops: readonly ReplayOp[];
  readonly skipped: number;
  readonly action: StepAction;
}
export function planReplay(rows: readonly HistoryRow[], pick: HistoryPick): ReplayPlan | null {
  const picked = [...new Set(chosen(rows, pick))].sort((a, b) => a - b);
  const ok = picked.filter((i) => isReplayableRow(rows[i]!));
  if (ok.length === 0) return null;
  const ops = ok.flatMap((i) => rows[i]!.replay!);
  return { ops, skipped: picked.length - ok.length, action: ok.length === 1 && ops.length === 1 ? replayStepAction(ops[0]!) : 'history.replay' };
}

// ---------- Executar ----------

/** O preenchimento solto escolhido sai da seleção (o traço e os grupos ficam): Fill Color repetida pinta e solta. */
export function dropLooseFills(content: FrameContent, sel: FrameSelection): FrameEdit {
  if (!hasShapeParts(sel) || sel.lifted.parts.fills.size === 0) return { content, selection: sel };
  let at = content;
  let from = sel;
  // Seleção movida, transformada ou colada: assenta no lugar antes (como adjustFrameSelectionWith), senão o toggle gravaria no desenho de antes.
  const settled = settleLifted(sel.lifted);
  if (settled !== sel.lifted) {
    const { box: _box, ...rest } = sel;
    at = { shape: commitSelection(settled), elements: content.elements };
    from = { ...rest, lifted: settled };
  }
  return toggleSelectedParts(at, from, { fills: from.lifted.parts.fills, strokes: new Set() });
}

export interface ReplayRun {
  readonly doc: Doc;
  readonly selection: PlacedSelection | null;
  /** A camada que fica atual (null = não muda). */
  readonly current: number | null;
  /** Um passo precisava de seleção e não havia (a Move, os comandos de Transform): o aviso, uma vez só. */
  readonly missingSelection: boolean;
}

const sameContent = (a: FrameContent, b: FrameContent): boolean => a.shape === b.shape && a.elements === b.elements;

/** Fill Color: pinta (repaintStageSelection) e solta o preenchimento solto de cada camada com parte da seleção. */
function fillColorOn(doc: Doc, sel: PlacedSelection, color: string): { doc: Doc; selection: PlacedSelection | null } {
  const painted = repaintStageSelection(doc, sel, { kind: 'fillColor', color });
  let out = painted ? painted.doc : doc;
  const at = painted ? painted.selection : sel;
  if (!at) return { doc: out, selection: null };
  const parts: StagePart[] = [];
  let changed = !!painted;
  for (const part of stageParts(at)) {
    const frame = stagePartFrame(at, part);
    const content = frameContentAt(out, part.layer, frame);
    if (!content) {
      parts.push(part);
      continue;
    }
    const edit = dropLooseFills(content, part.selection);
    if (!sameContent(edit.content, content)) out = setFrameContent(out, part.layer, frame, edit.content);
    if (edit.selection !== part.selection) changed = true;
    if (edit.selection) parts.push({ ...part, selection: edit.selection });
  }
  return { doc: out, selection: changed ? placeStageSelection(at.frame, parts, at.layer) : at };
}

/**
 * Roda `ops` em ordem sobre a seleção do momento (a saída de um é a entrada do próximo). Nunca muda o que recebe; `doc` é o próprio `view`
 * quando nada mudou. Sem seleção: a Move e os comandos de Transform marcam `missingSelection` e a Fill Color não faz nada.
 */
export function runReplay(view: Doc, selection: PlacedSelection | null, ops: readonly ReplayOp[]): ReplayRun {
  let doc = view;
  let sel = selection;
  let current: number | null = null;
  let missingSelection = false;
  for (const op of ops) {
    if (op.kind === 'fillColor') {
      if (!sel) continue;
      const r = fillColorOn(doc, sel, op.color);
      doc = r.doc;
      sel = r.selection;
    } else if (op.kind === 'move') {
      if (!sel || !frameContentAt(doc, sel.layer, mainKeyFrame(sel))) {
        missingSelection = true;
        continue;
      }
      const edit = moveStageSelection(doc, sel, op.dx, op.dy);
      doc = edit.doc;
      sel = edit.selection;
      if (edit.current !== null) current = edit.current;
    } else {
      if (!sel) {
        missingSelection = true;
        continue;
      }
      // Várias camadas: a mesma transformação do palco, com a camada atual que ela escolhe.
      if (isMultiLayer(sel)) {
        const staged = transformStageCommand(doc, sel, op.command);
        if (!staged) continue;
        doc = staged.doc;
        sel = staged.selection;
        if (staged.current !== null) current = staged.current;
        continue;
      }
      const content = frameContentAt(doc, sel.layer, sel.frame);
      const edit = content && transformCommandOnFrame(content, frameSelectionOf(sel), op.command);
      if (!edit) continue;
      if (!sameContent(edit.content, content)) doc = setFrameContent(doc, sel.layer, sel.frame, edit.content);
      sel = edit.selection && placeFrameSelection(sel, edit.selection);
    }
  }
  return { doc, selection: sel, current, missingSelection };
}

// ---------- View, textos e menu ----------

/** Opções do submenu View. As duas 'javascript*' existem só para o menu (inertes: o Flush não tem script). */
export type HistoryView = 'default' | 'argumentsInPanel' | 'javascriptInPanel' | 'argumentsInTooltip' | 'javascriptInTooltip';
export const HISTORY_VIEW_LABELS: Readonly<Record<HistoryView, string>> = {
  default: 'Default',
  argumentsInPanel: 'Arguments in Panel',
  javascriptInPanel: 'JavaScript in Panel',
  argumentsInTooltip: 'Arguments in Tooltip',
  javascriptInTooltip: 'JavaScript in Tooltip',
};
const VIEW_BY_LABEL = new Map<string, HistoryView>((Object.entries(HISTORY_VIEW_LABELS) as [HistoryView, string][]).map(([v, l]) => [l, v]));
/** A opção do View pelo rótulo do item do menu (undefined = não é do View). */
export const historyViewOfLabel = (label: string): HistoryView | undefined => VIEW_BY_LABEL.get(label);

/** A escolha no View: Default, Arguments in Panel e Arguments in Tooltip trocam; as duas JavaScript devolvem `current` (inertes). */
export function chooseHistoryView(current: HistoryView, picked: HistoryView): HistoryView {
  return picked === 'javascriptInPanel' || picked === 'javascriptInTooltip' ? current : picked;
}

const num = (n: number): string => String(Math.round(n * 100) / 100);

/**
 * "Nome e argumentos" na forma como o original: `Move: {x:21, y:10}`, `Fill Color: '#ff0000'`. Sem replay guardado, com mais de um op ou
 * com um comando de Transform (o texto do original não foi lido), só o nome.
 */
export function stepArguments(row: HistoryRow): string {
  const op = row.replay?.length === 1 ? row.replay[0]! : null;
  if (op?.kind === 'move') return `${row.name}: {x:${num(op.dx)}, y:${num(op.dy)}}`;
  if (op?.kind === 'fillColor') return `${row.name}: '${op.color.toLowerCase()}'`;
  return row.name;
}

/** O texto da linha e o da dica pelo modo do View. */
export function historyRowTexts(row: HistoryRow, view: HistoryView): { readonly label: string; readonly tip: string } {
  if (view === 'argumentsInPanel') return { label: stepArguments(row), tip: row.name };
  return { label: row.name, tip: stepArguments(row) };
}

/** Os itens do menu do painel na ordem do original, sem tipo do renderer. */
export type HistoryMenuItem =
  | 'separator'
  | { readonly label: string; readonly disabled?: true; readonly submenu?: readonly HistoryMenuItem[]; readonly checked?: true; readonly inert?: true };

export function historyMenuItems(canReplayNow: boolean, view: HistoryView): readonly HistoryMenuItem[] {
  const gated = (label: string, inert?: true): HistoryMenuItem => ({ label, ...(canReplayNow ? {} : { disabled: true as const }), ...(inert ? { inert } : {}) });
  const option = (v: HistoryView, inert?: true): HistoryMenuItem => ({ label: HISTORY_VIEW_LABELS[v], ...(view === v ? { checked: true as const } : {}), ...(inert ? { inert } : {}) });
  return [
    gated('Replay Steps'),
    gated('Copy Steps'),
    gated('Save As Command...', true),
    'separator',
    { label: 'View', submenu: [option('default'), option('argumentsInPanel'), option('javascriptInPanel', true), 'separator', option('argumentsInTooltip'), option('javascriptInTooltip', true)] },
    'separator',
    { label: 'Clear History' },
    'separator',
    { label: 'Help' },
    'separator',
    { label: 'Close' },
    { label: 'Close Group' },
  ];
}

/** Textos próprios (o original mostra texto de erro de script): a pergunta das linhas puladas, a do Clear History e o aviso de passo sem seleção. */
export const HISTORY_TEXTS = {
  skip: 'Some of the selected steps cannot be replayed. Skip them and replay the others?',
  clear: 'Clearing the History panel deletes all the steps and they cannot be undone. Continue?',
  needsSelection: 'This step needs something selected on the Stage.',
} as const;
