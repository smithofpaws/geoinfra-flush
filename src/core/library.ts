// Organizar a Library: Duplicate, pastas, Symbol Properties, mover (com conflito), apagar, ordenar pelas colunas e buscar.
// Comportamento como o original. Código puro e imutável: nenhuma função muda o
// documento que recebe; `null` (ou `{ refused }`) quer dizer "nada muda, sem passo de Desfazer".

import { MISSING_BITMAP_FILL_COLOR } from './bitmapFill';
import type { Doc, FrameElement, Keyframe, LibraryFolder, MediaItem, SymbolItem, SymbolType, Timeline } from './document';
import { bitmapFillIds, hatchFillIds, withStrokePaint, type Fill, type Shape, type Stroke } from './shape';
import { fontSymbolRef, isFontSymbolRef, rewriteFontSymbolRuns } from './text/fontSymbol';
import { compareLibraryNames, libraryCountText, libraryOf, resolveInstances, SYMBOL_KIND_LABELS, symbolKindOf, withSymbolKind, type SymbolKind } from './symbol';
import { mapScreenTimelines, screenTimelines } from './screenTree';

/** Símbolo ou pasta: o que a seleção e os comandos da Library recebem pelo id. */
export type LibraryEntry =
  | { readonly kind: 'symbol'; readonly item: SymbolItem }
  | { readonly kind: 'folder'; readonly folder: LibraryFolder }
  /** Bitmap ou som do .fla (só exibir). */
  | { readonly kind: 'media'; readonly item: MediaItem };

export const mediaItemsOf = (doc: Doc): readonly MediaItem[] => doc.media ?? [];
export const libraryFoldersOf = (doc: Doc): readonly LibraryFolder[] => doc.libraryFolders ?? [];

export function findLibraryEntry(doc: Doc, id: string): LibraryEntry | undefined {
  const item = libraryOf(doc).find((i) => i.id === id);
  if (item) return { kind: 'symbol', item };
  const folder = libraryFoldersOf(doc).find((f) => f.id === id);
  if (folder) return { kind: 'folder', folder };
  const media = mediaItemsOf(doc).find((m) => m.id === id);
  return media ? { kind: 'media', item: media } : undefined;
}

/** Símbolos e pastas juntos ({ id, folder? }), para librarySelectionAfter. */
export function libraryEntries(doc: Doc): readonly { readonly id: string; readonly folder?: string }[] {
  return [...libraryOf(doc), ...libraryFoldersOf(doc), ...mediaItemsOf(doc)];
}

const entryName = (e: LibraryEntry): string => (e.kind === 'folder' ? e.folder.name : e.item.name);
const entryFolder = (e: LibraryEntry): string | undefined => (e.kind === 'folder' ? e.folder.folder : e.item.folder);

/** A pasta que contém `id` (undefined = raiz). */
const parentOf = (doc: Doc, id: string): string | undefined => {
  const e = findLibraryEntry(doc, id);
  return e ? entryFolder(e) : undefined;
};

/** "A/B/nome", como o original nomeia os itens (os probes). */
export function libraryPath(doc: Doc, id: string): string {
  const names: string[] = [];
  const seen = new Set<string>();
  let at: string | undefined = id;
  while (at !== undefined && !seen.has(at)) {
    seen.add(at);
    const e = findLibraryEntry(doc, at);
    if (!e) break;
    names.unshift(entryName(e));
    at = entryFolder(e);
  }
  return names.join('/');
}

/** `id` é a pasta `folderId` ou está dentro dela, em qualquer nível. */
export function isInsideFolder(doc: Doc, id: string, folderId: string): boolean {
  const seen = new Set<string>();
  let at: string | undefined = id;
  while (at !== undefined && !seen.has(at)) {
    if (at === folderId) return true;
    seen.add(at);
    at = parentOf(doc, at);
  }
  return false;
}

// ---- Nomes ----

/** Os itens (símbolos e pastas) que moram na pasta `folder` (undefined = raiz). */
function childrenOf(doc: Doc, folder: string | undefined): LibraryEntry[] {
  const out: LibraryEntry[] = [];
  for (const item of libraryOf(doc)) if (item.folder === folder) out.push({ kind: 'symbol', item });
  for (const f of libraryFoldersOf(doc)) if (f.folder === folder) out.push({ kind: 'folder', folder: f });
  for (const m of mediaItemsOf(doc)) if (m.folder === folder) out.push({ kind: 'media', item: m });
  return out;
}
const entryId = (e: LibraryEntry): string => (e.kind === 'folder' ? e.folder.id : e.item.id);

/** '' → 'empty'; outro item (símbolo ou pasta) na pasta `folder` com o mesmo nome sem maiúsculas → 'taken'; senão 'ok'. */
export function checkLibraryName(doc: Doc, folder: string | undefined, name: string, exceptId?: string): 'ok' | 'empty' | 'taken' {
  if (name === '') return 'empty';
  const lower = name.toLowerCase();
  return childrenOf(doc, folder).some((e) => entryId(e) !== exceptId && entryName(e).toLowerCase() === lower) ? 'taken' : 'ok';
}

