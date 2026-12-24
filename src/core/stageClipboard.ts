// Cut, Copy, Paste in Center, Paste in Place, Clear e Duplicate dos objetos do palco: a área de transferência do palco, o que cada
// comando muda e quando os itens do Edit habilitam. Como o original (cpo-*).
// Código puro e imutável: nenhuma função muda o que recebe; `null` quer dizer "nada muda, sem passo de Desfazer". Os quadros da Timeline têm a
// área de transferência deles (frameClipboard.ts).

import { bitmapElement, nextMediaId } from './bitmap';
import { isInterpolatedFrame, keyframeAt, frameContentAt, setFrameContent, type Doc, type FrameElement, type LibraryFolder, type MediaItem, type SymbolItem, type Timeline } from './document';
import type { Box, Point } from './geometry';
import { groupBounds, groupsOnly, hasShapeParts, placeFrameSelection, translateGroup } from './group';
import type { StepAction } from './historyPanel';
import type { ReplayOp } from './replayOp';
import { isFolder } from './layers';
import { findLibraryEntry, isInsideFolder, libraryDependencies, libraryFoldersOf, mediaItemsOf, nextLibraryId, repointInstances, suggestedCopyName } from './library';
import { commitStageSelection, deleteStageSelection } from './multiLayer';
import { floatingAtOffset, isMultiFrame, isMultiLayer, pastedSelection, placeStageSelection, stageParts, type PlacedSelection } from './selection';
import { bitmapFillIds, cleanupShape, hatchFillIds, mapFillIds, mergeShapes, shapeBounds, translateShape, type Shape } from './shape';
import { findSymbol, libraryOf, nextSymbolId, resolveInstances } from './symbol';
import { libraryInstanceElement, placeLibraryItem, symbolDependsOn, type PlaceResult } from './symbolEdit';

// ---- A área de transferência ----

/** O que o Copy e o Cut guardam: do programa, fora do documento, do arquivo e do Desfazer; sobrevive a New, Open e Close. Imutável. */
export interface StageClipboard {
  /** A parte solta copiada no estado de agora (floatingAtOffset + cleanupShape), fundida de baixo para cima quando vem de várias camadas; null = nenhuma. */
  readonly shape: Shape | null;
  /** Grupos, Drawing Objects e instâncias na ordem em que entram no topo da pilha: camada de baixo primeiro, dentro da camada a ordem da pilha. */
  readonly elements: readonly FrameElement[];
  /** Os símbolos de que as instâncias copiadas dependem (direta ou indiretamente), como estavam no Copy, na ordem da Library; [] sem instância. */
  readonly symbols: readonly SymbolItem[];
  /** Os bitmaps e vídeos das instâncias copiadas (também dentro dos símbolos levados), como estavam no Copy; [] sem bitmap. */
  readonly media: readonly MediaItem[];
  /** O documento de onde saiu (docSerial do App). */
  readonly source: number;
  /** Presente quando o Copy ou o Cut foi na Library. `elements` são então as instâncias dos símbolos levados como itens
   *  escolhidos (e os bitmaps escolhidos), com a matriz identidade (registro em (0,0)), na ordem da lista; `shape` null. */
  readonly library?: LibraryClip;
}

/** O que veio da Library num Copy ou Cut (ausente = cópia do palco). */
export interface LibraryClip {
  /** Os itens escolhidos que não estão dentro de outra pasta escolhida, na ordem da lista: chegam na raiz do destino. */
  readonly roots: readonly string[];
  /** As pastas levadas (as escolhidas e as de dentro delas), como estavam (ids da origem). */
  readonly folders: readonly LibraryFolder[];
}

/**
 * Copy Steps do painel History: os passos copiados, no lugar da cópia de objetos (e vice-versa). Do programa, fora do documento e do Desfazer.
 * O Paste in Center (Ctrl+V) repete os passos na seleção, no mesmo documento ou em outro.
 */
export interface StepsClipboard {
  readonly steps: readonly ReplayOp[];
  /** O documento de onde saiu (docSerial do App). */
  readonly source: number;
}
export type AnyClipboard = StageClipboard | StepsClipboard;
export const isStepsClipboard = (c: AnyClipboard | null): c is StepsClipboard => !!c && 'steps' in c;

/** A cópia vazia do Ctrl+C com a Subselection ativa: o Paste seguinte não cola nada. */
export const emptyClipboard = (source: number): StageClipboard => ({ shape: null, elements: [], symbols: [], media: [], source });

export const isEmptyClipboard = (c: StageClipboard): boolean => (!c.shape || c.shape.edges.length === 0) && c.elements.length === 0;

/** Os símbolos de que `elements` dependem, direta ou indiretamente, na ordem da Library. Uma instância não é percorrida por dentro (o conteúdo dela é o do símbolo). */
function dependencies(view: Doc, elements: readonly FrameElement[], loose: Shape | null = null): { symbols: SymbolItem[]; media: MediaItem[] } {
  const seen = new Set<string>();
  const seenMedia = new Set<string>();
  // O bitmap de um preenchimento também é dependência, e o símbolo de uma hachura (a forma solta copiada, a dos grupos e a dos keyframes dos símbolos levados).
  const fills = (shape: Shape): void => {
    bitmapFillIds(shape).forEach((id) => seenMedia.add(id));
    hatchFillIds(shape).forEach((id) => visitSymbol(id));
  };
  const visitList = (list: readonly FrameElement[]): void => {
    for (const e of list) {
      if (e.bitmap) seenMedia.add(e.bitmap.mediaId);
      else if (e.video) seenMedia.add(e.video.mediaId);
      else if (e.instance) visitSymbol(e.instance.symbolId);
      else {
        fills(e.shape);
        visitList(e.elements);
      }
    }
  };
  const visitSymbol = (id: string): void => {
    const item = findSymbol(view, id);
    if (!item || seen.has(id)) return;
    seen.add(id);
    for (const layer of item.timeline.layers) {
      for (const k of layer.keyframes) {
        fills(k.shape);
        visitList(k.elements);
      }
    }
  };
  if (loose) fills(loose);
  visitList(elements);
  return { symbols: libraryOf(view).filter((i) => seen.has(i.id)), media: (view.media ?? []).filter((m) => seenMedia.has(m.id)) };
}

