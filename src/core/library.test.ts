import { describe, expect, it } from 'vitest';
import { IDENTITY } from './affine';
import { translation } from './affine';
import { videoAt, videoDoc, videoItem } from './embeddedVideoScenario';
import { MISSING_BITMAP_FILL_COLOR } from './bitmapFill';
import { createDocument, FACTORY_FRAME_SOUND, frameContentAt, setFrameContent, type Doc, type FrameElement, type GroupElement, type MediaItem, type SymbolItem } from './document';
import { bitmapFill, emptyShape, hatchFill, mergeShapes, rectangleShape, type Fill, type Shape } from './shape';
import {
  LIBRARY_COLUMNS,
  checkLibraryName,
  clickLibraryRow,
  createLibraryFolder,
  deleteLibraryItems,
  duplicateSymbol,
  findLibraryEntry,
  formatLibraryDate,
  isInsideFolder,
  libraryCommands,
  libraryDependencies,
  timelineDependencies,
  libraryFoldersOf,
  selectUnusedPlan,
  unusedLibraryItems,
  libraryCountLabel,
  libraryDragIds,
  libraryDropStaysAtRoot,
  libraryFolderTree,
  libraryPath,
  libraryRows,
  libraryUseCounts,
  moveConflicts,
  moveLibraryItem,
  newItemFolder,
  nextLibrarySort,
  renameLibraryItem,
  repointInstances,
  setAllFoldersExpanded,
  setFoldersExpanded,
  setSymbolProperties,
  solidifyMissingFills,
  suggestedCopyName,
  suggestedDuplicateName,
  suggestedFolderName,
  visibleSelection,
  USER_LIBRARY_SORT,
  type LibraryColumn,
} from './library';
import { librarySelectionAfter, resolveInstances, selectionAfterSymbolDelete } from './symbol';
import { buildSymbolScene } from './symbolScenario';

/** Três símbolos de tipos diferentes (Alfa graphic, beta movie clip, gama button), cada um com uma instância no palco. */
function scene3(): Doc {
  return buildSymbolScene([
    ['rect', [10, 10, 60, 60], '#ff0000', null],
    ['click', [30, 30]],
    ['symbol', 'graphic', 'Alfa', 'top left'],
    ['deselect'],
    ['rect', [100, 10, 150, 60], '#0000ff', null],
    ['click', [120, 30]],
    ['symbol', 'movie clip', 'beta', 'top left'],
    ['deselect'],
    ['oval', [200, 10, 260, 70], '#00ff00', null],
    ['click', [230, 40]],
    ['symbol', 'button', 'gama', 'top left'],
  ]).doc;
}
const idOf = (doc: Doc, name: string): string => doc.library!.find((i) => i.name === name)!.id;
const stage = (doc: Doc): readonly FrameElement[] => frameContentAt(doc, 0, 0)!.elements;
const names = (doc: Doc, sort = USER_LIBRARY_SORT, search = ''): string[] => libraryRows(doc, sort, search).map((r) => `${'.'.repeat(r.depth)}${r.name}`);

/** Congela o documento por inteiro: qualquer escrita lança (módulos ES rodam em modo estrito). */
function deepFreeze<T>(o: T, seen = new Set<unknown>()): T {
  if (o && typeof o === 'object' && !seen.has(o)) {
    seen.add(o);
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v, seen);
  }
  return o;
}

describe('Duplicate', () => {
  it('suggestedCopyName e suggestedDuplicateName: copy, copy 2, sem o final copy N, sem maiúsculas, na pasta do original', () => {
    expect(suggestedCopyName('Bola', new Set())).toBe('Bola copy');
    expect(suggestedCopyName('Bola', new Set(['bola copy']))).toBe('Bola copy 2');
    expect(suggestedCopyName('Bola', new Set(['bola copy', 'bola copy 2']))).toBe('Bola copy 3');
    expect(suggestedCopyName('Bola copy', new Set(['bola copy']))).toBe('Bola copy 2');
    expect(suggestedCopyName('Bola copy 7', new Set())).toBe('Bola copy');
    const doc = scene3();
    expect(suggestedDuplicateName(doc, idOf(doc, 'Alfa'))).toBe('Alfa copy');
    const twice = duplicateSymbol(doc, idOf(doc, 'Alfa'), { name: 'Alfa copy', type: 'graphic' }) as { doc: Doc; id: string };
    expect(suggestedDuplicateName(twice.doc, idOf(doc, 'Alfa'))).toBe('Alfa copy 2');
    // Na pasta do original só contam os nomes dela.
    const folder = createLibraryFolder(doc, undefined, 'A');
    const inside = moveLibraryItem(folder.doc, idOf(doc, 'Alfa'), folder.id)!.doc;
    const other = duplicateSymbol(inside, idOf(doc, 'beta'), { name: 'Alfa copy', type: 'graphic' }) as { doc: Doc; id: string };
    expect(suggestedDuplicateName(other.doc, idOf(doc, 'Alfa'))).toBe('Alfa copy');
  });

  it('duplicateSymbol: mesma pasta, tipo da janela, mesmo conteúdo, id novo, sem instâncias, modified = now; recusa vazio e repetido', () => {
    const doc = scene3();
    const id = idOf(doc, 'Alfa');
    const made = duplicateSymbol(doc, id, { name: 'Copia', type: 'movieClip' }, 1_800_000_123);
    expect(made).toHaveProperty('doc');
    const { doc: next, id: copyId } = made as { doc: Doc; id: string };
    expect(copyId).not.toBe(id);
    const copy = next.library!.find((i) => i.id === copyId)!;
    expect(copy).toMatchObject({ name: 'Copia', symbolType: 'movieClip', modified: 1_800_000_123 });
    expect(copy.timeline.layers).toBe(doc.library![0]!.timeline.layers);
    expect(copy.timeline.name).toBe('Copia');
    expect(libraryUseCounts(next).get(copyId)).toBe(0);
    expect(stage(next)).toBe(stage(doc));
    expect(duplicateSymbol(doc, id, { name: 'beta', type: 'graphic' })).toEqual({ refused: 'taken' });
    expect(duplicateSymbol(doc, id, { name: '', type: 'graphic' })).toEqual({ refused: 'empty' });
    expect(duplicateSymbol(doc, 'nada', { name: 'x', type: 'graphic' })).toBeNull();
    // Sem `now` a cópia não tem data.
    const undated = duplicateSymbol(doc, id, { name: 'Sem data', type: 'graphic' }) as { doc: Doc; id: string };
    expect(undated.doc.library!.at(-1)).not.toHaveProperty('modified');
  });

  it('a cópia é independente: trocar a timeline da cópia não muda o original nem a instância (resolveInstances)', () => {
    const doc = scene3();
    const { doc: next, id } = duplicateSymbol(doc, idOf(doc, 'Alfa'), { name: 'Copia', type: 'graphic' }) as { doc: Doc; id: string };
    const emptied = {
      ...next,
      library: next.library!.map((i) => (i.id === id ? { ...i, timeline: { ...i.timeline, layers: [] } } : i)),
    };
    expect(resolveInstances(emptied)).toBe(emptied);
    expect(emptied.library![0]!.timeline.layers.length).toBe(1);
    expect(stage(emptied)).toBe(stage(doc));
  });

  it('libraryCommands: Duplicate desabilitado com pasta e com 2+', () => {
    const doc = scene3();
    const folder = createLibraryFolder(doc, undefined, 'A');
    const [a, b] = [idOf(doc, 'Alfa'), idOf(doc, 'beta')];
    expect(libraryCommands(folder.doc, [a]).has('duplicate')).toBe(true);
    expect(libraryCommands(folder.doc, []).has('duplicate')).toBe(true);
    expect(libraryCommands(folder.doc, [a, b]).has('duplicate')).toBe(false);
    expect(libraryCommands(folder.doc, [folder.id]).has('duplicate')).toBe(false);
  });
});

