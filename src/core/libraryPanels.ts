// O que cada painel Library mostra: o documento (o da frente ou o preso pelo Pin), a lista de documentos do cabeçalho e a aba da
// Library externa. Como o original. Puro e imutável; do programa: fora do
// documento, do arquivo, do Desfazer e do layout.

import type { LibrarySort } from './library';
import { samePath } from './launchFiles';
import { alreadyOpenText, type DocumentMenuItem, type OpenDocuments } from './openDocuments';

/** O que um painel Library de documento mostra. */
export interface LibraryPanelView {
  /** O id de sessão do documento mostrado. */
  readonly doc: number;
  readonly pinned: boolean;
  /**
   * O mostrado foi fechado: o nome dele (a caixa), a posição dele na lista e o da frente na hora; o painel fica com "Empty library" até a
   * próxima troca da frente.
   */
  readonly closed?: { readonly name: string; readonly index: number; readonly front: number };
}

/** A ordem de um New library panel e da Library externa. */
export const NEW_PANEL_LIBRARY_SORT: LibrarySort = { column: 'name', descending: false };

/** Painel novo, painel principal ao abrir o programa e Pin solto: segue o da frente. */
export const followFront = (front: number): LibraryPanelView => ({ doc: front, pinned: false });

/** Escolher na lista: mostra `id` (sai do estado de fechado); o Pin fica como está; a frente não muda. */
export function pickLibraryDocument(view: LibraryPanelView, id: number): LibraryPanelView {
  return { doc: id, pinned: view.pinned };
}

/** O botão Pin: prende no mostrado; soltar volta a seguir `front`. No estado de fechado, nada. */
export function toggleLibraryPin(view: LibraryPanelView, front: number): LibraryPanelView {
  if (view.closed) return view;
  return view.pinned ? followFront(front) : { ...view, pinned: true };
}

/** O da frente mudou (aba, Ctrl+Tab, menu Window, New, Open): preso fica; solto ou fechado segue `front` (o fechado só se a frente é outra da de quando fechou). */
export function libraryViewAfterFrontChange(view: LibraryPanelView, front: number): LibraryPanelView {
  if (view.closed) return view.closed.front === front ? view : followFront(front);
  return view.pinned ? view : followFront(front);
}

/**
 * O documento `closedId` (nome `name`, `index` na ordem de abertura antes de fechar) saiu e `front` é o da frente agora. Mostrado e
 * preso: { doc: closedId, pinned: false, closed }. Mostrado e solto: segue `front`. Outro: igual. A ordem das
 * chamadas com libraryViewAfterFrontChange não muda o resultado.
 */
export function libraryViewAfterClose(view: LibraryPanelView, closedId: number, name: string, index: number, front: number): LibraryPanelView {
  if (view.closed || view.doc !== closedId) return view;
  return view.pinned ? { doc: closedId, pinned: false, closed: { name, index, front } } : followFront(front);
}

const withoutAsterisk = (name: string): string => name.replace(/\*$/, '');

/** A caixa do cabeçalho: o nome do mostrado (sem asterisco) ou o do fechado. */
export function libraryPanelName(view: LibraryPanelView, nameOf: (id: number) => string): string {
  return view.closed ? view.closed.name : withoutAsterisk(nameOf(view.doc));
}

/** A lista: os documentos abertos na ordem de abertura com o nome sem asterisco e `checked` no mostrado; o fechado entra no `index` dele, marcado. Nunca a externa. */
export function libraryDocumentList(docs: OpenDocuments, view: LibraryPanelView, nameOf: (id: number) => string): DocumentMenuItem[] {
  const list = docs.opened.map((id): DocumentMenuItem => ({ id, label: withoutAsterisk(nameOf(id)), checked: !view.closed && id === view.doc }));
  if (view.closed) list.splice(Math.min(view.closed.index, list.length), 0, { id: view.doc, label: view.closed.name, checked: true });
  return list;
}

/** "LIBRARY - " + o nome do arquivo em maiúsculas. */
export const externalLibraryTab = (fileName: string): string => `LIBRARY - ${fileName.toUpperCase()}`;

const baseName = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);

/** Ctrl+Shift+O: o arquivo já tem painel externo aberto → o aviso alreadyOpenText(nome) (só OK, nada mais); senão 'load'. */
export function planOpenExternal(open: readonly { readonly path: string }[], path: string, ignoreCase: boolean): { kind: 'load' } | { kind: 'alreadyOpen'; notice: string } {
  return open.some((o) => samePath(path, o.path, ignoreCase)) ? { kind: 'alreadyOpen', notice: alreadyOpenText(baseName(path)) } : { kind: 'load' };
}