/** O nome sugerido de uma cópia de `name` entre `taken` (minúsculas): sem o final " copy" / " copy N", o primeiro livre entre "<base> copy", "<base> copy 2"… */
export function suggestedCopyName(name: string, taken: ReadonlySet<string>): string {
  const base = name.replace(/ copy( \d+)?$/i, '');
  let candidate = `${base} copy`;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${base} copy ${n}`;
  return candidate;
}

const namesIn = (doc: Doc, folder: string | undefined): Set<string> => new Set(childrenOf(doc, folder).map((e) => entryName(e).toLowerCase()));

/** suggestedCopyName do símbolo `id` na pasta dele. */
export function suggestedDuplicateName(doc: Doc, id: string): string {
  const item = libraryOf(doc).find((i) => i.id === id);
  return suggestedCopyName(item?.name ?? '', namesIn(doc, item?.folder));
}

/** "untitled folder N", N = maior N entre os "untitled folder N" da pasta `folder` + 1. */
export function suggestedFolderName(doc: Doc, folder: string | undefined): string {
  let max = 0;
  for (const e of childrenOf(doc, folder)) {
    const m = /^untitled folder (\d+)$/i.exec(entryName(e));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `untitled folder ${max + 1}`;
}

/** Onde nasce a New Folder: a pasta que contém o último id de `selected` (símbolo ou pasta); raiz sem seleção. */
export function newItemFolder(doc: Doc, selected: readonly string[]): string | undefined {
  const last = selected.at(-1);
  return last === undefined ? undefined : parentOf(doc, last);
}

type Refused = { refused: 'empty' | 'taken' };

const withName = (item: SymbolItem, name: string): SymbolItem => ({ ...item, name, timeline: { ...item.timeline, name } });

/**
 * Renomear símbolo ou pasta: 'empty' e 'taken' (só na pasta dele) recusam; o mesmo nome, ou só outra caixa, → null (sem passo).
 * Símbolo: muda `name` e `timeline.name`; as instâncias seguem o id.
 */
export function renameLibraryItem(doc: Doc, id: string, name: string): { doc: Doc } | Refused | null {
  const e = findLibraryEntry(doc, id);
  if (!e) return null;
  const verdict = checkLibraryName(doc, entryFolder(e), name, id);
  if (verdict !== 'ok') return { refused: verdict };
  if (name.toLowerCase() === entryName(e).toLowerCase()) return null;
  if (e.kind === 'symbol') return { doc: { ...doc, library: libraryOf(doc).map((i) => (i.id === id ? withName(i, name) : i)) } };
  if (e.kind === 'media') {
    const renamed: Doc = { ...doc, media: mediaItemsOf(doc).map((m) => (m.id === id ? { ...m, name } : m)) };
    // O item de fonte é chamado por "Nome*" nos trechos: renomear reescreve as referências.
    return { doc: e.item.kind === 'font' ? rewriteFontSymbolRuns(renamed, fontSymbolRef(e.item), { postScript: `${name}*` }) : renamed };
  }
  return { doc: { ...doc, libraryFolders: libraryFoldersOf(doc).map((f) => (f.id === id ? { ...f, name } : f)) } };
}

// ---- Comandos ----

/** O id novo "<prefixo>-N" com o menor N maior que o de todos os ids desse molde. */
export function nextLibraryId(prefix: string, ids: readonly string[]): string {
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  const taken = ids.flatMap((i) => {
    const m = re.exec(i);
    return m ? [Number(m[1])] : [];
  });
  return `${prefix}-${Math.max(0, ...taken) + 1}`;
}

/**
 * Duplicate: um símbolo novo (id novo, `name`, o tipo `type` (o Hatch leva a marca), a mesma timeline com `name` novo, `folder` = a do original,
 * `modified` = `now` se dado) no fim de `library`. Nenhuma instância. Recusa 'empty'/'taken' (checkLibraryName na pasta do original).
 * null se `id` não é símbolo.
 */
export function duplicateSymbol(
  doc: Doc,
  id: string,
  opts: { name: string; type: SymbolKind },
  now?: number,
): { doc: Doc; id: string } | Refused | null {
  const item = libraryOf(doc).find((i) => i.id === id);
  if (!item) return null;
  const verdict = checkLibraryName(doc, item.folder, opts.name);
  if (verdict !== 'ok') return { refused: verdict };
  const copyId = nextLibraryId('sym', libraryOf(doc).map((i) => i.id));
  const copy: SymbolItem = withSymbolKind(
    {
      id: copyId,
      name: opts.name,
      symbolType: 'movieClip',
      timeline: { ...item.timeline, name: opts.name },
      ...(item.folder !== undefined ? { folder: item.folder } : {}),
      ...(now !== undefined ? { modified: now } : {}),
    },
    opts.type,
  );
  return { doc: { ...doc, library: [...libraryOf(doc), copy] }, id: copyId };
}

/** New Folder: a pasta `name` (padrão suggestedFolderName) em `folder`, fechada, no fim de `libraryFolders`. Não valida o nome dado. */
export function createLibraryFolder(doc: Doc, folder: string | undefined, name?: string): { doc: Doc; id: string } {
  const id = nextLibraryId('fld', libraryFoldersOf(doc).map((f) => f.id));
  const made: LibraryFolder = { id, name: name ?? suggestedFolderName(doc, folder), ...(folder !== undefined ? { folder } : {}) };
  return { doc: { ...doc, libraryFolders: [...libraryFoldersOf(doc), made] }, id };
}

/**
 * Symbol Properties: nome (como renameLibraryItem) e tipo do símbolo juntos. As instâncias mantêm `instance.type` e o conteúdo
 *. Recusa 'empty'/'taken'; null se nada muda (nome igual, ou só outra caixa, e o mesmo tipo) ou `id` não é símbolo.
 */
export function setSymbolProperties(doc: Doc, id: string, opts: { name: string; type: SymbolKind }): { doc: Doc } | Refused | null {
  const item = libraryOf(doc).find((i) => i.id === id);
  if (!item) return null;
  const verdict = checkLibraryName(doc, item.folder, opts.name, id);
  if (verdict !== 'ok') return { refused: verdict };
  const sameName = opts.name.toLowerCase() === item.name.toLowerCase();
  if (sameName && opts.type === symbolKindOf(item)) return null;
  // Só outra caixa no nome, com o tipo mudando: o nome fica (como no renomear).
  const renamed = sameName ? item : withName(item, opts.name);
  const next: SymbolItem = withSymbolKind(renamed, opts.type);
  return { doc: { ...doc, library: libraryOf(doc).map((i) => (i.id === id ? next : i)) } };
}

/** Abre (`true`) ou fecha as pastas `ids` que têm filhos e estão no outro estado; null se nenhuma muda. */
export function setFoldersExpanded(doc: Doc, ids: readonly string[], expanded: boolean): Doc | null {
  const wanted = new Set(ids);
  let changed = false;
  const folders = libraryFoldersOf(doc).map((f) => {
    if (!wanted.has(f.id) || !!f.expanded === expanded || childrenOf(doc, f.id).length === 0) return f;
    changed = true;
    if (expanded) return { ...f, expanded: true as const };
    const { expanded: _gone, ...closed } = f;
    return closed;
  });
  return changed ? { ...doc, libraryFolders: folders } : null;
}

/** Expand All / Collapse All: setFoldersExpanded de todas as pastas. */
export const setAllFoldersExpanded = (doc: Doc, expanded: boolean): Doc | null =>
  setFoldersExpanded(doc, libraryFoldersOf(doc).map((f) => f.id), expanded);

/** Os ids de `ids` cujo nome já existe em `target` (outro item, sem maiúsculas): a janela Resolve Library Conflict abre se houver algum. */
export function moveConflicts(doc: Doc, ids: readonly string[], target: string | undefined): string[] {
  const inTarget = childrenOf(doc, target);
  return ids.filter((id) => {
    const e = findLibraryEntry(doc, id);
    if (!e) return false;
    const lower = entryName(e).toLowerCase();
    return inTarget.some((o) => entryId(o) !== id && entryName(o).toLowerCase() === lower);
  });
}

// Percorre todas as listas de elementos (cenas e conteúdo dos símbolos), sem descer no conteúdo resolvido de uma instância.
function mapInstances(doc: Doc, fn: (e: FrameElement) => FrameElement): Doc {
  const mapList = (list: readonly FrameElement[]): readonly FrameElement[] => {
    let changed = false;
    const out = list.map((e) => {
      let r: FrameElement;
      if (e.instance) r = fn(e);
      else {
        const children = mapList(e.elements);
        r = children === e.elements ? e : { ...e, elements: children };
      }
      if (r !== e) changed = true;
      return r;
    });
    return changed ? out : list;
  };
  const mapTimeline = (t: Timeline): Timeline => {
    let changed = false;
    const layers = t.layers.map((l) => {
      let kChanged = false;
      const keyframes = l.keyframes.map((k): Keyframe => {
        const elements = mapList(k.elements);
        if (elements === k.elements) return k;
        kChanged = true;
        return { ...k, elements: [...elements] };
      });
      if (!kChanged) return l;
      changed = true;
      return { ...l, keyframes };
    });
    return changed ? { ...t, layers } : t;
  };
  const timelines = doc.timelines.map(mapTimeline);
  const library = doc.library?.map((i) => {
    const timeline = mapTimeline(i.timeline);
    return timeline === i.timeline ? i : { ...i, timeline };
  });
  const libraryChanged = !!library && library.some((i, k) => i !== doc.library![k]);
  // As telas guardadas também têm instâncias.
  const withScreens = mapScreenTimelines(doc, mapTimeline);
  if (!libraryChanged && !timelines.some((t, k) => t !== doc.timelines[k]) && withScreens === doc) return doc;
  return { ...withScreens, ...(library ? { library } : {}), timelines };
}

/** Toda instância de `from` (cenas e conteúdo dos símbolos, qualquer nível) passa a apontar para `to`, mantendo tipo, matriz, ponto e trava. Sem resolveInstances. */
export const repointInstances = (doc: Doc, from: string, to: string): Doc =>
  mapInstances(doc, (inst) => (inst.instance!.symbolId === from ? { ...inst, instance: { ...inst.instance!, symbolId: to } } : inst));

/**
 * Põe `id` na pasta `target` (undefined = raiz). null: já está lá, `target` é o próprio `id` ou fica dentro dele,
 * ou o Replace faria um símbolo conter a si mesmo. Com conflito de nome: 'keep' renomeia o movido para
 * suggestedCopyName(nome, nomes de `target`); 'replace' (dois símbolos) apaga o de `target` da Library, aponta as
 * instâncias dele (todas as cenas e símbolos, qualquer nível) para `id` mantendo `instance.type`, `matrix`, `pivot` e `locked`, e
 * resolveInstances; 'replace' com pasta de algum lado age como 'keep'. Não muta nada.
 */
export function moveLibraryItem(
  doc: Doc,
  id: string,
  target: string | undefined,
  conflict?: 'keep' | 'replace',
): { doc: Doc; id: string } | null {
  const e = findLibraryEntry(doc, id);
  if (!e || entryFolder(e) === target) return null;
  if (target !== undefined) {
    if (findLibraryEntry(doc, target)?.kind !== 'folder') return null;
    if (e.kind === 'folder' && isInsideFolder(doc, target, id)) return null;
  }
  const lower = entryName(e).toLowerCase();
  const other = childrenOf(doc, target).find((o) => entryId(o) !== id && entryName(o).toLowerCase() === lower);
  const place = (d: Doc, name: string): Doc => {
    if (e.kind === 'folder') {
      return { ...d, libraryFolders: libraryFoldersOf(d).map((f) => (f.id === id ? placeFolder(f, name, target) : f)) };
    }
    if (e.kind === 'media') return { ...d, media: mediaItemsOf(d).map((m) => (m.id === id ? placeMedia(m, name, target) : m)) };
    return { ...d, library: libraryOf(d).map((i) => (i.id === id ? placeSymbol(i, name, target) : i)) };
  };

  if (!other) return { doc: place(doc, entryName(e)), id };

  if (conflict === 'replace' && e.kind === 'symbol' && other.kind === 'symbol') {
    const gone = other.item.id;
    const { library: _old, ...rest } = doc;
    const remaining = libraryOf(doc).filter((i) => i.id !== gone);
    const repointed = repointInstances({ ...rest, library: remaining }, gone, id);
    try {
      return { doc: resolveInstances(place(repointed, entryName(e))), id };
    } catch {
      // O símbolo movido passaria a conter a si mesmo: o original não move.
      return null;
    }
  }
  const name = suggestedCopyName(entryName(e), namesIn(doc, target));
  return { doc: place(doc, name), id };
}

function placeFolder(f: LibraryFolder, name: string, target: string | undefined): LibraryFolder {
  const named = name === f.name ? f : { ...f, name };
  if (target !== undefined) return { ...named, folder: target };
  const { folder: _gone, ...root } = named;
  return root;
}
function placeMedia(item: MediaItem, name: string, target: string | undefined): MediaItem {
  const named = name === item.name ? item : { ...item, name };
  if (target !== undefined) return { ...named, folder: target };
  const { folder: _gone, ...root } = named;
  return root as MediaItem;
}
function placeSymbol(item: SymbolItem, name: string, target: string | undefined): SymbolItem {
  const named = name === item.name ? item : withName(item, name);
  if (target !== undefined) return { ...named, folder: target };
  const { folder: _gone, ...root } = named;
  return root;
}

/** O item que o preenchimento cita (o bitmap ou o símbolo da hachura); undefined num sólido ou num gradiente. */
const citedItem = (f: Fill | null): string | undefined => (f?.bitmap ? f.bitmap.mediaId : f?.hatch && 'symbolId' in f.hatch.source ? f.hatch.source.symbolId : undefined);

/** A forma com os preenchimentos de bitmap e de hachura (e os traços de bitmap) dos itens de `gone` trocados por sólido vermelho (um Fill novo por Fill de origem); a mesma forma se nenhum usa. */
function solidifyShape(shape: Shape, gone: ReadonlySet<string>): Shape {
  const goneFill = (f: Fill | null): boolean => {
    const id = citedItem(f);
    return id !== undefined && gone.has(id);
  };
  const goneStroke = (s: Stroke | null): boolean => !!s?.bitmap && gone.has(s.bitmap.mediaId);
  if (!shape.edges.some((e) => goneFill(e.left) || goneFill(e.right) || goneStroke(e.stroke))) return shape;
  const strokes = new Map<Stroke, Stroke>();
  const redStroke = (s: Stroke | null): Stroke | null => {
    if (!s || !goneStroke(s)) return s;
    let n = strokes.get(s);
    if (!n) strokes.set(s, (n = withStrokePaint(s, { color: MISSING_BITMAP_FILL_COLOR })));
    return n;
  };
  const fills = new Map<Fill, Fill>();
  const red = (f: Fill | null): Fill | null => {
    if (!f || !goneFill(f)) return f;
    let n = fills.get(f);
    if (!n) fills.set(f, (n = { color: MISSING_BITMAP_FILL_COLOR }));
    return n;
  };
  return { edges: shape.edges.map((e) => (goneFill(e.left) || goneFill(e.right) || goneStroke(e.stroke) ? { ...e, left: red(e.left), right: red(e.right), stroke: redStroke(e.stroke) } : e)) };
}

/**
 * Os preenchimentos de bitmap e de hachura cujo item (o bitmap ou o símbolo da hachura) está em `gone` viram sólido MISSING_BITMAP_FILL_COLOR (o que
 * o original faz na hora ao apagar o bitmap): o desenho solto e cada grupo ou Drawing Object, em cenas, telas e símbolos, sem descer no conteúdo
 * resolvido de uma instância. O mesmo documento se nada muda; a geometria e os traços não mudam.
 */
export function solidifyMissingFills(doc: Doc, gone: ReadonlySet<string>): Doc {
  if (gone.size === 0) return doc;
  const mapList = (list: readonly FrameElement[]): readonly FrameElement[] => {
    let changed = false;
    const out = list.map((e): FrameElement => {
      if (e.instance || e.bitmap || e.video) return e;
      const shape = solidifyShape(e.shape, gone);
      const children = mapList(e.elements);
      if (shape === e.shape && children === e.elements) return e;
      changed = true;
      return { ...e, shape, elements: children };
    });
    return changed ? out : list;
  };
  const mapTimeline = (t: Timeline): Timeline => {
    let changed = false;
    const layers = t.layers.map((l) => {
      let kChanged = false;
      const keyframes = l.keyframes.map((k): Keyframe => {
        const shape = solidifyShape(k.shape, gone);
        const elements = mapList(k.elements);
        if (shape === k.shape && elements === k.elements) return k;
        kChanged = true;
        return { ...k, shape, elements: [...elements] };
      });
      if (!kChanged) return l;
      changed = true;
      return { ...l, keyframes };
    });
    return changed ? { ...t, layers } : t;
  };
  const timelines = doc.timelines.map(mapTimeline);
  const library = doc.library?.map((i) => {
    const timeline = mapTimeline(i.timeline);
    return timeline === i.timeline ? i : { ...i, timeline };
  });
  const libraryChanged = !!library && library.some((i, k) => i !== doc.library![k]);
  const withScreens = mapScreenTimelines(doc, mapTimeline);
  if (!libraryChanged && !timelines.some((t, k) => t !== doc.timelines[k]) && withScreens === doc) return doc;
  return { ...withScreens, ...(library ? { library } : {}), timelines };
}

/**
 * Apaga os itens `ids` (pasta leva tudo o que tem dentro, qualquer nível) e as instâncias dos símbolos apagados em todo lugar
 * (resolveInstances, como deleteSymbol). Library ou libraryFolders vazias → sem a chave. `symbols`: os ids de símbolo apagados (para
 * selectionAfterSymbolDelete). null se nada existe.
 */
export function deleteLibraryItems(doc: Doc, ids: readonly string[]): { doc: Doc; symbols: readonly string[] } | null {
  const existing = ids.filter((id) => findLibraryEntry(doc, id));
  if (existing.length === 0) return null;
  const goneIds = new Set<string>();
  for (const e of libraryEntries(doc)) if (existing.some((id) => isInsideFolder(doc, e.id, id))) goneIds.add(e.id);
  const symbols = libraryOf(doc).filter((i) => goneIds.has(i.id)).map((i) => i.id);
  const { library: _l, libraryFolders: _f, media: _m, ...rest } = doc;
  const library = libraryOf(doc).filter((i) => !goneIds.has(i.id));
  const folders = libraryFoldersOf(doc).filter((f) => !goneIds.has(f.id));
  // O bitmap apagado leva as instâncias dele (resolveInstances tira o elemento de mídia que não existe).
  const media = mediaItemsOf(doc).filter((m) => !goneIds.has(m.id));
  const next: Doc = { ...rest, ...(library.length ? { library } : {}), ...(folders.length ? { libraryFolders: folders } : {}), ...(media.length ? { media } : {}) };
  // O preenchimento que usava um bitmap ou um símbolo de hachura apagado vira sólido vermelho na hora, no mesmo passo.
  const goneFills = new Set([...mediaItemsOf(doc).filter((m) => m.kind === 'bitmap' && goneIds.has(m.id)).map((m) => m.id), ...symbols]);
  return { doc: resolveInstances(solidifyMissingFills(next, goneFills)), symbols };
}

/** As pastas para a árvore da janela Move to: todas, cada nível por nome crescente, com a profundidade. */
export function libraryFolderTree(doc: Doc): { id: string; name: string; depth: number }[] {
  const out: { id: string; name: string; depth: number }[] = [];
  const walk = (parent: string | undefined, depth: number) => {
    const level = libraryFoldersOf(doc).filter((f) => f.folder === parent).sort((a, b) => compareLibraryNames(a.name, b.name) || a.id.localeCompare(b.id));
    for (const f of level) {
      out.push({ id: f.id, name: f.name, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(undefined, 0);
  return out;
}

// ---- A lista ----

export type LibraryColumn = 'name' | 'linkage' | 'useCount' | 'modified' | 'type';
/** Na ordem do original. */
export const LIBRARY_COLUMNS: readonly LibraryColumn[] = ['name', 'linkage', 'useCount', 'modified', 'type'];
export const LIBRARY_COLUMN_LABELS: Readonly<Record<LibraryColumn, string>> = {
  name: 'Name',
  linkage: 'Linkage',
  useCount: 'Use Count',
  modified: 'Date Modified',
  type: 'Type',
};
export interface LibrarySort {
  readonly column: LibraryColumn;
  readonly descending: boolean;
}
/** A ordem da área de trabalho do usuário: Name decrescente. */
export const USER_LIBRARY_SORT: LibrarySort = { column: 'name', descending: true };

/** Clique no cabeçalho: a mesma coluna inverte; outra coluna mantém o sentido. */
export const nextLibrarySort = (sort: LibrarySort, column: LibraryColumn): LibrarySort =>
  column === sort.column ? { column, descending: !sort.descending } : { column, descending: sort.descending };

/** Instâncias de cada símbolo (id → número): cenas, camadas, keyframes, grupos e conteúdo dos outros símbolos, sem descer em instâncias. */
export function libraryUseCounts(doc: Doc): ReadonlyMap<string, number> {
  const counts = new Map<string, number>([...libraryOf(doc).map((i) => [i.id, 0] as const), ...mediaItemsOf(doc).map((m) => [m.id, 0] as const)]);
  // O Use Count do item de fonte = os campos com a referência "Nome*".
  const fontByRef = new Map(mediaItemsOf(doc).flatMap((m) => (m.kind === 'font' ? [[fontSymbolRef(m), m.id] as const] : [])));
  const walk = (list: readonly FrameElement[]) => {
    for (const e of list) {
      if (e.text) {
        for (const ref of new Set(e.text.runs.map((r) => r.postScript))) {
          const id = fontByRef.get(ref);
          if (id !== undefined) counts.set(id, (counts.get(id) ?? 0) + 1);
        }
      } else if (e.bitmap) counts.set(e.bitmap.mediaId, (counts.get(e.bitmap.mediaId) ?? 0) + 1);
      else if (e.video) counts.set(e.video.mediaId, (counts.get(e.video.mediaId) ?? 0) + 1);
      else if (e.instance) counts.set(e.instance.symbolId, (counts.get(e.instance.symbolId) ?? 0) + 1);
      else {
        fills(e.shape);
        walk(e.elements);
      }
    }
  };
  // O preenchimento de bitmap e o de hachura contam como uso do item (uma vez por forma; o Use Count do original com preenchimento não foi conferido).
  const fills = (shape: Shape): void => [...bitmapFillIds(shape), ...hatchFillIds(shape)].forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1));
  const walkTimeline = (t: Timeline) => {
    for (const l of t.layers) {
      for (const k of l.keyframes) {
        // O som do keyframe conta um uso por keyframe.
        if (k.sound?.mediaId !== undefined) counts.set(k.sound.mediaId, (counts.get(k.sound.mediaId) ?? 0) + 1);
        fills(k.shape);
        walk(k.elements);
      }
    }
  };
  doc.timelines.forEach(walkTimeline);
  screenTimelines(doc).forEach(walkTimeline);
  libraryOf(doc).forEach((i) => walkTimeline(i.timeline));
  return counts;
}

export interface LibraryRow {
  readonly id: string;
  readonly kind: 'symbol' | 'folder' | 'bitmap' | 'sound' | 'font' | 'video';
  readonly name: string;
  /** Recuo: 0 na raiz; sempre 0 na busca. */
  readonly depth: number;
  readonly symbolType?: SymbolType;
  /** Símbolo Hatch (do Flush): o Kind é "Hatch" e o ícone, o próprio. Ausente = não. */
  readonly hatch?: true;
  /** Pasta: aberta (a busca não mostra triângulo). */
  readonly expanded?: boolean;
  /** Pasta com filhos: tem triângulo (só fora da busca). */
  readonly hasChildren?: boolean;
  /** Símbolo: Use Count (pasta: ausente, em branco). */
  readonly useCount?: number;
  /** Símbolo com data: segundos (pasta e símbolo sem data: ausente, em branco). */
  readonly modified?: number;
  /** 'Graphic' | 'Movie Clip' | 'Button' | 'Hatch' | 'Folder' | 'Bitmap' | 'Sound' | 'Font' | 'Embedded Video'. */
  readonly typeLabel: string;
}

const cmpNum = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * As linhas da lista. Sem busca: a árvore, cada nível ordenado por `sort`, os filhos de pasta aberta logo abaixo dela com depth + 1.
 * Com busca (texto não vazio): todos os itens cujo próprio nome contém `search` sem maiúsculas, em lista plana ordenada por `sort`.
 * Chaves: name e type por compareLibraryNames (o rótulo do tipo), linkage '' (tudo empata), useCount número (pasta 0), modified
 * segundos (sem data 0, pasta +Infinity); `descending` inverte a chave. Empate: compareLibraryNames(nome) crescente nos dois
 * sentidos, depois o id (diferença aceita 2).
 */
export function libraryRows(doc: Doc, sort: LibrarySort, search: string): LibraryRow[] {
  const uses = libraryUseCounts(doc);
  const label = (e: LibraryEntry): string => (e.kind === 'folder' ? 'Folder' : e.kind === 'media' ? (e.item.kind === 'bitmap' ? 'Bitmap' : e.item.kind === 'font' ? 'Font' : e.item.kind === 'video' ? 'Embedded Video' : 'Sound') : SYMBOL_KIND_LABELS[symbolKindOf(e.item)]);
  const useOf = (e: LibraryEntry): number => (e.kind === 'folder' || (e.kind === 'media' && e.item.kind === 'sound') ? 0 : (uses.get(e.item.id) ?? 0));
  const compare = (a: LibraryEntry, b: LibraryEntry): number => {
    let primary = 0;
    if (sort.column === 'name') primary = compareLibraryNames(entryName(a), entryName(b));
    else if (sort.column === 'type') primary = compareLibraryNames(label(a), label(b));
    else if (sort.column === 'useCount') primary = cmpNum(useOf(a), useOf(b));
    else if (sort.column === 'modified') primary = cmpNum(a.kind === 'folder' ? Infinity : a.kind === 'symbol' ? a.item.modified ?? 0 : 0, b.kind === 'folder' ? Infinity : b.kind === 'symbol' ? b.item.modified ?? 0 : 0);
    if (sort.descending) primary = -primary;
    return primary || compareLibraryNames(entryName(a), entryName(b)) || entryId(a).localeCompare(entryId(b));
  };
  const rowOf = (e: LibraryEntry, depth: number, tree: boolean): LibraryRow => {
    if (e.kind === 'folder') {
      const hasChildren = childrenOf(doc, e.folder.id).length > 0;
      return { id: e.folder.id, kind: 'folder', name: e.folder.name, depth, typeLabel: 'Folder', expanded: !!e.folder.expanded, ...(tree && hasChildren ? { hasChildren: true } : {}) };
    }
    if (e.kind === 'media') {
      const m = e.item;
      // A data de modificação dos itens do arquivo não foi decodificada (coluna em branco).
      return { id: m.id, kind: m.kind, name: m.name, depth, typeLabel: label(e), useCount: useOf(e) };
    }
    const i = e.item;
    return {
      id: i.id,
      kind: 'symbol',
      name: i.name,
      depth,
      symbolType: i.symbolType,
      ...(i.hatch ? { hatch: true as const } : {}),
      typeLabel: label(e),
      useCount: uses.get(i.id) ?? 0,
      ...(i.modified !== undefined ? { modified: i.modified } : {}),
    };
  };

  const needle = search.toLowerCase();
  if (needle !== '') {
    return libraryEntries(doc)
      .map((r) => findLibraryEntry(doc, r.id)!)
      .filter((e) => entryName(e).toLowerCase().includes(needle))
      .sort(compare)
      .map((e) => rowOf(e, 0, false));
  }
  const rows: LibraryRow[] = [];
  const known = new Set(libraryEntries(doc).map((e) => e.id));
  const walk = (parent: string | undefined, depth: number) => {
    // Um item cuja pasta não existe (arquivo estragado) aparece na raiz.
    const level = libraryEntries(doc)
      .filter((r) => (parent === undefined ? r.folder === undefined || !known.has(r.folder) : r.folder === parent))
      .map((r) => findLibraryEntry(doc, r.id)!)
      .sort(compare);
    for (const e of level) {
      rows.push(rowOf(e, depth, true));
      if (e.kind === 'folder' && e.folder.expanded) walk(e.folder.id, depth + 1);
    }
  };
  walk(undefined, 0);
  return rows;
}

/** Sem busca: libraryCountText(símbolos + pastas). Com busca: "0 items found", "1 item found", "N items found". */
export function libraryCountLabel(doc: Doc, search: string, found: number): string {
  if (search === '') return libraryCountText(libraryEntries(doc).length);
  return found === 1 ? '1 item found' : `${found} items found`;
}

/** "10/27/2026 9:23:54 PM" na hora local (M/D/AAAA h:mm:ss AM/PM). */
export function formatLibraryDate(seconds: number): string {
  const d = new Date(seconds * 1000);
  const h = d.getHours();
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()} ${h % 12 === 0 ? 12 : h % 12}:${two(d.getMinutes())}:${two(d.getSeconds())} ${h < 12 ? 'AM' : 'PM'}`;
}

