// Símbolos e Library: Convert to Symbol (F8), a instância como elemento do quadro, a Library (nomes, ordem, renomear, apagar), o
// destaque da instância e o que o Properties mostra. Comportamento como o original.
// Código puro e imutável. Uma instância é um GroupElement com `instance`; o conteúdo dela é sempre o do símbolo (resolveInstances).

import { applyMatrix, IDENTITY, translation } from './affine';
import {
  blankKeyframe,
  createLayer,
  frameContentAt,
  keyframeAt,
  setFrameContent,
  soundWithoutMedia,
  withFrameSound,
  type Doc,
  type FrameContent,
  type FrameElement,
  type GroupElement,
  type Keyframe,
  type LibraryFolder,
  type SymbolItem,
  type SymbolType,
  type Timeline,
} from './document';
import { quantize, type Box, type Point } from './geometry';
import { bottomLooseLayer, placeFrameSelection, contentBounds, groupBounds, instanceRegistration, hasShapeParts, isEmptyInstance, localBounds, stageSelectionBox, translateGroup } from './group';
import { isFolder } from './layers';
import { mapScreenTimelines } from './screenTree';
import { symbolFrameContent } from './looping';
import { elementPivot } from './groupTransform';
import { floatingAtOffset, lift, noParts, placeStageSelection, stagePartFrame, stageParts, stagePartsBottomUp, type PlacedSelection, type Quad } from './selection';
import { renameLibraryItem } from './library';
import { cleanupShape, emptyShape, mergeShapes, shapeBounds, translateShape, type Shape } from './shape';

// ---- Tipos, nomes e a janela ----

/** A lista Type da janela, na ordem do original. */
export const SYMBOL_TYPES: readonly SymbolType[] = ['movieClip', 'button', 'graphic'];
export const SYMBOL_TYPE_LABELS: Readonly<Record<SymbolType, string>> = { movieClip: 'Movie Clip', button: 'Button', graphic: 'Graphic' };

/** O Type das janelas de símbolo: os três do original e o Hatch do Flush (um Graphic marcado: `SymbolItem.hatch`). */
export type SymbolKind = SymbolType | 'hatch';
export const SYMBOL_KIND_LABELS: Readonly<Record<SymbolKind, string>> = { ...SYMBOL_TYPE_LABELS, hatch: 'Hatch' };
/** O tipo da janela de um símbolo: Hatch se tem a marca, senão o `symbolType`. */
export const symbolKindOf = (item: SymbolItem): SymbolKind => (item.hatch ? 'hatch' : item.symbolType);
/** O `symbolType` que o tipo da janela grava (e o da instância): o Hatch é um Graphic. */
export const symbolTypeOfKind = (k: SymbolKind): SymbolType => (k === 'hatch' ? 'graphic' : k);

/** O item com o tipo da janela: `symbolType` = symbolTypeOfKind(k) e `hatch: true` só com 'hatch' (nos outros a chave não existe). */
export function withSymbolKind(item: SymbolItem, k: SymbolKind): SymbolItem {
  const { hatch: _gone, ...rest } = item;
  return { ...rest, symbolType: symbolTypeOfKind(k), ...(k === 'hatch' ? { hatch: true as const } : {}) };
}

/** A lista Type das janelas: os três do original; o Hatch junto com as opções do Flush ou quando é o tipo do símbolo mostrado (`current`). */
export function symbolKindList(hatchOn: boolean, current?: SymbolKind): readonly SymbolKind[] {
  return hatchOn || current === 'hatch' ? [...SYMBOL_TYPES, 'hatch'] : SYMBOL_TYPES;
}

/** Os nove pontos da grade Registration: cantos, meios dos lados e o centro. */
export type RegistrationPoint = 'tl' | 't' | 'tr' | 'l' | 'c' | 'r' | 'bl' | 'b' | 'br';
/** A grade, linha a linha, de cima para baixo. */
export const REGISTRATION_GRID: readonly RegistrationPoint[] = ['tl', 't', 'tr', 'l', 'c', 'r', 'bl', 'b', 'br'];

export interface ConvertOptions {
  readonly name: string;
  readonly type: SymbolKind;
  readonly registration: RegistrationPoint;
}

