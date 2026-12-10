import { describe, expect, it } from 'vitest';
import { externalLibraryTab, followFront, libraryDocumentList, libraryPanelName, libraryViewAfterClose, libraryViewAfterFrontChange, pickLibraryDocument, planOpenExternal, toggleLibraryPin } from './libraryPanels';
import { activateDocument, openDocument, singleDocument } from './openDocuments';

const names: Record<number, string> = { 1: 'doc-a.fla', 2: 'doc-b.fla*' };
const nameOf = (id: number): string => names[id] ?? `Untitled-${id}`;
const twoDocs = activateDocument(openDocument(singleDocument(1), 2), 2);

describe('libraryPanels', () => {
  it('pickLibraryDocument mostra outro documento sem mexer no Pin', () => {
    expect(pickLibraryDocument(followFront(2), 1)).toEqual({ doc: 1, pinned: false });
    expect(pickLibraryDocument({ doc: 2, pinned: true }, 1)).toEqual({ doc: 1, pinned: true });
  });

  it('o Pin prende, solta e segue a frente; trocar a aba só muda o painel solto', () => {
    const solto = followFront(2);
    expect(libraryViewAfterFrontChange(pickLibraryDocument(solto, 1), 1)).toEqual({ doc: 1, pinned: false });
    const preso = toggleLibraryPin(pickLibraryDocument(solto, 1), 2);
    expect(preso).toEqual({ doc: 1, pinned: true });
    expect(libraryViewAfterFrontChange(preso, 2)).toBe(preso);
    expect(toggleLibraryPin(preso, 2)).toEqual({ doc: 2, pinned: false });
  });

  it('libraryViewAfterClose e libraryViewAfterFrontChange dão o mesmo resultado em qualquer ordem', () => {
    const preso = { doc: 1, pinned: true };
    const a = libraryViewAfterFrontChange(libraryViewAfterClose(preso, 1, 'doc-a.fla', 0, 2), 2);
    const b = libraryViewAfterClose(libraryViewAfterFrontChange(preso, 2), 1, 'doc-a.fla', 0, 2);
    expect(a).toEqual(b);
    expect(a.closed).toEqual({ name: 'doc-a.fla', index: 0, front: 2 });
    // File > New traz outro da frente: o painel volta a seguir.
    expect(libraryViewAfterFrontChange(a, 3)).toEqual({ doc: 3, pinned: false });
    // Fechar outro documento, ou o mostrado sem Pin: o mostrado não é o fechado.
    expect(libraryViewAfterClose(preso, 2, 'x', 1, 1)).toBe(preso);
    expect(libraryViewAfterClose(followFront(1), 1, 'x', 0, 2)).toEqual({ doc: 2, pinned: false });
  });

  it('libraryDocumentList põe o fechado no índice dele, marcado, e tira o asterisco', () => {
    expect(libraryDocumentList(twoDocs, followFront(2), nameOf)).toEqual([
      { id: 1, label: 'doc-a.fla', checked: false },
      { id: 2, label: 'doc-b.fla', checked: true },
    ]);
    const closed = libraryViewAfterClose({ doc: 3, pinned: true }, 3, 'Untitled-3', 0, 2);
    const list = libraryDocumentList(twoDocs, closed, nameOf);
    expect(list.map((i) => [i.label, i.checked])).toEqual([['Untitled-3', true], ['doc-a.fla', false], ['doc-b.fla', false]]);
    expect(libraryPanelName(closed, nameOf)).toBe('Untitled-3');
    expect(libraryPanelName(followFront(2), nameOf)).toBe('doc-b.fla');
  });

  it('o Pin não é lembrado: ao abrir o programa todo painel segue o da frente', () => {
    expect(followFront(7)).toEqual({ doc: 7, pinned: false });
  });

  it('externalLibraryTab e planOpenExternal: o mesmo caminho (sem maiúsculas no Windows) dá o aviso', () => {
    expect(externalLibraryTab('ext-u.fla')).toBe('LIBRARY - EXT-U.FLA');
    const open = [{ path: 'C:\\a\\Ext.fla' }];
    expect(planOpenExternal(open, 'c:\\a\\ext.fla', true)).toEqual({ kind: 'alreadyOpen', notice: 'ext.fla is already open in Flush.' });
    expect(planOpenExternal(open, 'c:\\a\\ext.fla', false)).toEqual({ kind: 'load' });
    expect(planOpenExternal([], 'C:\\a\\Ext.fla', true)).toEqual({ kind: 'load' });
  });
});
