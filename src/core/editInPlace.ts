// Edição no lugar (duplo clique num grupo): o caminho até o grupo editado, entrar e sair, a seleção ao sair, o
// grupo vazio que some, o documento "focado" que as ferramentas enxergam, o esmaecido do resto e quais passos
// do Ctrl+Z a edição alcança. Comportamento como o original
//. Código puro e imutável. É o mesmo mecanismo que os símbolos vão usar.

import { parseColor, toColor } from './color';
import {
  frameContentAt,
  keyframeAt,
  setFrameContent,
  type ContentSelection,
  type Doc,
  type FrameContent,
  type GroupElement,
  type Layer,
} from './document';
import { bakeElement, frameSelectionOf, groupsOnly, hasShapeParts, placeFrameSelection, selectAllContent, type FrameSelection } from './group';
import { frameOutlineColor, outlineDrawColor, type LayerSelection } from './layers';
import { firstRangeFrame, stageShownDoc } from './looping';
import type { MultiFrameView } from './multiFrame';
import { guideLayerOf } from './guidePath';
import { isTweenFrame, shownFrameAt, tweenFrameShape } from './shapeTween';
import { commitStageSelection } from './multiLayer';
import { commitSelection, lift, partOn, placeStageSelection, stagePartFrame, stageParts, type PlacedSelection } from './selection';
import { applyColorEffects, recolorShape } from './colorEffect';
import { isRasterInstance } from './filterRaster';
import { emptyShape, withBitmapRecolor, type Shape } from './shape';

/**
 * Um nível da edição no lugar: o grupo editado é `elements[index]` do nível de fora. Imutável. A IDENTIDADE do
 * objeto marca uma entrada (canRestore compara com ===): cada entrada cria um objeto novo, e sair só corta a
 * lista, sem recriar os de fora.
 */
export interface EditLevel {
  readonly index: number;
  /** Grupo criado vazio pelo Ctrl+G sem seleção: ao sair não fica selecionado, e o Ctrl+Z no começo da edição o desfaz. */
  readonly createdEmpty: boolean;
  /**
   * Os elementos do nível de fora que voltam selecionados ao sair (a seleção que ele tinha ao entrar), crescentes.
   * Ausente = só o grupo editado (duplo clique, Edit Selected) — ou nada, com createdEmpty. Só é gravado quando não é
   * [index] (o toEqual dos testes continua igual).
   */
  readonly reselect?: readonly number[];
}

/** Onde a edição está: camada e quadro do grupo de fora e os níveis, de fora para dentro (nunca vazio). Na cena: null. */
export interface EditScope {
  readonly layer: number;
  readonly frame: number;
  readonly levels: readonly EditLevel[];
}

// ---- Caminho (sobre o conteúdo de um quadro) ----

const contentOf = (g: GroupElement): FrameContent => ({ shape: g.shape, elements: g.elements });

/** Conteúdo do nível `levels` dentro de `root` (o do quadro), descendo por elements[index]; [] devolve root; undefined se o caminho não existe. */
export function levelContent(root: FrameContent, levels: readonly EditLevel[]): FrameContent | undefined {
  let content: FrameContent = root;
  for (const level of levels) {
    const g = content.elements[level.index];
    if (!g) return undefined;
    content = contentOf(g);
  }
  return content;
}

/** `root` com o conteúdo do nível trocado: refaz só os grupos do caminho; o resto continua o mesmo objeto. [] devolve `content`. */
export function replaceLevelContent(root: FrameContent, levels: readonly EditLevel[], content: FrameContent): FrameContent {
  const [first, ...rest] = levels;
  if (!first) return content;
  const old = root.elements[first.index]!;
  const inner = replaceLevelContent(contentOf(old), rest, content);
  // Spread: um Drawing Object editado continua Drawing Object.
  const group: GroupElement = { ...old, shape: inner.shape, elements: inner.elements };
  return { shape: root.shape, elements: root.elements.map((g, i) => (i === first.index ? group : g)) };
}

/** Grupo sem arestas e sem grupos dentro. */
export const isEmptyGroup = (g: GroupElement): boolean => g.shape.edges.length === 0 && g.elements.length === 0 && g.bitmap === undefined && g.video === undefined && g.text === undefined;

// ---- Seleção lembrada por grupo ----

const fillKeysOf = (shape: Shape): string[] => shape.edges.flatMap((e, i) => [...(e.left ? [`${i}L`] : []), ...(e.right ? [`${i}R`] : [])]);
const strokeKeysOf = (shape: Shape): number[] => shape.edges.flatMap((e, i) => (e.stroke ? [i] : []));
const byEdgeSide = (a: string, b: string): number => parseInt(a, 10) - parseInt(b, 10) || (a.endsWith('L') ? -1 : 1) - (b.endsWith('L') ? -1 : 1);
const sameList = <T>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
const sameMemory = (a: ContentSelection | undefined, b: ContentSelection | undefined): boolean =>
  a === b || (!!a && !!b && sameList(a.fills, b.fills) && sameList(a.strokes, b.strokes) && sameList(a.groups, b.groups));