/** Valores de fábrica da janela: Movie Clip e canto de cima à esquerda. */
export const FACTORY_CONVERT_DEFAULTS: Readonly<Pick<ConvertOptions, 'type' | 'registration'>> = { type: 'movieClip', registration: 'tl' };

/** O Type com que o F8 abre: o lembrado; o Hatch lembrado com as opções do Flush desmarcadas abre no de fábrica (Movie Clip). */
export function convertTypeShown(remembered: SymbolKind, hatchOn: boolean): SymbolKind {
  return remembered === 'hatch' && !hatchOn ? FACTORY_CONVERT_DEFAULTS.type : remembered;
}

/** Cor do destaque de uma instância selecionada. */
export const INSTANCE_HIGHLIGHT_COLOR = '#00a8ff';

export const libraryOf = (doc: Doc): readonly SymbolItem[] => doc.library ?? [];
export const findSymbol = (doc: Doc, id: string): SymbolItem | undefined => doc.library?.find((i) => i.id === id);

const contentCache = new WeakMap<Timeline, FrameContent>();
const hasContent = (c: FrameContent): boolean => c.shape.edges.length > 0 || c.elements.length > 0;

/**
 * O conteúdo de uma instância a partir do de cada camada do símbolo (`contents` tem o mesmo índice de `t.layers`, null = sem conteúdo no quadro ou pasta). Uma camada com conteúdo → o dela,
 * os mesmos objetos; duas ou mais → um grupo comum por camada com conteúdo, de baixo para cima, sobre desenho solto vazio, **exceto** que uma camada Mask com conteúdo e com pelo menos uma
 * mascarada dela (`parentId`) com conteúdo vira, no lugar desses grupos, um grupo `masking` só: as mascaradas de baixo para cima e a máscara por último (o desenho corta pela silhueta dela, como o SWF
 * já cortava). O cadeado e o olho das camadas não contam. Quem não conhece `masking` vê o mesmo grupo por camada de antes.
 */
export function instanceContentOf(t: Timeline, contents: readonly (FrameContent | null)[]): FrameContent {
  // As camadas com conteúdo, de baixo para cima.
  const present: { readonly layer: number; readonly content: FrameContent }[] = [];
  for (let i = t.layers.length - 1; i >= 0; i--) {
    const content = contents[i];
    if (content && hasContent(content)) present.push({ layer: i, content });
  }
  if (present.length === 0) return { shape: emptyShape(), elements: [] };
  if (present.length === 1) return present[0]!.content;
  const group = (c: FrameContent): GroupElement => ({ kind: 'group', shape: c.shape, elements: c.elements });
  // Cada Mask com conteúdo e com mascarada com conteúdo leva as mascaradas dela (de baixo para cima); as mascaradas saem da fila e entram no grupo da máscara.
  const masking = new Map<number, typeof present>();
  const consumed = new Set<number>();
  for (const { layer } of present) {
    const owner = t.layers[layer]!;
    if (owner.layerType !== 'mask') continue;
    const masked = present.filter((p) => t.layers[p.layer]!.layerType === 'masked' && t.layers[p.layer]!.parentId === owner.id);
    if (masked.length === 0) continue;
    masking.set(layer, masked);
    for (const m of masked) consumed.add(m.layer);
  }
  const elements: GroupElement[] = [];
  for (const { layer, content } of present) {
    if (consumed.has(layer)) continue;
    const masked = masking.get(layer);
    elements.push(masked ? { kind: 'group', shape: emptyShape(), elements: [...masked.map((m) => group(m.content)), group(content)], masking: true } : group(content));
  }
  return { shape: emptyShape(), elements };
}

/**
 * O quadro 1 do símbolo: uma camada com conteúdo → o do keyframe dela, os mesmos objetos; duas ou mais → um grupo comum por camada com
 * conteúdo, de baixo para cima, sobre desenho solto vazio (a Mask e as mascaradas dela num grupo `masking` só, instanceContentOf). Pastas não contam. Cache por Timeline: resolveInstances compara por identidade.
 */
