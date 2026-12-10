// A Library do XFL: `<folders>` e `<symbols>` (o `Include` em LIBRARY/ e o DOMSymbolItem escrito no documento) como FlaSymbol e FlaFolderEntry, a mesma
// forma do .fla do original (o libraryFromFla só olha estas). Regras como no original. Nunca lança por conteúdo do item.
import type { FlaFolderEntry, FlaSymbolEntry } from '../fla/contents';
import type { FlaFontEntry } from '../fla/fontRecord';
import type { FlaPage } from '../fla/page';
import type { FlaMedia, FlaSymbol } from '../fla/tree';
import { decodeXmlBytes, parseXml, XML_LIMITS, type XmlElement } from '../xml';
import { attr, elementKids, kid } from './dom';
import { xflLibraryPath } from './container';
import type { XflExtraKind } from './elements';
import { readXflFonts } from './fonts';
import { readXflMedia } from './media';

/** O índice da Library que as instâncias usam ao ler os quadros. */
export interface XflItems {
  /**
   * O `n` (o mesmo de `FlaSymbolEntry.n` e de `FlaElement.libraryItem`) do item com esse nome (caminho inteiro, como em `libraryItemName`). Nome sem item cria, uma
   * vez por nome, o Movie Clip vazio do sucessor (FlaSymbol ok: false) e devolve o `n` dele; -1 quando a Library já está no teto (a instância cai e conta).
   */
  readonly itemOf: (name: string) => number;
  /** O `n` do bitmap da Library com esse nome (caminho inteiro); 0 = não existe. Nunca cria item: o sucessor não cria. */
  readonly bitmapOf: (name: string) => number;
}

export interface XflLibraryRead {
  /** Na ordem de `<symbols>`, os vazios criados depois, na ordem da primeira citação (lido ao vivo: as cenas ainda criam vazios depois de `readXflLibrary`). */
  readonly symbols: readonly FlaSymbol[];
  /** `<folders>` e as pastas criadas para caminhos sem DOMFolderItem, sem repetir (a mãe antes da filha). */
  readonly folders: readonly FlaFolderEntry[];
  /** Os bitmaps que abriram, na ordem de `<media>`. */
  readonly media: readonly FlaMedia[];
  /** Os itens de fonte na ordem do FlaTree (a mais nova primeiro = o inverso de `<fonts>`); a pasta que não coube no teto vai para a raiz. */
  readonly fonts: readonly FlaFontEntry[];
}

/** Os limites da Library (entrada hostil): o mesmo teto de entradas do contêiner. */
export const XFL_LIBRARY_LIMITS: { readonly maxItems: number } = { maxItems: 10_000 };

/** O caminho sem segmentos vazios ("A//B/" → "A/B"): o nome do item, o da instância e o da pasta passam por aqui para se acharem. */
const normalizePath = (path: string): string => path.split('/').filter((s) => s !== '').join('/');

/** "Pasta A/Pasta B/Inner" → { folder: "Pasta A/Pasta B", leaf: "Inner" }; sem barra, folder ''. */
export function splitItemPath(path: string): { readonly folder: string; readonly leaf: string } {
  const clean = normalizePath(path);
  const at = clean.lastIndexOf('/');
  return at < 0 ? { folder: '', leaf: clean } : { folder: clean.slice(0, at), leaf: clean.slice(at + 1) };
}

/** 0 Graphic, 1 Button, 2 Movie Clip (sem o atributo, ou outro valor). */
const symbolTypeOf = (item: XmlElement | undefined): 0 | 1 | 2 => {
  const type = attr(item, 'symbolType');
  return type === 'graphic' ? 0 : type === 'button' ? 1 : 2;
};

interface Candidate {
  readonly name: string; // caminho inteiro, normalizado
  readonly symbolType: 0 | 1 | 2;
  readonly stream: string;
  /** O DOMSymbolItem com a timeline; undefined = item que não abriu. */
  readonly item: XmlElement | undefined;
}