/**
 * O que fica lembrado ao sair de um nível. `released` = o conteúdo do nível depois de soltar a seleção (releaseAt);
 * `selection` = a seleção do nível antes de soltar (null = nada).
 * - null → { fills: [], strokes: [], groups: [] }.
 * - Parte solta: as partes de selection.lifted quando released.shape tem as mesmas arestas (os mesmos objetos Edge, na
 *   mesma ordem) que selection.lifted.original; todas as partes de released.shape quando selection.lifted.rest ficou
 *   sem arestas (a forma solta inteira estava selecionada); senão nenhuma.
 * - groups: selection.groups dentro do alcance de released.elements.
 * - undefined quando o resultado é tudo (todo lado com preenchimento, todo traço e todo elemento de released): o grupo
 *   fica sem a chave, como um recém-criado.
 */
export function rememberSelection(released: FrameContent, selection: FrameSelection | null): ContentSelection | undefined {
  let fills: string[] = [];
  let strokes: number[] = [];
  let groups: number[] = [];
  if (selection) {
    groups = selection.groups.filter((i) => i >= 0 && i < released.elements.length).sort((a, b) => a - b);
    if (hasShapeParts(selection)) {
      const lifted = selection.lifted;
      const edges = released.shape.edges;
      const unchanged = lifted.original.edges.length === edges.length && lifted.original.edges.every((e, i) => e === edges[i]);
      if (unchanged) {
        fills = [...lifted.parts.fills].sort(byEdgeSide);
        strokes = [...lifted.parts.strokes].sort((a, b) => a - b);
      } else if (lifted.rest.edges.length === 0) {
        fills = fillKeysOf(released.shape);
        strokes = strokeKeysOf(released.shape);
      }
    }
  }
  const everything = fills.length === fillKeysOf(released.shape).length && strokes.length === strokeKeysOf(released.shape).length && groups.length === released.elements.length;
  return everything ? undefined : { fills, strokes, groups };
}

/**
 * A seleção que uma entrada mostra no conteúdo de `g`. `baked` = bakeElement(g) (o próprio g sem matriz).
 * Drawing Object: null. Sem lastSelection: selectAllContent(conteúdo de baked). Com lastSelection: as partes e os
 * elementos lembrados, validados contra baked (lado sem preenchimento, aresta sem traço e índice fora do alcance
 * saem); com matriz incorporada, L↔R trocados se o determinante é negativo e a parte solta descartada se o número de
 * arestas mudou. null se não sobrou nada. A seleção nova nasce sem pivot.
 */
export function enteringSelection(g: GroupElement, baked: GroupElement): FrameSelection | null {
  if (g.drawingObject) return null;
  const mem = g.lastSelection;
  if (!mem) return selectAllContent(contentOf(baked));
  const m = g.matrix;
  const mirrored = baked !== g && !!m && m.a * m.d - m.b * m.c < 0;
  const edges = baked.shape.edges;
  const fills = new Set<string>();
  const strokes = new Set<number>();
  if (baked === g || g.shape.edges.length === edges.length) {
    for (const key of mem.fills) {
      const i = parseInt(key, 10);
      const side = (key.endsWith('L') ? 'L' : 'R') === 'L' !== mirrored ? 'L' : 'R';
      const e = edges[i];
      if (e && (side === 'L' ? e.left : e.right)) fills.add(`${i}${side}`);
    }
    for (const i of mem.strokes) if (edges[i]?.stroke) strokes.add(i);
  }
  const groups = mem.groups.filter((i) => i >= 0 && i < baked.elements.length);
  if (fills.size === 0 && strokes.size === 0) return groups.length ? groupsOnly(baked.shape, groups) : null;
  return { lifted: lift(baked.shape, { fills, strokes }), groups };
}

/**
 * Selecionar quadros na Timeline marca também o conteúdo dos grupos selecionados: em cada parte de `selection` (camada e quadro), os elementos de `groups` e os
 * grupos dentro deles ficam sem `lastSelection` (a próxima entrada mostra tudo). Devolve o próprio `doc` quando nenhum
 * deles tinha memória (sem objeto novo à toa). Drawing Objects nunca têm.
 */
export function forgetContentSelections(doc: Doc, selection: PlacedSelection | null): Doc {
  const forget = (g: GroupElement): GroupElement => {
    const kids = g.elements.map(forget);
    const kidsChanged = kids.some((k, i) => k !== g.elements[i]);
    if (!g.lastSelection && !kidsChanged) return g;
    const { lastSelection: _dropped, ...rest } = g;
    return { ...rest, elements: kidsChanged ? kids : g.elements };
  };
  let out = doc;
  if (!selection) return out;
  for (const part of stageParts(selection)) {
    const root = frameContentAt(out, part.layer, selection.frame);
    if (!root || part.selection.groups.length === 0) continue;
    const picked = new Set(part.selection.groups);
    const elements = root.elements.map((g, i) => (picked.has(i) ? forget(g) : g));
    if (elements.some((g, i) => g !== root.elements[i])) out = setFrameContent(out, part.layer, selection.frame, { shape: root.shape, elements });
  }
  return out;
}