export function symbolContent(item: SymbolItem): FrameContent {
  const cached = contentCache.get(item.timeline);
  if (cached) return cached;
  const contents = item.timeline.layers.map((layer): FrameContent | null => {
    const key = isFolder(layer) ? undefined : keyframeAt(layer, 0);
    return key && hasContent(key) ? { shape: key.shape, elements: key.elements } : null;
  });
  const content = instanceContentOf(item.timeline, contents);
  contentCache.set(item.timeline, content);
  return content;
}

const hitCache = new WeakMap<Timeline, FrameContent | null>();

/**
 * O conteúdo do Hit (quadro 4) de um Button que não desenha nada em Up, Over e Down (o botão invisível); null nos outros. O palco o mostra em
 * ciano translúcido (medido num .fla de apresentação: 50% de #00ffff sobre o que está embaixo).
 */
export function hitOnlyContent(item: SymbolItem): FrameContent | null {
  if (item.symbolType !== 'button') return null;
  const cached = hitCache.get(item.timeline);
  if (cached !== undefined) return cached;
  const at = (frame: number): (FrameContent | null)[] =>
    item.timeline.layers.map((layer) => {
      const key = isFolder(layer) ? undefined : keyframeAt(layer, frame);
      return key && hasContent(key) ? { shape: key.shape, elements: key.elements } : null;
    });
  const shown = [0, 1, 2].some((f) => at(f).some((c) => c !== null));
  const hit = shown ? null : instanceContentOf(item.timeline, at(3));
  const out = hit && hasContent(hit) ? hit : null;
  hitCache.set(item.timeline, out);
  return out;
}

const boxCache = new WeakMap<Timeline, Box | null>();

/** A caixa sem traço do quadro 1 do símbolo, nas coordenadas dele; null se vazio. */
export function symbolBox(item: SymbolItem): Box | null {
  if (boxCache.has(item.timeline)) return boxCache.get(item.timeline)!;
  const c = symbolContent(item);
  const box = hasContent(c) ? groupBounds({ kind: 'group', shape: c.shape, elements: c.elements }) : null;
  boxCache.set(item.timeline, box);
  return box;
}

/**
 * A caixa da prévia da Library (sem traço): a do desenho solto e a de cada elemento do quadro 1, com o First dos aninhados, **sem** o corte da Mask de dentro: o original escala a prévia pelo
 * conteúdo inteiro (o disco do msym-unlocked sai do tamanho da mesma escala do quadrado do msym-plain-hidden). null se vazio.
 */
export function libraryPreviewBox(item: SymbolItem, library: readonly SymbolItem[]): Box | null {
  const content = symbolFrameContent(item, 0, library);
  let box: Box | null = shapeBounds(content.shape);
  for (const e of content.elements) {
    const b = contentBounds(e);
    if (!b) continue;
    box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b;
  }
  return box;
}

/** Insert > New Symbol: Layer 1 com um keyframe vazio; o nome não é validado aqui (checkLibraryName é de quem chama). */
export function createEmptySymbol(doc: Doc, opts: { name: string; type: SymbolKind }, now?: number): { doc: Doc; symbolId: string } {
  const library = libraryOf(doc);
  const symbolId = nextSymbolId(library);
  const item: SymbolItem = withSymbolKind(
    {
      id: symbolId,
      name: opts.name,
      symbolType: 'movieClip',
      timeline: { name: opts.name, layers: [{ ...createLayer(1), keyframes: [blankKeyframe(0)] }] },
      ...(now !== undefined ? { modified: now } : {}),
    },
    opts.type,
  );
  return { doc: { ...doc, library: [...library, item] }, symbolId };
}

/**
 * Menor "Symbol N" (N >= 1) que nenhum item usa, comparando sem maiúsculas. Pula também os nomes das pastas da raiz
 * o símbolo novo nasce na raiz e nunca deve receber um nome que lá já existe.
 */
export function suggestedSymbolName(library: readonly SymbolItem[], folders: readonly LibraryFolder[] = [], base = 'Symbol'): string {
  const used = new Set([...library.map((i) => i.name), ...folders.filter((f) => f.folder === undefined).map((f) => f.name)].map((n) => n.toLowerCase()));
  let n = 1;
  while (used.has(`${base.toLowerCase()} ${n}`)) n++;
  return `${base} ${n}`;
}

