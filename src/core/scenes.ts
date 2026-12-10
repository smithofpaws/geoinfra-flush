// Cenas: várias Timelines no documento, a cena atual, criar, duplicar, apagar, renomear, reordenar, trocar (Edit Scene, View > Go to e o
// painel Scene), o que cada cena lembra e o Desfazer dos gestos de cena. Comportamento como o original
//. Código puro e imutável.
//
// A ideia central: a cena atual é uma lente sobre o documento, abaixo da lente de símbolo (symbolEdit.ts). O editor inteiro continua lendo e
// escrevendo `doc.timelines[0]`; quem põe a cena atual nesse lugar é `sceneView`, e `unSceneView` devolve o documento de verdade (as cenas na ordem real).

import { createLayer, frameContentAt, type Doc, type Timeline } from './document';
import { exitEditing, clampCursor, type FramesStageState } from './frames';
import { singleLayer } from './layers';
import { commitStageSelection, stageHoldsEdits } from './multiLayer';
import { placeStageSelection, stageParts, stagePartFrame, type PlacedSelection } from './selection';
import type { Shape } from './shape';
import type { StageViewState } from './symbolEdit';

/** Id de sessão de uma cena: fora do documento e do arquivo; segue a cena ao reordenar, apagar e desfazer. */
export type SceneId = number;

/** As cenas como o editor as vê: ids alinhados com `doc.timelines` (mesmo tamanho e ordem) e o índice da atual. Imutável. */
export interface SceneTrack {
  readonly ids: readonly SceneId[];
  readonly current: number;
}

/** O resultado de um gesto de cena: o documento real novo e a trilha nova (a atual já escolhida). */
export interface SceneEdit {
  readonly doc: Doc;
  readonly track: SceneTrack;
}

export type SceneStepKind = 'new' | 'duplicate' | 'delete' | 'rename' | 'move';

// ---- A lente ----

// O que veio da vista e de onde: a volta devolve o MESMO objeto quando nada mudou.
const sceneOrigins = new WeakMap<Doc, { real: Doc; current: number }>();
const sceneViews = new WeakMap<Doc, Map<number, Doc>>();

/**
 * O documento que o editor enxerga: a cena `current` em timelines[0], as outras depois na ordem real. current 0 → o próprio `real`.
 * Estável: o mesmo `real` e o mesmo índice dão o mesmo objeto (como symbolView). Só permuta `timelines`.
 */
export function sceneView(real: Doc, current: number): Doc {
  if (current === 0 || current < 0 || current >= real.timelines.length) return real;
  let byIndex = sceneViews.get(real);
  if (!byIndex) sceneViews.set(real, (byIndex = new Map()));
  let v = byIndex.get(current);
  if (!v) {
    const timelines = [real.timelines[current]!, ...real.timelines.filter((_, i) => i !== current)];
    v = { ...real, timelines };
    byIndex.set(current, v);
    sceneOrigins.set(v, { real, current });
  }
  return v;
}

/**
 * O inverso: timelines[0] volta ao índice `current`. `unSceneView(sceneView(r, i), i) === r` (o mesmo objeto); sem `real` a permutação se
 * desfaz só com o índice.
 */
export function unSceneView(view: Doc, current: number): Doc {
  if (current === 0 || current < 0 || current >= view.timelines.length) return view;
  const origin = sceneOrigins.get(view);
  if (origin && origin.current === current) return origin.real;
  const [first, ...rest] = view.timelines;
  const timelines = [...rest.slice(0, current), first!, ...rest.slice(current)];
  return { ...view, timelines };
}

// ---- Trilha e contador ----

/** ids firstId, firstId+1, … e a atual. Documento novo, Open, Close: current 0; .fla: view.scene. */
export function initialTrack(doc: Doc, firstId: SceneId, current = 0): SceneTrack {
  const ids = doc.timelines.map((_, i) => firstId + i);
  return { ids, current: Math.max(0, Math.min(current, ids.length - 1)) };
}

