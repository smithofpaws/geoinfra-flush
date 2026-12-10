// Window > Duplicate Window: a barra de abas passa a ser de VISTAS; várias vistas mostram o mesmo documento. Como no original, os nomes `:2`, `:3`, a aba nova no fim, fechar uma
// vista sem perguntar, o que é de cada vista (zoom, rolagem, quadro, edição no lugar) e o que é do documento (conteúdo, seleção, camada, células,
// History). Puro e imutável: o App guarda o ViewStore e só aplica o que sai daqui. Com uma vista por documento o comportamento é o.

import { activateDocument, closeDocument, moveTab, openDocument, singleDocument, type DocumentEditorState, type OpenDocuments } from './openDocuments';
import { clampCursor, exitEditing, type FramesStageState } from './frames';
import { enterScope, type EditScope } from './editInPlace';
import { sceneView, unSceneView, type SceneId } from './scenes';
import {
  enterSymbolInPlace,
  enterSymbolIsolated,
  exitSymbolLevels,
  symbolView,
  unSymbolView,
  type SymbolLevel,
  type SymbolSession,
} from './symbolEdit';
import { followSelection } from './playback';
import { commitStageSelection, stageHoldsEdits } from './multiLayer';
import type { DocumentFile } from './session';

// ---------- Nomes ----------

/** '' na primeira vista (posição 0 entre as vistas abertas do documento, na ordem de abertura), ':2', ':3'… nas outras. */
export const viewSuffix = (index: number): string => (index <= 0 ? '' : `:${index + 1}`);

/** O nome da aba, do título e do menu Window: file.name + viewSuffix(index) + ('*' se alterado) → 'Untitled-1:2*'. */
export const viewTitle = (file: DocumentFile, index: number): string => `${file.name}${viewSuffix(index)}${file.dirty ? '*' : ''}`;

// ---------- O depósito: a barra de abas é de vistas ----------

/** Um documento de trás: a sessão e a vista de onde ela saiu (o contexto que a sessão carrega é o dela). */
export interface ParkedDocument<S> {
  readonly session: S;
  readonly from: number;
}

export interface ViewStore<S, V> {
  /** As abas (OpenDocuments) com ids de VISTA. */
  readonly docs: OpenDocuments;
  /** Vista aberta → documento. A primeira vista de um documento tem o id dele. */
  readonly docOf: ReadonlyMap<number, number>;
  /** Documento sem vista na frente → sessão guardada. */
  readonly parked: ReadonlyMap<number, ParkedDocument<S>>;
  /** Vista de trás → fatia guardada (zoom, rolagem e contexto). */
  readonly views: ReadonlyMap<number, V>;
}

export const startViewStore = <S, V>(id: number): ViewStore<S, V> => ({ docs: singleDocument(id), docOf: new Map([[id, id]]), parked: new Map(), views: new Map() });

export const documentOfView = <S, V>(store: ViewStore<S, V>, view: number): number => store.docOf.get(view) ?? view;

/** As vistas abertas do documento na ordem de abertura (docs.opened): a posição dá o sufixo. */
export function viewsOfDocument<S, V>(store: ViewStore<S, V>, doc: number): number[] {
  return store.docs.opened.filter((v) => store.docOf.get(v) === doc);
}

export function viewIndex<S, V>(store: ViewStore<S, V>, view: number): number {
  return viewsOfDocument(store, documentOfView(store, view)).indexOf(view);
}

/** A vista do documento usada por último (docs.used): "já aberto" e o menu de documentos vão a ela. null se o documento não está aberto. */
export function lastUsedView<S, V>(store: ViewStore<S, V>, doc: number): number | null {
  for (let i = store.docs.used.length - 1; i >= 0; i--) {
    const view = store.docs.used[i]!;
    if (store.docOf.get(view) === doc) return view;
  }
  return null;
}

/**
 * As abas como documentos (Exit, Close All, Save All, Library): um id por documento, tabs/opened/used na ordem da primeira vista de cada um (used: da
 * vista usada por último), current = o documento da vista da frente. Com uma vista por documento: igual a store.docs.
 */
export function documentTabs<S, V>(store: ViewStore<S, V>): OpenDocuments {
  const docOf = (v: number) => documentOfView(store, v);
  const firsts = (views: readonly number[]) => [...new Set(views.map(docOf))];
  // used: a posição de um documento é a da vista dele usada por último.
  const used = [...new Set([...store.docs.used].reverse().map(docOf))].reverse();
  return { tabs: firsts(store.docs.tabs), opened: firsts(store.docs.opened), used, current: docOf(store.docs.current) };
}