// ---- Entrar e sair (sobre o conteúdo de um quadro) ----

/** Solta a parte solta de `selection` no conteúdo do nível `levels`: movida, ela se funde no lugar novo. Os grupos não ficam levantados. */
function releaseAt(root: FrameContent, levels: readonly EditLevel[], selection: FrameSelection | null): FrameContent {
  if (!selection || !hasShapeParts(selection)) return root;
  const here = levelContent(root, levels);
  return here ? replaceLevelContent(root, levels, { shape: commitSelection(selection.lifted), elements: here.elements }) : root;
}

/**
 * Duplo clique no grupo `index` do nível atual. Solta antes a parte solta da seleção atual (commitSelection no
 * nível atual), entra com um EditLevel novo (createdEmpty false) e seleciona o que o conteúdo do grupo tinha na última
 * saída (enteringSelection; tudo num grupo novo). Num Drawing Object a seleção ao entrar é null: no original nada fica
 * selecionado. `reselect` (Edit in Place com vários): os elementos que voltam
 * selecionados ao sair; só é gravado no nível quando não é [index]. null se elements[index] não existe.
 * Como o original, entrar aplica a matriz do grupo ao conteúdo e ela vira identidade, para sempre
 * (mesmo saindo sem desenhar): o que se desenha dentro fica nas coordenadas do palco e os níveis do caminho nunca têm
 * matriz. Os grupos de dentro levam a matriz composta.
 */
export function enterGroup(
  root: FrameContent,
  levels: readonly EditLevel[],
  index: number,
  selection: FrameSelection | null,
  reselect?: readonly number[],
): { root: FrameContent; levels: EditLevel[]; selection: FrameSelection | null } | null {
  const here = levelContent(root, levels);
  const g = here?.elements[index];
  // O duplo clique numa instância não entra em nada (a edição do símbolo é).
  // Nem num campo de texto (a edição do texto é).
  if (!here || !g || g.instance || g.bitmap || g.video || g.text) return null;
  const released = releaseAt(root, levels, selection);
  const justIt = !reselect || (reselect.length === 1 && reselect[0] === index);
  const next: EditLevel[] = [...levels, { index, createdEmpty: false, ...(justIt ? {} : { reselect }) }];
  // Soltar só mexe na forma solta: o grupo e o índice dele no nível continuam os mesmos.
  const baked = bakeElement(g);
  let entered = released;
  if (baked !== g) {
    const outer = levelContent(released, levels)!;
    entered = replaceLevelContent(released, levels, { shape: outer.shape, elements: outer.elements.map((e, i) => (i === index ? baked : e)) });
  }
  return { root: entered, levels: next, selection: enteringSelection(g, baked) };
}

/** Ctrl+G sem seleção: um grupo vazio no topo de elements do nível atual e o nível novo (createdEmpty true); nada selecionado. */
export function enterNewGroup(root: FrameContent, levels: readonly EditLevel[]): { root: FrameContent; levels: EditLevel[] } {
  const here = levelContent(root, levels);
  if (!here) return { root, levels: [...levels] };
  const created: GroupElement = { kind: 'group', shape: emptyShape(), elements: [] };
  const elements = [...here.elements, created];
  return {
    root: replaceLevelContent(root, levels, { shape: here.shape, elements }),
    levels: [...levels, { index: elements.length - 1, createdEmpty: true }],
  };
}

/**
 * Sai até sobrarem `depth` níveis (0 = cena). Primeiro solta a parte solta de `selection` no nível atual, depois sai
 * um nível por vez, de dentro para fora. Cada grupo que sai guarda a seleção que o conteúdo dele tinha (lastSelection,
 * nunca um Drawing Object). Grupo vazio sai do nível de fora (a seleção é o `reselect` do nível sem ele, ou null);
 * senão a seleção é groupsOnly(shape do de fora, reselect ?? [index]) se !createdEmpty, ou null. A seleção devolvida é a
 * do último nível saído.
 * depth >= levels.length: devolve root e levels iguais, com a seleção recebida.
 */