/**
 * Clique numa linha: sem modificador, só ela; Ctrl alterna; Shift, o intervalo de `anchor` até `id` na ordem
 * de `rowIds` (não conferido). A lista volta na ordem dos cliques (o último é o "atual": preview, New Folder, Rename).
 */
export function clickLibraryRow(
  rowIds: readonly string[],
  selected: readonly string[],
  anchor: string | null,
  id: string,
  mods: { ctrl: boolean; shift: boolean },
): { selected: string[]; anchor: string | null } {
  if (mods.shift && anchor !== null && rowIds.includes(anchor) && rowIds.includes(id)) {
    const [a, b] = [rowIds.indexOf(anchor), rowIds.indexOf(id)];
    const range = rowIds.slice(Math.min(a, b), Math.max(a, b) + 1);
    return { selected: a <= b ? range : range.reverse(), anchor };
  }
  if (mods.ctrl) return { selected: selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id], anchor: id };
  return { selected: [id], anchor: id };
}

export type LibraryDragSource = 'row' | 'preview';

/**
 * Os itens que um arraste da Library leva, na ordem: pelo preview só `grabbed` (o item que ele mostra); pela linha, `selected` inteiro (a ordem em que
 * entraram na seleção) se `grabbed` está nele, senão só `grabbed` (o painel o seleciona sozinho no começo do arraste). Não confere existência.
 */