/** Fechar `view` pergunta? Só a última vista aberta de um documento alterado. */
export function asksOnClose<S, V>(store: ViewStore<S, V>, view: number, dirty: boolean): boolean {
  return dirty && viewsOfDocument(store, documentOfView(store, view)).length <= 1;
}

export interface ViewSwitch<S, V> {
  readonly store: ViewStore<S, V>;
  /** A sessão do documento da vista que entra: a mesma `live` recebida quando o documento é o mesmo (mesmo History, mesma seleção). */
  readonly live: S;
  /** A fatia da vista que entra. */
  readonly view: V;
  readonly sameDocument: boolean;
  /** A vista que entra é a de onde a sessão guardada saiu (volta de outro documento à mesma vista): o contexto já é o dela. */
  readonly sameView: boolean;
}

/**
 * Guarda a fatia da vista da frente; de outro documento, guarda também `live` (com `from` = a vista da frente) e tira a sessão do de `to`.
 * `to` da frente ou desconhecida: o mesmo store, sameDocument e sameView true, view = liveView.
 */
export function switchView<S, V>(store: ViewStore<S, V>, live: S, liveView: V, to: number): ViewSwitch<S, V> {
  const from = store.docs.current;
  if (to === from || !store.docs.tabs.includes(to)) return { store, live, view: liveView, sameDocument: true, sameView: true };
  const fromDoc = documentOfView(store, from);
  const toDoc = documentOfView(store, to);
  const views = new Map(store.views);
  views.set(from, liveView);
  const view = views.get(to)!;
  views.delete(to);
  const docs = activateDocument(store.docs, to);
  if (toDoc === fromDoc) return { store: { ...store, docs, views }, live, view, sameDocument: true, sameView: false };
  const parked = new Map(store.parked);
  const entry = parked.get(toDoc)!;
  parked.delete(toDoc);
  parked.set(fromDoc, { session: live, from });
  return { store: { ...store, docs, parked, views }, live: entry.session, view, sameDocument: false, sameView: entry.from === to };
}

/** New, Open, Open Recent, argumento, Revert: o documento novo `id` (vista `id`) no fim, na frente; guarda `live` e `liveView`. */
export function openDocumentView<S, V>(store: ViewStore<S, V>, live: S, liveView: V, id: number): ViewStore<S, V> {
  const from = store.docs.current;
  const parked = new Map(store.parked);
  parked.set(documentOfView(store, from), { session: live, from });
  const views = new Map(store.views);
  views.set(from, liveView);
  return { docs: openDocument(store.docs, id), docOf: new Map(store.docOf).set(id, id), parked, views };
}

/** Duplicate Window: a vista `id` do documento da frente no fim, na frente; guarda só `liveView` (a sessão continua viva). */
export function duplicateView<S, V>(store: ViewStore<S, V>, liveView: V, id: number): ViewStore<S, V> {
  const views = new Map(store.views);
  views.set(store.docs.current, liveView);
  return { ...store, docs: openDocument(store.docs, id), docOf: new Map(store.docOf).set(id, documentOfView(store, store.docs.current)), views };
}

export interface ViewRemoval<S, V> {
  readonly store: ViewStore<S, V>;
  /** Só quando a da frente saiu e a que vem é de OUTRO documento: a sessão dele (sai do depósito). */
  readonly live: S | null;
  /** Só quando a da frente saiu: a fatia da que vem (a usada antes, closeDocument). */
  readonly view: V | null;
  readonly sameDocument: boolean;
  readonly sameView: boolean;
}

/**
 * Tira a vista `id` sem perguntar. Era a última vista do documento: o documento sai (sessão guardada ou `live` descartada). Era a da frente e o
 * documento continua com outras vistas, mas a que vem é de outro documento: `live` vai para o depósito, com `from` = a vista que vem a ser a usada
 * por último daquele documento (a que saiu deixou de existir; ao voltar, `sameView` diz se é preciso adoptViewContext). null = era a última aba.
 */