export function exitLevels(
  root: FrameContent,
  levels: readonly EditLevel[],
  depth: number,
  selection: FrameSelection | null,
): { root: FrameContent; levels: EditLevel[]; selection: FrameSelection | null } {
  if (depth >= levels.length) return { root, levels: [...levels], selection };
  let next = releaseAt(root, levels, selection);
  let remaining: readonly EditLevel[] = levels;
  let chosen: FrameSelection | null = null;
  // A seleção do nível em que se está: a recebida no de dentro, a escolhida na saída anterior nos de fora.
  let levelSelection: FrameSelection | null = selection;
  while (remaining.length > depth) {
    const level = remaining.at(-1)!;
    const outerLevels = remaining.slice(0, -1);
    const outer = levelContent(next, outerLevels);
    const g = outer?.elements[level.index];
    remaining = outerLevels;
    // Caminho que já não existe (não acontece com níveis criados por enterGroup/enterNewGroup): só desce um nível, sem selecionar nada.
    if (!outer || !g) {
      chosen = null;
      levelSelection = null;
      continue;
    }
    if (isEmptyGroup(g)) {
      // Como no original, o grupo que ficou vazio some; os de cima descem um índice (os níveis de fora não apontam para eles).
      next = replaceLevelContent(next, outerLevels, { shape: outer.shape, elements: outer.elements.filter((_, i) => i !== level.index) });
      const kept = (level.reselect ?? []).filter((i) => i !== level.index).map((i) => (i > level.index ? i - 1 : i));
      chosen = kept.length ? groupsOnly(outer.shape, kept) : null;
    } else {
      const memory = g.drawingObject ? undefined : rememberSelection(contentOf(g), levelSelection);
      if (!sameMemory(g.lastSelection, memory)) {
        const { lastSelection: _old, ...rest } = g;
        const updated: GroupElement = memory ? { ...rest, lastSelection: memory } : rest;
        next = replaceLevelContent(next, outerLevels, { shape: outer.shape, elements: outer.elements.map((e, i) => (i === level.index ? updated : e)) });
      }
      chosen = level.createdEmpty ? null : groupsOnly(outer.shape, level.reselect ?? [level.index]);
    }
    levelSelection = chosen;
  }
  return { root: next, levels: [...remaining], selection: chosen };
}

// ---- No documento (camada e quadro) ----

/** Conteúdo do grupo editado: levelContent do conteúdo do quadro do scope. */
export function scopeContent(doc: Doc, scope: EditScope): FrameContent | undefined {
  const root = frameContentAt(doc, scope.layer, scope.frame);
  return root && levelContent(root, scope.levels);
}

/** O tipo de cada nível da edição, de fora para dentro: 'drawingObject' se o elemento editado é um Drawing Object, senão 'group'. */
export function scopeKinds(doc: Doc, scope: EditScope): ('group' | 'drawingObject')[] {
  const kinds: ('group' | 'drawingObject')[] = [];
  let at = frameContentAt(doc, scope.layer, scope.frame);
  for (const level of scope.levels) {
    const g = at?.elements[level.index];
    if (!g) break;
    kinds.push(g.drawingObject ? 'drawingObject' : 'group');
    at = contentOf(g);
  }
  return kinds;
}

const sameContent = (a: FrameContent, b: FrameContent): boolean =>
  a.shape === b.shape && a.elements.length === b.elements.length && a.elements.every((g, i) => g === b.elements[i]);

/**
 * O documento que as ferramentas veem durante a edição: o keyframe que vale em scope.frame na camada scope.layer
 * tem shape/elements = os do grupo editado, e todas as outras camadas ficam com locked: true (não recebem clique,
 * retângulo nem desenho). Mesmos índices de camada e quadro do documento de verdade. A camada editada aparece visível e sem
 * contorno: esconder ou pôr em contorno a camada editada não sai da edição nem muda o desenho do grupo; a trava
 * dela fica (o desenho continua pedindo o aviso). Sem cópia da Layer quando ela já está visível e sem contorno.
 */
export function focusDocument(doc: Doc, scope: EditScope): Doc {
  const inner = scopeContent(doc, scope);
  const timeline = doc.timelines[0]!;
  const shown = (l: Layer): Layer => (l.visible && !l.outline ? l : { ...l, visible: true, outline: false });
  const layers = timeline.layers.map((l, i) => (i === scope.layer && inner ? shown(l) : l.locked ? l : { ...l, locked: true }));
  const locked: Doc = { ...doc, timelines: [{ ...timeline, layers }, ...doc.timelines.slice(1)] };
  return inner ? setFrameContent(locked, scope.layer, scope.frame, inner) : locked;
}

/**
 * Escreve de volta em `doc` o conteúdo do quadro do scope em `focused` (replaceLevelContent + setFrameContent). Nada
 * mais é copiado (nem as travas). Devolve `doc` se o conteúdo não mudou.
 */
export function unfocusDocument(doc: Doc, scope: EditScope, focused: Doc): Doc {
  const root = frameContentAt(doc, scope.layer, scope.frame);
  const inner = frameContentAt(focused, scope.layer, scope.frame);
  const before = root && levelContent(root, scope.levels);
  // O F8 dentro da edição muda a Library do documento focado, não só o conteúdo do quadro.
  // O Import dentro do grupo põe o bitmap ou som em `media` do documento focado (a instância no conteúdo cita o id).
  const withLibrary = (d: Doc): Doc => {
    let out = d;
    if (focused.library !== out.library) {
      const { library: _old, ...rest } = out;
      out = focused.library ? { ...rest, library: focused.library } : rest;
    }
    if (focused.media !== out.media) {
      const { media: _old, ...rest } = out;
      out = focused.media ? { ...rest, media: focused.media } : rest;
    }
    return out;
  };
  if (!root || !inner || !before || sameContent(before, inner)) return withLibrary(doc);
  return withLibrary(setFrameContent(doc, scope.layer, scope.frame, replaceLevelContent(root, scope.levels, inner)));
}

