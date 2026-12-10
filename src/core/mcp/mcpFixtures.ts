// Montagem de McpWorld para os testes do MCP. Só testes usam este módulo.
import type { Doc } from '../document';
import type { DocumentEditorState } from '../openDocuments';
import { singleLayer } from '../layers';
import { initialTrack } from '../scenes';
import { openedFile, untitledFile, type DocumentFile } from '../session';
import type { StageViewState } from '../symbolEdit';
import type { McpOpenDocument, McpWorld } from './world';

export const stageOf = (over: Partial<StageViewState> = {}): StageViewState => ({
  selection: null,
  subselection: null,
  pen: null,
  scope: null,
  layers: singleLayer(0),
  parked: [],
  frame: 0,
  cells: null,
  ...over,
});

export const editorOf = (doc: Doc, over: Partial<StageViewState> = {}, extra: Partial<DocumentEditorState> = {}): DocumentEditorState => ({
  real: doc,
  scenes: initialTrack(doc, 1),
  sceneMemory: new Map(),
  symbolLevels: [],
  symbolMemory: new Map(),
  stage: stageOf(over),
  ...extra,
});

export const openDoc = (id: number, doc: Doc, over: Partial<StageViewState> = {}, file?: DocumentFile, extra: Partial<DocumentEditorState> = {}): McpOpenDocument => ({
  id,
  file: file ?? untitledFile(id),
  editor: editorOf(doc, over, extra),
});

export const worldOf = (documents: readonly McpOpenDocument[], front: number | null = documents[0]?.id ?? null): McpWorld => ({ documents, front });

export { openedFile };