const sceneNumberOf = (name: string): number => {
  const m = /^Scene (\d+)$/.exec(name);
  return m ? Number(m[1]) : 0;
};

/** Derivado: max(número de cenas, maior N de nome "Scene N") + 1 (documento novo dá 2, como o original). */
export function derivedNextSceneNumber(doc: Doc): number {
  return Math.max(doc.timelines.length, ...doc.timelines.map((t) => sceneNumberOf(t.name))) + 1;
}

/** O "N" da próxima "Scene N": doc.nextSceneNumber, ou o derivado (arquivo antigo, documento novo). */
export const nextSceneNumberOf = (doc: Doc): number => doc.nextSceneNumber ?? derivedNextSceneNumber(doc);

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const nameTaken = (timelines: readonly Timeline[], name: string, except = -1): boolean => timelines.some((t, i) => i !== except && sameName(t.name, name));

const withIds = (ids: readonly SceneId[], current: number): SceneTrack => ({ ids, current: Math.max(0, Math.min(current, ids.length - 1)) });

// ---- Gestos (sobre o documento real) ----

/**
 * Insert > Scene e Add Scene: depois da atual, vira a atual, "Layer 1" com um keyframe vazio. O nome sai do contador do documento, que só sobe e
 * ignora os nomes que existem. `name` só no original: nome repetido → null, sem gastar número (scn-counter).
 */
export function insertScene(doc: Doc, track: SceneTrack, id: SceneId, name?: string): SceneEdit | null {
  const next = nextSceneNumberOf(doc);
  if (name !== undefined && nameTaken(doc.timelines, name)) return null;
  const timeline: Timeline = { name: name ?? `Scene ${next}`, layers: [createLayer(1)] };
  const at = track.current + 1;
  return {
    doc: { ...doc, nextSceneNumber: next + 1, timelines: [...doc.timelines.slice(0, at), timeline, ...doc.timelines.slice(at)] },
    track: withIds([...track.ids.slice(0, at), id, ...track.ids.slice(at)], at),
  };
}

/** "<nome> copy", depois "<nome> copy 1", "copy 2"…, comparando sem maiúsculas (a cópia de "Scene 1 copy" é "Scene 1 copy copy"). */
export function duplicateSceneName(names: readonly string[], name: string): string {
  const taken = (n: string) => names.some((x) => sameName(x, n));
  const first = `${name} copy`;
  if (!taken(first)) return first;
  for (let n = 1; ; n++) if (!taken(`${first} ${n}`)) return `${first} ${n}`;
}

/** Cópia da cena `index` (camadas, quadros, conteúdo, contadores, guias) logo depois dela, atual; gasta um número do contador. */
export function duplicateScene(doc: Doc, track: SceneTrack, index: number, id: SceneId): SceneEdit {
  const original = doc.timelines[index]!;
  const copy: Timeline = { ...original, name: duplicateSceneName(doc.timelines.map((t) => t.name), original.name) };
  const at = index + 1;
  return {
    doc: { ...doc, nextSceneNumber: nextSceneNumberOf(doc) + 1, timelines: [...doc.timelines.slice(0, at), copy, ...doc.timelines.slice(at)] },
    track: withIds([...track.ids.slice(0, at), id, ...track.ids.slice(at)], at),
  };
}

/** Qual passa a ser a atual ao apagar `index`: a seguinte (que sobe para o lugar) ou, se era a última, a anterior. */
export const currentAfterDelete = (index: number, count: number): number => (index >= count - 1 ? index - 1 : index);

/** Uma cena só → null. Apagada a atual: a seguinte, ou a anterior se era a última; apagada outra: a atual continua (pelo id). */
export function deleteScene(doc: Doc, track: SceneTrack, index: number): SceneEdit | null {
  if (doc.timelines.length <= 1 || index < 0 || index >= doc.timelines.length) return null;
  const currentId = track.ids[track.current]!;
  const ids = track.ids.filter((_, i) => i !== index);
  const current = index === track.current ? currentAfterDelete(index, doc.timelines.length) : ids.indexOf(currentId);
  return {
    // O derivado dependeria dos nomes que sobram: o contador explícito é gravado agora.
    doc: { ...doc, nextSceneNumber: nextSceneNumberOf(doc), timelines: doc.timelines.filter((_, i) => i !== index) },
    track: withIds(ids, current),
  };
}

