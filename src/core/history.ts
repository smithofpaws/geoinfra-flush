// Desfazer/Refazer no modo "Document-level Undo" do original: uma pilha única de estados do documento.
// Como o modelo é imutável, cada passo guarda o estado inteiro de antes da ação, sem custo de cópia.
// Cada passo tem também um nome e um id: é o que o painel History do original lista.
import { combineReplay, type ReplayOp } from './replayOp';
import type { SceneStepKind } from './scenes';

/** Níveis de desfazer padrão do original (Preferences > General > Undo), confirmado pelo usuário. */
export const DEFAULT_UNDO_LEVELS = 100;

/** Um passo da pilha. No `past`, `state` é o estado de antes do passo; no `future`, o de depois (o que o Refazer devolve). */
export interface HistoryStep<T> {
  /** Único na pilha (segue o passo ao desfazer, refazer e somar): a linha azul do painel é guardada por ele. */
  id: number;
  state: T;
  /** Nome da linha no painel History; '' nos replays de teste que não dão nome. */
  name: string;
  /** Copiado do StepRecord; segue o passo no undo, no redo, no travel e no renameLastStep. Ausente = false. */
  restoresLayers?: true;
  /** Copiado do StepRecord; o Desfazer deste passo (Create Classic Tween) não tira da Library o que ele acrescentou (keepTweenSymbols). */
  keepsLibrary?: true;
  /** O passo é de cena (New, Duplicate, Delete, Rename ou Move Scene); o Desfazer e o Refazer dele escolhem a cena atual por restoreScenes. Ausente = passo comum. */
  scene?: SceneStepKind;
  /** O que o Replay repete deste passo (a cor, o deslocamento total, o comando). Ausente = o passo não se repete no Flush. Segue o passo no undo, no redo e no travel. */
  replay?: readonly ReplayOp[];
  /**
   * O que guardar este passo custa, em bytes do modelo de undoMemory.ts: uniqueBytes(o estado de antes dele, o de depois). Medido
   * quando o passo seguinte é gravado (sealSteps); segue o passo no undo, no redo e no travel (é do par, não da posição). Ausente = ainda
   * não medido (o último passo feito, o que pode crescer).
   */
  bytes?: number;
  /** O Refazer deste passo devolve o estado de depois com estes campos trocados (o Ctrl+Y do Break Apart de várias camadas). Segue o passo no undo, no redo e no travel. */
  redoWith?: Partial<T>;
}

export interface History<T> {
  /** Passos feitos, do mais antigo para o mais recente (cada um com o estado de antes dele). */
  past: HistoryStep<T>[];
  /** Passos desfeitos, do mais próximo para o mais distante (cada um com o estado de depois dele). */
  future: HistoryStep<T>[];
  limit: number;
  /** id do próximo passo gravado. */
  nextId: number;
  /** Chave de soma do último passo feito ('nudge' para as setas); null = o próximo passo abre linha nova. */
  merge: string | null;
  /** O próximo Ctrl+Z é engolido (só desarma): armado pelo record de um passo com `swallowsUndo` (Move Frames). Ausente = false. */
  swallowUndo?: boolean;
}

/** Nome e chave de soma de um passo novo. */
export interface StepRecord {
  name: string;
  merge?: string;
  /** O primeiro desfazer logo depois deste passo não faz nada (Move Frames). */
  swallowsUndo?: true;
  /** Desfazer e Refazer deste passo devolvem a camada atual e as linhas selecionadas gravadas no estado, não as de agora. */
  restoresLayers?: true;
  /** O Desfazer deste passo deixa na Library os símbolos que ele criou (Create Classic Tween converte forma em "Tween N"). */
  keepsLibrary?: true;
  /** Como HistoryStep.scene. */
  scene?: SceneStepKind;
  /** Como HistoryStep.replay; ao somar (as setas), o último passo ganha combineReplay(o dele, este). */
  replay?: readonly ReplayOp[];
}

/** N níveis de Undo (Preferences > General) cabem N+1 Ctrl+Z: o tamanho da pilha. */
export const stepsForUndoLevels = (levels: number): number => levels + 1;

export const emptyHistory = <T>(limit = stepsForUndoLevels(DEFAULT_UNDO_LEVELS)): History<T> => ({ past: [], future: [], limit, nextId: 0, merge: null });

/**
 * OK das Preferences: o limite novo, sem cortar nada agora (7 passos com o limite 3 ainda desfazem os 7; o próximo `record` corta,
 * Mesmo limite: o próprio `h`.
 */
export function setUndoLevels<T>(h: History<T>, levels: number): History<T> {
  const limit = stepsForUndoLevels(levels);
  return limit === h.limit ? h : { ...h, limit };
}

/**
 * Registra o estado de antes de uma ação. Com `step.merge` igual ao `h.merge`, passo feito e nada desfeito, o toque soma no último
 * passo: devolve `h` sem mudança (o estado de antes continua o do primeiro toque, e um Ctrl+Z desfaz todos). Senão empilha o passo
 * com o nome, descarta o que tinha sido desfeito e corta o mais antigo além do limite. `step` ausente = `{ name: '' }`.
 */