describe('pastas', () => {
  it('checkLibraryName: único na pasta entre símbolos e pastas, sem maiúsculas; outra pasta aceita', () => {
    const doc = scene3();
    const f = createLibraryFolder(doc, undefined, 'Pasta');
    expect(checkLibraryName(f.doc, undefined, '')).toBe('empty');
    expect(checkLibraryName(f.doc, undefined, 'ALFA')).toBe('taken');
    expect(checkLibraryName(f.doc, undefined, 'pasta')).toBe('taken');
    expect(checkLibraryName(f.doc, undefined, 'ALFA', idOf(doc, 'Alfa'))).toBe('ok');
    expect(checkLibraryName(f.doc, f.id, 'Alfa')).toBe('ok');
  });

  it('suggestedFolderName: maior N da pasta + 1, volta a 1 depois de renomear, independente da raiz', () => {
    const doc = scene3();
    expect(suggestedFolderName(doc, undefined)).toBe('untitled folder 1');
    const f1 = createLibraryFolder(doc, undefined);
    expect(f1.doc.libraryFolders![0]!.name).toBe('untitled folder 1');
    const f2 = createLibraryFolder(f1.doc, undefined);
    expect(suggestedFolderName(f2.doc, undefined)).toBe('untitled folder 3');
    expect(suggestedFolderName(f2.doc, f1.id)).toBe('untitled folder 1');
    const renamed = (renameLibraryItem(f2.doc, f1.id, 'A') as { doc: Doc }).doc;
    const renamed2 = (renameLibraryItem(renamed, f2.id, 'B') as { doc: Doc }).doc;
    expect(suggestedFolderName(renamed2, undefined)).toBe('untitled folder 1');
  });

  it('newItemFolder: a pasta do último selecionado (símbolo dentro de A, pasta A/B, pasta da raiz, nada)', () => {
    const doc = scene3();
    const a = createLibraryFolder(doc, undefined, 'A');
    const b = createLibraryFolder(a.doc, a.id, 'B');
    const moved = moveLibraryItem(b.doc, idOf(doc, 'Alfa'), a.id)!.doc;
    expect(newItemFolder(moved, [])).toBeUndefined();
    expect(newItemFolder(moved, [idOf(doc, 'Alfa')])).toBe(a.id);
    expect(newItemFolder(moved, [b.id])).toBe(a.id);
    expect(newItemFolder(moved, [a.id])).toBeUndefined();
    expect(newItemFolder(moved, [idOf(doc, 'Alfa'), idOf(doc, 'beta')])).toBeUndefined();
    expect(libraryPath(moved, b.id)).toBe('A/B');
    expect(libraryPath(moved, idOf(doc, 'Alfa'))).toBe('A/Alfa');
  });

  it('createLibraryFolder e renameLibraryItem de pasta', () => {
    const doc = scene3();
    const f = createLibraryFolder(doc, undefined);
    expect(f.id).toBe('fld-1');
    expect(f.doc.libraryFolders).toEqual([{ id: 'fld-1', name: 'untitled folder 1' }]);
    const child = createLibraryFolder(f.doc, f.id);
    expect(child.doc.libraryFolders![1]).toEqual({ id: 'fld-2', name: 'untitled folder 1', folder: 'fld-1' });
    expect(renameLibraryItem(f.doc, f.id, 'Alfa')).toEqual({ refused: 'taken' });
    expect(renameLibraryItem(f.doc, f.id, '')).toEqual({ refused: 'empty' });
    expect(renameLibraryItem(f.doc, f.id, 'UNTITLED FOLDER 1')).toBeNull();
    expect((renameLibraryItem(f.doc, f.id, 'Pasta') as { doc: Doc }).doc.libraryFolders![0]!.name).toBe('Pasta');
    // O mesmo nome noutra pasta vale.
    expect(renameLibraryItem(child.doc, 'fld-2', 'Alfa')).toHaveProperty('doc');
    expect(renameLibraryItem(doc, idOf(doc, 'Alfa'), 'Bola')).toHaveProperty('doc');
  });

  it('moveLibraryItem: para dentro, para a raiz, mesma pasta e para dentro de si ou da filha devolvem null', () => {
    const doc = scene3();
    const a = createLibraryFolder(doc, undefined, 'A');
    const b = createLibraryFolder(a.doc, a.id, 'B');
    const alfa = idOf(doc, 'Alfa');
    const inside = moveLibraryItem(b.doc, alfa, a.id)!;
    expect(inside.doc.library!.find((i) => i.id === alfa)!.folder).toBe(a.id);
    expect(inside.doc.libraryFolders![0]).not.toHaveProperty('expanded');
    const out = moveLibraryItem(inside.doc, alfa, undefined)!;
    expect(out.doc.library!.find((i) => i.id === alfa)).not.toHaveProperty('folder');
    expect(moveLibraryItem(inside.doc, alfa, a.id)).toBeNull();
    expect(moveLibraryItem(b.doc, a.id, a.id)).toBeNull();
    expect(moveLibraryItem(b.doc, a.id, b.id)).toBeNull();
    expect(moveLibraryItem(b.doc, alfa, alfa)).toBeNull();
    expect(moveLibraryItem(b.doc, 'nada', a.id)).toBeNull();
    const folderIn = moveLibraryItem(b.doc, b.id, undefined)!;
    expect(folderIn.doc.libraryFolders!.find((f) => f.id === b.id)).not.toHaveProperty('folder');
    expect(isInsideFolder(b.doc, b.id, a.id)).toBe(true);
    expect(isInsideFolder(b.doc, a.id, b.id)).toBe(false);
  });

  it('moveConflicts e moveLibraryItem keep: <nome> copy com as instâncias', () => {
    const doc = scene3();
    const f = createLibraryFolder(doc, undefined, 'F');
    const inF = moveLibraryItem(f.doc, idOf(doc, 'beta'), f.id)!.doc;
    // O mesmo nome em pastas diferentes vale: o Duplicate na raiz aceita "beta" (o beta mora em F).
    expect(duplicateSymbol(inF, idOf(doc, 'Alfa'), { name: 'beta', type: 'graphic' })).toHaveProperty('doc');
    // Alfa para dentro da pasta, onde mora "beta": renomear Alfa para "beta" na raiz agora é livre, e o conflito aparece ao mover.
    const renamed = (renameLibraryItem(inF, idOf(doc, 'Alfa'), 'beta') as { doc: Doc }).doc;
    const alfa = idOf(doc, 'Alfa');
    expect(moveConflicts(renamed, [alfa], f.id)).toEqual([alfa]);
    expect(moveConflicts(renamed, [alfa], undefined)).toEqual([]);
    const kept = moveLibraryItem(renamed, alfa, f.id, 'keep')!;
    expect(kept.doc.library!.find((i) => i.id === alfa)).toMatchObject({ name: 'beta copy', folder: f.id });
    expect(kept.doc.library!.find((i) => i.id === alfa)!.timeline.name).toBe('beta copy');
    expect(stage(kept.doc).filter((e) => e.instance?.symbolId === alfa)).toHaveLength(1);
    // Sem dizer nada, vale 'keep'.
    expect(moveLibraryItem(renamed, alfa, f.id)!.doc).toEqual(kept.doc);
  });

  it('moveLibraryItem replace: o de dentro sai, as instâncias dele apontam para o movido com o próprio tipo e matriz; ciclo recusa', () => {
    const doc = scene3();
    const [alfa, beta] = [idOf(doc, 'Alfa'), idOf(doc, 'beta')];
    const f = createLibraryFolder(doc, undefined, 'F');
    const inF = moveLibraryItem(f.doc, beta, f.id)!.doc;
    const renamed = (renameLibraryItem(inF, alfa, 'beta') as { doc: Doc }).doc;
    const betaInstance = stage(renamed).find((e) => e.instance?.symbolId === beta)!;
    const replaced = moveLibraryItem(renamed, alfa, f.id, 'replace')!.doc;
    expect(replaced.library!.map((i) => i.id)).not.toContain(beta);
    expect(replaced.library!.find((i) => i.id === alfa)).toMatchObject({ name: 'beta', folder: f.id });
    const after = stage(replaced).find((e) => e.instance && e.matrix === betaInstance.matrix)!;
    expect(after.instance).toEqual({ symbolId: alfa, type: betaInstance.instance!.type });
    expect(after.shape).toBe(replaced.library!.find((i) => i.id === alfa)!.timeline.layers[0]!.keyframes[0]!.shape);
    expect(after.pivot).toEqual(betaInstance.pivot);
    // Pasta de algum lado: age como keep (a pasta vira "beta copy" e nada é apagado).
    const g = createLibraryFolder(renamed, undefined, 'x');
    const named = (renameLibraryItem(g.doc, g.id, 'Zz') as { doc: Doc }).doc;
    const clash = { ...named, libraryFolders: named.libraryFolders!.map((fl) => (fl.id === g.id ? { ...fl, name: 'beta' } : fl)) };
    const viaFolder = moveLibraryItem(clash, g.id, f.id, 'replace')!.doc;
    expect(viaFolder.libraryFolders!.find((fl) => fl.id === g.id)).toMatchObject({ name: 'beta copy', folder: f.id });
    expect(viaFolder.library).toHaveLength(clash.library!.length);
  });

  it('setFoldersExpanded e setAllFoldersExpanded: só pastas com filhos, null sem mudança', () => {
    const doc = scene3();
    const a = createLibraryFolder(doc, undefined, 'A');
    expect(setFoldersExpanded(a.doc, [a.id], true)).toBeNull();
    expect(setAllFoldersExpanded(a.doc, true)).toBeNull();
    const filled = moveLibraryItem(a.doc, idOf(doc, 'Alfa'), a.id)!.doc;
    const open = setFoldersExpanded(filled, [a.id], true)!;
    expect(open.libraryFolders![0]).toMatchObject({ expanded: true });
    expect(setFoldersExpanded(open, [a.id], true)).toBeNull();
    expect(setAllFoldersExpanded(open, true)).toBeNull();
    const closed = setAllFoldersExpanded(open, false)!;
    expect(closed.libraryFolders![0]).not.toHaveProperty('expanded');
    expect(setFoldersExpanded(closed, [a.id], false)).toBeNull();
  });

  it('deleteLibraryItems: a pasta leva subpastas, símbolos e instâncias (palco, grupos, outros símbolos); chaves vazias somem', () => {
    const doc = scene3();
    const [alfa, beta] = [idOf(doc, 'Alfa'), idOf(doc, 'beta')];
    const a = createLibraryFolder(doc, undefined, 'A');
    const b = createLibraryFolder(a.doc, a.id, 'B');
    const placed = moveLibraryItem(moveLibraryItem(b.doc, alfa, a.id)!.doc, beta, b.id)!.doc;
    const result = deleteLibraryItems(placed, [a.id])!;
    expect(result.symbols.slice().sort()).toEqual([alfa, beta].sort());
    expect(result.doc.library!.map((i) => i.name)).toEqual(['gama']);
    expect(result.doc).not.toHaveProperty('libraryFolders');
    expect(stage(result.doc).filter((e) => e.instance).map((e) => e.instance!.symbolId)).toEqual([idOf(doc, 'gama')]);
    const all = deleteLibraryItems(doc, doc.library!.map((i) => i.id))!;
    expect(all.doc).not.toHaveProperty('library');
    expect(stage(all.doc)).toEqual([]);
    expect(deleteLibraryItems(doc, ['nada'])).toBeNull();
    // Instância dentro de um grupo e no conteúdo de outro símbolo.
    const nested = buildSymbolScene([
      ['rect', [10, 10, 60, 60], '#ff0000', null],
      ['click', [30, 30]],
      ['symbol', 'graphic', 'Inner', 'top left'],
      ['group'],
      ['symbol', 'movie clip', 'Outer', 'top left'],
    ]).doc;
    const inner = nested.library!.find((i) => i.name === 'Inner')!.id;
    const deleted = deleteLibraryItems(nested, [inner])!;
    expect(deleted.doc.library!.map((i) => i.name)).toEqual(['Outer']);
    expect(libraryUseCounts(deleted.doc).get(nested.library!.find((i) => i.name === 'Outer')!.id)).toBe(1);
    const sel = selectionAfterSymbolDelete(nested, null, [inner]);
    expect(sel).toBeNull();
  });

  it('clickLibraryRow: clique, Ctrl alterna, Shift intervalo; visibleSelection', () => {
    const rows = ['a', 'b', 'c', 'd'];
    expect(clickLibraryRow(rows, ['a', 'b'], 'a', 'c', { ctrl: false, shift: false })).toEqual({ selected: ['c'], anchor: 'c' });
    expect(clickLibraryRow(rows, ['a'], 'a', 'c', { ctrl: true, shift: false })).toEqual({ selected: ['a', 'c'], anchor: 'c' });
    expect(clickLibraryRow(rows, ['a', 'c'], 'c', 'a', { ctrl: true, shift: false })).toEqual({ selected: ['c'], anchor: 'a' });
    expect(clickLibraryRow(rows, ['a'], 'a', 'c', { ctrl: false, shift: true })).toEqual({ selected: ['a', 'b', 'c'], anchor: 'a' });
    expect(clickLibraryRow(rows, ['d'], 'd', 'b', { ctrl: false, shift: true })).toEqual({ selected: ['d', 'c', 'b'], anchor: 'd' });
    expect(clickLibraryRow(rows, [], null, 'b', { ctrl: false, shift: true })).toEqual({ selected: ['b'], anchor: 'b' });
    expect(visibleSelection(['a', 'c'], ['a', 'b', 'c'])).toEqual(['a', 'c']);
  });

  it('libraryCommands: Rename sem 2+, os quatro de pasta só quando mudam algo', () => {
    const doc = scene3();
    const a = createLibraryFolder(doc, undefined, 'A');
    const empty = libraryCommands(a.doc, [a.id]);
    for (const c of ['expandFolder', 'collapseFolder', 'expandAll', 'collapseAll'] as const) expect(empty.has(c)).toBe(false);
    expect(empty.has('properties')).toBe(false);
    expect(empty.has('rename')).toBe(true);
    const filled = moveLibraryItem(a.doc, idOf(doc, 'Alfa'), a.id)!.doc;
    const closedCmds = libraryCommands(filled, [a.id]);
    expect(closedCmds.has('expandFolder')).toBe(true);
    expect(closedCmds.has('collapseFolder')).toBe(false);
    expect(closedCmds.has('expandAll')).toBe(true);
    expect(closedCmds.has('collapseAll')).toBe(false);
    const open = setAllFoldersExpanded(filled, true)!;
    expect(libraryCommands(open, [a.id]).has('collapseFolder')).toBe(true);
    expect(libraryCommands(open, [idOf(doc, 'Alfa')]).has('collapseFolder')).toBe(false);
    expect(libraryCommands(open, [idOf(doc, 'Alfa')]).has('collapseAll')).toBe(true);
    expect(libraryCommands(open, [idOf(doc, 'Alfa'), idOf(doc, 'beta')]).has('rename')).toBe(false);
    expect(libraryCommands(open, [idOf(doc, 'Alfa'), idOf(doc, 'beta')]).has('properties')).toBe(true);
    expect(libraryCommands(open, []).has('moveTo')).toBe(true);
  });

  it('libraryRows: pastas misturadas na ordem, filhos recuados abaixo da aberta, fechada esconde, vazia sem triângulo', () => {
    const doc = scene3();
    const a = createLibraryFolder(doc, undefined, 'Pasta');
    const empty = libraryRows(a.doc, USER_LIBRARY_SORT, '');
    expect(empty.map((r) => r.name)).toEqual(['Pasta', 'gama', 'beta', 'Alfa']);
    expect(empty[0]).toMatchObject({ kind: 'folder', typeLabel: 'Folder', expanded: false });
    expect(empty[0]).not.toHaveProperty('hasChildren');
    expect(empty[0]).not.toHaveProperty('useCount');
    const filled = moveLibraryItem(moveLibraryItem(a.doc, idOf(doc, 'Alfa'), a.id)!.doc, idOf(doc, 'beta'), a.id)!.doc;
    expect(libraryRows(filled, USER_LIBRARY_SORT, '')[0]).toMatchObject({ hasChildren: true, expanded: false });
    expect(names(filled)).toEqual(['Pasta', 'gama']);
    const open = setAllFoldersExpanded(filled, true)!;
    expect(names(open)).toEqual(['Pasta', '.beta', '.Alfa', 'gama']);
    expect(names(open, { column: 'name', descending: false })).toEqual(['gama', 'Pasta', '.Alfa', '.beta']);
  });
});