/** Copy: as partes de stageParts(sel) da camada de baixo para a de cima. Não muda nada. */
export function copyStage(view: Doc, sel: PlacedSelection, source: number): StageClipboard {
  let shape: Shape | null = null;
  const elements: FrameElement[] = [];
  for (const part of [...stageParts(sel)].reverse()) {
    if (hasShapeParts(part.selection)) {
      const piece = cleanupShape(floatingAtOffset(part.selection.lifted));
      shape = shape ? mergeShapes(shape, piece) : piece;
    }
    const content = frameContentAt(view, part.layer, sel.frame);
    for (const i of part.selection.groups) if (content?.elements[i]) elements.push(content.elements[i]!);
  }
  const deps = dependencies(view, elements, shape);
  return { shape, elements, symbols: deps.symbols, media: deps.media, source };
}

/** A caixa sem traço do conteúdo copiado (shapeBounds da forma ∪ groupBounds de cada elemento); null se vazio. */
export function clipboardBox(c: StageClipboard): Box | null {
  let box: Box | null = c.shape ? shapeBounds(c.shape) : null;
  for (const e of c.elements) {
    const b = groupBounds(e);
    if (!b) continue;
    box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b;
  }
  return box;
}

/** O deslocamento do Paste in Center: o centro de `box` vai para `center`, no twip (meio twip para cima, como `quantize`). */
export function pasteOffset(box: Box, center: Point): Point {
  // A conta é em twips, com o epsilon do arredondamento do meio twip para cima (275,45 − 159,975 dá 115,47499… em ponto flutuante: o original dá 115,5).
  const twips = (v: number): number => Math.round(v * 20 + 1e-6) / 20;
  return [twips(center[0] - (box.minX + box.maxX) / 2), twips(center[1] - (box.minY + box.maxY) / 2)];
}

/** A camada `layer` recebe Paste no quadro `frame`: comum (não é pasta), visível, destravada e com keyframe em `frame`. */
export function pasteTargetOk(view: Doc, layer: number, frame: number): boolean {
  const l = view.timelines[0]!.layers[layer];
  return !!l && !isFolder(l) && l.visible && !l.locked && !!keyframeAt(l, frame) && !isInterpolatedFrame(l, frame);
}

// ---- Itens do Edit ----

export type StageClipboardLabel = 'Cut' | 'Copy' | 'Paste in Center' | 'Paste in Place' | 'Paste Special...' | 'Clear' | 'Duplicate' | 'Deselect All';
export interface StageClipboardMenuInput {
  selection: PlacedSelection | null;
  frame: number;
  /** A Subselection está ativa (a seleção da Selection fica guardada sem destaque). */
  subselection: boolean;
  clipboard: AnyClipboard | null;
  /** pasteTargetOk da camada atual (na edição no lugar, a do grupo). */
  pasteTarget: boolean;
  /** A área de transferência do sistema tem imagem (a cópia mais recente é de fora): Paste in Center e Paste Special habilitam, Paste in Place não. */
  systemImage?: boolean;
}

/**
 * Os itens habilitados: seleção no quadro e sem Subselection → Cut, Copy, Clear, Deselect All e (uma camada só) Duplicate; clipboard !== null e
 * pasteTarget → os três Paste.
 */
export function stageClipboardEnabled(input: StageClipboardMenuInput): ReadonlySet<StageClipboardLabel> {
  const out = new Set<StageClipboardLabel>();
  const sel = input.selection;
  if (sel && sel.frame === input.frame && !input.subselection) {
    out.add('Clear').add('Deselect All');
    // Com a seleção de vários quadros Cut e Copy também ficam desabilitados.
    if (!isMultiFrame(sel)) out.add('Cut').add('Copy');
    // Várias camadas: o Duplicate não foi como o original e fica desabilitado, como Arrange, Transform e Combine.
    if (!isMultiLayer(sel)) out.add('Duplicate');
  }
  // Com passos copiados só o Paste in Center vale, e sem depender de seleção nem de camada que receba (Ctrl+V sem seleção grava Paste).
  if (isStepsClipboard(input.clipboard)) {
    if (!isMultiFrame(sel)) out.add('Paste in Center');
  } else if (input.systemImage && input.pasteTarget && !isMultiFrame(sel)) {
    // A imagem de fora é mais nova que a área interna (a cópia interna limpa o sistema); o Paste in Place fica cinza.
    out.add('Paste in Center').add('Paste Special...');
  } else if (input.clipboard && input.pasteTarget && !isMultiFrame(sel)) out.add('Paste in Center').add('Paste in Place').add('Paste Special...');
  return out;
}

// ---- A Library no Paste ----

export type LibraryConflictChoice = 'keep' | 'replace';