const sameCell = (a: { layer: number; frame: number }, b: { layer: number; frame: number }) => a.layer === b.layer && a.frame === b.frame;

/** enterGroup no documento. Com `scope`, `at` precisa ser a camada e o quadro dele (senão null); sem, entra a partir da cena em `at`. */
export function enterScope(
  doc: Doc,
  scope: EditScope | null,
  at: { layer: number; frame: number },
  index: number,
  selection: PlacedSelection | null,
  reselect?: readonly number[],
): { doc: Doc; scope: EditScope; selection: PlacedSelection | null } | null {
  if (scope && !sameCell(scope, at)) return null;
  let base = doc;
  let here: FrameSelection | null = null;
  if (selection) here = partOn(selection, at.layer, at.frame);
  // As partes da seleção em outras camadas ou quadros são soltas onde estão, para não se perderem ao trocar de nível.
  // A parte do grupo que entra pode estar noutro keyframe (at.frame = o keyFrameId dele).
  const without = (sel: PlacedSelection) => placeStageSelection(sel.frame, stageParts(sel).filter((p) => !(p.layer === at.layer && stagePartFrame(sel, p) === at.frame)), at.layer);
  if (selection && !scope) base = commitStageSelection(doc, here ? without(selection) : selection);
  const root = frameContentAt(base, at.layer, at.frame);
  const entered = root && enterGroup(root, scope?.levels ?? [], index, here, reselect);
  if (!entered) return null;
  // Com o cursor no meio de um trecho o conteúdo fica selecionado sem destaque.
  const key = keyframeAt(base.timelines[0]!.layers[at.layer]!, at.frame);
  const unmarked = !!key && at.frame !== key.start;
  return {
    doc: setFrameContent(base, at.layer, at.frame, entered.root),
    scope: { layer: at.layer, frame: at.frame, levels: entered.levels },
    selection: entered.selection && { ...placeFrameSelection(at, entered.selection), ...(unmarked ? { unmarked: true as const } : {}) },
  };
}

/** enterNewGroup no documento; null se a camada está travada ou oculta ou não tem quadro em `at`. */
export function enterNewGroupScope(
  doc: Doc,
  scope: EditScope | null,
  at: { layer: number; frame: number },
): { doc: Doc; scope: EditScope } | null {
  if (scope && !sameCell(scope, at)) return null;
  const layer = doc.timelines[0]!.layers[at.layer];
  const root = frameContentAt(doc, at.layer, at.frame);
  if (!layer || layer.locked || !layer.visible || !root) return null;
  const created = enterNewGroup(root, scope?.levels ?? []);
  return { doc: setFrameContent(doc, at.layer, at.frame, created.root), scope: { layer: at.layer, frame: at.frame, levels: created.levels } };
}

/** exitLevels no documento; scope null quando chega à cena; a seleção vem posta na camada e no quadro do scope. */
export function exitScope(
  doc: Doc,
  scope: EditScope,
  depth: number,
  selection: PlacedSelection | null,
): { doc: Doc; scope: EditScope | null; selection: PlacedSelection | null } {
  const root = frameContentAt(doc, scope.layer, scope.frame);
  if (!root) return { doc, scope: null, selection: null };
  const here = selection && sameCell(selection, scope) ? frameSelectionOf(selection) : null;
  const out = exitLevels(root, scope.levels, depth, here);
  return {
    doc: setFrameContent(doc, scope.layer, scope.frame, out.root),
    scope: out.levels.length ? { layer: scope.layer, frame: scope.frame, levels: out.levels } : null,
    selection: out.selection && placeFrameSelection(scope, out.selection),
  };
}

// ---- Esmaecido ----

/** Cada canal até a metade do caminho para o branco: (c + 255) / 2, com o meio arredondado para cima ("#00ff00" → "#80ff80"). */
export function fadeColor(hex: string): string {
  const rgb = parseColor(hex);
  if (!rgb) return hex;
  const half = (c: number) => Math.ceil((c + 255) / 2);
  // Só o RGB esmaece; o alfa fica.
  return toColor({ r: half(rgb.r), g: half(rgb.g), b: half(rgb.b), a: rgb.a });
}

const fadedShapes = new WeakMap<Shape, Shape>();
const fadedGroups = new WeakMap<GroupElement, GroupElement>();

function fadeShape(shape: Shape): Shape {
  const cached = fadedShapes.get(shape);
  if (cached) return cached;
  const faded = withBitmapRecolor(recolorShape(shape, fadeColor), { faded: true });
  fadedShapes.set(shape, faded);
  return faded;
}