export function libraryDragIds(selected: readonly string[], grabbed: string, from: LibraryDragSource): string[] {
  return from === 'row' && selected.includes(grabbed) ? [...selected] : [grabbed];
}

/**
 * Soltar `ids` na área vazia da lista da própria Library sem nada a mover: true quando há ids, todos existem e todos já moram na raiz. O original não
 * muda nada mas grava uma linha Move Library Item por item.
 */
export function libraryDropStaysAtRoot(doc: Doc, ids: readonly string[]): boolean {
  return ids.length > 0 && ids.every((id) => {
    const e = findLibraryEntry(doc, id);
    return !!e && entryFolder(e) === undefined;
  });
}

/** A seleção depois de fechar pastas: sem os itens que deixaram de estar em `rowIds`. */
export function visibleSelection(rowIds: readonly string[], selected: readonly string[]): string[] {
  const shown = new Set(rowIds);
  return selected.filter((s) => shown.has(s));
}

export type LibraryCommand =
  | 'newFolder' | 'rename' | 'delete' | 'duplicate' | 'moveTo' | 'edit' | 'properties'
  | 'expandFolder' | 'collapseFolder' | 'expandAll' | 'collapseAll'
  /** Cut, Copy, Paste (menu do botão direito e atalhos) e Select Unused Items. */
  | 'cut' | 'copy' | 'paste' | 'selectUnused'
  /** Play e Stop do preview de um som. */
  | 'play';

