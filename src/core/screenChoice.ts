// Os gestos que escolhem várias telas no Screen Outline, como o original: há a tela atual (a do palco) e, ao lado dela, o conjunto das escolhidas, do qual
// a atual pode ficar de fora. Puro: a escolha é da sessão, não do documento.
import type { Doc } from './document';
import { revealScreens } from './screenEdit';
import { chosenScreens, currentScreen, screenChoiceOf, screenTreeIndex, type ScreenChoice, type ScreenOutlineRow } from './screenTree';
import type { ScreenSession } from './screens';

export interface ScreenClickKeys {
  readonly shift: boolean;
  readonly ctrl: boolean;
}

/**
 * Quando o aperto do botão esquerdo numa linha vale. 'press' = já, e não arma arraste (com Shift ou Ctrl, ou linha fora da escolha: como o original, apertar uma
 * linha não escolhida só a escolhe); 'release' = na soltura sem arrastar (linha escolhida: arrastá-la leva todas).
 */
export function screenPressTiming(row: Pick<ScreenOutlineRow, 'chosen'>, keys: ScreenClickKeys): 'press' | 'release' {
  return keys.shift || keys.ctrl || !row.chosen ? 'press' : 'release';
}

/** 'pick' = só esta, que vira a atual; 'choose' = a escolha nova, a atual fica. */
export type ScreenClick = { readonly kind: 'pick'; readonly id: string } | { readonly kind: 'choose'; readonly choice: ScreenChoice };

/**
 * O clique em `id` sobre as linhas visíveis. Shift: a faixa da atual até a clicada, largando o resto. Ctrl: põe ou tira uma; numa que não é a atual, sempre devolve a
 * atual à escolha; na atual, tira-a se há outras. Ctrl+Shift: só junta. Sem linha atual visível, ou com `id` sem linha: 'pick'.
 */
export function clickScreenRow(rows: readonly ScreenOutlineRow[], id: string, keys: ScreenClickKeys): ScreenClick {
  const from = rows.findIndex((r) => r.current);
  const to = rows.findIndex((r) => r.id === id);
  if (from < 0 || to < 0 || (!keys.shift && !keys.ctrl)) return { kind: 'pick', id };
  const current = rows[from]!.id;
  const chosen = new Set(rows.filter((r) => r.chosen).map((r) => r.id));
  const choose = (ids: Iterable<string>): ScreenClick => ({ kind: 'choose', choice: screenChoiceOf(current, ids) });
  if (keys.ctrl && keys.shift) return choose([...chosen, id, current]);
  if (keys.shift) return choose(rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((r) => r.id));
  if (id !== current) {
    if (chosen.has(id)) chosen.delete(id);
    else chosen.add(id);
    return choose([...chosen, current]);
  }
  if (!chosen.has(current)) chosen.add(current);
  else if (chosen.size > 1) chosen.delete(current);
  return choose(chosen);
}

/**
 * Recolher `id` esconde as descendentes: as escolhidas entre elas saem da escolha e `id` vira a atual e escolhida. Vale também se só a atual some.
 * null = nenhuma escolhida nem a atual some (nada muda).
 */
export function collapseScreenChoice(doc: Doc, choice: ScreenChoice, id: string): { readonly current: string; readonly choice: ScreenChoice } | null {
  const tree = doc.screens;
  if (!tree) return null;
  const { at, end } = screenTreeIndex(tree);
  const start = at.get(id);
  if (start === undefined) return null;
  const under = (other: string): boolean => {
    const i = at.get(other)!;
    return i > start && i < end[start]!;
  };
  const chosen = chosenScreens(doc, choice);
  if (!chosen.some(under) && !under(currentScreen(doc)!.id)) return null;
  return { current: id, choice: screenChoiceOf(id, [...chosen.filter((c) => !under(c)), id]) };
}

/** A sessão com `choice` e com as mães recolhidas da atual e das escolhidas abertas: toda escolhida tem linha. O mesmo objeto se nada muda. */
export function sessionWithChoice(doc: Doc, session: ScreenSession, choice: ScreenChoice): ScreenSession {
  const current = currentScreen(doc);
  const collapsed = current ? revealScreens(doc, session.collapsed, [current.id, ...chosenScreens(doc, choice)]) : session.collapsed;
  return collapsed === session.collapsed && choice === session.choice ? session : { ...session, collapsed, choice };
}