export function removeView<S, V>(store: ViewStore<S, V>, id: number, live: S): ViewRemoval<S, V> | null {
  if (!store.docs.tabs.includes(id)) return { store, live: null, view: null, sameDocument: true, sameView: true };
  const docs = closeDocument(store.docs, id);
  if (docs === null) return null;
  const doc = documentOfView(store, id);
  const docOf = new Map(store.docOf);
  docOf.delete(id);
  const views = new Map(store.views);
  views.delete(id);
  const parked = new Map(store.parked);
  const rest: ViewStore<S, V> = { docs, docOf, parked, views };
  const remaining = viewsOfDocument(rest, doc);
  if (id !== store.docs.current) {
    // De trás: o documento sai quando era a última vista dele; a sessão guardada que saiu desta vista passa à usada por último das que sobram.
    const entry = parked.get(doc);
    if (remaining.length === 0) parked.delete(doc);
    else if (entry && entry.from === id) parked.set(doc, { session: entry.session, from: lastUsedView(rest, doc)! });
    return { store: rest, live: null, view: null, sameDocument: true, sameView: true };
  }
  const next = docs.current;
  const nextDoc = documentOfView(rest, next);
  const view = views.get(next)!;
  views.delete(next);
  if (nextDoc === doc) return { store: rest, live: null, view, sameDocument: true, sameView: false };
  if (remaining.length > 0) parked.set(doc, { session: live, from: lastUsedView(rest, doc)! });
  const entry = parked.get(nextDoc)!;
  parked.delete(nextDoc);
  return { store: rest, live: entry.session, view, sameDocument: false, sameView: entry.from === next };
}

/** Tira todas as vistas do documento `doc` (Close All, Revert, Untitled da partida): as de trás primeiro, a da frente por último. */
export function removeDocumentViews<S, V>(store: ViewStore<S, V>, doc: number, live: S): ViewRemoval<S, V> | null {
  const views = viewsOfDocument(store, doc);
  if (views.length === 0) return { store, live: null, view: null, sameDocument: true, sameView: true };
  const ordered = [...views.filter((v) => v !== store.docs.current), ...views.filter((v) => v === store.docs.current)];
  let out: ViewRemoval<S, V> = { store, live: null, view: null, sameDocument: true, sameView: true };
  for (const view of ordered) {
    const step = removeView(out.store, view, live);
    if (step === null) return null;
    out = step;
  }
  return out;
}

/** Muda a sessão guardada de um documento de trás (Save de uma aba de trás). Desconhecido: o mesmo store. */
export function updateParkedDocument<S, V>(store: ViewStore<S, V>, doc: number, change: (s: S) => S): ViewStore<S, V> {
  const old = store.parked.get(doc);
  if (old === undefined) return store;
  const parked = new Map(store.parked);
  parked.set(doc, { session: change(old.session), from: old.from });
  return { ...store, parked };
}

/** Arraste de aba: a vista passa para `toIndex` na barra. */
export function moveView<S, V>(store: ViewStore<S, V>, view: number, toIndex: number): ViewStore<S, V> {
  return { ...store, docs: moveTab(store.docs, view, toIndex) };
}

// ---------- O contexto de cada vista ----------

/** O que é da vista além do zoom e da rolagem (o resto do DocumentEditorState é do documento). */
export interface ViewContext {
  /** Id de sessão da cena (SceneTrack.ids), não o índice: cenas movidas noutra vista não trocam a desta. */
  readonly sceneId: SceneId;
  readonly symbolLevels: readonly SymbolLevel[];
  readonly scope: EditScope | null;
  readonly frame: number;
}

export function viewContextOf(editor: DocumentEditorState): ViewContext {
  return { sceneId: editor.scenes.ids[editor.scenes.current]!, symbolLevels: editor.symbolLevels, scope: editor.stage.scope, frame: editor.stage.frame };
}

const sameLevel = (a: SymbolLevel, b: SymbolLevel): boolean =>
  a.symbolId === b.symbolId && a.mode === b.mode && a.entry === b.entry && a.host?.layer === b.host?.layer && a.host?.frame === b.host?.frame && a.host?.index === b.host?.index;

const sameScope = (a: EditScope | null, b: EditScope | null): boolean =>
  a === b || (!!a && !!b && a.layer === b.layer && a.frame === b.frame && a.levels.length === b.levels.length && a.levels.every((l, i) => l.index === b.levels[i]!.index));

/** Mesma cena, mesmos níveis de símbolo (symbolId, mode, entry, host) e mesmo scope (layer, frame, índices dos níveis). O quadro não conta. */
export function sameViewContext(a: ViewContext, b: ViewContext): boolean {
  return a.sceneId === b.sceneId && a.symbolLevels.length === b.symbolLevels.length && a.symbolLevels.every((l, i) => sameLevel(l, b.symbolLevels[i]!)) && sameScope(a.scope, b.scope);
}