/** '' → 'empty'; outro item com o mesmo nome sem maiúsculas → 'taken'; senão 'ok' (só espaços é 'ok'). */
export function checkSymbolName(library: readonly SymbolItem[], name: string, exceptId?: string): 'ok' | 'empty' | 'taken' {
  if (name === '') return 'empty';
  const lower = name.toLowerCase();
  return library.some((i) => i.id !== exceptId && i.name.toLowerCase() === lower) ? 'taken' : 'ok';
}

/** O aviso da janela Duplicate Symbol (Modify > Symbol e a Swap Symbol): o mesmo para o nome vazio e para o repetido, em palavras próprias. */
export const DUPLICATE_NAME_TAKEN_TEXT = 'This name is empty or already used by another symbol. Enter a unique name.';

/** O texto do aviso de nome já usado, em palavras próprias. */
export const nameTakenText = (name: string): string => `The name "${name}" is already used by another library item. Choose a different name.`;

/** Convert to Symbol habilitado: há seleção no quadro `frame` com parte solta ou elemento em alguma camada. */
export function convertEnabled(sel: PlacedSelection | null, frame: number): boolean {
  return !!sel && sel.frame === frame && stageParts(sel).some((p) => hasShapeParts(p.selection) || p.selection.groups.length > 0);
}

// ---- Registro e conversão ----

const twips = (v: number): number => Math.round(v * 20);

/**
 * O ponto de registro de `box` em px, na grade de twips: cantos e bordas como estão; meio de um lado = Math.trunc((L + R) / 2) com L, R
 * em twips (em direção ao zero: −0,5 → 0, 5001,5 → 5001).
 */
export function registrationPoint(box: Box, at: RegistrationPoint): Point {
  const [l, r, t, b] = [twips(box.minX), twips(box.maxX), twips(box.minY), twips(box.maxY)];
  const x = at === 'tl' || at === 'l' || at === 'bl' ? l : at === 'tr' || at === 'r' || at === 'br' ? r : Math.trunc((l + r) / 2);
  const y = at === 'tl' || at === 't' || at === 'tr' ? t : at === 'bl' || at === 'b' || at === 'br' ? b : Math.trunc((t + b) / 2);
  return [(x + 0) / 20, (y + 0) / 20];
}

/** O centro de `box` com cada eixo em Math.floor((L + R) / 2) twips (−0,5 → −1): o ponto de transformação da instância nova. */
export function centerPivot(box: Box): Point {
  return [Math.floor((twips(box.minX) + twips(box.maxX)) / 2) / 20, Math.floor((twips(box.minY) + twips(box.maxY)) / 2) / 20];
}

export interface ConvertResult {
  doc: Doc;
  /** A instância nova selecionada, numa camada só. */
  selection: PlacedSelection;
  /** A camada atual depois: a da parte, se há uma só; senão a mais de baixo com forma solta. null = não muda. */
  currentLayer: number | null;
  symbolId: string;
}

/** O id de um item novo: "sym-N" com o menor N maior que o de todos os ids que seguem esse molde. */
export function nextSymbolId(library: readonly SymbolItem[]): string {
  const taken = library.map((i) => /^sym-(\d+)$/.exec(i.id)).flatMap((m) => (m ? [Number(m[1])] : []));
  return `sym-${Math.max(0, ...taken) + 1}`;
}

/**
 * Modify > Convert to Symbol num documento (o `view` na edição no lugar). Para cada parte, na ordem da pilha (stagePartsBottomUp) e no keyframe
 * dela: o que estava levantado sai (fica `lifted.rest`, como groupSelection) e os elementos selecionados saem da pilha. O símbolo novo, de um
 * quadro, recebe as formas soltas (cleanupShape(floatingAtOffset)) fundidas nessa ordem e os elementos, tudo deslocado por −registro; a caixa é
 * a da seleção, sem traço. A instância (matriz = translação no registro, ponto = centro − registro) vai para o topo da pilha do último keyframe
 * com seleção da camada mais de cima com seleção. null = nada a converter. Não muta nada.
 */
