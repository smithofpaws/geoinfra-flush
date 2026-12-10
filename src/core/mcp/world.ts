// O que as ferramentas MCP de leitura enxergam: os documentos abertos como o App os guarda e a resolução de
// documento → cena ou símbolo → quadro. Só leitura: nada aqui muda o documento. Puro (sem DOM, Electron nem Node).
import { MAX_NESTING_DEPTH, nestsTooDeep } from '../checkDocument';
import { keyframeAt, timelineFrameCount, type Doc, type Timeline } from '../document';
import type { FramesStageState } from '../frames';
import { isFolder } from '../layers';
import { focusDocument } from '../editInPlace';
import { findLibraryEntry, libraryPath } from '../library';
import { savedDocumentOf, type DocumentEditorState } from '../openDocuments';
import { sceneView } from '../scenes';
import type { DocumentFile } from '../session';
import { hostSymbol, symbolView, unSymbolView } from '../symbolEdit';
import { libraryOf } from '../symbol';

export interface McpOpenDocument {
  /** O id de sessão do documento (o de documentTabs; o mesmo que list_documents mostra). */
  readonly id: number;
  readonly file: DocumentFile;
  readonly editor: DocumentEditorState;
}

export interface McpWorld {
  /** Na ordem das abas por documento (documentTabs(store).tabs). */
  readonly documents: readonly McpOpenDocument[];
  /** O documento da frente; null = nenhum aberto. */
  readonly front: number | null;
}

export interface McpTarget {
  readonly entry: McpOpenDocument;
  /** savedDocumentOf(entry.editor), guardado num WeakMap por editor (documento grande lido várias vezes). */
  readonly doc: Doc;
  readonly timeline: Timeline;
  readonly kind: 'scene' | 'symbol';
  /** O índice da cena (a do contexto quando kind = 'symbol'). */
  readonly scene: number;
  readonly symbolId: string | null;
  /** 0-based. */
  readonly frame: number;
}

export type McpOutcome<T = unknown> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };
export const okOutcome = <T>(value: T): McpOutcome<T> => ({ ok: true, value });
export const failOutcome = (message: string): McpOutcome<never> => ({ ok: false, message });

type Args = Readonly<Record<string, unknown>>;

const savedCache = new WeakMap<DocumentEditorState, Doc>();
/** O documento como o Save o grava (a seleção levantada fundida, as edições de grupo e símbolo desfeitas). O editor é imutável: o cache nunca serve um velho. */
export function savedDoc(editor: DocumentEditorState): Doc {
  let doc = savedCache.get(editor);
  if (!doc) savedCache.set(editor, (doc = savedDocumentOf(editor)));
  return doc;
}

/** Group, Convert to Symbol e Create Classic Tween aninham um nível por chamada; passar de MAX_NESTING_DEPTH daria um .nfl que a leitura recusa (regra `depth` do checkDocument). */
export const nestingTooDeepText = (what: 'Group' | 'Convert to Symbol' | 'Create Classic Tween' | 'Import'): string => `${what} would nest more than ${MAX_NESTING_DEPTH} levels deep.`;

/**
 * O documento de verdade com `next` no lugar da vista passa do teto de aninhamento? Com um símbolo aberto a vista só tem o conteúdo dele, e a profundidade vale no documento de
 * verdade (unSymbolView, como o App.setDoc), onde cada instância soma a altura do símbolo; sem símbolo aberto a vista já é o documento (a ordem das cenas não conta).
 */
export const nestsTooDeepIn = (editor: DocumentEditorState, next: Doc): boolean =>
  nestsTooDeep(unSymbolView(sceneView(editor.real, editor.scenes.current), editor.symbolLevels, next));

/**
 * O documento como o editor o vê para a seleção: symbolView(sceneView(real, scenes.current), symbolLevels), e focusDocument com stage.scope
 * (o mesmo `view` que o App passa ao Info).
 */
export function editorView(editor: DocumentEditorState): Doc {
  const doc = symbolView(sceneView(editor.real, editor.scenes.current), editor.symbolLevels);
  return editor.stage.scope ? focusDocument(doc, editor.stage.scope) : doc;
}

/** O símbolo pelo id, pelo caminho "Pasta/Nome" ou pelo nome (nessa ordem); nome repetido em pastas diferentes pede o id. */
function findSymbolItem(doc: Doc, text: string, docName: string): McpOutcome<string> {
  const library = libraryOf(doc);
  const byId = library.find((s) => s.id === text);
  if (byId) return okOutcome(byId.id);
  const lower = text.toLowerCase();
  const byPath = library.filter((s) => libraryPath(doc, s.id).toLowerCase() === lower);
  const found = byPath.length > 0 ? byPath : library.filter((s) => s.name.toLowerCase() === lower);
  if (found.length === 1) return okOutcome(found[0]!.id);
  if (found.length > 1) return failOutcome(`${found.length} library items are named "${text}"; use the id.`);
  return failOutcome(`Symbol "${text}" is not in the library of ${docName}.`);
}