/** '' ou o mesmo nome → null; nome de OUTRA cena sem diferenciar maiúsculas → 'taken' (aviso, nada muda). */
export function renameScene(doc: Doc, track: SceneTrack, index: number, name: string): SceneEdit | 'taken' | null {
  const t = doc.timelines[index];
  if (!t || name === '' || name === t.name) return null;
  if (nameTaken(doc.timelines, name, index)) return 'taken';
  return { doc: { ...doc, nextSceneNumber: nextSceneNumberOf(doc), timelines: doc.timelines.map((x, i) => (i === index ? { ...x, name } : x)) }, track };
}

/**
 * Leva a cena `from` para o vão `gap` (0 = antes da primeira … n-1 = antes da última). O vão `n` (fim), `from` e `from + 1` → null (o original não
 * aceita o fim). A atual segue pelo id.
 */
export function moveScene(doc: Doc, track: SceneTrack, from: number, gap: number): SceneEdit | null {
  const n = doc.timelines.length;
  if (from < 0 || from >= n || gap < 0 || gap >= n || gap === from || gap === from + 1) return null;
  const to = gap > from ? gap - 1 : gap;
  const reorder = <T,>(list: readonly T[]): T[] => {
    const rest = list.filter((_, i) => i !== from);
    return [...rest.slice(0, to), list[from]!, ...rest.slice(to)];
  };
  const ids = reorder(track.ids);
  return {
    doc: { ...doc, nextSceneNumber: nextSceneNumberOf(doc), timelines: reorder(doc.timelines) },
    track: withIds(ids, ids.indexOf(track.ids[track.current]!)),
  };
}

/**
 * O vão do arraste no painel pela posição y na lista: metade de cima de uma linha = antes dela, de baixo = depois; abaixo da última linha → `count`
 * (a marca aparece, soltar não muda nada); acima da lista (y < 0) → null.
 */
export function sceneDropGap(y: number, rowHeight: number, count: number): number | null {
  if (!(y >= 0) || !(rowHeight > 0)) return null;
  const row = Math.floor(y / rowHeight);
  if (row >= count) return count;
  return y - row * rowHeight < rowHeight / 2 ? row : row + 1;
}

export const sceneDeleteText = 'Delete the selected scene? (To skip this question, Ctrl+click the Delete button.)';
export const sceneNameTakenText = 'This name is already in use. Type a different name.';

// ---- View > Go to ----

export type GoToCommand = 'first' | 'previous' | 'next' | 'last';

/** O índice da cena de destino; null quando já está na ponta (Page Down na última não faz nada) ou na edição de símbolo. */
export function goToTarget(track: SceneTrack, cmd: GoToCommand, inSymbol: boolean): number | null {
  if (inSymbol) return null;
  const last = track.ids.length - 1;
  const target = { first: 0, previous: track.current - 1, next: track.current + 1, last }[cmd];
  return target < 0 || target > last || target === track.current ? null : target;
}

const GO_TO_ITEMS: readonly { cmd: GoToCommand; label: 'First' | 'Previous' | 'Next' | 'Last'; shortcut: string }[] = [
  { cmd: 'first', label: 'First', shortcut: 'Home' },
  { cmd: 'previous', label: 'Previous', shortcut: 'Page Up' },
  { cmd: 'next', label: 'Next', shortcut: 'Page Down' },
  { cmd: 'last', label: 'Last', shortcut: 'End' },
];