describe('Symbol Properties', () => {
  it('setSymbolProperties: nome e tipo juntos; instâncias com o próprio tipo e o mesmo conteúdo; recusa vazio e repetido; null sem mudança', () => {
    const doc = scene3();
    const alfa = idOf(doc, 'Alfa');
    const result = setSymbolProperties(doc, alfa, { name: 'Bola', type: 'movieClip' }) as { doc: Doc };
    const item = result.doc.library!.find((i) => i.id === alfa)!;
    expect(item).toMatchObject({ name: 'Bola', symbolType: 'movieClip' });
    expect(item.timeline.name).toBe('Bola');
    const before = stage(doc).find((e) => e.instance?.symbolId === alfa)!;
    const after = stage(result.doc).find((e) => e.instance?.symbolId === alfa)!;
    expect(after).toBe(before);
    expect(after.instance!.type).toBe('graphic');
    expect(setSymbolProperties(doc, alfa, { name: 'BETA', type: 'graphic' })).toEqual({ refused: 'taken' });
    expect(setSymbolProperties(doc, alfa, { name: '', type: 'graphic' })).toEqual({ refused: 'empty' });
    expect(setSymbolProperties(doc, alfa, { name: 'Alfa', type: 'graphic' })).toBeNull();
    expect(setSymbolProperties(doc, alfa, { name: 'ALFA', type: 'graphic' })).toBeNull();
    expect(setSymbolProperties(doc, alfa, { name: 'Alfa', type: 'button' })).toHaveProperty('doc');
    expect(setSymbolProperties(doc, 'nada', { name: 'x', type: 'button' })).toBeNull();
  });

  it('libraryCommands: Properties desabilitado com pasta', () => {
    const doc = scene3();
    const a = createLibraryFolder(doc, undefined, 'A');
    expect(libraryCommands(a.doc, [a.id]).has('properties')).toBe(false);
    expect(libraryCommands(a.doc, [a.id]).has('edit')).toBe(false);
    expect(libraryCommands(a.doc, [idOf(doc, 'Alfa')]).has('properties')).toBe(true);
  });
});