/** Quem mora na pasta `folder` (undefined = raiz): o símbolo e a pasta que já usam `lower` como nome. */
function nameOwner(doc: Doc, library: readonly SymbolItem[], folder: string | undefined, lower: string): { symbol?: SymbolItem; folder: boolean } {
  return {
    symbol: library.find((i) => i.folder === folder && i.name.toLowerCase() === lower),
    // Bitmap ou som com o nome (tipos diferentes) também vira "<nome> copy" sem janela.
    folder: libraryFoldersOf(doc).some((f) => f.folder === folder && f.name.toLowerCase() === lower) || mediaItemsOf(doc).some((m) => m.folder === folder && m.name.toLowerCase() === lower),
  };
}

/**
 * As pastas levadas pelo Copy da Library (`clip.library.folders`) no destino. Mesmo documento: a que ainda existe fica e a apagada
 * (depois de um Cut) volta com o mesmo id, na pasta de antes se ela existe. Outro documento: cada pasta levada da raiz junta na pasta de mesmo
 * nome (sem maiúsculas) da raiz do destino, ou nasce nela (id novo, fechada); as de dentro idem dentro da correspondente. `map`: id da origem
 * → id no destino; `added`: as pastas que nasceram.
 */
function resolveFolders(doc: Doc, clip: StageClipboard, sameDocument: boolean): { doc: Doc; map: Map<string, string>; added: string[] } {
  const map = new Map<string, string>();
  const added: string[] = [];
  const carried = clip.library?.folders ?? [];
  if (carried.length === 0) return { doc, map, added };
  const carriedIds = new Set(carried.map((f) => f.id));
  let folders: LibraryFolder[] = [...libraryFoldersOf(doc)];
  // Os pais antes dos filhos.
  const ordered: LibraryFolder[] = [];
  const pending = [...carried];
  while (pending.length) {
    const k = pending.findIndex((f) => f.folder === undefined || !carriedIds.has(f.folder) || ordered.some((o) => o.id === f.folder));
    ordered.push(...pending.splice(k < 0 ? 0 : k, 1));
  }
  for (const f of ordered) {
    const parent =
      f.folder !== undefined && carriedIds.has(f.folder)
        ? map.get(f.folder)
        : sameDocument && f.folder !== undefined && folders.some((x) => x.id === f.folder)
          ? f.folder
          : undefined;
    if (sameDocument && folders.some((x) => x.id === f.id)) {
      map.set(f.id, f.id);
      continue;
    }
    if (!sameDocument) {
      const twin = folders.find((x) => x.folder === parent && x.name.toLowerCase() === f.name.toLowerCase());
      if (twin) {
        map.set(f.id, twin.id);
        continue;
      }
    }
    const id = sameDocument ? f.id : nextLibraryId('fld', folders.map((x) => x.id));
    folders = [...folders, { id, name: f.name, ...(parent !== undefined ? { folder: parent } : {}) }];
    map.set(f.id, id);
    added.push(id);
  }
  return { doc: added.length ? { ...doc, libraryFolders: folders } : doc, map, added };
}

/** A pasta de destino de um item que morava em `from`: a levada (mapa); sem pasta levada, a de antes no mesmo documento se ela ainda existe; senão a raiz. */
const folderFor = (doc: Doc, map: ReadonlyMap<string, string>, sameDocument: boolean, from: string | undefined): string | undefined =>
  from === undefined ? undefined : map.has(from) ? map.get(from) : sameDocument && libraryFoldersOf(doc).some((f) => f.id === from) ? from : undefined;

/** Os nomes dos símbolos de `clip` que abrem a janela Resolve Library Conflict em `doc` (nome igual ao de um símbolo da pasta de destino). [] = sem janela. */
export function pasteConflicts(doc: Doc, clip: StageClipboard, sameDocument: boolean): string[] {
  const folders = resolveFolders(doc, clip, sameDocument);
  const library = libraryOf(doc);
  const out: string[] = [];
  for (const s of clip.symbols) {
    if (sameDocument && library.some((i) => i.id === s.id)) continue;
    if (nameOwner(folders.doc, library, folderFor(folders.doc, folders.map, sameDocument, s.folder), s.name.toLowerCase()).symbol) out.push(s.name);
  }
  return out;
}

export type LibraryPasteVia = 'paste' | 'drop';

/**
 * Os nomes que abrem a Resolve Library Conflict ao pôr os itens de `clip` em `doc`: símbolo levado com o nome de um símbolo da
 * pasta onde ele cai (a raiz, ou a pasta do destino que corresponde à pasta levada). Com `via` 'drop', também a pasta levada da raiz
 * com o nome de uma pasta da raiz do destino; com 'paste' ela junta sem janela (
 * b-paste-folder). Mesmo documento: só o que não existe mais pelo id entra, então só ele pode conflitar. Sem `clip.library` é o pasteConflicts de hoje.
 */
export function libraryPasteConflicts(doc: Doc, clip: StageClipboard, sameDocument: boolean, via: LibraryPasteVia): string[] {
  const out = pasteConflicts(doc, clip, sameDocument);
  if (via === 'drop' && clip.library && !sameDocument) {
    for (const f of clip.library.folders) {
      if (f.folder !== undefined && clip.library.folders.some((o) => o.id === f.folder)) continue;
      if (libraryFoldersOf(doc).some((x) => x.folder === undefined && x.name.toLowerCase() === f.name.toLowerCase())) out.push(f.name);
    }
  }
  return out;
}

