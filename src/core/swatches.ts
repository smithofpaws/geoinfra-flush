// A grade padrão do Swatches e do seletor de cor do Properties e do Tools, medida pixel a pixel na captura
// do seletor aberto do original. A faixa de gradientes que o original
// mostra embaixo é GRADIENT_SWATCHES. A paleta "web" (6 níveis por canal) é dado público.

import { IDENTITY } from './affine';
import { canonicalColor, parseColor } from './color';
import type { Doc } from './document';
import type { Fill } from './shape';
import { gradientLook, sameGradient, type Gradient, type GradientKind } from './gradient';

/** A coluna das cores sólidas, de cima para baixo (12). */
export const SOLID_SWATCHES: readonly string[] = ['#000000', '#333333', '#666666', '#999999', '#cccccc', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff'];

const ROWS = 12;
const COLUMNS = 21;
const hex = (v: number) => (v * 51).toString(16).padStart(2, '0');

/**
 * A grade padrão: 12 linhas × 21 colunas, hex minúsculo. Coluna 0 e 2: #000000; coluna 1: SOLID_SWATCHES; colunas 3–20: as 216
 * cores web em seis blocos de 6 × 6 (em cima R = 00, 33, 66; embaixo R = 99, CC, FF). Na linha r e coluna 3 + 6k + g: R
 * pelo bloco k, G = 33·g (a coluna dentro do bloco) e B = 33·(r mod 6) (a linha dentro do bloco).
 */
export const DEFAULT_SWATCHES: readonly (readonly string[])[] = Array.from({ length: ROWS }, (_, r) =>
  Array.from({ length: COLUMNS }, (_, c) => {
    if (c === 1) return SOLID_SWATCHES[r]!;
    if (c !== 0 && c !== 2) {
      const block = Math.floor((c - 3) / 6);
      const red = (r < 6 ? 0 : 3) + block;
      return `#${hex(red)}${hex((c - 3) % 6)}${hex(r % 6)}`;
    }
    return '#000000';
  }),
);

const preset = (kind: GradientKind, colors: readonly string[], positions: readonly number[]): Gradient => ({
  kind,
  stops: colors.map((color, i) => ({ color, position: positions[i]! })),
  overflow: 'extend',
  linearRGB: false,
  matrix: IDENTITY,
});

/**
 * Os 7 gradientes do Swatches e do seletor das caixas, na ordem do original: Extend, sem
 * Linear RGB, matriz identidade. Branco→preto linear e radial, vermelho, verde e azul →preto radiais, e dois arco-íris lineares.
 */
export const GRADIENT_SWATCHES: readonly Gradient[] = [
  preset('linear', ['#ffffff', '#000000'], [0, 255]),
  preset('radial', ['#ffffff', '#000000'], [0, 255]),
  preset('radial', ['#ff0000', '#000000'], [0, 255]),
  preset('radial', ['#00ff00', '#000000'], [0, 255]),
  preset('radial', ['#0000ff', '#000000'], [0, 255]),
  preset('linear', ['#0066fd', '#ffffff', '#ffffff', '#996600', '#ffcc00', '#ffffff'], [0, 96, 122, 128, 170, 255]),
  preset('linear', ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ff0000'], [0, 42, 93, 127, 170, 212, 255]),
];

// ---------- A lista do documento ----------

/** A lista do Swatches de um documento: as cores sólidas (cor canônica #rrggbb ou #rrggbbaa) e os gradientes, cada parte na ordem. */
export interface SwatchList {
  readonly colors: readonly string[];
  readonly gradients: readonly Gradient[];
}
export type SwatchPart = 'colors' | 'gradients';
export interface SwatchRef {
  readonly part: SwatchPart;
  readonly index: number;
}

/** 252 cores (DEFAULT_SWATCHES linha a linha) + GRADIENT_SWATCHES; igual a sw-factory.clr. */
export const FACTORY_SWATCHES: SwatchList = { colors: DEFAULT_SWATCHES.flat(), gradients: GRADIENT_SWATCHES };
/** Clear Colors: [#000000, #ffffff] + GRADIENT_SWATCHES[0] (sw-clear.clr). */
export const CLEARED_SWATCHES: SwatchList = { colors: ['#000000', '#ffffff'], gradients: [GRADIENT_SWATCHES[0]!] };
/** O texto da pergunta do Save as Default. */
export const SAVE_AS_DEFAULT_PROMPT = 'Make the current colors the default for new documents?';

const sameGradients = (a: readonly Gradient[], b: readonly Gradient[]): boolean => a === b || (a.length === b.length && a.every((g, i) => sameGradient(g, b[i])));
const sameColors = (a: readonly string[], b: readonly string[]): boolean => a === b || (a.length === b.length && a.every((c, i) => c === b[i]));

/** Cores por igualdade de texto (já canônicas), gradientes por sameGradient (com a matriz). */
export function sameSwatchList(a: SwatchList, b: SwatchList): boolean {
  return a === b || (sameColors(a.colors, b.colors) && sameGradients(a.gradients, b.gradients));
}

/** A lista do documento; ausente = a de fábrica. */
export const swatchesOf = (doc: Doc): SwatchList => doc.swatches ?? FACTORY_SWATCHES;

/** Grava a lista (igual à de fábrica tira a chave); o mesmo `doc` se nada muda. */
export function setSwatches(doc: Doc, list: SwatchList): Doc {
  if (sameSwatchList(swatchesOf(doc), list)) return doc;
  if (sameSwatchList(FACTORY_SWATCHES, list)) {
    const { swatches: _off, ...rest } = doc;
    return rest;
  }
  return { ...doc, swatches: list };
}

/** O documento que o Desfazer, o Refazer ou o trilho do History devolveu, com a lista de agora: o Swatches não é passo de Desfazer (como keepPublishSettings). */
export function keepSwatches(present: Doc, restored: Doc): Doc {
  return setSwatches(restored, swatchesOf(present));
}

// ---------- H, S, L na escala 0..240 do .clr ----------

/**
 * H, S e L da cor na escala 0..240 do Windows, que o .clr guarda (o original os recalcula do RGB; o alfa não entra). L = arred((max+min)·240/510);
 * cinza (max = min) tem H = S = 0; senão S = min(239, arred(d·240/(max+min))), ou /(510−max−min) com max+min > 255, e H = arred(40·h) mod 240
 * com h o setor de matiz usual (0..6). Confere com os H/S/L de todas as cores de sw-factory.clr e sw-258.clr.
 */
export function swatchHsl(color: string): readonly [number, number, number] {
  const c = parseColor(color) ?? { r: 0, g: 0, b: 0, a: 255 };
  const max = Math.max(c.r, c.g, c.b);
  const min = Math.min(c.r, c.g, c.b);
  const sum = max + min;
  const l = Math.round((sum * 240) / 510);
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = Math.min(239, Math.round((d * 240) / (sum > 255 ? 510 - sum : sum)));
  let h: number;
  if (max === c.r) h = (c.g - c.b) / d;
  else if (max === c.g) h = 2 + (c.b - c.r) / d;
  else h = 4 + (c.r - c.g) / d;
  if (h < 0) h += 6;
  return [Math.round(40 * h) % 240, s, l];
}

/**
 * Sort by Color: só as cores. As cromáticas vêm por H e depois L; os cinzas (S = 0) no fim por L; os gradientes não mudam. Ordenação estável: a ordem
 * dos empates de H e L do original não foi achada (31 de 252 posições diferem das do original).
 */
export function sortSwatchesByColor(list: SwatchList): SwatchList {
  const keyed = list.colors.map((color) => {
    const [h, s, l] = swatchHsl(color);
    return { color, gray: s === 0, h, l };
  });
  const sorted = [...keyed].sort((a, b) => Number(a.gray) - Number(b.gray) || (a.gray ? 0 : a.h - b.h) || a.l - b.l);
  const colors = sorted.map((k) => k.color);
  return sameColors(colors, list.colors) ? list : { ...list, colors };
}

// ---------- Estado, gestos e comandos ----------

/** A lista e a selecionada do painel (a selecionada é do painel, fora do documento e do arquivo). */
export interface SwatchesState {
  readonly list: SwatchList;
  readonly selected: SwatchRef | null;
}

/** O que um clique no painel quer dizer. */
export type SwatchGesture =
  | { readonly kind: 'pick'; readonly ref: SwatchRef }
  | { readonly kind: 'append' }
  | { readonly kind: 'delete'; readonly ref: SwatchRef }
  | { readonly kind: 'none' };

/** Com 21 cores ou mais (a 1ª linha cheia) a amostra do canto de cima à esquerda não é escolhida: o original a trata como o vazio (vistos 21, 22, 26, 252, 253, 254). */
const CORNER_ROW = 21;

/**
 * O clique no painel: o botão direito não faz nada; o vazio acrescenta a pintura da caixa; Ctrl numa amostra a apaga (cursor de tesoura); Shift e Alt são o clique
 * simples e por isso nem entram. Peculiaridade do original seguida: com 21 cores ou mais, o clique na amostra 0 age como o vazio e o Ctrl+clique nela não faz nada.
 */
export function swatchesGesture(list: SwatchList, hit: SwatchRef | 'empty', mods: { ctrl: boolean; button: 'left' | 'right' }): SwatchGesture {
  if (mods.button === 'right') return { kind: 'none' };
  if (hit === 'empty') return { kind: 'append' };
  if (hit.part === 'colors' && hit.index === 0 && list.colors.length >= CORNER_ROW) return mods.ctrl ? { kind: 'none' } : { kind: 'append' };
  return mods.ctrl ? { kind: 'delete', ref: hit } : { kind: 'pick', ref: hit };
}

/** Resultado de um comando: o estado novo, a amostra a aplicar (como um clique) e se marca o "*". */
export interface SwatchesResult {
  readonly state: SwatchesState;
  readonly apply: SwatchRef | null;
  readonly marksChanged: boolean;
}

/** Clique numa amostra: ela vira a selecionada e é aplicada. */
export function pickSwatch(state: SwatchesState, ref: SwatchRef): SwatchesResult {
  return { state: { list: state.list, selected: ref }, apply: ref, marksChanged: true };
}

/** Clique no vazio: a pintura da caixa vai para o fim da sua parte (cor com alfa, mesmo repetida; gradiente com matriz identidade) e vira a selecionada. */
export function appendSwatch(state: SwatchesState, paint: { color: string } | { gradient: Gradient }): SwatchesResult {
  const { list } = state;
  if ('color' in paint) {
    const color = canonicalColor(paint.color) ?? paint.color;
    return { state: { list: { ...list, colors: [...list.colors, color] }, selected: { part: 'colors', index: list.colors.length } }, apply: null, marksChanged: true };
  }
  const gradient = gradientLook(paint.gradient);
  return { state: { list: { ...list, gradients: [...list.gradients, gradient] }, selected: { part: 'gradients', index: list.gradients.length } }, apply: null, marksChanged: true };
}

/**
 * Add Swatch do menu do Color: a pintura da caixa ativa no fim da sua parte (cor canônica com
 * alfa, mesmo repetida; gradiente com gradientLook). Cor: a selecionada vira a primeira amostra igual da lista nova (a antiga, se já havia);
 * gradiente: a selecionada não muda. null com "sem cor". apply: null; marksChanged: false. Nunca muda o documento: devolve a lista nova (o hook
 * grava com setSwatches, fora do Desfazer).
 */
export function addSwatchFromColor(state: SwatchesState, paint: Fill | null): SwatchesResult | null {
  if (!paint) return null;
  const { list } = state;
  if (paint.gradient) {
    const next: SwatchList = { ...list, gradients: [...list.gradients, gradientLook(paint.gradient)] };
    return { state: { list: next, selected: state.selected }, apply: null, marksChanged: false };
  }
  const color = canonicalColor(paint.color) ?? paint.color;
  const colors = [...list.colors, color];
  return { state: { list: { ...list, colors }, selected: { part: 'colors', index: colors.indexOf(color) } }, apply: null, marksChanged: false };
}

const partLength = (list: SwatchList, part: SwatchPart): number => (part === 'colors' ? list.colors.length : list.gradients.length);
const validRef = (list: SwatchList, ref: SwatchRef | null): ref is SwatchRef => !!ref && ref.index >= 0 && ref.index < partLength(list, ref.part);

/** Duplicate Swatch: copia a selecionada para o fim da sua parte e a cópia vira a selecionada; sem selecionada, null. */
export function duplicateSwatch(state: SwatchesState): SwatchesResult | null {
  const { list, selected } = state;
  if (!validRef(list, selected)) return null;
  const next: SwatchList = selected.part === 'colors' ? { ...list, colors: [...list.colors, list.colors[selected.index]!] } : { ...list, gradients: [...list.gradients, list.gradients[selected.index]!] };
  return { state: { list: next, selected: { part: selected.part, index: partLength(list, selected.part) } }, apply: null, marksChanged: true };
}

/**
 * Delete Swatch (menu: a selecionada) ou Ctrl+clique (`ref`): apaga; a anterior da mesma parte vira a selecionada e é aplicada (era a primeira: a nova
 * primeira). A última cor e o último gradiente nunca saem (null, o item segue habilitado); sem alvo, null.
 */
export function deleteSwatch(state: SwatchesState, ref?: SwatchRef): SwatchesResult | null {
  const { list } = state;
  const target = ref ?? state.selected;
  if (!validRef(list, target) || partLength(list, target.part) <= 1) return null;
  const without = <T>(items: readonly T[]): T[] => items.filter((_, i) => i !== target.index);
  const next: SwatchList = target.part === 'colors' ? { ...list, colors: without(list.colors) } : { ...list, gradients: without(list.gradients) };
  const now: SwatchRef = { part: target.part, index: Math.max(0, target.index - 1) };
  return { state: { list: next, selected: now }, apply: now, marksChanged: true };
}

/** O que um arquivo de cores traz: as cores canônicas e, só no .clr, os gradientes. */
export interface IncomingSwatches {
  readonly colors: readonly string[];
  readonly gradients?: readonly Gradient[];
}

/** Add Colors: acrescenta no fim de cada parte só o que falta (também pulando os repetidos do próprio arquivo). Nada novo = a mesma lista. */
export function addSwatches(list: SwatchList, incoming: IncomingSwatches): SwatchList {
  const colors = [...list.colors];
  for (const c of incoming.colors) if (!colors.includes(c)) colors.push(c);
  const gradients = [...list.gradients];
  for (const g of incoming.gradients ?? []) if (!gradients.some((x) => sameGradient(x, g))) gradients.push(g);
  if (colors.length === list.colors.length && gradients.length === list.gradients.length) return list;
  return { colors, gradients };
}

/**
 * Replace Colors: troca as cores (sem repetidas, a primeira fica) e, com `gradients` (.clr), os gradientes; .act e .gif só as cores. Uma parte que o
 * arquivo deixaria vazia fica como estava (nenhuma parte fica vazia). Nada muda = a mesma lista.
 */
export function replaceSwatches(list: SwatchList, incoming: IncomingSwatches): SwatchList {
  const unique = incoming.colors.filter((c, i, all) => all.indexOf(c) === i);
  const colors = unique.length ? unique : list.colors;
  const gradients = incoming.gradients?.length ? incoming.gradients : list.gradients;
  const next = { colors, gradients };
  return sameSwatchList(list, next) ? list : next;
}

/** Os comandos do menu do painel. */
export type SwatchesCommand = 'duplicate' | 'delete' | 'add' | 'replace' | 'loadDefault' | 'save' | 'saveAsDefault' | 'clear' | 'web216' | 'sort';

/** Rótulo do menu → comando. */
export const SWATCHES_MENU_COMMANDS: Readonly<Record<string, SwatchesCommand>> = {
  'Duplicate Swatch': 'duplicate',
  'Delete Swatch': 'delete',
  'Add Colors...': 'add',
  'Replace Colors...': 'replace',
  'Load Default Colors': 'loadDefault',
  'Save Colors...': 'save',
  'Save as Default': 'saveAsDefault',
  'Clear Colors': 'clear',
  'Web 216': 'web216',
  'Sort by Color': 'sort',
};

/**
 * Quais comandos marcam o documento como alterado ("*"), do original: os que aplicam uma cor na barra (clique,
 * clique no vazio, Duplicate e Delete). Replace segue o Add; Save Colors e Save as Default não mudam o documento. Nenhum comando grava passo de Desfazer.
 */
export const SWATCHES_COMMAND_MARKS_CHANGED: Readonly<Record<SwatchesCommand | 'pick' | 'append', boolean>> = {
  pick: true,
  append: true,
  duplicate: true,
  delete: true,
  add: false,
  replace: false,
  loadDefault: false,
  save: false,
  saveAsDefault: false,
  clear: false,
  web216: false,
  sort: false,
};