export function convertToSymbol(doc: Doc, sel: PlacedSelection, opts: ConvertOptions, now?: number): ConvertResult | null {
  if (!convertEnabled(sel, sel.frame)) return null;
  const box = stageSelectionBox(doc, sel);
  if (!box) return null;
  const [rx, ry] = registrationPoint(box, opts.registration);
  const center = centerPivot(box);

  const parts = stagePartsBottomUp(sel);
  let loose: Shape | null = null;
  const inside: FrameElement[] = [];
  const rests: { layer: number; at: number; content: FrameContent }[] = [];
  for (const part of parts) {
    const at = stagePartFrame(sel, part);
    const content = frameContentAt(doc, part.layer, at);
    if (!content) continue;
    const f = part.selection;
    const has = hasShapeParts(f);
    if (has) {
      const floating = cleanupShape(floatingAtOffset(f.lifted));
      loose = loose ? mergeShapes(loose, floating) : floating;
    }
    for (const i of f.groups) if (content.elements[i]) inside.push(content.elements[i]!);
    rests.push({ layer: part.layer, at, content: { shape: has ? f.lifted.rest : content.shape, elements: content.elements.filter((_, i) => !f.groups.includes(i)) } });
  }

  const shape = translateShape(loose ?? emptyShape(), -rx, -ry);
  const elements = inside.map((e) => translateGroup(e, -rx, -ry));
  const library = libraryOf(doc);
  const symbolId = nextSymbolId(library);
  const name = opts.name;
  const key: Keyframe = { start: 0, duration: 1, tween: 'none', shape, elements };
  // `now` (segundos) vira o Date Modified do símbolo; sem ele o símbolo fica sem data.
  const item: SymbolItem = withSymbolKind(
    {
      id: symbolId,
      name,
      symbolType: 'movieClip',
      timeline: { name, layers: [{ ...createLayer(1), keyframes: [key] }] },
      ...(now !== undefined ? { modified: now } : {}),
    },
    opts.type,
  );

  // O último keyframe da camada de cima é o último da pilha.
  const target = rests.at(-1)!;
  const instance: FrameElement = {
    kind: 'group',
    shape,
    elements,
    instance: { symbolId, type: symbolTypeOfKind(opts.type) },
    ...(rx !== 0 || ry !== 0 ? { matrix: translation(rx, ry) } : {}),
    pivot: quantize([center[0] - rx, center[1] - ry]),
  };

  let next: Doc = { ...doc, library: [...library, item] };
  let selectionShape = emptyShape();
  let index = 0;
  for (const rest of rests) {
    const placed = rest === target ? { shape: rest.content.shape, elements: [...rest.content.elements, instance] } : rest.content;
    if (rest === target) {
      selectionShape = rest.content.shape;
      index = placed.elements.length - 1;
    }
    next = setFrameContent(next, rest.layer, rest.at, placed);
  }
  const selection: PlacedSelection = placeFrameSelection({ layer: target.layer, frame: sel.frame, keyFrame: target.at }, { lifted: lift(selectionShape, noParts()), groups: [index] });
  const currentLayer = parts.length === 1 ? parts[0]!.layer : bottomLooseLayer(sel);
  return { doc: next, selection, currentLayer, symbolId };
}

// ---- Resolver, apagar e renomear ----

/** Os mesmos objetos quando nada mudou: o conteúdo de uma instância é o do símbolo. */
const sameContent = (e: FrameElement, c: FrameContent): boolean => e.shape === c.shape && e.elements.length === c.elements.length && e.elements.every((x, i) => x === c.elements[i]);

/**
 * Cada instância (palco, grupos, conteúdo de outros símbolos, qualquer nível) com `shape` e `elements` = symbolContent do símbolo dela,
 * resolvendo antes os símbolos de que ela depende. Instância de símbolo que não existe sai (grupo que fica vazio por isso sai também).
 * Devolve os mesmos objetos onde nada mudou (o mesmo `doc` se nada mudou). Ciclo: lança Error (só o leitor do .nfl o vê).
 */