const remapElement = (e: FrameElement, ids: ReadonlyMap<string, string>): FrameElement => {
  if (e.bitmap) {
    const to = ids.get(e.bitmap.mediaId);
    return to !== undefined && to !== e.bitmap.mediaId ? { ...e, bitmap: { ...e.bitmap, mediaId: to } } : e;
  }
  if (e.video) {
    const to = ids.get(e.video.mediaId);
    return to !== undefined && to !== e.video.mediaId ? { ...e, video: { ...e.video, mediaId: to } } : e;
  }
  if (e.instance) {
    const to = ids.get(e.instance.symbolId);
    return to !== undefined && to !== e.instance.symbolId ? { ...e, instance: { ...e.instance, symbolId: to } } : e;
  }
  const children = e.elements.map((c) => remapElement(c, ids));
  // O grupo leva a forma dele (o preenchimento de bitmap e o de hachura apontam para o item do destino).
  const shape = mapFillIds(e.shape, ids);
  return shape !== e.shape || children.some((c, i) => c !== e.elements[i]) ? { ...e, shape, elements: children } : e;
};
const remapTimeline = (t: Timeline, ids: ReadonlyMap<string, string>): Timeline => ({
  ...t,
  layers: t.layers.map((l) => ({
    ...l,
    keyframes: l.keyframes.map((k) => {
      // O som do keyframe aponta para o item que ficou no destino (id novo noutro documento).
      const to = k.sound?.mediaId !== undefined ? ids.get(k.sound.mediaId) : undefined;
      return { ...k, ...(k.sound && to !== undefined && to !== k.sound.mediaId ? { sound: { ...k.sound, mediaId: to } } : {}), shape: mapFillIds(k.shape, ids), elements: k.elements.map((e) => remapElement(e, ids)) };
    }),
  })),
});

/**
 * Põe na Library de `doc` os bitmaps e sons de `clip` que faltam: no mesmo documento o que ainda existe (pelo id) fica e o apagado volta;
 * noutro documento entram com id novo (`nextMediaId`) e o mesmo nome (suggestedCopyName se o nome estiver ocupado na pasta de destino, sem a
 * janela de conflito: não como o original). Devolve o mapa id copiado → id no destino.
 */
function pasteMedia(doc: Doc, clip: StageClipboard, sameDocument: boolean, map: ReadonlyMap<string, string>): { doc: Doc; ids: ReadonlyMap<string, string>; added: string[] } {
  const ids = new Map<string, string>();
  const added: string[] = [];
  if (!clip.media || clip.media.length === 0) return { doc, ids, added };
  let media: MediaItem[] = [...(doc.media ?? [])];
  let changed = false;
  for (const m of clip.media) {
    if (sameDocument && media.some((x) => x.id === m.id)) {
      ids.set(m.id, m.id);
      continue;
    }
    const folder = folderFor(doc, map, sameDocument, m.folder);
    const taken = new Set([...libraryOf(doc).filter((i) => i.folder === folder).map((i) => i.name), ...libraryFoldersOf(doc).filter((f) => f.folder === folder).map((f) => f.name), ...media.filter((x) => x.folder === folder).map((x) => x.name)].map((n) => n.toLowerCase()));
    const name = taken.has(m.name.toLowerCase()) ? suggestedCopyName(m.name, taken) : m.name;
    const id = sameDocument && !media.some((x) => x.id === m.id) ? m.id : nextMediaId({ ...doc, media });
    const { folder: _old, ...bare } = m;
    media = [...media, { ...bare, id, name, ...(folder !== undefined ? { folder } : {}) } as MediaItem];
    ids.set(m.id, id);
    added.push(id);
    changed = true;
  }
  return { doc: changed ? { ...doc, media } : doc, ids, added };
}

/**
 * Põe na Library de `doc` os símbolos de `clip` que faltam, com as referências entre eles refeitas, e devolve o mapa id copiado → id no destino.
 * Mesmo documento: o que ainda existe (pelo id) fica; o apagado volta com o mesmo id (ocupado: id novo) na pasta de antes (ou na raiz). Outro
 * documento: id novo, na raiz. Nome igual ao de um símbolo da pasta de destino: 'keep' usa o do destino; 'replace' o troca pelo copiado (as
 * instâncias dele passam para o copiado, como o Replace do Move). Nome igual ao de uma pasta: o símbolo entra com suggestedCopyName.
 * resolveInstances no fim (lança com ciclo). Não muta nada.
 */
export function pasteSymbols(doc: Doc, clip: StageClipboard, sameDocument: boolean, choice: LibraryConflictChoice): { doc: Doc; ids: ReadonlyMap<string, string> } {
  const { doc: next, ids } = pasteLibraryItems(doc, clip, sameDocument, choice);
  return { doc: next, ids };
}

/**
 * Põe em `doc` os itens de `clip` e devolve o mapa id copiado → id no destino e os ids que entraram (pastas, mídias e símbolos novos).
 * Com `clip.library` (Copy na Library): cada pasta levada da raiz junta na de mesmo nome da raiz do destino (sem janela) ou nasce nela, e
 * cada símbolo ou mídia cai na pasta que corresponde à dele se ela foi levada, senão na raiz. Mesmo documento: só volta o que não existe
 * mais pelo id (depois de um Cut). Nome igual ao de um símbolo da pasta de destino: 'keep' usa o do destino, 'replace' o troca e repointa as
 * instâncias dele; nome de pasta ou de item de outro tipo, e mídia com nome repetido: suggestedCopyName, sem janela. resolveInstances no
 * fim (lança com ciclo). O mesmo `doc` volta se nada entrou nem foi trocado.
 */