describe('ordenar, contar e buscar', () => {
  it('nextLibrarySort: mesma coluna inverte, outra mantém o sentido', () => {
    expect(nextLibrarySort(USER_LIBRARY_SORT, 'name')).toEqual({ column: 'name', descending: false });
    expect(nextLibrarySort({ column: 'name', descending: false }, 'type')).toEqual({ column: 'type', descending: false });
    expect(nextLibrarySort({ column: 'type', descending: true }, 'useCount')).toEqual({ column: 'useCount', descending: true });
    expect(LIBRARY_COLUMNS).toEqual(['name', 'linkage', 'useCount', 'modified', 'type']);
  });

  it('libraryRows: chaves de cada coluna (Type por texto, Use Count com pasta 0, Date com pasta depois da mais nova), filhos ordenados na pasta, empate por nome crescente', () => {
    let doc = scene3();
    const [alfa, beta, gama] = [idOf(doc, 'Alfa'), idOf(doc, 'beta'), idOf(doc, 'gama')];
    doc = { ...doc, library: doc.library!.map((i) => ({ ...i, modified: i.id === alfa ? 300 : i.id === beta ? 100 : 200 })) };
    const f = createLibraryFolder(doc, undefined, 'Pasta');
    const col = (column: LibraryColumn, descending: boolean) => names(f.doc, { column, descending });
    // Type por texto: Button, Folder, Graphic, Movie Clip.
    expect(col('type', false)).toEqual(['gama', 'Pasta', 'Alfa', 'beta']);
    expect(col('type', true)).toEqual(['beta', 'Alfa', 'Pasta', 'gama']);
    // Date: sem data 0; a pasta depois da mais nova.
    expect(col('modified', false)).toEqual(['beta', 'gama', 'Alfa', 'Pasta']);
    expect(col('modified', true)).toEqual(['Pasta', 'Alfa', 'gama', 'beta']);
    // Use Count: todos 1 menos a pasta (0); empate pelo nome crescente nos dois sentidos.
    expect(col('useCount', false)).toEqual(['Pasta', 'Alfa', 'beta', 'gama']);
    expect(col('useCount', true)).toEqual(['Alfa', 'beta', 'gama', 'Pasta']);
    // Linkage: tudo empata.
    expect(col('linkage', false)).toEqual(['Alfa', 'beta', 'gama', 'Pasta']);
    expect(col('linkage', true)).toEqual(['Alfa', 'beta', 'gama', 'Pasta']);
    // Filhos ordenados entre si dentro da pasta aberta.
    const inside = setAllFoldersExpanded(moveLibraryItem(moveLibraryItem(f.doc, gama, f.id)!.doc, alfa, f.id)!.doc, true)!;
    expect(names(inside, { column: 'name', descending: false })).toEqual(['beta', 'Pasta', '.Alfa', '.gama']);
    expect(names(inside, { column: 'name', descending: true })).toEqual(['Pasta', '.gama', '.Alfa', 'beta']);
  });

  it('libraryRows com busca: próprio nome, sem maiúsculas, pastas fechadas incluídas, lista plana; vazio devolve a árvore', () => {
    const doc = scene3();
    const a = createLibraryFolder(doc, undefined, 'Pasta');
    const filled = moveLibraryItem(a.doc, idOf(doc, 'Alfa'), a.id)!.doc;
    expect(names(filled, USER_LIBRARY_SORT, 'ALF')).toEqual(['Alfa']);
    expect(names(filled, USER_LIBRARY_SORT, 'a')).toEqual(['Pasta', 'gama', 'beta', 'Alfa']);
    expect(libraryRows(filled, USER_LIBRARY_SORT, 'a').every((r) => r.depth === 0 && !r.hasChildren)).toBe(true);
    expect(names(filled, USER_LIBRARY_SORT, 'xyz')).toEqual([]);
    // O nome da pasta não faz os filhos entrarem: só o próprio nome conta.
    expect(names(filled, USER_LIBRARY_SORT, 'past')).toEqual(['Pasta']);
    expect(names(filled, USER_LIBRARY_SORT, '')).toEqual(['Pasta', 'gama', 'beta']);
  });

  it('libraryCountLabel: items, 1 item found, N items found, 0 items found', () => {
    const doc = scene3();
    const f = createLibraryFolder(createLibraryFolder(doc, undefined, 'A').doc, undefined, 'B');
    expect(libraryCountLabel(f.doc, '', 5)).toBe('5 items');
    expect(libraryCountLabel(doc, '', 3)).toBe('3 items');
    expect(libraryCountLabel(doc, 'x', 0)).toBe('0 items found');
    expect(libraryCountLabel(doc, 'x', 1)).toBe('1 item found');
    expect(libraryCountLabel(doc, 'x', 6)).toBe('6 items found');
    expect(libraryCountLabel({ ...doc, library: undefined }, '', 0)).toBe('Empty library');
  });

  it('libraryUseCounts: palco, grupos, keyframes, outros símbolos, sem contar duas vezes', () => {
    const doc = scene3();
    expect([...libraryUseCounts(doc).values()]).toEqual([1, 1, 1]);
    const nested = buildSymbolScene([
      ['rect', [10, 10, 60, 60], '#ff0000', null],
      ['click', [30, 30]],
      ['symbol', 'graphic', 'Inner', 'top left'],
      ['group'],
      ['symbol', 'movie clip', 'Outer', 'top left'],
    ]).doc;
    const counts = libraryUseCounts(nested);
    expect(counts.get(nested.library!.find((i) => i.name === 'Inner')!.id)).toBe(1);
    expect(counts.get(nested.library!.find((i) => i.name === 'Outer')!.id)).toBe(1);
  });

  it('formatLibraryDate: 10/27/2026 9:23:54 PM', () => {
    const at = (y: number, mo: number, d: number, h: number, mi: number, s: number) => Math.floor(new Date(y, mo - 1, d, h, mi, s).getTime() / 1000);
    expect(formatLibraryDate(at(2026, 10, 27, 21, 23, 54))).toBe('10/27/2026 9:23:54 PM');
    expect(formatLibraryDate(at(2026, 1, 5, 0, 5, 9))).toBe('1/5/2026 12:05:09 AM');
    expect(formatLibraryDate(at(2026, 1, 5, 12, 0, 0))).toBe('1/5/2026 12:00:00 PM');
  });
});