/** Os itens do submenu: os quatro com habilitado, e a lista (na edição de símbolo, só o símbolo, marcado). */
export function goToMenu(
  names: readonly string[],
  track: SceneTrack,
  symbolName: string | null,
): {
  readonly commands: readonly { cmd: GoToCommand; label: 'First' | 'Previous' | 'Next' | 'Last'; shortcut: string; enabled: boolean }[];
  readonly scenes: readonly { index: number | null; name: string; checked: boolean }[];
} {
  const inSymbol = symbolName !== null;
  return {
    commands: GO_TO_ITEMS.map((i) => ({ ...i, enabled: goToTarget(track, i.cmd, inSymbol) !== null })),
    scenes: inSymbol ? [{ index: null, name: symbolName, checked: true }] : names.map((name, index) => ({ index, name, checked: index === track.current })),
  };
}

const GO_TO_KEYS: Readonly<Record<string, GoToCommand>> = { Home: 'first', PageUp: 'previous', PageDown: 'next', End: 'last' };

/** Home, Page Up, Page Down, End sem modificadores → o comando; o resto null (precedente: panelShortcut). */
export function goToShortcut(e: { key: string; ctrl: boolean; alt: boolean; shift: boolean }): GoToCommand | null {
  return e.ctrl || e.alt || e.shift ? null : (GO_TO_KEYS[e.key] ?? null);
}

// ---- O que cada cena lembra ----

export interface SceneMemory {
  /** Seleção (também a levantada), camada, quadro, células, parked; scope, subselection e pen sempre null. */
  readonly state: StageViewState;
  /** A camada atual pelo id (os índices mudam com Insert Layer e Delete Layer feitos noutra cena ao desfazer). */
  readonly layerId: string;
  /** Para cada parte da seleção (stageParts): o shape e quantos elementos o keyframe dela tinha ao sair (a validação na volta). */
  readonly contents: readonly { readonly layerId: string; readonly frame: number; readonly shape: Shape; readonly elements: number }[];
}
export type SceneMemories = ReadonlyMap<SceneId, SceneMemory>;

/** A cópia de uma cena nasce no quadro e na camada da original, sem seleção (scn-panel: a cópia ficou com currentFrame 3 como a original). */
export const duplicateMemory = (m: SceneMemory | undefined): SceneMemory | undefined => (m ? { ...m, state: { ...m.state, selection: null, cells: null }, contents: [] } : undefined);

/** O que a cena guarda de um estado de palco (sem sair de edição nenhuma): `state.doc` é a vista da cena. */
export function rememberScene(state: FramesStageState): SceneMemory {
  const { doc: _doc, ...rest } = state;
  const t = state.doc.timelines[0]!;
  const sel = state.selection;
  const contents = stageParts(sel).flatMap((p) => {
    const layer = t.layers[p.layer];
    const frame = sel ? stagePartFrame(sel, p) : 0;
    const content = layer ? frameContentAt(state.doc, p.layer, frame) : undefined;
    return layer && content ? [{ layerId: layer.id, frame, shape: content.shape, elements: content.elements.length }] : [];
  });
  return { state: { ...rest, scope: null, subselection: null, pen: null }, layerId: t.layers[state.layers.current]?.id ?? t.layers[0]?.id ?? '', contents };
}

/**
 * Sair da cena: sai da edição no lugar (exitEditing até 0: o grupo editado fica selecionado), a Pen e a Subselection terminam e a seleção fica
 * como está (a levantada continua levantada). `exitedEdit` = havia edição (a vista vai a Show Frame, scn-switch-from-group).
 */
export function leaveScene(state: FramesStageState): { doc: Doc; memory: SceneMemory; exitedEdit: boolean } {
  const exitedEdit = state.scope !== null;
  const left = exitedEdit ? exitEditing(state, 0) : state;
  const settled: FramesStageState = { ...left, subselection: null, pen: null };
  return { doc: settled.doc, memory: rememberScene(settled), exitedEdit };
}

/**
 * A memória ainda vale: cada parte tem o mesmo shape (o mesmo objeto) e o mesmo número de elementos no keyframe dela. `strict` false (settleRememberedScenes) só pede
 * o mesmo shape: apagar um item da Library tira instâncias da cena sem mexer no desenho solto, e a edição levantada ainda precisa ser fundida.
 */
