// A fiação dos painéis Library com o App: o que cada painel mostra (o documento da frente ou o preso pelo Pin), a ordem de cada painel a mais e as
// Libraries externas abertas. Nenhuma regra mora aqui: a vista de cada painel (Pin, escolher, fechar o preso) está em core/libraryPanels.ts e é testada
// em libraryPanels.test.ts. Tudo é do programa: fora do documento, do arquivo, do Desfazer e do layout.
import { useRef, useState } from 'react';
import type { Doc } from '../core/document';
import type { LibraryColumn, LibrarySort } from '../core/library';
import { nextLibrarySort, USER_LIBRARY_SORT } from '../core/library';
import {
  NEW_PANEL_LIBRARY_SORT,
  followFront,
  libraryViewAfterClose,
  libraryViewAfterFrontChange,
  pickLibraryDocument,
  toggleLibraryPin,
  type LibraryPanelView,
} from '../core/libraryPanels';
import type { ExternalLibraryPanelId, PanelId } from '../core/workspaceLayout';

/** Uma Library externa aberta (File > Import > Open External Library): o documento lido do arquivo, só na memória. */
export interface ExternalLibrary {
  readonly serial: number;
  readonly path: string;
  readonly name: string;
  readonly doc: Doc;
  readonly selected: readonly string[];
  readonly search: string;
  readonly sort: LibrarySort;
}

export interface LibraryPanelsApi {
  /** O que o painel mostra agora (sem entrada guardada, segue a frente). */
  viewOf(panel: PanelId, front: number): LibraryPanelView;
  /** A ordem do painel: a do principal é a do documento do App (`symbols.librarySort`); a de cada um a mais começa em Name crescente. */
  sortOf(panel: PanelId): LibrarySort;
  sortBy(panel: PanelId, column: LibraryColumn): void;
  pick(panel: PanelId, id: number, front: number): void;
  togglePin(panel: PanelId, front: number): void;
  /** O da frente mudou (aba, Ctrl+Tab, menu Window, New, Open). */
  afterFrontChange(front: number): void;
  /** O documento `id` foi fechado (`name`, `index` na ordem de abertura de antes) e `front` é o da frente agora. */
  afterClose(id: number, name: string, index: number, front: number): void;
  /** Esquece o que guardou dos painéis que saíram do layout. */
  forget(panels: readonly PanelId[]): void;
  readonly externals: ReadonlyMap<ExternalLibraryPanelId, ExternalLibrary>;
  /** Guarda a Library lida do arquivo no painel `id`. */
  openExternal(id: ExternalLibraryPanelId, doc: Doc, path: string, name: string): void;
  closeExternal(id: ExternalLibraryPanelId): void;
  /** Seleção, busca, ordem e o documento (renomear e abrir pasta trocam o objeto, nunca o mutam) da externa. */
  updateExternal(id: ExternalLibraryPanelId, change: (e: ExternalLibrary) => ExternalLibrary): void;
}

export function useLibraryPanels(): LibraryPanelsApi {
  const [views, setViews] = useState<ReadonlyMap<PanelId, LibraryPanelView>>(new Map());
  const viewsNow = useRef(views);
  const [sorts, setSorts] = useState<ReadonlyMap<PanelId, LibrarySort>>(new Map());
  const [externals, setExternals] = useState<ReadonlyMap<ExternalLibraryPanelId, ExternalLibrary>>(new Map());
  const serial = useRef(0);
  const putViews = (next: ReadonlyMap<PanelId, LibraryPanelView>) => {
    viewsNow.current = next;
    setViews(next);
  };
  const store = (panel: PanelId, view: LibraryPanelView, front: number) => {
    const next = new Map(viewsNow.current);
    // Um painel solto, na frente e sem nada de especial segue a frente sozinho: sem entrada.
    if (!view.pinned && !view.closed && view.doc === front) next.delete(panel);
    else next.set(panel, view);
    putViews(next);
  };
  const viewOf = (panel: PanelId, front: number): LibraryPanelView => viewsNow.current.get(panel) ?? followFront(front);

  return {
    viewOf,
    sortOf: (panel) => sorts.get(panel) ?? (panel === 'library' ? USER_LIBRARY_SORT : NEW_PANEL_LIBRARY_SORT),
    sortBy: (panel, column) =>
      setSorts((m) => new Map(m).set(panel, nextLibrarySort(m.get(panel) ?? NEW_PANEL_LIBRARY_SORT, column))),
    pick: (panel, id, front) => store(panel, pickLibraryDocument(viewOf(panel, front), id), front),
    togglePin: (panel, front) => store(panel, toggleLibraryPin(viewOf(panel, front), front), front),
    afterFrontChange: (front) => {
      const next = new Map<PanelId, LibraryPanelView>();
      for (const [panel, view] of viewsNow.current) {
        const v = libraryViewAfterFrontChange(view, front);
        if (v.pinned || v.closed) next.set(panel, v);
      }
      putViews(next);
    },
    afterClose: (id, name, index, front) => {
      const next = new Map<PanelId, LibraryPanelView>();
      for (const [panel, view] of viewsNow.current) {
        const v = libraryViewAfterClose(view, id, name, index, front);
        if (v.pinned || v.closed || v.doc !== front) next.set(panel, v);
      }
      putViews(next);
    },
    forget: (panels) => {
      if (panels.length === 0) return;
      const gone = new Set<PanelId>(panels);
      putViews(new Map([...viewsNow.current].filter(([p]) => !gone.has(p))));
      setSorts((m) => new Map([...m].filter(([p]) => !gone.has(p))));
    },
    externals,
    openExternal: (id, doc, path, name) =>
      setExternals((m) => new Map(m).set(id, { serial: ++serial.current, path, name, doc, selected: [], search: '', sort: NEW_PANEL_LIBRARY_SORT })),
    closeExternal: (id) =>
      setExternals((m) => {
        const next = new Map(m);
        next.delete(id);
        return next;
      }),
    updateExternal: (id, change) =>
      setExternals((m) => {
        const e = m.get(id);
        return e ? new Map(m).set(id, change(e)) : m;
      }),
  };
}