describe('seleção depois do histórico', () => {
  it('librarySelectionAfter com lista: os de cima que voltaram, senão os que ainda existem', () => {
    const doc = scene3();
    const a = createLibraryFolder(doc, undefined, 'A');
    const placed = moveLibraryItem(a.doc, idOf(doc, 'Alfa'), a.id)!.doc;
    const deleted = deleteLibraryItems(placed, [a.id])!.doc;
    const ref = (d: Doc) => [...(d.library ?? []), ...(d.libraryFolders ?? [])];
    expect(librarySelectionAfter(ref(deleted), ref(placed), [])).toEqual([a.id]);
    expect(librarySelectionAfter(ref(placed), ref(placed), [a.id, 'x'])).toEqual([a.id]);
    expect(librarySelectionAfter(ref(deleted), ref(placed), null)).toBe(a.id);
  });
});

describe('nenhum comando muta o documento congelado', () => {
  it('passa por cada comando com o documento congelado', () => {
    const doc = deepFreeze(scene3());
    const [alfa, beta] = [idOf(doc, 'Alfa'), idOf(doc, 'beta')];
    const a = createLibraryFolder(doc, undefined, 'A');
    deepFreeze(a.doc);
    expect(() => {
      duplicateSymbol(doc, alfa, { name: 'x', type: 'button' }, 5);
      renameLibraryItem(a.doc, a.id, 'Z');
      setSymbolProperties(doc, alfa, { name: 'Bola', type: 'button' });
      const moved = moveLibraryItem(a.doc, alfa, a.id)!;
      deepFreeze(moved.doc);
      setAllFoldersExpanded(moved.doc, true);
      setFoldersExpanded(moved.doc, [a.id], true);
      moveLibraryItem(moved.doc, beta, a.id, 'keep');
      const renamed = (renameLibraryItem(moved.doc, beta, 'Alfa') as { doc: Doc }).doc;
      deepFreeze(renamed);
      moveLibraryItem(renamed, beta, a.id, 'replace');
      moveLibraryItem(renamed, beta, a.id, 'keep');
      deleteLibraryItems(moved.doc, [a.id]);
      libraryRows(moved.doc, USER_LIBRARY_SORT, 'a');
      libraryFolderTree(moved.doc);
      libraryUseCounts(moved.doc);
      libraryCommands(moved.doc, [a.id]);
      findLibraryEntry(moved.doc, a.id);
    }).not.toThrow();
  });

  it('libraryFolderTree: todas as pastas, cada nível por nome crescente', () => {
    const doc = scene3();
    const z = createLibraryFolder(doc, undefined, 'Zeta');
    const a = createLibraryFolder(z.doc, undefined, 'alfa');
    const child = createLibraryFolder(a.doc, a.id, 'filha');
    expect(libraryFolderTree(child.doc)).toEqual([
      { id: a.id, name: 'alfa', depth: 0 },
      { id: child.id, name: 'filha', depth: 1 },
      { id: z.id, name: 'Zeta', depth: 0 },
    ]);
  });
});

describe('repointInstances', () => {
  it('toda instância de from passa a apontar para to, com tipo e matriz; não muta e não resolve', () => {
    const doc = deepFreeze(scene3());
    const [alfa, beta] = [idOf(doc, 'Alfa'), idOf(doc, 'beta')];
    const before = stage(doc).find((e) => e.instance?.symbolId === beta)!;
    const next = repointInstances(doc, beta, alfa);
    const after = stage(next).find((e) => e.matrix === before.matrix)!;
    expect(after.instance).toEqual({ symbolId: alfa, type: before.instance!.type });
    expect(after.pivot).toEqual(before.pivot);
    expect(next.library!.map((i) => i.id)).toEqual(doc.library!.map((i) => i.id));
    expect(repointInstances(doc, 'nada', alfa)).toBe(doc);
  });
});

// ---- ----

describe('unusedLibraryItems', () => {
  /** Inner dentro de Outer (sem uso na cena: nada o põe lá), mais Used na cena e Lonely sem nada. */
  function nested(): Doc {
    const inner = buildSymbolScene([['rect', [0, 0, 20, 20], '#ff0000', null], ['click', [10, 10]], ['symbol', 'graphic', 'Inner', 'center']]);
    const outer = buildSymbolScene([['rect', [100, 0, 120, 20], '#00ff00', null], ['selectall'], ['symbol', 'movie clip', 'Outer', 'center']], inner.doc);
    return outer.doc;
  }
  const idOf = (doc: Doc, name: string): string => doc.library!.find((i) => i.name === name)!.id;

  it('símbolo só dentro de símbolo sem uso, em qualquer profundidade', () => {
    const doc = nested();
    // Outer está na cena: tudo é usado.
    expect(unusedLibraryItems(doc)).toEqual([]);
    const gone = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: doc.timelines[0]!.layers.map((l) => ({ ...l, keyframes: l.keyframes.map((k) => ({ ...k, elements: [] })) })) }] };
    expect(unusedLibraryItems(gone).sort()).toEqual([idOf(doc, 'Inner'), idOf(doc, 'Outer')].sort());
  });

  it('pastas nunca e o plano abre só as pastas fechadas que escondem item (passo library.expand); com busca, só entre os achados sem abrir pasta', () => {
    const doc = nested();
    const emptied: Doc = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: doc.timelines[0]!.layers.map((l) => ({ ...l, keyframes: l.keyframes.map((k) => ({ ...k, elements: [] })) })) }] };
    const outerId = idOf(doc, 'Outer');
    const made = createLibraryFolder(emptied, undefined, 'Pasta');
    const moved = moveLibraryItem(made.doc, outerId, made.id)!.doc;
    expect(unusedLibraryItems(moved)).not.toContain(made.id);
    const plan = selectUnusedPlan(moved, USER_LIBRARY_SORT, '');
    expect(plan.select).toContain(outerId);
    expect(libraryFoldersOf(plan.opened!).find((f) => f.id === made.id)?.expanded).toBe(true);
    // Já aberta: nada a abrir.
    expect(selectUnusedPlan(plan.opened!, USER_LIBRARY_SORT, '').opened).toBeNull();
    const searched = selectUnusedPlan(moved, USER_LIBRARY_SORT, 'inner');
    expect(searched.select).toEqual([idOf(doc, 'Inner')]);
    expect(searched.opened).toBeNull();
  });
});