/**
 * Os comandos habilitados com `selected` (menus do painel e do botão direito): rename sem 2+; duplicate só sem pasta e sem 2+; edit sem pasta nem mídia; properties sem pasta;
 * expandFolder/collapseFolder se alguma pasta selecionada com filhos muda; expandAll/collapseAll se alguma pasta com filhos muda;
 * play com um só item selecionado, um som; newFolder, delete e moveTo sempre (sem seleção não fazem nada).
 */
export function libraryCommands(doc: Doc, selected: readonly string[], opts?: { readOnly?: boolean }): ReadonlySet<LibraryCommand> {
  if (opts?.readOnly) {
    // A Library externa é só de leitura: só abrir e fechar pastas (external-item, external-panel-menu).
    const ro = new Set<LibraryCommand>();
    const folders = libraryFoldersOf(doc).map((f) => f.id);
    if (folders.some((id) => canToggleFolder(doc, id, true))) ro.add('expandAll');
    if (folders.some((id) => canToggleFolder(doc, id, false))) ro.add('collapseAll');
    return ro;
  }
  const out = new Set<LibraryCommand>(['newFolder', 'delete', 'moveTo', 'paste', 'selectUnused']);
  if (selected.some((id) => findLibraryEntry(doc, id))) out.add('cut').add('copy');
  const hasFolder = selected.some((id) => findLibraryEntry(doc, id)?.kind === 'folder');
  if (selected.length < 2) out.add('rename');
  // Mídia (bitmap, som) não duplica nem abre a edição; o Properties abre a janela dela, ou a de vários itens.
  const hasMedia = selected.some((id) => findLibraryEntry(doc, id)?.kind === 'media');
  if (!hasFolder && !hasMedia && selected.length < 2) out.add('duplicate');
  if (!hasFolder && !hasMedia) out.add('edit');
  if (!hasFolder) out.add('properties');
  if (selected.length === 1 && doc.media?.some((m) => m.id === selected[0] && m.kind === 'sound')) out.add('play');
  const canToggle = (ids: readonly string[], open: boolean): boolean => ids.some((id) => canToggleFolder(doc, id, open));
  const all = libraryFoldersOf(doc).map((f) => f.id);
  if (canToggle(selected, true)) out.add('expandFolder');
  if (canToggle(selected, false)) out.add('collapseFolder');
  if (canToggle(all, true)) out.add('expandAll');
  if (canToggle(all, false)) out.add('collapseAll');
  return out;
}