function fadeGroup(g: GroupElement): GroupElement {
  const cached = fadedGroups.get(g);
  if (cached) return cached;
  // Instância que vai para raster esmaece DEPOIS dos filtros (post.fade); o conteúdo dela não é esmaecido por fora.
  // O bitmap esmaece pelos pixels (BitmapRef.recolor), depois do efeito de cor.
  const faded: GroupElement = g.bitmap
    ? { ...g, bitmap: { ...g.bitmap, recolor: { ...g.bitmap.recolor, faded: true as const } } }
    : g.video
    ? { ...g, video: { ...g.video, recolor: { ...g.video.recolor, faded: true as const } } }
    : g.text
    ? { ...g, text: { ...g.text, recolor: { ...g.text.recolor, faded: true as const } } }
    : isRasterInstance(g)
    ? { ...g, instance: { ...g.instance!, post: { ...g.instance!.post, fade: true } } }
    : { ...g, shape: fadeShape(g.shape), elements: g.elements.map(fadeGroup) };
  fadedGroups.set(g, faded);
  return faded;
}

/**
 * O conteúdo com fadeColor em todo preenchimento e traço, recursivo nos grupos. É uma troca de cor por elemento, não
 * transparência. Formas e grupos esmaecidos ficam num WeakMap (são imutáveis).
 */
export function fadeContent(content: FrameContent): FrameContent {
  // O efeito de cor das instâncias vem antes: o original esmaece a cor que o efeito já deu.
  return { shape: fadeShape(content.shape), elements: applyColorEffects(content.elements).map(fadeGroup) };
}

/** Um pedaço do que fica em volta; `outline` = a cor trocada (outlineDrawColor) de uma camada de fora em contorno, que o palco desenha em contorno e esmaecida. */
export type BackdropContent = FrameContent & { readonly outline?: string };

/** O que fica em volta do conteúdo editado, na ordem de desenho e sem esmaecer; só camadas visíveis com quadro em scope.frame. */
export interface EditBackdrop {
  /** Desenhado antes do conteúdo editado: camadas de baixo inteiras, depois, na camada do scope, de fora para dentro, a forma de cada nível e os elementos abaixo do grupo do caminho. */
  below: readonly BackdropContent[];
  /** Desenhado depois: na camada do scope, de dentro para fora, os elementos acima do grupo do caminho (shape vazio); depois as camadas de cima inteiras. */
  above: readonly BackdropContent[];
}

/**
 * O que fica em volta do conteúdo editado. `view`: a vista do Edit Multiple Frames da cena; em volta entra o que a cena mostra com ela, menos o
 * onion: cada keyframe de `view.drawn` da camada, na ordem, o do quadro do cursor como com o modo desligado (interpolado numa linha que mostra só o
 * quadro atual); na camada do scope os que começam antes do keyframe editado vão para `below` antes do caminho e os outros para `above` depois dele.
 * `scope.frame` pode ser o keyFrameId de outro keyframe que não o do cursor.
 */
export function editBackdrop(rawDoc: Doc, scope: EditScope, view?: MultiFrameView | null): EditBackdrop {
  // O que fica em volta aparece no quadro mostrado (Looping); a vista não muda os índices do caminho.
  const rawLayer = rawDoc.timelines[0]!.layers[scope.layer];
  const edited = view && rawLayer ? keyframeAt(rawLayer, scope.frame) : undefined;
  const doc = stageShownDoc(rawDoc, scope.frame, view && edited ? { at: new Map([[scope.layer, firstRangeFrame(edited, view.range)]]) } : {});
  const layers = doc.timelines[0]!.layers;
  /** A cena como a vista a mostra, no quadro do cursor. */
  const all = view ? stageShownDoc(rawDoc, view.frame, { at: view.at, range: view.range }) : doc;
  /** A camada inteira, se está visível e tem quadro em scope.frame; em contorno, com a cor trocada para o palco desenhar assim. */
  const whole = (i: number): BackdropContent[] => {
    if (!view) return asShown(doc, i, scope.frame);
    return (view.drawn[i] ?? []).flatMap((id) => (id === view.frame ? asShown(all, i, id) : keyframeContent(all.timelines[0]!.layers[i], id)));
  };
  /** A camada `i` de `shownDoc` como o palco a mostra no quadro `frame` com o modo desligado. */
  const asShown = (shownDoc: Doc, i: number, frame: number): BackdropContent[] => {
    const layer = shownDoc.timelines[0]!.layers[i];
    // O quadro interpolado entra como a forma planar do F6, sem o vazio das sobreposições (o esmaecido é só fundo); o quebrado não entra.
    const shown = layer && layer.visible ? shownFrameAt(layer, frame, guideLayerOf(shownDoc.timelines[0]!, i)) : null;
    if (!shown) return [];
    const content: FrameContent = isTweenFrame(shown) ? { shape: tweenFrameShape(shown), elements: [] } : shown;
    return [{ shape: content.shape, elements: content.elements, ...(layer!.outline ? { outline: frameOutlineColor(layer!, frame) } : {}) }];
  };
  /** O conteúdo guardado do keyframe que cobre `id`, com a cor do contorno da camada em contorno. */
  const keyframeContent = (layer: Layer | undefined, id: number): BackdropContent[] => {
    const k = layer && keyframeAt(layer, id);
    return k ? [{ shape: k.shape, elements: k.elements, ...(layer.outline ? { outline: outlineDrawColor(layer.outlineColor) } : {}) }] : [];
  };
  const below: BackdropContent[] = [];
  const above: BackdropContent[] = [];
  // A camada 0 é a do topo: desenha-se de baixo (último índice) para cima.
  for (let i = layers.length - 1; i > scope.layer; i--) below.push(...whole(i));
  const aroundPath: { below: FrameContent[]; above: FrameContent[] } = { below: [], above: [] };
  let at = frameContentAt(doc, scope.layer, scope.frame);
  for (const level of scope.levels) {
    if (!at) break;
    aroundPath.below.push({ shape: at.shape, elements: at.elements.slice(0, level.index) });
    aroundPath.above.unshift({ shape: emptyShape(), elements: at.elements.slice(level.index + 1) });
    const g: GroupElement | undefined = at.elements[level.index];
    at = g && contentOf(g);
  }
  // Os outros keyframes da camada do grupo: os antes dele ficam embaixo do caminho, os depois por cima dele.
  const own = layers[scope.layer];
  const mine = own && keyframeAt(own, scope.frame);
  const siblings = view
    ? (view.drawn[scope.layer] ?? []).flatMap((id) => {
        const layer = all.timelines[0]!.layers[scope.layer];
        const k = layer && keyframeAt(layer, id);
        return k && mine && k.start !== mine.start ? [{ before: k.start < mine.start, content: keyframeContent(layer, id) }] : [];
      })
    : [];
  below.push(...siblings.filter((x) => x.before).flatMap((x) => x.content), ...aroundPath.below);
  above.push(...aroundPath.above, ...siblings.filter((x) => !x.before).flatMap((x) => x.content));
  for (let i = scope.layer - 1; i >= 0; i--) above.push(...whole(i));
  return { below, above };
}