export function pasteLibraryItems(
  doc: Doc,
  clip: StageClipboard,
  sameDocument: boolean,
  choice: LibraryConflictChoice,
): { doc: Doc; ids: ReadonlyMap<string, string>; added: readonly string[] } {
  const withFolders = resolveFolders(doc, clip, sameDocument);
  doc = withFolders.doc;
  const map = withFolders.map;
  // As mídias primeiro (as instâncias de bitmap, do palco e dos símbolos, passam a apontar para as do destino).
  const withMedia = pasteMedia(doc, clip, sameDocument, map);
  doc = withMedia.doc;
  const added: string[] = [...withFolders.added, ...withMedia.added];
  if (clip.symbols.length === 0) return { doc, ids: withMedia.ids, added };
  let library: SymbolItem[] = [...libraryOf(doc)];
  const ids = new Map<string, string>(withMedia.ids);
  const addedSymbols: string[] = [];
  const replaced: { from: string; to: string }[] = [];
  for (const s of clip.symbols) {
    if (sameDocument && library.some((i) => i.id === s.id)) {
      ids.set(s.id, s.id);
      continue;
    }
    const folder = folderFor(doc, map, sameDocument, s.folder);
    const owner = nameOwner(doc, library, folder, s.name.toLowerCase());
    let name = s.name;
    if (owner.symbol) {
      if (choice === 'keep') {
        ids.set(s.id, owner.symbol.id);
        continue;
      }
      const gone = owner.symbol.id;
      library = library.filter((i) => i.id !== gone);
      replaced.push({ from: gone, to: '' });
    } else if (owner.folder) {
      const taken = new Set([...library.filter((i) => i.folder === folder).map((i) => i.name), ...libraryFoldersOf(doc).filter((f) => f.folder === folder).map((f) => f.name)].map((n) => n.toLowerCase()));
      name = suggestedCopyName(s.name, taken);
    }
    const id = sameDocument && !library.some((i) => i.id === s.id) ? s.id : nextSymbolId(library);
    if (owner.symbol) replaced[replaced.length - 1]!.to = id;
    const { folder: _old, ...bare } = s;
    library.push({ ...bare, id, name, timeline: { ...s.timeline, name }, ...(folder !== undefined ? { folder } : {}) });
    addedSymbols.push(id);
    ids.set(s.id, id);
  }
  if (addedSymbols.length === 0 && replaced.length === 0) return { doc, ids, added };
  library = library.map((i) => (addedSymbols.includes(i.id) ? { ...i, timeline: remapTimeline(i.timeline, ids) } : i));
  let next: Doc = { ...doc, library };
  for (const r of replaced) next = repointInstances(next, r.from, r.to);
  return { doc: resolveInstances(next), ids, added: [...added, ...addedSymbols] };
}

// ---- Paste e Duplicate ----

export type PastePlacement = { kind: 'center'; center: Point } | { kind: 'place' } | { kind: 'offset'; by: Point };
export type PasteOutcome = { kind: 'pasted'; doc: Doc; selection: PlacedSelection } | { kind: 'cycle' };

/**
 * Paste: solta a seleção (commitStageSelection); põe na Library o que falta (pasteSymbols); a forma vira pastedSelection (o desenho solto do
 * destino e a forma deslocada, levantada: não corta o de baixo até soltar) e os elementos (instância com o id do mapa, translateGroup) vão
 * para o topo da pilha de `at`. Seleção: só a cópia, sem `pivot` nem `box`. O deslocamento sai da caixa do clipboard como copiado.
 * null = clipboard vazio ou camada que não recebe (pasteTargetOk). `host` (símbolo editado) → 'cycle' se alguma instância colada depende dele.
 */
export function pasteStage(
  view: Doc,
  sel: PlacedSelection | null,
  clip: StageClipboard,
  at: { layer: number; frame: number },
  placement: PastePlacement,
  opts: { sameDocument: boolean; choice: LibraryConflictChoice; host: string | null },
): PasteOutcome | null {
  if (isEmptyClipboard(clip) || !pasteTargetOk(view, at.layer, at.frame)) return null;
  const box = clipboardBox(clip);
  if (!box) return null;
  let [dx, dy]: Point = placement.kind === 'center' ? pasteOffset(box, placement.center) : placement.kind === 'offset' ? placement.by : [0, 0];
  const released = commitStageSelection(view, sel);
  let withSymbols: { doc: Doc; ids: ReadonlyMap<string, string> };
  try {
    withSymbols = pasteSymbols(released, clip, opts.sameDocument, opts.choice);
  } catch {
    return { kind: 'cycle' };
  }
  const { doc: base, ids } = withSymbols;
  if (opts.host !== null) {
    const inside = (list: readonly FrameElement[]): boolean => list.some((e) => (e.instance ? symbolDependsOn(base, ids.get(e.instance.symbolId) ?? e.instance.symbolId, opts.host!) : inside(e.elements)));
    if (inside(clip.elements)) return { kind: 'cycle' };
  }
  const content = frameContentAt(base, at.layer, at.frame)!;
  let remapped = clip.elements.map((e) => remapElement(e, ids));
  if (clip.library) {
    // O Paste in Center de um Copy da Library centra a caixa como ela fica no destino (depois do Don't replace e do Replace).
    let trial: Doc;
    try {
      trial = resolveInstances(setFrameContent(base, at.layer, at.frame, { shape: content.shape, elements: [...content.elements, ...remapped] }));
    } catch {
      return { kind: 'cycle' };
    }
    remapped = frameContentAt(trial, at.layer, at.frame)!.elements.slice(content.elements.length);
    if (placement.kind === 'center') {
      let landed: Box | null = null;
      for (const e of remapped) {
        const b = groupBounds(e);
        if (b) landed = landed ? { minX: Math.min(landed.minX, b.minX), minY: Math.min(landed.minY, b.minY), maxX: Math.max(landed.maxX, b.maxX), maxY: Math.max(landed.maxY, b.maxY) } : b;
      }
      if (landed) [dx, dy] = pasteOffset(landed, placement.center);
    }
  }
  const moved = remapped.map((placed) => (dx === 0 && dy === 0 ? placed : translateGroup(placed, dx, dy)));
  const elements = [...content.elements, ...moved];
  const groups = moved.map((_, i) => content.elements.length + i);
  const piece = clip.shape && clip.shape.edges.length ? translateShape(mapFillIds(clip.shape, ids), dx, dy) : null;
  let doc: Doc;
  try {
    doc = resolveInstances(setFrameContent(base, at.layer, at.frame, { shape: content.shape, elements }));
  } catch {
    return { kind: 'cycle' };
  }
  const lifted = piece ? pastedSelection(content.shape, piece) : groupsOnly(content.shape, groups).lifted;
  return { kind: 'pasted', doc, selection: placeFrameSelection(at, { lifted, groups }) };
}