/** A pasta `id` tem filhos e está no outro estado (aberta quando `open` é false). */
function canToggleFolder(doc: Doc, id: string, open: boolean): boolean {
  const f = libraryFoldersOf(doc).find((x) => x.id === id);
  return !!f && !!f.expanded === !open && childrenOf(doc, f.id).length > 0;
}

// ---- dependências, itens sem uso ----

/** Os símbolos, bitmaps, vídeos e sons que a timeline `t` usa diretamente (instâncias, elementos de bitmap, preenchimentos de bitmap e de hachura, em qualquer grupo, e o som de cada keyframe). */
function directUses(t: Timeline): { symbols: Set<string>; media: Set<string>; fonts: Set<string> } {
  const symbols = new Set<string>();
  const media = new Set<string>();
  // As referências "Nome*" dos campos de texto (o item de fonte é chamado por elas).
  const fonts = new Set<string>();
  const walk = (list: readonly FrameElement[]): void => {
    for (const e of list) {
      if (e.text) e.text.runs.forEach((r) => isFontSymbolRef(r.postScript) && fonts.add(r.postScript));
      else if (e.bitmap) media.add(e.bitmap.mediaId);
      else if (e.video) media.add(e.video.mediaId);
      else if (e.instance) symbols.add(e.instance.symbolId);
      else {
        bitmapFillIds(e.shape).forEach((id) => media.add(id));
        hatchFillIds(e.shape).forEach((id) => symbols.add(id));
        walk(e.elements);
      }
    }
  };
  for (const l of t.layers) {
    for (const k of l.keyframes) {
      if (k.sound?.mediaId !== undefined) media.add(k.sound.mediaId);
      bitmapFillIds(k.shape).forEach((id) => media.add(id));
      hatchFillIds(k.shape).forEach((id) => symbols.add(id));
      walk(k.elements);
    }
  }
  return { symbols, media, fonts };
}