// ---- Menu Edit: Edit Selected, Edit in Place e Edit All ----

export type EditMenuCommand = 'editSelected' | 'editInPlace';
/** O elemento em que o item entra (índice no nível atual) e os que voltam selecionados ao sair. */
export interface EditTarget {
  readonly index: number;
  readonly reselect: readonly number[];
}

/**
 * Edit > Edit Selected / Edit in Place. null = desabilitado (e o clique não faz nada): sem seleção, com parte solta (ela
 * fica sempre embaixo na pilha), sem elemento selecionado. editSelected: um elemento só e grupo comum (Drawing Object não)
 * → { index, reselect: [index] }. editInPlace: o selecionado de menor índice é grupo comum → entra no de maior índice (que
 * pode ser um Drawing Object) e todos voltam selecionados.
 */
export function editMenuTarget(content: FrameContent, sel: FrameSelection | null, command: EditMenuCommand): EditTarget | null {
  if (!sel || hasShapeParts(sel)) return null;
  const groups = [...sel.groups].filter((i) => !!content.elements[i]).sort((a, b) => a - b);
  const lowest = groups[0];
  if (lowest === undefined || content.elements[lowest]!.drawingObject || content.elements[lowest]!.instance || content.elements[lowest]!.bitmap || content.elements[lowest]!.video || content.elements[lowest]!.text) return null;
  if (command === 'editSelected') return groups.length === 1 ? { index: lowest, reselect: [lowest] } : null;
  // Nem em instância (o de maior índice é onde entraria).
  if (content.elements[groups.at(-1)!]!.instance || content.elements[groups.at(-1)!]!.bitmap || content.elements[groups.at(-1)!]!.video || content.elements[groups.at(-1)!]!.text) return null;
  return { index: groups.at(-1)!, reselect: groups };
}

export interface EditMenuState {
  readonly editSelected: boolean;
  readonly editInPlace: boolean;
  readonly editAll: boolean;
}

/**
 * O que o menu Edit deixa habilitado. `content` null (seleção de várias camadas ou fora do quadro): os dois primeiros
 * desabilitados. editAll = editing || currentLayerBlocked (camada atual travada ou escondida, só conta na cena; lá o clique
 * não faz nada, como no original).
 */
export function editMenuState(content: FrameContent | null, sel: FrameSelection | null, editing: boolean, currentLayerBlocked: boolean, inSymbol = false): EditMenuState {
  // Dentro de um símbolo o Edit All só vale com um grupo aberto.
  if (inSymbol) {
    return { editSelected: !!content && !!editMenuTarget(content, sel, 'editSelected'), editInPlace: !!content && !!editMenuTarget(content, sel, 'editInPlace'), editAll: editing };
  }
  return {
    editSelected: !!content && !!editMenuTarget(content, sel, 'editSelected'),
    editInPlace: !!content && !!editMenuTarget(content, sel, 'editInPlace'),
    editAll: editing || currentLayerBlocked,
  };
}