/** Duplicate: copyStage + pasteStage na camada e no quadro da seleção com { kind: 'offset', by: [10, 10] }. null sem seleção ou com várias camadas. */
export function duplicateStage(view: Doc, sel: PlacedSelection): { doc: Doc; selection: PlacedSelection } | null {
  if (isMultiLayer(sel)) return null;
  const clip = copyStage(view, sel, 0);
  const out = pasteStage(view, sel, clip, { layer: sel.layer, frame: sel.frame }, { kind: 'offset', by: [10, 10] }, { sameDocument: true, choice: 'keep', host: null });
  return out && out.kind === 'pasted' ? { doc: out.doc, selection: out.selection } : null;
}

// ---- O comando inteiro ----

export type StageClipboardCommand = 'cut' | 'copy' | 'pasteInCenter' | 'pasteInPlace' | 'clear' | 'duplicate';
export interface StageClipboardState {
  /** O documento das ferramentas: o focado na edição no lugar, a vista na edição de símbolo. */
  view: Doc;
  selection: PlacedSelection | null;
  /** A camada atual do palco (stageLayer(scope, layers.current)) e o quadro atual. */
  layer: number;
  frame: number;
  /** Na edição no lugar de um grupo a camada atual não muda. */
  inScope: boolean;
}
export interface StageClipboardOptions {
  source: number;
  /** Centro da vista (StageApi.viewCenter); null → o Paste in Center não faz nada. */
  center: Point | null;
  subselection: boolean;
  /** 'key' = atalho: com a Subselection o Ctrl+C ainda grava a cópia vazia; 'menu' segue a habilitação. */
  via: 'menu' | 'key';
  /** Resposta da janela de conflito; ausente com conflito → plano 'conflict'. */
  choice?: LibraryConflictChoice;
  host: string | null;
  /** Idem StageClipboardMenuInput.systemImage; com true o Paste in Place é null (desabilitado). */
  systemImage?: boolean;
}
export type StageClipboardPlan =
  /** Grave `action` (estado de ANTES), ponha `doc` (o próprio `view` se não mudou), `selection` e, se não null, a camada atual `current`; guarde `clipboard` quando presente. */
  | { kind: 'step'; action: StepAction; doc: Doc; selection: PlacedSelection | null; current: number | null; clipboard?: StageClipboard }
  /** O Paste esbarrou em nome repetido: o App abre a janela e chama de novo com `choice`. Nada muda, sem passo. */
  | { kind: 'conflict'; names: readonly string[] }
  /** O aviso de ciclo; nada muda, sem passo. */
  | { kind: 'cycle' }
  /** Ctrl+V com passos copiados: o App repete `steps` na seleção (runReplay) numa linha Paste. */
  | { kind: 'replaySteps'; steps: readonly ReplayOp[] };

const LABELS: Readonly<Record<StageClipboardCommand, StageClipboardLabel>> = {
  cut: 'Cut',
  copy: 'Copy',
  pasteInCenter: 'Paste in Center',
  pasteInPlace: 'Paste in Place',
  clear: 'Clear',
  duplicate: 'Duplicate',
};
const ACTIONS: Readonly<Record<StageClipboardCommand, StepAction>> = {
  cut: 'edit.cut',
  copy: 'edit.copy',
  pasteInCenter: 'edit.pasteInCenter',
  pasteInPlace: 'edit.pasteInPlace',
  clear: 'edit.clear',
  duplicate: 'edit.duplicate',
};

/**
 * null = nada (desabilitado, clipboard vazio, sem seleção), sem passo.
 * - copy: 'edit.copy'; doc e seleção iguais (com várias camadas e !inScope, a seleção é recolocada com a principal na camada nova e current = a
 *   de maior índice com parte); clipboard = copyStage, ou emptyClipboard com subselection && via 'key'.
 * - cut: 'edit.cut'; doc = deleteStageSelection; selection null; current null; clipboard = copyStage.
 * - clear: 'edit.clear'; doc = deleteStageSelection; selection null; clipboard ausente.
 * - pasteInCenter / pasteInPlace: pasteStage em (layer, frame); clipboard ausente.
 * - duplicate: duplicateStage; clipboard ausente.
 */