describe('libraryDependencies e libraryCommands', () => {
  it('Copy leva o símbolo, os que ele usa e o conteúdo das pastas escolhidas', () => {
    const inner = buildSymbolScene([['rect', [0, 0, 20, 20], '#ff0000', null], ['click', [10, 10]], ['symbol', 'graphic', 'Inner', 'center']]);
    const doc = buildSymbolScene([['rect', [100, 0, 120, 20], '#00ff00', null], ['selectall'], ['symbol', 'movie clip', 'Outer', 'center']], inner.doc).doc;
    const outer = doc.library!.find((i) => i.name === 'Outer')!;
    const deps = libraryDependencies(doc, [outer.id, 'nao-existe']);
    expect(deps.symbols.map((i) => i.name).sort()).toEqual(['Inner', 'Outer']);
    expect(deps.folders).toEqual([]);
    const f = createLibraryFolder(doc, undefined, 'Pasta');
    const inFolder = moveLibraryItem(f.doc, doc.library!.find((i) => i.name === 'Inner')!.id, f.id)!.doc;
    expect(libraryDependencies(inFolder, [f.id]).symbols.map((i) => i.name)).toEqual(['Inner']);
    expect(libraryDependencies(inFolder, [f.id]).folders.map((x) => x.name)).toEqual(['Pasta']);
  });

  it('cut e copy pedem seleção; paste e selectUnused sempre; a externa só abre e fecha pastas', () => {
    const doc = scene3();
    const one = [doc.library![0]!.id];
    expect(libraryCommands(doc, one).has('cut')).toBe(true);
    expect(libraryCommands(doc, one).has('copy')).toBe(true);
    expect(libraryCommands(doc, []).has('cut')).toBe(false);
    expect(libraryCommands(doc, []).has('paste')).toBe(true);
    expect(libraryCommands(doc, []).has('selectUnused')).toBe(true);
    expect([...libraryCommands(doc, one, { readOnly: true })]).toEqual([]);
  });
});

describe('item de fonte na Library', () => {
  const item = { kind: 'font' as const, id: 'media-1', name: 'Fonte A', family: 'Arial', font: 'Arial-BoldMT', style: 'Bold', fauxBold: false, fauxItalic: false, bitmapText: false, size: 12 };
  const doc: Doc = { ...createDocument('l.nfl'), media: [item] };

  it('item de fonte: linha "Font", sem Duplicate e Edit, Properties com um só', () => {
    expect(libraryRows(doc, USER_LIBRARY_SORT, '')).toMatchObject([{ id: 'media-1', kind: 'font', name: 'Fonte A', typeLabel: 'Font', useCount: 0 }]);
    const cmds = libraryCommands(doc, ['media-1']);
    expect(cmds.has('duplicate')).toBe(false);
    expect(cmds.has('edit')).toBe(false);
    expect(cmds.has('properties')).toBe(true);
    expect(cmds.has('rename')).toBe(true);
  });
});

describe('apagar bitmap com preenchimentos usando', () => {
  const item = (id: string, name: string): MediaItem => ({ kind: 'bitmap', id, name, width: 120, height: 80, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(1) } });
  const withBitmap = (id: string, x = 0): Shape => rectangleShape({ left: x, top: 0, right: x + 50, bottom: 50 }, bitmapFill({ mediaId: id, matrix: IDENTITY }), { color: '#000000', thickness: 1 });
  const fillsIn = (s: Shape) => s.edges.flatMap((e) => [e.left, e.right]).filter((f): f is Fill => !!f);

  /** O azulejo (media-1) e as faixas (media-2) pintam o desenho solto, um grupo, um Drawing Object e um símbolo da Library. */
  function scene(): Doc {
    const base = createDocument();
    const group: GroupElement = { kind: 'group', shape: withBitmap('media-1', 100), elements: [{ kind: 'group', shape: withBitmap('media-2', 200), elements: [] }] };
    const object: GroupElement = { kind: 'group', shape: withBitmap('media-1', 300), elements: [], drawingObject: true };
    const loose = mergeShapes(withBitmap('media-1'), withBitmap('media-2', 400));
    const symbol: SymbolItem = { id: 'symbol-1', name: 'Sym', symbolType: 'graphic', timeline: { name: 'Sym', layers: [{ ...base.timelines[0]!.layers[0]!, keyframes: [{ ...base.timelines[0]!.layers[0]!.keyframes[0]!, shape: withBitmap('media-1', 500) }] }] } };
    return { ...setFrameContent(base, 0, 0, { shape: loose, elements: [group, object] }), media: [item('media-1', 'azulejo.png'), item('media-2', 'faixas.png')], library: [symbol] };
  }

  it('apagar um bitmap troca os preenchimentos dele por sólido vermelho em cenas, símbolos e grupos', () => {
    const doc = scene();
    const before = JSON.stringify(doc);
    const { doc: after } = deleteLibraryItems(doc, ['media-1'])!;
    expect(JSON.stringify(doc)).toBe(before);
    expect(after.media!.map((m) => m.id)).toEqual(['media-2']);
    const content = frameContentAt(after, 0, 0)!;
    // Desenho solto: o azulejo vira vermelho, as faixas ficam.
    const kept = fillsIn(content.shape).filter((f) => f.bitmap);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.every((f) => f.bitmap!.mediaId === 'media-2')).toBe(true);
    expect(fillsIn(content.shape).some((f) => !f.bitmap && f.color === MISSING_BITMAP_FILL_COLOR)).toBe(true);
    expect(fillsIn(content.shape).some((f) => f.bitmap?.mediaId === 'media-1')).toBe(false);
    // Grupo, grupo dentro do grupo e Drawing Object.
    const [group, object] = content.elements;
    expect(fillsIn(group!.shape).every((f) => f.color === MISSING_BITMAP_FILL_COLOR && !f.bitmap)).toBe(true);
    expect(fillsIn(group!.elements[0]!.shape).every((f) => f.bitmap?.mediaId === 'media-2')).toBe(true);
    expect(object!.drawingObject).toBe(true);
    expect(fillsIn(object!.shape).every((f) => f.color === MISSING_BITMAP_FILL_COLOR && !f.bitmap)).toBe(true);
    // Símbolo da Library.
    expect(fillsIn(after.library![0]!.timeline.layers[0]!.keyframes[0]!.shape).every((f) => f.color === MISSING_BITMAP_FILL_COLOR && !f.bitmap)).toBe(true);
    // O traço e a geometria não mudam.
    expect(content.shape.edges.map((e) => e.seg)).toEqual(frameContentAt(doc, 0, 0)!.shape.edges.map((e) => e.seg));
    expect(content.shape.edges.map((e) => e.stroke)).toEqual(frameContentAt(doc, 0, 0)!.shape.edges.map((e) => e.stroke));
  });

  it('o mesmo documento quando nenhum preenchimento usa o bitmap apagado, e a Library vazia some', () => {
    const doc = scene();
    const unused: Doc = { ...doc, media: [...doc.media!, item('media-3', 'grade.png')] };
    const out = deleteLibraryItems(unused, ['media-3'])!.doc;
    expect(frameContentAt(out, 0, 0)!.shape).toBe(frameContentAt(unused, 0, 0)!.shape);
    expect(solidifyMissingFills(doc, new Set())).toBe(doc);
    expect(solidifyMissingFills(doc, new Set(['media-9']))).toBe(doc);
    // Apagar os dois deixa tudo vermelho.
    const gone = deleteLibraryItems(doc, ['media-1', 'media-2'])!.doc;
    expect(gone.media).toBeUndefined();
    expect(fillsIn(frameContentAt(gone, 0, 0)!.shape).every((f) => f.color === MISSING_BITMAP_FILL_COLOR && !f.bitmap)).toBe(true);
  });
});