export function record<T>(h: History<T>, before: T, step: StepRecord & { readonly redoWith?: Partial<T> } = { name: '' }): History<T> {
  if (step.merge !== undefined && step.merge === h.merge && h.past.length > 0 && h.future.length === 0) {
    // A soma das setas soma também o deslocamento que o Replay repete; sem `replay` na soma, nada muda.
    if (!step.replay) return h;
    const last = h.past.at(-1)!;
    return { ...h, past: [...h.past.slice(0, -1), { ...last, replay: combineReplay(last.replay ?? [], step.replay) }] };
  }
  return {
    ...h,
    past: [...h.past, newStep(h.nextId, before, step)].slice(-h.limit),
    future: [],
    nextId: h.nextId + 1,
    merge: step.merge ?? null,
    // Todo passo novo desarma o engolir do anterior; só o Move Frames arma o seu.
    swallowUndo: step.swallowsUndo === true,
  };
}

/** O passo de pilha de um StepRecord: só leva os campos que o record tem. */
const newStep = <T>(id: number, state: T, step: StepRecord & { readonly redoWith?: Partial<T> }): HistoryStep<T> => ({
  id,
  state,
  name: step.name,
  ...(step.restoresLayers ? { restoresLayers: true as const } : {}),
  ...(step.keepsLibrary ? { keepsLibrary: true as const } : {}),
  ...(step.scene ? { scene: step.scene } : {}),
  ...(step.replay ? { replay: step.replay } : {}),
  ...(step.redoWith ? { redoWith: step.redoWith } : {}),
});

/**
 * Joga fora os passos desfeitos (a janela Convert to Symbol fechada sem confirmar): o Ctrl+Y deixa de refazer. Sem futuro, o
 * próprio `h`. A soma das setas e o engolir do Move Frames ficam como estão.
 */
export function discardFuture<T>(h: History<T>): History<T> {
  return h.future.length === 0 ? h : { ...h, future: [] };
}

/**
 * Um passo que rodou e foi desfeito na hora (o Preview das janelas Advanced, cancelado): vira o único passo desfeito, com o estado de
 * depois (`after`, o que o Refazer devolve) e o nome de `step`. Os desfeitos de antes saem, os feitos não mudam, `nextId` sobe, a soma
 * encerra e o engolir do Move Frames desarma. Equivale a `undo(record(h, present, step), after)` sem precisar do presente.
 */
export function recordUndone<T>(h: History<T>, after: T, step: StepRecord = { name: '' }): History<T> {
  return {
    ...h,
    future: [newStep(h.nextId, after, step)],
    nextId: h.nextId + 1,
    merge: null,
    swallowUndo: false,
  };
}

/** Volta um passo: devolve o estado anterior, ou null se não houver o que desfazer. Encerra a soma. */
export function undo<T>(h: History<T>, present: T): { history: History<T>; present: T } | null {
  const prev = h.past.at(-1);
  if (prev === undefined) return null;
  const undone: HistoryStep<T> = { ...prev, state: present };
  return { history: { ...h, past: h.past.slice(0, -1), future: [undone, ...h.future], merge: null, swallowUndo: false }, present: prev.state };
}

/** Refaz um passo desfeito, ou devolve null se não houver. Encerra a soma. */
export function redo<T>(h: History<T>, present: T): { history: History<T>; present: T } | null {
  const next = h.future[0];
  if (next === undefined) return null;
  const done: HistoryStep<T> = { ...next, state: present };
  return { history: { ...h, past: [...h.past, done], future: h.future.slice(1), merge: null, swallowUndo: false }, present: next.redoWith ? { ...next.state, ...next.redoWith } : next.state };
}

/** O passo que o último undo (o primeiro do future) ou redo (o último do past) aplicado em `h` atravessou. */
export function crossedStep<T>(h: History<T>, direction: 'undo' | 'redo'): HistoryStep<T> | undefined {
  return direction === 'undo' ? h.future[0] : h.past.at(-1);
}

/** Encerra a soma: o próximo `record` abre linha nova. Devolve `h` se já não havia soma. */
export function endMerge<T>(h: History<T>): History<T> {
  return h.merge === null ? h : { ...h, merge: null };
}

/** Troca o nome do último passo feito (o arraste da Selection que vira Duplicate ao soltar com Alt). Sem passo feito: `h`. */
export function renameLastStep<T>(h: History<T>, name: string): History<T> {
  const last = h.past.at(-1);
  if (last === undefined) return h;
  return { ...h, past: [...h.past.slice(0, -1), { ...last, name }] };
}

/**
 * Troca o `replay` do último passo feito (o arraste da Selection só sabe o deslocamento ao soltar; o gesto contínuo de cor, a cor final).
 * Sem passo feito: `h`.
 */
export function setLastReplay<T>(h: History<T>, replay: readonly ReplayOp[]): History<T> {
  const last = h.past.at(-1);
  if (last === undefined) return h;
  return { ...h, past: [...h.past.slice(0, -1), { ...last, replay }] };
}