export function resolveInstances(doc: Doc): Doc {
  const byId = new Map((doc.library ?? []).map((i) => [i.id, i]));
  const bitmaps = new Map((doc.media ?? []).flatMap((m) => (m.kind === 'bitmap' ? [[m.id, m] as const] : [])));
  const videos = new Set((doc.media ?? []).flatMap((m) => (m.kind === 'video' ? [m.id] : [])));
  const sounds = new Set((doc.media ?? []).flatMap((m) => (m.kind === 'sound' ? [m.id] : [])));
  const resolved = new Map<string, SymbolItem>();
  const visiting = new Set<string>();

  const resolveItem = (id: string): SymbolItem | undefined => {
    const done = resolved.get(id);
    if (done) return done;
    const item = byId.get(id);
    if (!item) return undefined;
    if (visiting.has(id)) throw new Error(`Symbol "${item.name}" contains itself.`);
    visiting.add(id);
    const timeline = resolveTimeline(item.timeline);
    visiting.delete(id);
    const out = timeline === item.timeline ? item : { ...item, timeline };
    resolved.set(id, out);
    return out;
  };

  /** null = o elemento sai. */
  const resolveElement = (e: FrameElement): FrameElement | null => {
    // O bitmap tem o tamanho do item da Library; mídia que não existe (ou não é bitmap) tira o elemento.
    if (e.bitmap) {
      const item = bitmaps.get(e.bitmap.mediaId);
      if (!item) return null;
      return e.bitmap.width === item.width && e.bitmap.height === item.height ? e : { ...e, bitmap: { ...e.bitmap, width: item.width, height: item.height } };
    }
    // O vídeo tem o tamanho da própria instância; item que não existe (ou não é vídeo) tira o elemento.
    if (e.video) return videos.has(e.video.mediaId) ? e : null;
    if (e.instance) {
      const item = resolveItem(e.instance.symbolId);
      if (!item) return null;
      const c = symbolContent(item);
      const hit = hasContent(c) ? null : hitOnlyContent(item);
      if (sameContent(e, c) && e.hitOnly === (hit ?? undefined)) return e;
      const { hitOnly: _old, ...rest } = e;
      return { ...rest, shape: c.shape, elements: c.elements, ...(hit ? { hitOnly: hit } : {}) };
    }
    const children = resolveList(e.elements);
    if (children === e.elements) return e;
    // Grupo que só ficou vazio porque uma instância saiu também sai (um grupo que já era vazio continua).
    if (children.length === 0 && e.elements.length > 0 && e.shape.edges.length === 0) return null;
    return { ...e, elements: children };
  };
  const resolveList = (list: readonly FrameElement[]): readonly FrameElement[] => {
    let changed = false;
    const out: FrameElement[] = [];
    for (const e of list) {
      const r = resolveElement(e);
      if (r !== e) changed = true;
      if (r) out.push(r);
    }
    return changed ? out : list;
  };
  const resolveTimeline = (t: Timeline): Timeline => {
    let changed = false;
    const layers = t.layers.map((l) => {
      let kChanged = false;
      const keyframes = l.keyframes.map((key) => {
        // Som cujo item saiu da Library (apagado, ou colado sem o item): o keyframe guarda Sync e Repeat e perde o resto.
        const k = key.sound?.mediaId !== undefined && !sounds.has(key.sound.mediaId) ? withFrameSound(key, soundWithoutMedia(key.sound)) : key;
        if (k !== key) kChanged = true;
        const elements = resolveList(k.elements);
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

  const library = doc.library?.map((i) => resolveItem(i.id)!);
  const timelines = doc.timelines.map(resolveTimeline);
  // As timelines guardadas das telas também têm instâncias.
  const withScreens = mapScreenTimelines(doc, resolveTimeline);
  const libraryChanged = !!library && library.some((i, k) => i !== doc.library![k]);
  const timelinesChanged = timelines.some((t, k) => t !== doc.timelines[k]);
  if (!libraryChanged && !timelinesChanged && withScreens === doc) return doc;
  return { ...withScreens, ...(library ? { library } : {}), timelines };
}

/**
 * Apaga o item `id` da Library e todas as instâncias dele: em todas as camadas e quadros do palco (travadas e escondidas também), dentro
 * de grupos e no conteúdo dos outros símbolos; depois resolveInstances (o Outer encolhe). Library vazia → sem a chave.
 * `id` que não existe → o próprio `doc`.
 */
export function deleteSymbol(doc: Doc, id: string): Doc {
  if (!findSymbol(doc, id)) return doc;
  const { library: _old, ...rest } = doc;
  const remaining = (doc.library ?? []).filter((i) => i.id !== id);
  return resolveInstances(remaining.length ? { ...rest, library: remaining } : rest);
}

/** O elemento sai do quadro quando o símbolo `id` é apagado: instância dele, ou grupo sem desenho solto que só tinha o que sai (resolveInstances). */
const leavesWith = (e: FrameElement, ids: ReadonlySet<string>): boolean =>
  e.instance ? ids.has(e.instance.symbolId) : e.shape.edges.length === 0 && e.elements.length > 0 && e.elements.every((c) => leavesWith(c, ids));

/**
 * A seleção do palco depois de deleteSymbol(doc, id), com `doc` o de antes. Como no original, ela fica (o oval solto continua
 * selecionado): a parte solta é a mesma (o desenho solto não muda) e os elementos selecionados que saem com o símbolo saem dela, os outros com o
 * índice novo. A caixa e o ponto da Free Transform de uma seleção múltipla caem se algum elemento sai. Pré-condição: nenhuma edição pendente na
 * seleção (stageHoldsEdits; quem chama solta antes). null = nada sobrou.
 */
export function selectionAfterSymbolDelete(doc: Doc, sel: PlacedSelection | null, id: string | readonly string[]): PlacedSelection | null {
  if (!sel) return null;
  // Vários ids quando uma pasta é apagada.
  const gone = new Set(typeof id === 'string' ? [id] : id);
  const parts = stageParts(sel).map((p) => {
    const elements = frameContentAt(doc, p.layer, sel.frame)?.elements ?? [];
    let n = 0;
    const index = elements.map((e) => (leavesWith(e, gone) ? -1 : n++));
    const groups = p.selection.groups.map((i) => index[i] ?? -1).filter((i) => i >= 0);
    if (groups.length === p.selection.groups.length) return { layer: p.layer, selection: { ...p.selection, groups } };
    return { layer: p.layer, selection: { lifted: p.selection.lifted, groups } };
  });
  const placed = placeStageSelection(sel.frame, parts, sel.layer);
  return placed && sel.unmarked ? { ...placed, unmarked: true } : placed;
}

/**
 * Renomear: o mesmo que renameLibraryItem (símbolo ou pasta, nomes únicos por pasta). 'empty' e 'taken' recusam (o App mostra o aviso só no
 * 'taken'); o mesmo nome, ou o mesmo com outra caixa, não muda nada (null, sem passo). O nome continua aqui porque a interface o usa.
 */
export function renameSymbol(doc: Doc, id: string, name: string): { doc: Doc } | { refused: 'empty' | 'taken' } | null {
  return renameLibraryItem(doc, id, name);
}

// ---- A lista da Library ----

const nameClass = (ch: string): number => (/[0-9]/.test(ch) ? 1 : /\p{L}/u.test(ch) ? 2 : 0);

/** Comparação de nomes da lista: sem maiúsculas, sem ordem numérica; não-alfanumérico < dígito < letra; o prefixo vem antes. */
export function compareLibraryNames(a: string, b: string): number {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    if (x[i] === y[i]) continue;
    const [cx, cy] = [nameClass(x[i]!), nameClass(y[i]!)];
    if (cx !== cy) return cx - cy;
    return x.charCodeAt(i) - y.charCodeAt(i);
  }
  return x.length - y.length;
}

/** Os itens como a lista os mostra: Name decrescente, a ordem da área de trabalho do usuário (ordenar é). */
export const sortedLibrary = (library: readonly SymbolItem[]): SymbolItem[] => [...library].sort((a, b) => compareLibraryNames(b.name, a.name));

/** "Empty library", "1 item", "N items". */
export const libraryCountText = (n: number): string => (n === 0 ? 'Empty library' : n === 1 ? '1 item' : `${n} items`);

/** Símbolo ou pasta, só o que a seleção da Library precisa: o id e a pasta que o contém. */
export interface LibraryEntryRef {
  readonly id: string;
  readonly folder?: string;
}

/**
 * O item selecionado na Library depois de Desfazer, Refazer ou do trilho do History: o id que existe em `after` e não em `before` (Ctrl+Z
 * de um Delete, Ctrl+Y de um Convert); senão `current` se ainda existe; senão null. Com a lista:
 * os itens que voltaram, só os de cima (sem a pasta que também voltou), na ordem de `after`; senão os de `current` que ainda existem.
 */
export function librarySelectionAfter(before: readonly LibraryEntryRef[], after: readonly LibraryEntryRef[], current: string | null): string | null;
export function librarySelectionAfter(before: readonly LibraryEntryRef[], after: readonly LibraryEntryRef[], current: readonly string[]): string[];
export function librarySelectionAfter(before: readonly LibraryEntryRef[], after: readonly LibraryEntryRef[], current: string | null | readonly string[]): string | null | string[] {
  const known = new Set(before.map((i) => i.id));
  const added = after.filter((i) => !known.has(i.id));
  const addedIds = new Set(added.map((i) => i.id));
  const tops = added.filter((i) => i.folder === undefined || !addedIds.has(i.folder)).map((i) => i.id);
  if (current === null || typeof current === 'string') {
    if (tops.length) return tops[0]!;
    return current !== null && after.some((i) => i.id === current) ? current : null;
  }
  if (tops.length) return tops;
  return current.filter((id) => after.some((i) => i.id === id));
}

/** Escala e deslocamento que põem `box` (coordenadas do símbolo) dentro de w×h px, centralizado, sem ampliar; não depende do zoom do palco. */
export function libraryPreviewFit(box: Box, w: number, h: number): { scale: number; dx: number; dy: number } {
  const bw = box.maxX - box.minX;
  const bh = box.maxY - box.minY;
  const scale = Math.min(1, bw > 0 ? w / bw : 1, bh > 0 ? h / bh : 1);
  return { scale, dx: (w - bw * scale) / 2 - box.minX * scale, dy: (h - bh * scale) / 2 - box.minY * scale };
}

// ---- Destaque e Properties ----

/** O destaque de uma instância selecionada: o quadrilátero da caixa do símbolo transformada, a cruz do registro e o círculo do ponto. */
export interface InstanceMarks {
  quad: Quad;
  registration: Point;
  pivot: Point;
}

export function instanceMarks(e: FrameElement): InstanceMarks | null {
  if (!e.instance) return null;
  // Símbolo vazio: o quadrilátero degenerado no registro (cruz e círculo no mesmo ponto).
  if (isEmptyInstance(e)) {
    const r = instanceRegistration(e);
    return { quad: [r, r, r, r], registration: r, pivot: elementPivot(e) ?? r };
  }
  const b = localBounds(e);
  if (!b) return null;
  const m = e.matrix ?? IDENTITY;
  const quad = ([[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]] as Point[]).map((c) => applyMatrix(m, c)) as unknown as Quad;
  return { quad, registration: instanceRegistration(e), pivot: elementPivot(e) ?? [(quad[0][0] + quad[2][0]) / 2, (quad[0][1] + quad[2][1]) / 2] };
}

/** As seções do Properties de cada tipo, na ordem do original; 'mixed' = duas ou mais instâncias. */
export type InstanceSection = 'position' | '3d' | 'colorEffect' | 'display' | 'looping' | 'tracking' | 'filters';
export const INSTANCE_SECTIONS: Readonly<Record<SymbolType | 'mixed', readonly InstanceSection[]>> = {
  graphic: ['position', 'colorEffect', 'looping'],
  movieClip: ['position', '3d', 'colorEffect', 'display', 'filters'],
  button: ['position', 'colorEffect', 'display', 'tracking', 'filters'],
  mixed: ['position', 'colorEffect'],
};

/** Várias instâncias: INSTANCE_SECTIONS.mixed; todas Movie Clip ou Button → mais 'display' e 'filters'. */
export function instancesSections(types: readonly SymbolType[]): readonly InstanceSection[] {
  return types.length > 0 && types.every((t) => t !== 'graphic') ? [...INSTANCE_SECTIONS.mixed, 'display', 'filters'] : INSTANCE_SECTIONS.mixed;
}