export function memoryHolds(view: Doc, memory: SceneMemory, strict = true): boolean {
  const t = view.timelines[0]!;
  return memory.contents.every((c) => {
    const layer = t.layers.findIndex((l) => l.id === c.layerId);
    const content = layer >= 0 ? frameContentAt(view, layer, c.frame) : undefined;
    return !!content && content.shape === c.shape && (!strict || content.elements.length === c.elements);
  });
}

const EMPTY_VIEW: StageViewState = { selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(0), parked: [], frame: 0, cells: null };

/**
 * Entrar: a memória vale se cada parte ainda tem o mesmo `shape` e o mesmo número de elementos; senão a seleção cai. Quadro preso ao fim da
 * linha do tempo, camada pelo id (sumiu → 0), parked filtrado como o do símbolo. Sem memória: quadro 0, camada 0, nada.
 */
export function enterScene(view: Doc, memory: SceneMemory | undefined): StageViewState {
  if (!memory) return EMPTY_VIEW;
  const t = view.timelines[0]!;
  const frame = clampCursor(t, memory.state.frame);
  const found = t.layers.findIndex((l) => l.id === memory.layerId);
  const current = found >= 0 ? found : 0;
  const holds = memory.state.selection !== null && frame === memory.state.frame && memoryHolds(view, memory);
  const selection: PlacedSelection | null = holds ? remapSelectionLayers(memory, t, current) : null;
  const parked = memory.state.parked.filter((p) => {
    const index = t.layers.findIndex((l) => l.id === p.layerId);
    const content = index >= 0 ? frameContentAt(view, index, p.frame) : undefined;
    return !!content && content.shape === p.content.shape && content.elements.length === p.content.elements.length && content.elements.every((g, i) => g === p.content.elements[i]);
  });
  const cells = frame === memory.state.frame ? memory.state.cells : null;
  return { selection, subselection: null, pen: null, scope: null, layers: singleLayer(current), parked, frame, cells };
}

/** A seleção lembrada com os índices de camada pelo id: a lista de camadas pode ter mudado de ordem (a validação já conferiu que os ids existem). */
function remapSelectionLayers(memory: SceneMemory, t: Timeline, current: number): PlacedSelection | null {
  const sel = memory.state.selection!;
  const oldIds = memory.contents.map((c) => c.layerId);
  const parts = stageParts(sel);
  if (parts.length !== memory.contents.length) return sel;
  // As partes e o conteúdo gravado estão na mesma ordem (stageParts): troca o índice pelo da camada de mesmo id.
  const moved = parts.map((p, i) => ({ ...p, layer: t.layers.findIndex((l) => l.id === oldIds[i]) }));
  if (moved.every((p, i) => p.layer === parts[i]!.layer)) return sel;
  return placeStageSelection(sel.frame, moved, current);
}

/**
 * Salvar e exportar: funde no documento real as seleções lembradas que têm edição (stageHoldsEdits), cada uma na própria cena, se ainda valem.
 * Não mexe nas memórias (a sessão continua com a seleção levantada). A cena atual não entra: o chamador já a fundiu.
 */
export function commitRememberedScenes(real: Doc, track: SceneTrack, memory: SceneMemories, strict = true): Doc {
  let out = real;
  track.ids.forEach((id, i) => {
    const m = memory.get(id);
    if (i === track.current || !m || !m.state.selection || !stageHoldsEdits(m.state.selection)) return;
    const view = sceneView(out, i);
    if (!memoryHolds(view, m, strict)) return;
    out = unSceneView(commitStageSelection(view, m.state.selection), i);
  });
  return out;
}