describe('hachura de símbolo na Library', () => {
  const hatchItem = (id: string, name: string, base: Doc): SymbolItem => ({
    id,
    name,
    symbolType: 'graphic',
    hatch: true,
    timeline: { name, layers: [{ ...base.timelines[0]!.layers[0]!, keyframes: [{ ...base.timelines[0]!.layers[0]!.keyframes[0]!, shape: rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, { color: '#00ff00' }, null) }] }] },
  });
  const withHatch = (id: string, x = 0): Shape => rectangleShape({ left: x, top: 0, right: x + 50, bottom: 50 }, hatchFill({ source: { symbolId: id }, matrix: IDENTITY }), { color: '#000000', thickness: 1 });
  const presetHatch = (x: number): Shape => rectangleShape({ left: x, top: 0, right: x + 50, bottom: 50 }, hatchFill({ source: { preset: 'grid' }, matrix: IDENTITY, color: '#336699' }), null);
  const fillsIn = (s: Shape) => s.edges.flatMap((e) => [e.left, e.right]).filter((f): f is Fill => !!f);

  /** A hachura h1 pinta o desenho solto, um grupo, um Drawing Object e outro símbolo; h2 e uma pronta ficam para mostrar o que não muda. */
  function scene(): Doc {
    const base = createDocument();
    const group: GroupElement = { kind: 'group', shape: withHatch('sym-1', 100), elements: [{ kind: 'group', shape: withHatch('sym-2', 200), elements: [] }] };
    const object: GroupElement = { kind: 'group', shape: withHatch('sym-1', 300), elements: [], drawingObject: true };
    const loose = mergeShapes(mergeShapes(withHatch('sym-1'), withHatch('sym-2', 400)), presetHatch(600));
    const user: SymbolItem = {
      id: 'sym-3',
      name: 'Usuário',
      symbolType: 'movieClip',
      timeline: { name: 'Usuário', layers: [{ ...base.timelines[0]!.layers[0]!, keyframes: [{ ...base.timelines[0]!.layers[0]!.keyframes[0]!, shape: withHatch('sym-1', 500) }] }] },
    };
    return { ...setFrameContent(base, 0, 0, { shape: loose, elements: [group, object] }), library: [hatchItem('sym-1', 'Xadrez', base), hatchItem('sym-2', 'Tijolo', base), user] };
  }

  it('apagar um símbolo Hatch troca as hachuras dele por sólido vermelho em cenas, símbolos e grupos', () => {
    const doc = scene();
    const before = JSON.stringify(doc);
    const { doc: after } = deleteLibraryItems(doc, ['sym-1'])!;
    expect(JSON.stringify(doc)).toBe(before);
    expect(after.library!.map((i) => i.id)).toEqual(['sym-2', 'sym-3']);
    const content = frameContentAt(after, 0, 0)!;
    // Desenho solto: a hachura de sym-1 vira vermelho; a de sym-2 e a pronta ficam.
    const loose = fillsIn(content.shape);
    expect(loose.some((f) => !f.hatch && f.color === MISSING_BITMAP_FILL_COLOR)).toBe(true);
    expect(loose.some((f) => f.hatch && 'symbolId' in f.hatch.source && f.hatch.source.symbolId === 'sym-1')).toBe(false);
    expect(loose.some((f) => f.hatch && 'symbolId' in f.hatch.source && f.hatch.source.symbolId === 'sym-2')).toBe(true);
    expect(loose.some((f) => f.hatch && 'preset' in f.hatch.source)).toBe(true);
    // Grupo, grupo dentro do grupo e Drawing Object.
    const [group, object] = content.elements;
    expect(fillsIn(group!.shape).every((f) => f.color === MISSING_BITMAP_FILL_COLOR && !f.hatch)).toBe(true);
    expect(fillsIn(group!.elements[0]!.shape).every((f) => f.hatch !== undefined)).toBe(true);
    expect(object!.drawingObject).toBe(true);
    expect(fillsIn(object!.shape).every((f) => f.color === MISSING_BITMAP_FILL_COLOR && !f.hatch)).toBe(true);
    // Outro símbolo da Library.
    expect(fillsIn(after.library![1]!.timeline.layers[0]!.keyframes[0]!.shape).every((f) => f.color === MISSING_BITMAP_FILL_COLOR && !f.hatch)).toBe(true);
    // O traço e a geometria não mudam.
    expect(content.shape.edges.map((e) => e.seg)).toEqual(frameContentAt(doc, 0, 0)!.shape.edges.map((e) => e.seg));
    expect(content.shape.edges.map((e) => e.stroke)).toEqual(frameContentAt(doc, 0, 0)!.shape.edges.map((e) => e.stroke));
  });

  it('o mesmo documento quando nenhuma hachura usa o símbolo apagado', () => {
    const doc = scene();
    const withOther: Doc = { ...doc, library: [...doc.library!, hatchItem('sym-9', 'Solto', createDocument())] };
    const out = deleteLibraryItems(withOther, ['sym-9'])!.doc;
    expect(frameContentAt(out, 0, 0)!.shape).toBe(frameContentAt(withOther, 0, 0)!.shape);
    expect(solidifyMissingFills(doc, new Set(['sym-9']))).toBe(doc);
    // Apagar os dois símbolos deixa o que era hachura de símbolo todo vermelho, e a pronta fica.
    const gone = deleteLibraryItems(doc, ['sym-1', 'sym-2'])!.doc;
    expect(fillsIn(frameContentAt(gone, 0, 0)!.shape).filter((f) => !f.hatch && f.color === MISSING_BITMAP_FILL_COLOR).length).toBeGreaterThan(0);
    expect(fillsIn(frameContentAt(gone, 0, 0)!.shape).some((f) => f.hatch && 'preset' in f.hatch.source)).toBe(true);
    // O bitmap e o símbolo apagados juntos.
    const both: Doc = { ...doc, media: [{ kind: 'bitmap', id: 'media-1', name: 'a.png', width: 1, height: 1, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(1) } }] };
    expect(deleteLibraryItems(both, ['sym-1', 'media-1'])!.doc.media).toBeUndefined();
  });

  it('a hachura conta como uso do símbolo', () => {
    const doc = scene();
    const uses = libraryUseCounts(doc);
    // sym-1: desenho solto, grupo, Drawing Object e o símbolo sym-3; sym-2: desenho solto e grupo dentro do grupo.
    expect(uses.get('sym-1')).toBe(4);
    expect(uses.get('sym-2')).toBe(2);
    expect(uses.get('sym-3')).toBe(0);
    expect(libraryRows(doc, USER_LIBRARY_SORT, '').find((r) => r.id === 'sym-1')!.useCount).toBe(4);
    // Select Unused Items não pega o símbolo que só uma hachura usa; sym-3 (sem instância) fica sem uso.
    expect(unusedLibraryItems(doc)).toEqual(['sym-3']);
    const bare = { ...doc, timelines: createDocument().timelines };
    expect(unusedLibraryItems(bare).sort()).toEqual(['sym-1', 'sym-2', 'sym-3']);
    // E libraryDependencies de um símbolo que usa a hachura leva o símbolo da hachura.
    expect(libraryDependencies(doc, ['sym-3']).symbols.map((i) => i.id)).toEqual(['sym-1', 'sym-3']);
  });
});

describe('arrastar da Library', () => {
  it('libraryDragIds: pela linha de um item fora da seleção só ele, pela linha de um selecionado a seleção inteira na ordem dela, pelo preview só o item do preview', () => {
    const picked = ['b', 'c', 'a'];
    expect(libraryDragIds(picked, 'z', 'row')).toEqual(['z']);
    expect(libraryDragIds(picked, 'c', 'row')).toEqual(['b', 'c', 'a']);
    expect(libraryDragIds(picked, 'c', 'preview')).toEqual(['c']);
    expect(libraryDragIds(picked, 'z', 'preview')).toEqual(['z']);
    expect(libraryDragIds([], 'a', 'row')).toEqual(['a']);
    // Uma cópia: quem recebe pode mexer sem estragar a seleção do painel.
    expect(libraryDragIds(picked, 'a', 'row')).not.toBe(picked);
  });

  it('libraryDropStaysAtRoot: todos na raiz sim; algum numa pasta, inexistente ou nenhum não', () => {
    const doc = scene3();
    const folder = createLibraryFolder(doc, undefined, 'Pasta');
    const inFolder = moveLibraryItem(folder.doc, idOf(doc, 'beta'), folder.id)!.doc;
    const alfa = idOf(doc, 'Alfa');
    const beta = idOf(doc, 'beta');
    expect(libraryDropStaysAtRoot(inFolder, [alfa])).toBe(true);
    expect(libraryDropStaysAtRoot(inFolder, [alfa, idOf(doc, 'gama')])).toBe(true);
    // Uma pasta da raiz também mora na raiz.
    expect(libraryDropStaysAtRoot(inFolder, [folder.id])).toBe(true);
    expect(libraryDropStaysAtRoot(inFolder, [alfa, beta])).toBe(false);
    expect(libraryDropStaysAtRoot(inFolder, [alfa, 'nao-existe'])).toBe(false);
    expect(libraryDropStaysAtRoot(inFolder, [])).toBe(false);
    // Um bitmap solto na raiz.
    const withMedia: Doc = { ...doc, media: [{ kind: 'bitmap', id: 'media-1', name: 'a.png', width: 1, height: 1, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(1) } }] };
    expect(libraryDropStaysAtRoot(withMedia, ['media-1'])).toBe(true);
  });

  it('libraryDropStaysAtRoot não muta o documento', () => {
    const doc = deepFreeze(scene3());
    expect(() => libraryDropStaysAtRoot(doc, [idOf(doc, 'Alfa')])).not.toThrow();
  });
});