/** O documento pedido (`args.document` ou o da frente), ou o erro em inglês da. */
export function resolveDocument(world: McpWorld, args: Args): McpOutcome<McpOpenDocument> {
  if (world.documents.length === 0) return failOutcome('No document is open.');
  if (args.document !== undefined) {
    const found = world.documents.find((d) => d.id === args.document);
    return found ? okOutcome(found) : failOutcome(`Document ${String(args.document)} is not open.`);
  }
  return okOutcome(world.documents.find((d) => d.id === world.front) ?? world.documents[0]!);
}

/**
 * O documento e a timeline/quadro pedidos, ou os do contexto: o símbolo em edição (senão a cena atual) e o quadro atual. Com `scene` ou
 * `symbol` dados, o quadro padrão é o 1. `opts.frame` liga a conferência do `frame` contra a timeline. Não muta.
 */
export function resolveTarget(world: McpWorld, args: Args, opts: { readonly frame: boolean }): McpOutcome<McpTarget> {
  const found = resolveDocument(world, args);
  if (!found.ok) return found;
  const entry = found.value;
  const doc = savedDoc(entry.editor);
  const explicit = args.scene !== undefined || args.symbol !== undefined;
  let kind: 'scene' | 'symbol';
  let scene = entry.editor.scenes.current;
  let symbolId: string | null = null;
  let timeline: Timeline | undefined;
  if (typeof args.symbol === 'string') {
    const sym = findSymbolItem(doc, args.symbol, entry.file.name);
    if (!sym.ok) return sym;
    kind = 'symbol';
    symbolId = sym.value;
    timeline = libraryOf(doc).find((s) => s.id === symbolId)!.timeline;
    if (findLibraryEntry(doc, symbolId)?.kind !== 'symbol') return failOutcome(`Symbol "${args.symbol}" is not in the library of ${entry.file.name}.`);
  } else if (typeof args.scene === 'string') {
    const wanted = args.scene.toLowerCase();
    const at = doc.timelines.findIndex((t) => t.name === args.scene);
    const index = at >= 0 ? at : doc.timelines.findIndex((t) => t.name.toLowerCase() === wanted);
    if (index < 0) return failOutcome(`Scene "${args.scene}" does not exist in ${entry.file.name}.`);
    kind = 'scene';
    scene = index;
    timeline = doc.timelines[index]!;
  } else {
    const host = hostSymbol(entry.editor.symbolLevels);
    const item = host === null ? undefined : libraryOf(doc).find((s) => s.id === host);
    if (item) {
      kind = 'symbol';
      symbolId = item.id;
      timeline = item.timeline;
    } else {
      kind = 'scene';
      timeline = doc.timelines[scene] ?? doc.timelines[0]!;
    }
  }
  let frame = explicit ? 0 : Math.max(0, entry.editor.stage.frame);
  if (typeof args.frame === 'number') {
    const count = Math.max(1, timelineFrameCount(timeline));
    if (opts.frame && (args.frame < 1 || args.frame > count)) return failOutcome(`Frame ${args.frame} is outside the timeline (1 to ${count}).`);
    frame = args.frame - 1;
  }
  return okOutcome({ entry, doc, timeline, kind, scene, symbolId, frame });
}

/** A linha pedida (índice da Timeline ou nome, exato e depois sem maiúsculas), pasta incluída; os erros. */
export function resolveLayerRow(timeline: Timeline, layer: number | string): McpOutcome<number> {
  if (typeof layer === 'number') {
    if (!Number.isInteger(layer) || !timeline.layers[layer]) return failOutcome(`Layer ${layer} does not exist (0 to ${Math.max(0, timeline.layers.length - 1)}).`);
    return okOutcome(layer);
  }
  const at = timeline.layers.findIndex((l) => l.name === layer);
  const index = at >= 0 ? at : timeline.layers.findIndex((l) => l.name.toLowerCase() === layer.toLowerCase());
  return index < 0 ? failOutcome(`Layer "${layer}" does not exist.`) : okOutcome(index);
}

/** A camada pedida (resolveLayerRow) que não é pasta; os erros. */
export function resolveLayerArg(timeline: Timeline, layer: number | string): McpOutcome<number> {
  const row = resolveLayerRow(timeline, layer);
  if (!row.ok) return row;
  const l = timeline.layers[row.value]!;
  return isFolder(l) ? failOutcome(`Layer "${l.name}" is a folder.`) : row;
}

/** O estado que os comandos da Timeline recebem: o documento como o editor o vê (símbolo em edição incluído) e o estado do palco (o framesState do App). */
export function editorFramesState(editor: DocumentEditorState): FramesStageState {
  return { doc: symbolView(sceneView(editor.real, editor.scenes.current), editor.symbolLevels), ...editor.stage };
}

/** O id: "<layer.id>/<início do keyframe, 1-based>/shape" (what = 'shape') ou "/<índice>"; null sem keyframe no quadro. */
export function objectIdAt(timeline: Timeline, layer: number, frame: number, what: 'shape' | number): string | null {
  const l = timeline.layers[layer];
  const k = l && keyframeAt(l, frame);
  return l && k ? `${l.id}/${k.start + 1}/${what}` : null;
}