// O editor como uma SymbolSession (a conta de sair e entrar de níveis do symbolEdit) e de volta.
const sessionOf = (e: DocumentEditorState): SymbolSession => {
  const root = sceneView(e.real, e.scenes.current);
  return { root, levels: e.symbolLevels, memory: e.symbolMemory, state: { ...e.stage, doc: symbolView(root, e.symbolLevels) } };
};
const editorOf = (e: DocumentEditorState, s: SymbolSession): DocumentEditorState => {
  const { doc: _doc, ...stage } = s.state;
  return { ...e, real: unSceneView(s.root, e.scenes.current), symbolLevels: s.levels, symbolMemory: s.memory, stage };
};
/** O documento do nível de agora com o estado de palco posto de volta no editor (os níveis de símbolo e a cena ficam como estão). */
const withStage = (e: DocumentEditorState, state: FramesStageState): DocumentEditorState => {
  const root = unSymbolView(sceneView(e.real, e.scenes.current), e.symbolLevels, state.doc);
  const { doc: _doc, ...stage } = state;
  return { ...e, real: unSceneView(root, e.scenes.current), stage };
};

const endPenAndSubselection = (e: DocumentEditorState): DocumentEditorState =>
  e.stage.pen === null && e.stage.subselection === null ? e : { ...e, stage: { ...e.stage, pen: null, subselection: null } };

/**
 * O quadro `frame` (limitado ao fim da linha do tempo) na vista que entra: a seleção segue por followSelection quando o keyframe é o mesmo; senão a
 * parte levantada é fundida (commitStageSelection, sem passo) e a seleção sai. Células, camada atual e linhas ficam. Na edição no lugar o quadro da
 * vista muda e a seleção do grupo editado é a de dentro dele, que segue a mesma regra.
 */
function setViewFrame(e: DocumentEditorState, frame: number): DocumentEditorState {
  const s = sessionOf(e);
  const state = s.state;
  const clamped = clampCursor(state.doc.timelines[0]!, frame);
  if (clamped === state.frame) return e;
  const followed = followSelection(state.doc, state.selection, clamped);
  if (followed !== null || state.selection === null) return withStage(e, { ...state, frame: clamped, selection: followed });
  // Sem scope a levantada funde no documento; com scope ela é de dentro do grupo e fica como está (a saída do grupo a funde).
  const doc = stageHoldsEdits(state.selection) && !state.scope ? commitStageSelection(state.doc, state.selection) : state.doc;
  return withStage(e, { ...state, doc, frame: clamped, selection: null });
}

/** A vista de origem de `to` foi aberta na mesma cena: acha o índice dela; -1 se a cena não existe mais. */
const sceneIndexOf = (e: DocumentEditorState, id: SceneId): number => e.scenes.ids.indexOf(id);

const commonLevels = (a: readonly SymbolLevel[], b: readonly SymbolLevel[]): number => {
  let n = 0;
  while (n < a.length && n < b.length && sameLevel(a[n]!, b[n]!)) n++;
  return n;
};

/** Sai da edição de grupo até `depth` níveis (0 = cena), como o Edit Bar: o grupo editado fica selecionado e grava a seleção lembrada. */
const exitGroups = (state: FramesStageState, depth: number): FramesStageState => (state.scope && state.scope.levels.length > depth ? exitEditing(state, depth) : state);

/** Quantos níveis de grupo de `scope` são prefixo de `target` (na mesma célula); 0 se são outra célula. */
const sharedGroupDepth = (scope: EditScope | null, target: EditScope | null): number => {
  if (!scope || !target || scope.layer !== target.layer || scope.frame !== target.frame) return 0;
  let n = 0;
  while (n < scope.levels.length && n < target.levels.length && scope.levels[n]!.index === target.levels[n]!.index) n++;
  return n;
};

/** Desce de `state` (com scope ou sem) até `target`, entrando em cada grupo; para no nível que não existe mais. O scope final é o MESMO objeto de `target` quando chega. */
function descendGroups(state: FramesStageState, target: EditScope): FramesStageState {
  let now = state;
  const depth = now.scope ? now.scope.levels.length : 0;
  for (let k = depth; k < target.levels.length; k++) {
    const level = target.levels[k]!;
    const entered = enterScope(now.doc, now.scope, { layer: target.layer, frame: target.frame }, level.index, now.selection, level.reselect);
    if (!entered) return now;
    now = { ...now, doc: entered.doc, scope: entered.scope, selection: entered.selection, subselection: null, pen: null };
  }
  return now.scope && sameScope(now.scope, target) ? { ...now, scope: target } : now;
}