export function planStageClipboard(state: StageClipboardState, command: StageClipboardCommand, clipboard: AnyClipboard | null, opts: StageClipboardOptions): StageClipboardPlan | null {
  const { view, selection } = state;
  const enabled = stageClipboardEnabled({ selection, frame: state.frame, subselection: opts.subselection, clipboard, pasteTarget: pasteTargetOk(view, state.layer, state.frame), ...(opts.systemImage ? { systemImage: true } : {}) });
  // Subselection: o menu fica desabilitado, mas o Ctrl+C grava a linha Copy e deixa uma cópia vazia.
  if (command === 'copy' && opts.subselection && opts.via === 'key') {
    if (!selection || selection.frame !== state.frame) return null;
    return { kind: 'step', action: 'edit.copy', doc: view, selection, current: null, clipboard: emptyClipboard(opts.source) };
  }
  if (!enabled.has(LABELS[command])) return null;
  if (isStepsClipboard(clipboard) && (command === 'pasteInCenter' || command === 'pasteInPlace')) return command === 'pasteInCenter' ? { kind: 'replaySteps', steps: clipboard.steps } : null;
  const action = ACTIONS[command];
  switch (command) {
    case 'copy': {
      const clip = copyStage(view, selection!, opts.source);
      const parts = stageParts(selection);
      if (parts.length > 1 && !state.inScope) {
        const lowest = Math.max(...parts.map((p) => p.layer));
        const again = placeStageSelection(selection!.frame, parts, lowest);
        return { kind: 'step', action, doc: view, selection: again, current: lowest, clipboard: clip };
      }
      return { kind: 'step', action, doc: view, selection, current: null, clipboard: clip };
    }
    case 'cut':
      return { kind: 'step', action, doc: deleteStageSelection(view, selection!), selection: null, current: null, clipboard: copyStage(view, selection!, opts.source) };
    case 'clear':
      return { kind: 'step', action, doc: deleteStageSelection(view, selection!), selection: null, current: null };
    case 'duplicate': {
      const out = duplicateStage(view, selection!);
      return out ? { kind: 'step', action, doc: out.doc, selection: out.selection, current: null } : null;
    }
    case 'pasteInCenter':
    case 'pasteInPlace': {
      if (!clipboard || isStepsClipboard(clipboard) || isEmptyClipboard(clipboard)) return null;
      if (command === 'pasteInCenter' && !opts.center) return null;
      const sameDocument = clipboard.source === opts.source;
      if (!opts.choice) {
        const names = libraryPasteConflicts(view, clipboard, sameDocument, 'paste');
        if (names.length) return { kind: 'conflict', names };
      }
      const placement: PastePlacement = command === 'pasteInCenter' ? { kind: 'center', center: opts.center! } : { kind: 'place' };
      const out = pasteStage(view, selection, clipboard, { layer: state.layer, frame: state.frame }, placement, { sameDocument, choice: opts.choice ?? 'keep', host: opts.host });
      if (!out) return null;
      return out.kind === 'cycle' ? { kind: 'cycle' } : { kind: 'step', action, doc: out.doc, selection: out.selection, current: null };
    }
  }
}

// ---- Cut, Copy e Paste de itens da Library ----

/**
 * Copy de itens da Library de `doc` (o documento do painel; `source` = o id de sessão dele, ou o da Library externa):
 * symbols/media = libraryDependencies(doc, ids); library = { roots, folders }; elements = uma instância (libraryInstanceElement) de
 * cada símbolo escolhido ou de dentro de pasta escolhida e um bitmapElement de cada bitmap escolhido, sem deslocamento. null se
 * nenhum id existe. Não muda nada.
 */
export function copyLibraryItems(doc: Doc, ids: readonly string[], source: number): StageClipboard | null {
  const chosen = ids.filter((id, k) => findLibraryEntry(doc, id) && ids.indexOf(id) === k);
  if (chosen.length === 0) return null;
  const deps = libraryDependencies(doc, chosen);
  const roots = chosen.filter((id) => !chosen.some((o) => o !== id && findLibraryEntry(doc, o)?.kind === 'folder' && isInsideFolder(doc, id, o)));
  const elements: FrameElement[] = [];
  const seen = new Set<string>();
  const add = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const e = findLibraryEntry(doc, id)!;
    if (e.kind === 'symbol') elements.push(libraryInstanceElement(e.item));
    else if (e.kind === 'media' && e.item.kind === 'bitmap') elements.push(bitmapElement(e.item));
  };
  for (const id of chosen) {
    const e = findLibraryEntry(doc, id)!;
    if (e.kind !== 'folder') add(id);
    else {
      for (const i of libraryOf(doc)) if (isInsideFolder(doc, i.id, id)) add(i.id);
      for (const m of mediaItemsOf(doc)) if (isInsideFolder(doc, m.id, id)) add(m.id);
    }
  }
  return { shape: null, elements, symbols: deps.symbols, media: deps.media, source, library: { roots, folders: deps.folders } };
}

export type LibraryClipboardCommand = 'cut' | 'copy' | 'paste' | 'pasteItems';
export type LibraryClipboardPlan =
  /** Copy: só guarda a cópia; nenhum passo, nada muda. */
  | { kind: 'clipboard'; clipboard: StageClipboard }
  /** Cut: o App guarda `clipboard` e apaga `ids` pelo caminho do Delete (symbolActions.deleteItems com a ação 'library.cut'). */
  | { kind: 'cut'; clipboard: StageClipboard; ids: readonly string[] }
  /** Paste com instância (o planStageClipboard 'pasteInCenter' com a cópia da Library): passo 'edit.pasteInCenter'. */
  | Extract<StageClipboardPlan, { kind: 'step' }>
  /** Só os itens (Ctrl+V na lista; Paste do menu sem palco que receba): passo 'library.paste' antes de pôr `doc`. */
  | { kind: 'items'; action: 'library.paste'; doc: Doc; added: readonly string[] }
  | { kind: 'conflict'; names: readonly string[] }
  | { kind: 'cycle' };