const emptyPage = (): FlaPage => ({ layers: [], currentFrame: 0, nextLayerNumber: 2, nextFolderNumber: 1, resynced: 0, guides: [] });

/** O nome do item pelo href, sem a pasta de `LIBRARY/` e sem o `.xml`. */
const nameOfHref = (href: string): string => normalizePath(href.replace(/\\/g, '/').replace(/\.xml$/i, ''));

/**
 * Lê `<folders>` e `<symbols>` do DOMDocument e os `Include` em LIBRARY/ por `file` (null = só o que está escrito no documento). Duas passadas: (1) lista os itens
 * (nome, tipo, onde está a timeline) e monta o índice nome → n (o último de dois com o mesmo nome vence; o outro conta `libraryItem`); (2) lê a timeline de cada item
 * com `readPage`, passando `items` para as instâncias de dentro. Cada arquivo de `Include` é decodificado e analisado UMA vez. Arquivo ausente, caminho com `..`, XML
 * inválido, raiz que não é DOMSymbolItem ou item sem DOMTimeline viram FlaSymbol ok: false com o nome; só o que `readPage` lança (a duração) sobe.
 */
export function readXflLibrary(
  root: XmlElement,
  file: ((name: string) => Uint8Array | null) | null,
  readPage: (timeline: XmlElement | undefined, items: XflItems) => FlaPage,
  count: (kind: XflExtraKind, n?: number) => void,
): { readonly library: XflLibraryRead; readonly items: XflItems } {
  const max = XFL_LIBRARY_LIMITS.maxItems;
  const mediaRead = readXflMedia(root, file, count);
  const parsed = new Map<string, XmlElement | null>();
  const openFile = (path: string): XmlElement | null => {
    // O leitor acha a entrada sem diferenciar caixa: a chave também, para variações de caixa não reparsearem o mesmo XML.
    const key = path.toLowerCase();
    if (parsed.has(key)) return parsed.get(key)!;
    let item: XmlElement | null = null;
    const bytes = file ? file(path) : null;
    if (bytes) {
      const text = decodeXmlBytes(bytes);
      const xml = text.ok ? parseXml(text.text, XML_LIMITS) : null;
      if (xml && xml.ok && xml.root.local === 'DOMSymbolItem') item = xml.root;
    }
    parsed.set(key, item);
    return item;
  };

  // Passada 1: os candidatos, na ordem de <symbols>.
  const listed = elementKids(kid(root, 'symbols'));
  if (listed.length > max) count('libraryItem', listed.length - max);
  const candidates: Candidate[] = [];
  for (const el of listed.slice(0, max)) {
    if (el.local === 'Include') {
      const href = attr(el, 'href') ?? '';
      const path = xflLibraryPath(href);
      const item = path === null ? null : openFile(path);
      const name = normalizePath(attr(item ?? undefined, 'name') ?? '') || nameOfHref(href);
      candidates.push({ name, symbolType: symbolTypeOf(item ?? undefined), stream: path ?? `LIBRARY/${href}`, item: item ?? undefined });
    } else if (el.local === 'DOMSymbolItem') {
      const name = normalizePath(attr(el, 'name') ?? '');
      candidates.push({ name, symbolType: symbolTypeOf(el), stream: `DOMDocument.xml#${name}`, item: el });
    }
    // Outro elemento de <symbols> (um item que o Flush não conhece) não é item.
  }
  // O último com o mesmo nome vence.
  const lastOf = new Map<string, number>();
  candidates.forEach((c, i) => lastOf.set(c.name, i));
  const survivors = candidates.filter((c, i) => lastOf.get(c.name) === i);
  if (survivors.length < candidates.length) count('libraryItem', candidates.length - survivors.length);

  const indexOf = new Map<string, number>();
  const entries: FlaSymbolEntry[] = survivors.map((c, i) => {
    const { folder, leaf } = splitItemPath(c.name);
    indexOf.set(c.name, i + 1);
    return { stream: c.stream, n: i + 1, name: leaf, symbolType: c.symbolType, folder, id: c.name };
  });
  const symbols: { entry: FlaSymbolEntry; page: FlaPage | null; ok: boolean }[] = entries.map((entry) => ({ entry, page: null, ok: false }));
  const ghosts: FlaSymbol[] = [];

  const items: XflItems = {
    itemOf(name) {
      const key = normalizePath(name);
      const known = indexOf.get(key);
      if (known !== undefined) return known;
      if (symbols.length + ghosts.length >= max) {
        count('libraryItem');
        return -1;
      }
      // Item que não existe: o sucessor põe um Movie Clip vazio com o nome na Library (e a instância fica, sem desenhar nada).
      const n = symbols.length + ghosts.length + 1;
      const { folder, leaf } = splitItemPath(key);
      ghosts.push({ ...emptyPage(), entry: { stream: `DOMDocument.xml#${key}`, n, name: leaf, symbolType: 2, folder, id: key }, ok: false });
      indexOf.set(key, n);
      return n;
    },
    bitmapOf: (name) => mediaRead.indexOf.get(normalizePath(name)) ?? 0,
  };

  // Passada 2: a timeline de cada item (as instâncias de dentro já acham os outros pelo índice completo).
  survivors.forEach((c, i) => {
    const timeline = kid(c.item, 'timeline');
    const dom = kid(timeline, 'DOMTimeline');
    if (!c.item || !dom) return;
    symbols[i]!.page = readPage(dom, items);
    symbols[i]!.ok = true;
  });

  // O item de fonte (DOMFontItem) entra na Library como o do original; os caracteres embutidos não são guardados.
  const fontItems = readXflFonts(root, count, max);

  const declared = elementKids(kid(root, 'folders'))
    .filter((f) => f.local === 'DOMFolderItem')
    .map((f) => normalizePath(attr(f, 'name') ?? ''));

  /** As pastas do documento e as dos caminhos dos itens (a mãe antes da filha), no teto de itens; o caminho que não coube sobe para a raiz. */
  const snapshot = (): { symbols: FlaSymbol[]; folders: FlaFolderEntry[]; media: FlaMedia[]; fonts: FlaFontEntry[] } => {
    const folders: FlaFolderEntry[] = [];
    const known = new Set<string>();
    const add = (path: string): void => {
      if (path === '' || known.has(path)) return;
      const chain: string[] = [];
      for (let p = path; p !== '' && !known.has(p); p = splitItemPath(p).folder) chain.push(p);
      for (const p of chain.reverse()) {
        if (folders.length >= max) return;
        known.add(p);
        const { folder, leaf } = splitItemPath(p);
        folders.push({ name: leaf, folder, id: p });
      }
    };
    declared.forEach(add);
    const all: FlaSymbol[] = [
      ...symbols.map((s): FlaSymbol => ({ ...(s.page ?? emptyPage()), entry: s.entry, ok: s.ok })),
      ...ghosts,
    ];
    all.forEach((s) => add(s.entry.folder));
    mediaRead.media.forEach((m) => add(m.entry.folder));
    fontItems.forEach((f) => add(f.folder));
    return {
      folders,
      symbols: all.map((s) => (s.entry.folder === '' || known.has(s.entry.folder) ? s : { ...s, entry: { ...s.entry, folder: '' } })),
      media: mediaRead.media.map((m) => (m.entry.folder === '' || known.has(m.entry.folder) ? m : { ...m, entry: { ...m.entry, folder: '' } })),
      fonts: [...fontItems].reverse().map((f) => (f.folder === '' || known.has(f.folder) ? f : { ...f, folder: '' })),
    };
  };

  const library: XflLibraryRead = {
    get symbols() {
      return snapshot().symbols;
    },
    get folders() {
      return snapshot().folders;
    },
    get media() {
      return snapshot().media;
    },
    get fonts() {
      return snapshot().fonts;
    },
  };
  return { library, items };
}