/** Antes de apagar item da Library e do Match Contents (mudam outras cenas): funde as lembradas com edição e tira a seleção delas. */
export function settleRememberedScenes(real: Doc, track: SceneTrack, memory: SceneMemories): { doc: Doc; memory: SceneMemories } {
  const doc = commitRememberedScenes(real, track, memory, false);
  const next = new Map(memory);
  track.ids.forEach((id, i) => {
    const m = memory.get(id);
    if (i === track.current || !m || !m.state.selection || !stageHoldsEdits(m.state.selection)) return;
    next.set(id, { ...m, state: { ...m.state, selection: null, cells: null }, contents: [] });
  });
  return { doc, memory: next.size === memory.size && [...next].every(([k, v]) => memory.get(k) === v) ? memory : next };
}

// ---- Desfazer das cenas ----

export interface SceneSide {
  readonly track: SceneTrack;
  readonly memory: SceneMemories;
  /** O estado de palco da atual (o de agora, ou o gravado no Snapshot). */
  readonly live: SceneMemory;
}

export interface RestoredScenes {
  readonly track: SceneTrack;
  /** A memória de cada cena da trilha nova, menos a escolhida (o estado dela é o `entering` ou o do Snapshot). */
  readonly memory: SceneMemories;
  /** 'snapshot': a escolhida é a do passo e o App segue o restore de hoje; 'live' e 'memory': o palco entra pelo `entering` (enterScene). */
  readonly source: 'snapshot' | 'live' | 'memory';
  /** A memória da escolhida quando `source` não é 'snapshot' (undefined = cena nunca vista: quadro 0, nada selecionado). */
  readonly entering: SceneMemory | undefined;
}

const idAt = (t: SceneTrack, i = t.current): SceneId => t.ids[i]!;

/**
 * Ctrl+Z/Ctrl+Y de um passo: `now` = antes, `restored` = as cenas gravadas no passo. A atual escolhida:
 * - passo comum (kind ausente): a atual do passo (restored.current): decisão;
 *  - new: undo → a que estava depois da criada em `now` (a anterior se a criada era a última); redo → a atual de agora;
 *  - duplicate: undo → a original (restored.current); redo → a cópia (o id que `restored` tem e `now` não);
 *  - delete, rename, move: a atual de agora (pelo id); no redo de delete, se ela é a apagada, a regra do deleteScene.
 * `source`: 'snapshot' quando a escolhida é restored.current e o passo é comum ou duplicate-undo; 'live' quando é a atual de agora num passo de
 * cena (o palco fica como está); 'memory' nos outros (enterScene com a memória).
 * Memórias: para cada id de `restored` menos a escolhida, a de agora (memory, ou `now.live` para a atual de agora) e, se não há, a do passo
 * (`restored.memory`, ou `restored.live` para restored.current): a cena devolvida pelo Ctrl+Z de Delete volta com a seleção dela.
 */
export function restoreScenes(kind: SceneStepKind | undefined, direction: 'undo' | 'redo', now: SceneSide, restored: SceneSide): RestoredScenes {
  const ids = restored.track.ids;
  const nowCurrent = idAt(now.track);
  const restoredCurrent = idAt(restored.track);
  const nowMemory = (id: SceneId): SceneMemory | undefined => (id === nowCurrent ? now.live : now.memory.get(id));
  const stepMemory = (id: SceneId): SceneMemory | undefined => (id === restoredCurrent ? restored.live : restored.memory.get(id));

  let chosen: SceneId;
  let source: RestoredScenes['source'];
  if (kind === undefined) {
    chosen = restoredCurrent;
    source = 'snapshot';
  } else if (kind === 'new') {
    if (direction === 'undo') {
      // A criada some de `now`: fica atual a que estava depois dela, ou a anterior se era a última.
      const created = now.track.ids.findIndex((id) => !ids.includes(id));
      const after = created >= 0 ? (now.track.ids[created + 1] ?? now.track.ids[created - 1]) : undefined;
      chosen = after ?? nowCurrent;
    } else chosen = nowCurrent;
    source = 'memory';
  } else if (kind === 'duplicate') {
    if (direction === 'undo') {
      chosen = restoredCurrent;
      source = 'snapshot';
    } else {
      chosen = ids.find((id) => !now.track.ids.includes(id)) ?? restoredCurrent;
      source = 'memory';
    }
  } else if (kind === 'delete' && direction === 'redo' && !ids.includes(nowCurrent)) {
    // Refazer o Delete que apaga a atual: a regra do deleteScene (a seguinte, ou a anterior se era a última).
    const at = now.track.ids.indexOf(nowCurrent);
    chosen = ids[currentAfterDelete(at, now.track.ids.length)]!;
    source = 'memory';
  } else {
    chosen = nowCurrent;
    source = 'live';
  }
  if (!ids.includes(chosen)) {
    chosen = restoredCurrent;
    source = 'snapshot';
  }

  const memory = new Map<SceneId, SceneMemory>();
  for (const id of ids) {
    if (id === chosen) continue;
    const m = nowMemory(id) ?? stepMemory(id);
    if (m) memory.set(id, m);
  }
  const entering = source === 'snapshot' ? undefined : nowMemory(chosen) ?? stepMemory(chosen);
  return { track: { ids, current: ids.indexOf(chosen) }, memory, source, entering };
}