/**
 * O comando de Cut, Copy e Paste da Library de um painel. `doc` = a vista do documento do painel; `selected` = a seleção da
 * Library dele; `opts.target` = o id de sessão dele. `stage` = o estado do palco quando o painel mostra o documento da frente (null:
 * de trás, ou nenhum palco). null = nada (sem seleção no cut/copy, área de transferência vazia, nada novo para colar).
 * - copy: copyLibraryItems → 'clipboard'. cut: copyLibraryItems → 'cut' (os ids que existem).
 * - paste (menu do botão direito): com `stage`, elementos na cópia e pasteTargetOk → o plano de planStageClipboard('pasteInCenter')
 *   com `center` (conflito → 'conflict', ciclo → 'cycle'); senão cai em pasteItems.
 * - pasteItems (Ctrl+V na lista): conflito sem `choice` → 'conflict'; pasteLibraryItems; nada entrou nem foi trocado → null; ciclo → 'cycle'.
 */
export function planLibraryClipboard(
  command: LibraryClipboardCommand,
  doc: Doc,
  selected: readonly string[],
  clipboard: StageClipboard | null,
  opts: { target: number; choice?: LibraryConflictChoice; host: string | null; stage: StageClipboardState | null; center: Point | null; subselection: boolean },
): LibraryClipboardPlan | null {
  if (command === 'copy' || command === 'cut') {
    const clip = copyLibraryItems(doc, selected, opts.target);
    if (!clip) return null;
    return command === 'copy' ? { kind: 'clipboard', clipboard: clip } : { kind: 'cut', clipboard: clip, ids: selected.filter((id) => findLibraryEntry(doc, id)) };
  }
  if (!clipboard || !clipboard.library) return null;
  if (command === 'paste' && opts.stage && clipboard.elements.length > 0 && pasteTargetOk(opts.stage.view, opts.stage.layer, opts.stage.frame)) {
    const plan = planStageClipboard(opts.stage, 'pasteInCenter', clipboard, { source: opts.target, center: opts.center, subselection: opts.subselection, via: 'menu', ...(opts.choice ? { choice: opts.choice } : {}), host: opts.host });
    // Cópia de objetos da Library: nunca é a de passos.
    return plan?.kind === 'replaySteps' ? null : plan;
  }
  const sameDocument = clipboard.source === opts.target;
  if (!opts.choice) {
    const names = libraryPasteConflicts(doc, clipboard, sameDocument, 'paste');
    if (names.length) return { kind: 'conflict', names };
  }
  try {
    const out = pasteLibraryItems(doc, clipboard, sameDocument, opts.choice ?? 'keep');
    return out.doc === doc ? null : { kind: 'items', action: 'library.paste', doc: out.doc, added: out.added };
  } catch {
    return { kind: 'cycle' };
  }
}

/**
 * Soltar `ids` de uma Library (`source`, id `sourceId`) na lista de outra (`target`, id `targetId`, documento diferente):
 * copyLibraryItems + libraryPasteConflicts(…, 'drop') sem `choice` → { conflict }; pasteLibraryItems; nada entrou nem foi trocado
 * → null, sem passo (Don't replace com tudo repetido não muda nada em A; se o original grava linha ali não foi lido:
 * escolha de Design). Passo 'library.drop' no documento de destino.
 */
export function planLibraryDrop(
  target: Doc,
  source: Doc,
  ids: readonly string[],
  opts: { sourceId: number; targetId: number; choice?: LibraryConflictChoice },
): { kind: 'step'; action: 'library.drop'; doc: Doc } | { kind: 'conflict'; names: readonly string[] } | { kind: 'cycle' } | null {
  if (opts.sourceId === opts.targetId) return null;
  const clip = copyLibraryItems(source, ids, opts.sourceId);
  if (!clip) return null;
  if (!opts.choice) {
    const names = libraryPasteConflicts(target, clip, false, 'drop');
    if (names.length) return { kind: 'conflict', names };
  }
  try {
    const out = pasteLibraryItems(target, clip, false, opts.choice ?? 'keep');
    return out.doc === target ? null : { kind: 'step', action: 'library.drop', doc: out.doc };
  } catch {
    return { kind: 'cycle' };
  }
}

/**
 * Soltar no palco um símbolo ou bitmap de outra Library (documento de trás ou externa): solta a seleção, leva o item e o que ele usa
 * (copyLibraryItems + pasteLibraryItems, nome repetido como no Paste: { conflict } sem `choice`; o bitmap vai para a raiz) e põe a instância com placeLibraryItem
 * (centro da caixa no ponto, a do destino depois de keep/replace). Pasta, som, fonte e id que não existe: 'blocked'. Recusas de placeLibraryItem iguais ('blocked', 'cycle').
 */
export function placeForeignLibraryItem(
  view: Doc,
  selection: PlacedSelection | null,
  at: { layer: number; frame: number },
  source: Doc,
  sourceId: number,
  itemId: string,
  point: Point,
  opts: { choice?: LibraryConflictChoice; host: string | null },
): PlaceResult | { conflict: readonly string[] } {
  const entry = findLibraryEntry(source, itemId);
  if (entry?.kind !== 'symbol' && !(entry?.kind === 'media' && entry.item.kind === 'bitmap')) return { refused: 'blocked' };
  const clip = copyLibraryItems(source, [itemId], sourceId)!;
  if (!opts.choice) {
    const names = libraryPasteConflicts(view, clip, false, 'paste');
    if (names.length) return { conflict: names };
  }
  const released = commitStageSelection(view, selection);
  let pasted: { doc: Doc; ids: ReadonlyMap<string, string> };
  try {
    pasted = pasteLibraryItems(released, clip, false, opts.choice ?? 'keep');
  } catch {
    return { refused: 'cycle' };
  }
  return placeLibraryItem(pasted.doc, null, at, pasted.ids.get(itemId) ?? itemId, point, opts.host);
}