/** Os rótulos do menu (o App e o replay roteiam por eles; precedente: ARRANGE_LABELS). */
export const EDIT_MENU_LABELS: Readonly<Record<EditMenuCommand | 'editAll', string>> = {
  editSelected: 'Edit Selected',
  editInPlace: 'Edit in Place',
  editAll: 'Edit All',
};

// ---- Desfazer ----

/** Um passo gravado no nível `recorded` pode ser restaurado no nível atual `current`: current é prefixo de recorded (mesmos objetos EditLevel). Na cena ([]) todo passo pode. */
export function canRestore(current: readonly EditLevel[], recorded: readonly EditLevel[]): boolean {
  return current.length <= recorded.length && current.every((level, i) => level === recorded[i]);
}

/**
 * Estado de um passo gravado mais fundo, restaurado com `depth` níveis: exitLevels(root, recorded, depth, selection).
 * Com recorded.length <= depth, devolve root e selection iguais.
 */
export function settleLevels(
  root: FrameContent,
  recorded: readonly EditLevel[],
  selection: FrameSelection | null,
  depth: number,
): { root: FrameContent; selection: FrameSelection | null } {
  const out = exitLevels(root, recorded, depth, selection);
  return { root: out.root, selection: out.selection };
}

/** settleLevels no documento (camada e quadro do recorded); o nível atual vem de `current`. */
export function settleRestored(
  doc: Doc,
  recorded: EditScope | null,
  selection: PlacedSelection | null,
  current: EditScope | null,
): { doc: Doc; selection: PlacedSelection | null } {
  const depth = current?.levels.length ?? 0;
  if (!recorded || recorded.levels.length <= depth) return { doc, selection };
  const root = frameContentAt(doc, recorded.layer, recorded.frame);
  if (!root) return { doc, selection };
  const here = selection && sameCell(selection, recorded) ? frameSelectionOf(selection) : null;
  const out = settleLevels(root, recorded.levels, here, depth);
  return {
    doc: setFrameContent(doc, recorded.layer, recorded.frame, out.root),
    selection: out.selection && placeFrameSelection(recorded, out.selection),
  };
}

/** O Ctrl+Z sem passo alcançável desfaz o Ctrl+G sem seleção: o nível de dentro tem createdEmpty e o grupo continua vazio. */
export function newGroupUndoable(root: FrameContent, levels: readonly EditLevel[]): boolean {
  const last = levels.at(-1);
  if (!last?.createdEmpty) return false;
  const g = levelContent(root, levels.slice(0, -1))?.elements[last.index];
  return !!g && isEmptyGroup(g);
}

/** O que o Ctrl+Z (ou o Ctrl+Y) faz na edição no lugar: restaura um passo, desfaz o Ctrl+G sem seleção ou não faz nada. */
export type HistoryStepPlan = { kind: 'restore'; deeper: boolean } | { kind: 'exitNewGroup' } | { kind: 'none' };

/**
 * A regra de quais passos o Ctrl+Z e o Ctrl+Y alcançam na edição no lugar, numa função só para o App e o replay.
 * `target`: os níveis em que foi gravado o passo que seria restaurado (undefined = pilha vazia; [] = gravado na cena);
 * `current`: os níveis de agora; `root`: o conteúdo do quadro da edição atual (undefined na cena).
 * O passo alcançável é restaurado; `deeper` avisa que ele era de um nível de dentro já fechado (a Subselection e a Pen dele não
 * valem aqui). Sem passo alcançável, o Ctrl+Z no grupo do Ctrl+G ainda vazio o desfaz; fora disso o
 * Ctrl+Z para no começo da edição.
 */
export function planHistoryStep(
  direction: 'undo' | 'redo',
  target: readonly EditLevel[] | undefined,
  current: readonly EditLevel[],
  root: FrameContent | undefined,
): HistoryStepPlan {
  if (target && canRestore(current, target)) return { kind: 'restore', deeper: target.length > current.length };
  if (direction === 'undo' && root && newGroupUndoable(root, current)) return { kind: 'exitNewGroup' };
  return { kind: 'none' };
}

// ---- Camadas durante a edição ----

/**
 * As linhas da Timeline depois de uma seta que moveu a seleção (Selection, Free Transform e Lasso). Na edição no lugar com o lápis noutra
 * camada (o clique no nome dela não sai da edição), o original o devolve à camada do grupo, que entra nas linhas selecionadas junto com a
 * clicada. Na cena e com o lápis já na camada do grupo nada muda (devolve o mesmo
 * objeto). Não olha trava nem visibilidade. Apagar, pintar, desenhar e clicar não mexem no lápis.
 */
export function layersAfterNudge(scope: EditScope | null, layers: LayerSelection): LayerSelection {
  if (!scope || layers.current === scope.layer) return layers;
  return { current: scope.layer, selected: [...new Set([...layers.selected, scope.layer])].sort((a, b) => a - b) };
}

/** A camada em que o palco age: a do grupo editado (o desenho entra nele mesmo com o lápis noutra camada) ou, na cena, a do lápis. */
export const stageLayer = (scope: EditScope | null, selectedLayer: number): number => (scope ? scope.layer : selectedLayer);
