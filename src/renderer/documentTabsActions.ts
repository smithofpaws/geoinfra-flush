// A fiação das vistas e dos vários documentos abertos com o App: segura o ViewStore (a barra de abas é de VISTAS; cada documento de trás e
// cada vista de trás guardam o que é deles) e liga capturar e aplicar do App. Nenhuma regra mora aqui: a ordem das abas, quem vem para a frente, os
// nomes `:2` e o que passa de uma vista a outra estão em core/openDocuments.ts e core/documentViews.ts (como o original); este hook só guarda e
// devolve. Precedente: viewActions.ts.
import { useRef, useState } from 'react';
import type { DocumentFile } from '../core/session';
import type { OpenDocuments, SwitchVia } from '../core/openDocuments';
import {
  documentOfView,
  documentTabs,
  duplicateView,
  moveView,
  openDocumentView,
  removeDocumentViews,
  removeView,
  startViewStore,
  switchView,
  updateParkedDocument,
  viewIndex,
  viewTitle,
  type ViewStore,
} from '../core/documentViews';

export interface DocumentViewsDeps<S, V> {
  /** O estado inteiro do documento da frente agora, com stageOnLeave(via) e endMerge já aplicados. */
  capture(via: SwitchVia): S;
  /** A fatia da vista da frente agora: o contexto dela e o zoom e a rolagem. */
  captureView(): V;
  /** Põe na frente de uma vez: `session` null = o mesmo documento (só a vista); o App passa o editor por adoptViewContext quando !sameView. */
  apply(session: S | null, view: V, opts: { sameView: boolean }): void;
  fileOf(session: S): DocumentFile;
  /** O id de sessão do documento do estado (o App o numera). */
  idOf(session: S): number;
}

export interface DocumentViews<S, V> {
  /** As abas = vistas, como da última renderização. */
  readonly docs: OpenDocuments;
  /** O depósito de agora (na hora): as ações assíncronas leem este, não o da renderização. */
  now(): ViewStore<S, V>;
  /** As abas na ordem, com o título pronto (viewTitle) e o documento de cada uma (a da frente usa `currentFile`). */
  entries(currentFile: DocumentFile): readonly { readonly id: number; readonly doc: number; readonly title: string }[];
  /** Um item por documento (não por vista), na ordem de documentTabs: o arquivo de cada um. */
  documentEntries(currentFile: DocumentFile): readonly { readonly id: number; readonly file: DocumentFile }[];
  /** As abas como documentos (Exit, Close All, Save All, Library). */
  documents(): OpenDocuments;
  switchTo(view: number, via: SwitchVia): void;
  cycle(direction: 1 | -1): void;
  /** New, Open, Revert, argumento: o documento novo numa vista nova no fim, na frente. */
  open(session: S, view: V): void;
  /** Duplicate Window: a vista `id` do documento da frente, no fim, na frente; `view` é a fatia dela. */
  duplicate(id: number, view: V): void;
  /** false = era a última aba. */
  removeView(view: number): boolean;
  removeDocument(doc: number): boolean;
  parked(doc: number): S | undefined;
  updateParked(doc: number, change: (s: S) => S): void;
  move(view: number, toIndex: number): void;
}

/**
 * O depósito vive num ref (o valor na hora: duas trocas seguidas no mesmo quadro leem o certo) e num state (redesenha). `deps` é lido pelo ref, sempre o
 * da última renderização: o capture e o apply veem o estado de agora.
 */
export function useDocumentViews<S, V>(firstId: number, deps: DocumentViewsDeps<S, V>): DocumentViews<S, V> {
  const [shown, setShown] = useState<ViewStore<S, V>>(() => startViewStore<S, V>(firstId));
  const store = useRef(shown);
  const latest = useRef(deps);
  latest.current = deps;
  const put = (next: ViewStore<S, V>) => {
    store.current = next;
    setShown(next);
  };

  const switchTo = (view: number, via: SwitchVia) => {
    const now = store.current;
    if (view === now.docs.current || !now.docs.tabs.includes(view)) return;
    const out = switchView(now, latest.current.capture(via), latest.current.captureView(), view);
    put(out.store);
    latest.current.apply(out.sameDocument ? null : out.live, out.view, { sameView: out.sameView });
  };

  const fileOfDoc = (s: ViewStore<S, V>, doc: number, currentFile: DocumentFile): DocumentFile =>
    doc === documentOfView(s, s.docs.current) ? currentFile : latest.current.fileOf(s.parked.get(doc)!.session);

  return {
    docs: shown.docs,
    now: () => store.current,
    entries: (currentFile) => {
      const now = store.current;
      return now.docs.tabs.map((id) => {
        const doc = documentOfView(now, id);
        return { id, doc, title: viewTitle(fileOfDoc(now, doc, currentFile), viewIndex(now, id)) };
      });
    },
    documentEntries: (currentFile) => {
      const now = store.current;
      return documentTabs(now).tabs.map((id) => ({ id, file: fileOfDoc(now, id, currentFile) }));
    },
    documents: () => documentTabs(store.current),
    switchTo,
    cycle: (direction) => {
      const now = store.current.docs;
      const n = now.tabs.length;
      if (n < 2) return;
      switchTo(now.tabs[(now.tabs.indexOf(now.current) + direction + n) % n]!, 'ctrlTab');
    },
    open: (session, view) => {
      // A aba nova entra no fim e vira a da frente; o id é o do estado (o App o numerou).
      put(openDocumentView(store.current, latest.current.capture('open'), latest.current.captureView(), latest.current.idOf(session)));
      latest.current.apply(session, view, { sameView: true });
    },
    duplicate: (id, view) => {
      put(duplicateView(store.current, latest.current.captureView(), id));
      latest.current.apply(null, view, { sameView: false });
    },
    removeView: (view) => {
      const now = store.current;
      const out = removeView(now, view, view === now.docs.current ? latest.current.capture('tab') : (undefined as never));
      if (out === null) return false;
      put(out.store);
      if (out.view !== null) latest.current.apply(out.live, out.view, { sameView: out.sameView });
      return true;
    },
    removeDocument: (doc) => {
      const now = store.current;
      const front = documentOfView(now, now.docs.current) === doc;
      const out = removeDocumentViews(now, doc, front ? latest.current.capture('tab') : (undefined as never));
      if (out === null) return false;
      put(out.store);
      if (out.view !== null) latest.current.apply(out.live, out.view, { sameView: out.sameView });
      return true;
    },
    parked: (doc) => store.current.parked.get(doc)?.session,
    updateParked: (doc, change) => put(updateParkedDocument(store.current, doc, change)),
    move: (view, toIndex) => put(moveView(store.current, view, toIndex)),
  };
}