/**
 * O estado do documento posto no contexto de OUTRA vista (a que entra). Sempre termina a Pen e a Subselection (o caminho é da vista).
 * 1. sameViewContext: só o quadro — `to.frame` limitado (clampCursor); a seleção segue por followSelection; sem ela a parte levantada é
 *    fundida (commitStageSelection, sem passo) e a seleção sai. Células, camada atual e linhas ficam.
 * 2. Senão sai da edição da vista atual até o nível comum (como o Edit Bar: exitEditing/exitScope, que deixa o grupo selecionado; exitSymbolLevels, que
 *    grava a memória do símbolo) e desce aos níveis de `to`: símbolo pelo enterSymbolIsolated/enterSymbolInPlace com a MESMA `entry` do nível guardado,
 *    grupo pelo enterScope com o `index` e o `reselect` de cada nível, e no fim o `scope` é o MESMO objeto `to.scope` (identidade dos EditLevel, canRestore).
 *    Um nível que não existe mais (símbolo apagado, instância ou grupo fora do lugar) encerra a descida ali; cena inexistente: fica a atual.
 * Nunca grava passo; não muda History nem asterisco. Puro: devolve um estado novo (ou o mesmo, sem mudança).
 */
export function adoptViewContext(editor: DocumentEditorState, to: ViewContext): DocumentEditorState {
  const ended = endPenAndSubselection(editor);
  if (sameViewContext(viewContextOf(ended), to)) return setViewFrame(ended, to.frame);

  let e = ended;
  const sceneIndex = sceneIndexOf(e, to.sceneId);
  const sameScene = sceneIndex === e.scenes.current;
  // Outra cena: sai de toda edição (grupo e símbolo), o que deixa a cena atual como a saída do Edit Bar a deixa; a memória e a troca de cena em si são
  // do App (goToScene); aqui o documento fica na cena de agora com a edição desfeita quando a cena de `to` não é a atual.
  if (sceneIndex < 0 || !sameScene) {
    let s = sessionOf(e);
    s = exitSymbolLevels(s, 0);
    s = { ...s, state: exitGroups(s.state, 0) };
    return setViewFrame(editorOf(e, s), to.frame);
  }

  let session = sessionOf(e);
  const common = commonLevels(session.levels, to.symbolLevels);
  // 1. Sai dos níveis de símbolo que não são de `to`.
  session = exitSymbolLevels(session, common);
  // 2. No nível comum, o scope de agora serve de ponto de partida se é prefixo do que `to` quer neste nível.
  const next = to.symbolLevels[common];
  const target: EditScope | null = next ? (next.mode === 'inPlace' ? next.outer.scope : null) : to.scope;
  let state = session.state;
  state = exitGroups(state, target ? sharedGroupDepth(state.scope, target) : 0);
  session = { ...session, state };
  // 3. Desce: grupos deste nível que levam à instância (ou ao scope final) e, entre eles, os símbolos de `to`.
  let level = common;
  for (;;) {
    const goal: EditScope | null = level < to.symbolLevels.length ? (to.symbolLevels[level]!.mode === 'inPlace' ? to.symbolLevels[level]!.outer.scope : null) : to.scope;
    if (goal) session = { ...session, state: descendGroups(session.state, goal) };
    if (level >= to.symbolLevels.length) break;
    const want = to.symbolLevels[level]!;
    const entered =
      want.mode === 'isolated' ? enterSymbolIsolated(session, want.symbolId, want.entry) : want.host ? enterSymbolInPlace(session, { layer: want.host.layer, frame: want.host.frame }, want.host.index, want.entry) : null;
    if (!entered) break;
    session = entered;
    level++;
  }
  return setViewFrame(editorOf(e, session), to.frame);
}

/**
 * Duplicate Window: o estado do documento visto da vista nova — a cena da vista de origem, fora de toda edição (exitEditing até a cena e
 * exitSymbolLevels(0), como o Edit Bar), no quadro que essa saída dá (com grupo: o mesmo quadro), Pen e Subselection terminadas. Na cena sem
 * edição a seleção (também a levantada) fica como está.
 */
export function duplicateViewEditor(editor: DocumentEditorState): DocumentEditorState {
  const ended = endPenAndSubselection(editor);
  if (ended.symbolLevels.length === 0 && ended.stage.scope === null) return ended;
  let s = sessionOf(ended);
  s = exitSymbolLevels(s, 0);
  s = { ...s, state: exitGroups(s.state, 0) };
  return editorOf(ended, s);
}