/**
 * keepGuides e keepCounters comparam as cenas pelo índice: aqui elas são alinhadas pelo id antes (a cena que `present` não tem fica com a do
 * `restored`). Os dois documentos são reais.
 */
export function keepAcrossScenes(
  present: Doc,
  presentIds: readonly SceneId[],
  restored: Doc,
  restoredIds: readonly SceneId[],
  keep: (present: Doc, restored: Doc) => Doc,
): Doc {
  const aligned = restoredIds.map((id, i) => {
    const at = presentIds.indexOf(id);
    return at >= 0 ? present.timelines[at]! : restored.timelines[i]!;
  });
  return keep({ ...present, timelines: aligned }, restored);
}

/** O contador de cenas não volta com o Desfazer: o maior dos dois (como keepCounters). */
export function keepSceneCounter(present: Doc, restored: Doc): Doc {
  const max = Math.max(nextSceneNumberOf(present), nextSceneNumberOf(restored));
  return max === nextSceneNumberOf(restored) ? restored : { ...restored, nextSceneNumber: max };
}

/** Uma etapa do trilho do History: o tipo do passo atravessado e o lado das cenas que ele devolve. */
export interface SceneTrailStep {
  readonly kind: SceneStepKind | undefined;
  readonly restored: SceneSide;
}

/**
 * O trilho do History (`goToStep`/`travel`) e o Ctrl+Z de um passo: aplica restoreScenes passo a passo, na ordem em que os passos são desfeitos ou
 * refeitos; o resultado de uma etapa é o "agora" da seguinte (a atual de uma etapa que não é do Snapshot vem do `entering`).
 */
export function restoreSceneTrail(direction: 'undo' | 'redo', steps: readonly SceneTrailStep[], now: SceneSide): RestoredScenes {
  let side = now;
  let result: RestoredScenes | null = null;
  for (const s of steps) {
    result = restoreScenes(s.kind, direction, side, s.restored);
    side = { track: result.track, memory: result.memory, live: result.entering ?? s.restored.live };
  }
  if (!result) throw new Error('restoreSceneTrail: nenhum passo');
  return result;
}

/**
 * A memória inicial das outras cenas de um documento aberto: cada uma com a camada e o quadro atuais que o arquivo guardou (sem seleção).
 * A cena `current` fica de fora (o App a mostra). `views[i].layer` é o índice da camada na cena i.
 */
export function initialMemories(doc: Doc, track: SceneTrack, views: readonly { readonly layer: number; readonly frame: number }[]): SceneMemories {
  const memory = new Map<SceneId, SceneMemory>();
  doc.timelines.forEach((t, i) => {
    const v = views[i];
    if (i === track.current || !v) return;
    memory.set(track.ids[i]!, {
      state: { selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(v.layer), parked: [], frame: v.frame, cells: null },
      layerId: t.layers[v.layer]?.id ?? t.layers[0]?.id ?? '',
      contents: [],
    });
  });
  return memory;
}