describe('vídeo embutido na Library', () => {
  const item = videoItem('media-1', 'spark.flv');
  const doc = resolveInstances(videoDoc([item, videoItem('media-2', 'sobra.flv')], [videoAt(item, translation(1, 1)), videoAt(item, translation(5, 5))]));

  it('vídeo na Library: Type Embedded Video, Use Count das instâncias, Duplicate desligado', () => {
    const rows = libraryRows(doc, { column: 'name', descending: false }, '');
    expect(rows.map((r) => [r.name, r.kind, r.typeLabel, r.useCount])).toEqual([
      ['sobra.flv', 'video', 'Embedded Video', 0],
      ['spark.flv', 'video', 'Embedded Video', 2],
    ]);
    const c = libraryCommands(doc, ['media-1']);
    expect(c.has('duplicate')).toBe(false);
    expect(c.has('edit')).toBe(false);
    expect(c.has('properties')).toBe(true);
    expect(c.has('rename')).toBe(true);
  });

  it('o vídeo usado não é item sem uso e o sem instância é', () => {
    expect(unusedLibraryItems(doc)).toEqual(['media-2']);
    expect(libraryDependencies(doc, ['media-1']).media.map((m) => m.id)).toEqual(['media-1']);
  });

  it('apagar o item tira as instâncias e apagar as instâncias deixa o item', () => {
    const gone = deleteLibraryItems(doc, ['media-1'])!;
    expect(gone.doc.media!.map((m) => m.id)).toEqual(['media-2']);
    expect(gone.doc.timelines[0]!.layers[0]!.keyframes[0]!.elements).toHaveLength(0);
  });
});

describe('Properties com vários itens', () => {
  it('libraryCommands: Properties habilitado com várias mídias e desabilitado com pasta', () => {
    const media = ['a', 'b'].map((id) => ({ kind: 'bitmap' as const, id, name: `${id}.png`, width: 1, height: 1, compression: 'lossless' as const, data: { format: 'lossless' as const, hasAlpha: true, zlib: new Uint8Array(1) } }));
    const folder = createLibraryFolder({ ...scene3(), media }, undefined, 'A');
    expect(libraryCommands(folder.doc, ['a', 'b']).has('properties')).toBe(true);
    expect(libraryCommands(folder.doc, ['a', idOf(folder.doc, 'Alfa')]).has('properties')).toBe(true);
    expect(libraryCommands(folder.doc, ['a', 'b', folder.id]).has('properties')).toBe(false);
  });
});

describe('apagar bitmap com traços usando', () => {
  it('apagar o bitmap deixa o traço vermelho, com a espessura e o estilo, em cenas, símbolos, grupos e Drawing Objects', () => {
    const item: MediaItem = { kind: 'bitmap', id: 'media-1', name: 'a.png', width: 4, height: 3, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(1) } };
    const stroke = { color: '#00000000', thickness: 8, pattern: { kind: 'dotted' as const, space: 3 }, bitmap: { mediaId: 'media-1', matrix: IDENTITY } };
    const shape = rectangleShape({ left: 0, top: 0, right: 40, bottom: 40 }, null, stroke);
    const base = createDocument();
    const group: GroupElement = { kind: 'group', shape, elements: [], drawingObject: true };
    const layer = base.timelines[0]!.layers[0]!;
    const symbol: SymbolItem = { id: 'symbol-1', name: 'Sym', symbolType: 'graphic', timeline: { name: 'Sym', layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape }] }] } };
    const doc: Doc = { ...setFrameContent(base, 0, 0, { shape, elements: [group] }), media: [item], library: [symbol] };
    const { doc: after } = deleteLibraryItems(doc, ['media-1'])!;
    const content = frameContentAt(after, 0, 0)!;
    for (const s of [content.shape, content.elements[0]!.shape, after.library![0]!.timeline.layers[0]!.keyframes[0]!.shape]) {
      for (const e of s.edges) expect(e.stroke).toEqual({ color: MISSING_BITMAP_FILL_COLOR, thickness: 8, pattern: stroke.pattern });
    }
  });
});

describe('Play do preview', () => {
  it('Play só com um som selecionado', () => {
    const sound: MediaItem = { kind: 'sound', id: 'media-1', name: 's.wav', rate: 2, bits: 16, stereo: false, sampleCount: 1, samples: new Uint8Array(2) };
    const doc: Doc = { ...scene3(), media: [sound] };
    expect(libraryCommands(doc, ['media-1']).has('play')).toBe(true);
    expect(libraryCommands(doc, ['media-1', idOf(doc, 'Alfa')]).has('play')).toBe(false);
    expect(libraryCommands(doc, [idOf(doc, 'Alfa')]).has('play')).toBe(false);
    expect(libraryCommands(doc, ['media-1'], { readOnly: true }).has('play')).toBe(false);
  });
});

describe('timelineDependencies', () => {
  it('leva símbolos aninhados, bitmaps, hachuras, fontes e o som dos keyframes', () => {
    const base = createDocument('x');
    const symbol = (id: string, elements: GroupElement[], shape: Shape = emptyShape()): SymbolItem => ({ id, name: id, symbolType: 'graphic', timeline: { name: id, layers: [{ ...base.timelines[0]!.layers[0]!, keyframes: [{ ...base.timelines[0]!.layers[0]!.keyframes[0]!, shape, elements }] }] } }) as unknown as SymbolItem;
    const instance = (symbolId: string): GroupElement => ({ kind: 'group', shape: emptyShape(), elements: [], instance: { symbolId, type: 'graphic' } });
    const inner = symbol('sym-2', [], rectangleShape({ left: 0, top: 0, right: 5, bottom: 5 }, bitmapFill({ mediaId: 'media-1', matrix: IDENTITY }), null));
    const hatched = symbol('sym-3', []);
    const outer = symbol('sym-1', [instance('sym-2')]);
    const unused = symbol('sym-4', []);
    const media = ['media-1', 'media-2', 'media-3'].map((id) => ({ kind: id === 'media-2' ? 'sound' : 'bitmap', id, name: id, width: 4, height: 4 })) as unknown as MediaItem[];
    const layer = outer.timeline.layers[0]!;
    const keyframe = { ...layer.keyframes[0]!, sound: { ...FACTORY_FRAME_SOUND, mediaId: 'media-2' }, elements: [instance('sym-1')], shape: rectangleShape({ left: 0, top: 0, right: 5, bottom: 5 }, hatchFill({ source: { symbolId: 'sym-3' }, matrix: IDENTITY }), null) };
    const doc: Doc = { ...base, library: [outer, inner, hatched, unused], media };
    const deps = timelineDependencies(doc, [{ name: 't', layers: [{ ...layer, keyframes: [keyframe] }] }]);
    expect(deps.symbols.map((s) => s.id)).toEqual(['sym-1', 'sym-2', 'sym-3']);
    expect(deps.media.map((m) => m.id)).toEqual(['media-1', 'media-2']);
  });
});