/**
 * Junta em `symbols` e `media` o que a visita de `ids` alcança: os símbolos (em qualquer profundidade), os bitmaps, vídeos, sons dos
 * keyframes e itens de fonte que eles usam.
 */
function symbolVisitor(doc: Doc): { symbols: Set<string>; media: Set<string>; visit: (id: string) => void; use: (t: Timeline) => void } {
  const symbols = new Set<string>();
  const media = new Set<string>();
  const byId = new Map(libraryOf(doc).map((i) => [i.id, i]));
  const use = (t: Timeline): void => {
    const uses = directUses(t);
    uses.media.forEach((m) => media.add(m));
    for (const m of mediaItemsOf(doc)) if (m.kind === 'font' && uses.fonts.has(fontSymbolRef(m))) media.add(m.id);
    uses.symbols.forEach(visit);
  };
  const visit = (id: string): void => {
    const item = byId.get(id);
    if (!item || symbols.has(id)) return;
    symbols.add(id);
    use(item.timeline);
  };
  return { symbols, media, visit, use };
}

/** Os símbolos (em qualquer profundidade) e as mídias que `timelines` usam, na ordem da Library. */
export function timelineDependencies(doc: Doc, timelines: readonly Timeline[]): { symbols: SymbolItem[]; media: MediaItem[] } {
  const found = symbolVisitor(doc);
  timelines.forEach(found.use);
  return { symbols: libraryOf(doc).filter((i) => found.symbols.has(i.id)), media: mediaItemsOf(doc).filter((m) => found.media.has(m.id)) };
}