/**
 * Troca o estado de todos os passos, feitos e desfeitos, por `f(estado)`: o que muda fora do Desfazer (os bitmaps da janela de vários
 * itens). Nome, id, soma, engolir e o resto de cada passo ficam. Nenhum estado mudou: o próprio `h`.
 */
export function mapStates<T>(h: History<T>, f: (state: T) => T): History<T> {
  let changed = false;
  const map = (step: HistoryStep<T>): HistoryStep<T> => {
    const state = f(step.state);
    if (state === step.state) return step;
    changed = true;
    return { ...step, state };
  };
  const past = h.past.map(map);
  const future = h.future.map(map);
  return changed ? { ...h, past, future } : h;
}

/**
 * Clear History: a lista e o Desfazer ficam vazios (passos feitos e desfeitos, soma e engolir). `limit` e `nextId` ficam: o id nunca é
 * reaproveitado. Já vazio: `h`.
 */
export function clearHistory<T>(h: History<T>): History<T> {
  if (h.past.length === 0 && h.future.length === 0 && h.merge === null && !h.swallowUndo) return h;
  return { ...h, past: [], future: [], merge: null, swallowUndo: false };
}

/**
 * Tira o último passo como se ele não tivesse sido gravado: se `h` é um `record(before, …)` que abriu linha (o último passo feito tem o
 * id `before.nextId` e `h.nextId === before.nextId + 1`, nada gravado depois), devolve `before` (o que tinha sido desfeito, a soma e o
 * engolir voltam como estavam); senão devolve `h`. O arraste da Selection que gravou o passo no primeiro movimento ao vivo e foi solto
 * de volta no ponto do aperto não deixa passo no original.
 */
export function unrecord<T>(h: History<T>, before: History<T>): History<T> {
  const last = h.past.at(-1);
  return last !== undefined && last.id === before.nextId && h.nextId === before.nextId + 1 ? before : h;
}

/**
 * Leva a pilha até `position` passos feitos (limitado a 0 … past+future), desfazendo ou refazendo um por vez. Para antes do primeiro
 * passo cujo estado alvo `reachable` recusa (a edição no lugar, planHistoryStep). null = não andou nenhum passo.
 * Como `undo`/`redo`, deixa `merge` null.
 */
export function travel<T>(
  h: History<T>,
  present: T,
  position: number,
  reachable: (target: T, direction: 'undo' | 'redo') => boolean = () => true,
): { history: History<T>; present: T } | null {
  const goal = Math.max(0, Math.min(position, h.past.length + h.future.length));
  let state = { history: h, present };
  let walked = false;
  while (state.history.past.length !== goal) {
    const direction = state.history.past.length > goal ? 'undo' : 'redo';
    const target = direction === 'undo' ? state.history.past.at(-1) : state.history.future[0];
    if (target === undefined || !reachable(target.state, direction)) break;
    const next = (direction === 'undo' ? undo : redo)(state.history, state.present);
    if (!next) break;
    state = next;
    walked = true;
  }
  return walked ? state : null;
}

/** Uma linha do painel. */
export interface HistoryRow {
  id: number;
  name: string;
  /** Abaixo do slider (desfeita). */
  undone: boolean;
  /** O que o Replay repete da linha; só presente quando o passo tem. */
  replay?: readonly ReplayOp[];
}

/** As linhas, da mais antiga à mais nova: os passos feitos e depois os desfeitos. */
export function historyRows<T>(h: History<T>): HistoryRow[] {
  return [
    ...h.past.map((s) => ({ id: s.id, name: s.name, undone: false, ...(s.replay ? { replay: s.replay } : {}) })),
    ...h.future.map((s) => ({ id: s.id, name: s.name, undone: true, ...(s.replay ? { replay: s.replay } : {}) })),
  ];
}

/** Passos feitos = onde o slider aponta (0 = acima da primeira linha). */
export const historyPosition = <T>(h: History<T>): number => h.past.length;

/**
 * O Ctrl+Z (e o Edit > Undo) engolido: com `h.swallowUndo`, devolve `h` desarmado (o App não restaura nada); senão null e o desfazer segue
 * normal. O trilho do painel não passa por aqui.
 */
export function swallowUndo<T>(h: History<T>): History<T> | null {
  return h.swallowUndo ? { ...h, swallowUndo: false } : null;
}

/**
 * Os passos que foram para o futuro entre `before` e `after` (um undo ou o trilho para trás), do mais antigo ao mais novo, cada um com o estado de antes e o
 * de depois dele; `restored` é o presente de `after` (o estado antes do passo mais antigo). Refazer não desfaz passo nenhum: [].
 */
export function undoneSteps<T>(before: History<T>, after: History<T>, restored: T): { step: HistoryStep<T>; before: T; after: T }[] {
  const count = Math.max(0, after.future.length - before.future.length);
  return after.future.slice(0, count).map((step, j) => ({ step, before: j === 0 ? restored : after.future[j - 1]!.state, after: step.state }));
}