/**
 * O que um Copy, Cut ou arrastar de `ids` leva junto: os próprios itens (símbolos, mídias, pastas), tudo o que mora dentro das
 * pastas escolhidas (qualquer nível) e, de cada símbolo levado, os símbolos das instâncias e os bitmaps das instâncias de bitmap de
 * todas as camadas e keyframes (qualquer profundidade, sem descer no conteúdo resolvido de uma instância), e os sons dos keyframes
 * do símbolo. Cada lista na ordem do documento. Ids que não existem são ignorados.
 */
export function libraryDependencies(doc: Doc, ids: readonly string[]): { symbols: SymbolItem[]; media: MediaItem[]; folders: LibraryFolder[] } {
  const chosen = ids.filter((id) => findLibraryEntry(doc, id));
  const taken = new Set<string>();
  for (const e of libraryEntries(doc)) if (chosen.some((id) => isInsideFolder(doc, e.id, id))) taken.add(e.id);
  const { symbols, media, visit } = symbolVisitor(doc);
  for (const id of taken) {
    const e = findLibraryEntry(doc, id)!;
    if (e.kind === 'symbol') visit(id);
    else if (e.kind === 'media') media.add(id);
  }
  return {
    symbols: libraryOf(doc).filter((i) => symbols.has(i.id)),
    media: mediaItemsOf(doc).filter((m) => media.has(m.id)),
    folders: libraryFoldersOf(doc).filter((f) => taken.has(f.id)),
  };
}

/**
 * Select Unused Items. Símbolos: os que nenhuma timeline de `doc.timelines` (todas as cenas, todas as camadas, inclusive guia e
 * escondida: não conferido) alcança por instância, descendo só pelos símbolos alcançados. Mídias: as sem nenhuma referência em nenhuma
 * timeline (cenas e todos os símbolos, alcançados ou não): bitmap usado só por símbolo sem uso conta como usado; o som usado por um
 * keyframe também. Pastas nunca. Na ordem de libraryEntries (o último é o "atual" do preview).
 */
export function unusedLibraryItems(doc: Doc): string[] {
  const reached = new Set<string>();
  const visit = (id: string): void => {
    const item = libraryOf(doc).find((i) => i.id === id);
    if (!item || reached.has(id)) return;
    reached.add(id);
    directUses(item.timeline).symbols.forEach(visit);
  };
  const referenced = new Set<string>();
  const refs = new Set<string>();
  for (const t of [...doc.timelines, ...screenTimelines(doc)]) {
    const uses = directUses(t);
    uses.symbols.forEach(visit);
    uses.media.forEach((m) => referenced.add(m));
    uses.fonts.forEach((r) => refs.add(r));
  }
  for (const i of libraryOf(doc)) {
    const uses = directUses(i.timeline);
    uses.media.forEach((m) => referenced.add(m));
    uses.fonts.forEach((r) => refs.add(r));
  }
  const out: string[] = [];
  for (const i of libraryOf(doc)) if (!reached.has(i.id)) out.push(i.id);
  for (const m of mediaItemsOf(doc)) if (m.kind === 'font' ? !refs.has(fontSymbolRef(m)) : !referenced.has(m.id)) out.push(m.id);
  return out;
}

/**
 * O Select Unused Items inteiro. Sem busca: `select` = unusedLibraryItems e `opened` = o documento com todas as pastas
 * fechadas que contêm (em qualquer nível) um item de `select` abertas (setFoldersExpanded), ou null se nenhuma abriu.
 * Com busca (`search` não vazio): só os de `select` que libraryRows(doc, sort, search) mostra, e `opened` null (a lista plana não tem pasta).
 */
export function selectUnusedPlan(doc: Doc, sort: LibrarySort, search: string): { select: string[]; opened: Doc | null } {
  const unused = unusedLibraryItems(doc);
  if (search !== '') {
    const shown = new Set(libraryRows(doc, sort, search).map((r) => r.id));
    return { select: unused.filter((id) => shown.has(id)), opened: null };
  }
  const hide = libraryFoldersOf(doc).filter((f) => !f.expanded && unused.some((id) => isInsideFolder(doc, id, f.id) && id !== f.id)).map((f) => f.id);
  return { select: unused, opened: setFoldersExpanded(doc, hide, true) };
}
