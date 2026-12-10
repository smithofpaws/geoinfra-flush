// Filtros das instâncias (Properties > FILTERS): o modelo (sete tipos, campos com os nomes do original), os valores iniciais, o que
// cada campo aceita, as edições da lista, o que a seção mostra, a aplicação à seleção do palco, o Classic Tween (igualar, espelhar e
// interpolar as listas) e o JSON do.nfl e dos presets. Regra do original.
// Código puro e imutável.

import type { BlendMode } from './blend';
import { classicTweenState } from './classicTween';
import { canonicalColor, parseColor, toColor } from './color';
import type { Doc, FrameElement, InstanceRef, Keyframe, Layer } from './document';
import { frameContentAt, setFrameContent } from './document';
import type { GradientStop } from './gradient';
import { MAX_STOPS, MIN_STOPS } from './gradient';
import type { StepAction } from './historyPanel';
import { stagePartFrame, stageParts, type PlacedSelection } from './selection';
import type { TextField } from './text/field';

export type FilterName = 'dropShadow' | 'blur' | 'glow' | 'bevel' | 'gradientGlow' | 'gradientBevel' | 'adjustColor';
export type FilterQuality = 'low' | 'medium' | 'high';
export type BevelType = 'inner' | 'outer' | 'full';

/** Os campos com os nomes do original (strength em %, ângulos em graus, distâncias e Blur em px do palco). Todos explícitos. */
export interface DropShadowFilter { readonly name: 'dropShadow'; readonly enabled: boolean; readonly blurX: number; readonly blurY: number; readonly strength: number; readonly quality: FilterQuality; readonly angle: number; readonly distance: number; readonly knockout: boolean; readonly inner: boolean; readonly hideObject: boolean; readonly color: string }
export interface BlurFilter { readonly name: 'blur'; readonly enabled: boolean; readonly blurX: number; readonly blurY: number; readonly quality: FilterQuality }
export interface GlowFilter { readonly name: 'glow'; readonly enabled: boolean; readonly blurX: number; readonly blurY: number; readonly strength: number; readonly quality: FilterQuality; readonly color: string; readonly knockout: boolean; readonly inner: boolean }
export interface BevelFilter { readonly name: 'bevel'; readonly enabled: boolean; readonly blurX: number; readonly blurY: number; readonly strength: number; readonly quality: FilterQuality; readonly shadowColor: string; readonly highlightColor: string; readonly angle: number; readonly distance: number; readonly knockout: boolean; readonly type: BevelType }
/** Gradient Glow e Gradient Bevel: `stops` com cor #rrggbb[aa] e posição 0–255, 2 a 15 em ordem. */
export interface GradientFilter { readonly name: 'gradientGlow' | 'gradientBevel'; readonly enabled: boolean; readonly blurX: number; readonly blurY: number; readonly strength: number; readonly quality: FilterQuality; readonly angle: number; readonly distance: number; readonly knockout: boolean; readonly type: BevelType; readonly stops: readonly GradientStop[] }
export interface AdjustColorFilter { readonly name: 'adjustColor'; readonly enabled: boolean; readonly brightness: number; readonly contrast: number; readonly saturation: number; readonly hue: number }
export type Filter = DropShadowFilter | BlurFilter | GlowFilter | BevelFilter | GradientFilter | AdjustColorFilter;

/** O menu do Add filter, na ordem do original: três comandos, separador, os sete. */
export type AddFilterItem = 'removeAll' | 'enableAll' | 'disableAll' | FilterName;
export const ADD_FILTER_MENU: readonly (AddFilterItem | 'separator')[] = [
  'removeAll', 'enableAll', 'disableAll', 'separator', 'dropShadow', 'blur', 'glow', 'bevel', 'gradientGlow', 'gradientBevel', 'adjustColor',
];
export const FILTER_LABELS: Readonly<Record<FilterName, string>> = {
  dropShadow: 'Drop Shadow', blur: 'Blur', glow: 'Glow', bevel: 'Bevel', gradientGlow: 'Gradient Glow', gradientBevel: 'Gradient Bevel', adjustColor: 'Adjust Color',
};
export const FILTER_NAMES: readonly FilterName[] = ['dropShadow', 'blur', 'glow', 'bevel', 'gradientGlow', 'gradientBevel', 'adjustColor'];

/** O filtro novo com os valores iniciais do original. */
export function defaultFilter(name: FilterName): Filter {
  const base = { enabled: true, blurX: 5, blurY: 5, strength: 100, quality: 'low' as const };
  switch (name) {
    case 'dropShadow': return { name, ...base, angle: 45, distance: 5, knockout: false, inner: false, hideObject: false, color: '#000000' };
    case 'blur': return { name, enabled: true, blurX: 5, blurY: 5, quality: 'low' };
    case 'glow': return { name, ...base, color: '#ff0000', knockout: false, inner: false };
    case 'bevel': return { name, ...base, shadowColor: '#000000', highlightColor: '#ffffff', angle: 45, distance: 5, knockout: false, type: 'inner' };
    case 'gradientGlow': return { name, ...base, angle: 45, distance: 5, knockout: false, type: 'outer', stops: [{ color: '#ffffff00', position: 0 }, { color: '#000000', position: 255 }] };
    case 'gradientBevel': return { name, ...base, angle: 45, distance: 5, knockout: false, type: 'inner', stops: [{ color: '#ffffff', position: 0 }, { color: '#ff000000', position: 128 }, { color: '#000000', position: 255 }] };
    case 'adjustColor': return { name, enabled: true, brightness: 0, contrast: 0, saturation: 0, hue: 0 };
  }
}

// ---------- Campos ----------

/** Os campos editáveis, com o rótulo e a ordem de cada filtro no Properties. */
export type FilterField =
  | 'blurX' | 'blurY' | 'strength' | 'quality' | 'angle' | 'distance' | 'knockout' | 'inner' | 'hideObject'
  | 'color' | 'shadowColor' | 'highlightColor' | 'type' | 'stops' | 'brightness' | 'contrast' | 'saturation' | 'hue';
interface FieldDef { readonly field: FilterField; readonly label: string; readonly unit?: 'px' | '%' | '°' }
const BX: FieldDef = { field: 'blurX', label: 'Blur X', unit: 'px' };
const BY: FieldDef = { field: 'blurY', label: 'Blur Y', unit: 'px' };
const ST: FieldDef = { field: 'strength', label: 'Strength', unit: '%' };
const QU: FieldDef = { field: 'quality', label: 'Quality' };
const AN: FieldDef = { field: 'angle', label: 'Angle', unit: '°' };
const DI: FieldDef = { field: 'distance', label: 'Distance', unit: 'px' };
const KO: FieldDef = { field: 'knockout', label: 'Knockout' };
const TY: FieldDef = { field: 'type', label: 'Type' };
export const FILTER_FIELDS: Readonly<Record<FilterName, readonly FieldDef[]>> = {
  dropShadow: [BX, BY, ST, QU, AN, DI, KO, { field: 'inner', label: 'Inner shadow' }, { field: 'hideObject', label: 'Hide object' }, { field: 'color', label: 'Color' }],
  blur: [BX, BY, QU],
  glow: [BX, BY, ST, QU, { field: 'color', label: 'Color' }, KO, { field: 'inner', label: 'Inner glow' }],
  bevel: [BX, BY, ST, QU, { field: 'shadowColor', label: 'Shadow' }, { field: 'highlightColor', label: 'Highlight' }, AN, DI, KO, TY],
  gradientGlow: [BX, BY, ST, QU, AN, DI, KO, TY, { field: 'stops', label: 'Gradient' }],
  gradientBevel: [BX, BY, ST, QU, AN, DI, KO, TY, { field: 'stops', label: 'Gradient' }],
  adjustColor: [
    { field: 'brightness', label: 'Brightness' }, { field: 'contrast', label: 'Contrast' },
    { field: 'saturation', label: 'Saturation' }, { field: 'hue', label: 'Hue' },
  ],
};

export type NumericFilterField = 'blurX' | 'blurY' | 'strength' | 'angle' | 'distance' | 'brightness' | 'contrast' | 'saturation' | 'hue';
/** Faixa de cada campo numérico: fora dela vai ao limite sem aviso; só o Strength corta os decimais. */
export const FILTER_FIELD_RANGE: Readonly<Record<NumericFilterField, { readonly min: number; readonly max: number; readonly integer: boolean }>> = {
  blurX: { min: 0, max: 255, integer: false },
  blurY: { min: 0, max: 255, integer: false },
  strength: { min: 0, max: 25500, integer: true },
  angle: { min: 0, max: 360, integer: false },
  distance: { min: -255, max: 255, integer: false },
  brightness: { min: -100, max: 100, integer: false },
  contrast: { min: -100, max: 100, integer: false },
  saturation: { min: -100, max: 100, integer: false },
  hue: { min: -180, max: 180, integer: false },
};
export const isNumericFilterField = (f: string): f is NumericFilterField => Object.prototype.hasOwnProperty.call(FILTER_FIELD_RANGE, f);

/** -0 nunca sai: o toEqual do Vitest separa -0 de 0. */
const z = (n: number): number => n || 0;

function clampNumeric(field: NumericFilterField, v: number): number {
  const r = FILTER_FIELD_RANGE[field];
  const n = r.integer ? Math.trunc(v) : v;
  return z(Math.max(r.min, Math.min(r.max, n)));
}

/**
 * O texto confirmado → o valor guardado: vírgula vale ponto; não numérico (letra, vazio) vale 0; Strength corta para o zero
 * (50,7 → 50, 99,5 → 99); os outros guardam os decimais; preso na faixa sem sinal de aviso. Nunca -0.
 */
export function parseFilterField(field: NumericFilterField, text: string): number {
  const t = text.trim().replace(',', '.');
  const n = /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : 0;
  return clampNumeric(field, n);
}

/** Arrastar o número: start + dx (1 por pixel de tela), com o mesmo corte e a mesma faixa do campo. */
export const scrubFilterField = (field: NumericFilterField, start: number, dxPx: number): number => clampNumeric(field, start + Math.round(dxPx));

/** O texto mostrado: inteiro sem casas, senão uma casa (5,57 → "5.6"; 6,6667 → "6.7"). */
export function filterFieldText(v: number): string {
  if (Number.isInteger(v)) return String(z(v));
  const t = v.toFixed(1);
  return Number(t) === 0 ? '0' : t;
}

/**
 * O par Blur X/Y depois de mudar `which` para `value` com o cadeado ligado: o outro × value/antigo (preso a 0–255); antigo 0 → o
 * outro vai a `value`. Desligado: só o mudado.
 */
export function lockedBlur(blurX: number, blurY: number, which: 'blurX' | 'blurY', value: number, locked: boolean): { blurX: number; blurY: number } {
  const v = clampNumeric(which, value);
  const old = which === 'blurX' ? blurX : blurY;
  const other = which === 'blurX' ? blurY : blurX;
  const next = locked ? clampNumeric(which === 'blurX' ? 'blurY' : 'blurX', old === 0 ? v : (other * v) / old) : other;
  return which === 'blurX' ? { blurX: v, blurY: next } : { blurX: next, blurY: v };
}

/** O filtro neutro do Classic Tween: Blur X, Blur Y, Strength e Distance 0 (os que o tipo tem); Adjust Color com os quatro em 0. */
export function neutralFilter(f: Filter): Filter {
  if (f.name === 'adjustColor') return { ...f, brightness: 0, contrast: 0, saturation: 0, hue: 0 };
  const zeroed: Record<string, number> = {};
  for (const k of ['blurX', 'blurY', 'strength', 'distance'] as const) if (k in f) zeroed[k] = 0;
  return { ...f, ...zeroed } as Filter;
}

// ---------- Edições da lista ----------

/** Um gesto da seção (índices da lista mostrada). */
export type FilterListEdit =
  | { readonly kind: 'add'; readonly name: FilterName }
  | { readonly kind: 'remove'; readonly index: number }
  | { readonly kind: 'removeAll' }
  | { readonly kind: 'enable'; readonly index: number; readonly enabled: boolean }
  | { readonly kind: 'enableAll'; readonly enabled: boolean }
  | { readonly kind: 'move'; readonly from: number; readonly to: number }
  | { readonly kind: 'reset'; readonly index: number }
  | { readonly kind: 'field'; readonly index: number; readonly field: FilterField; readonly value: number | boolean | string | readonly GradientStop[]; readonly locked?: boolean }
  | { readonly kind: 'touch' }
  | { readonly kind: 'paste'; readonly at: number; readonly filters: readonly Filter[] }
  | { readonly kind: 'replace'; readonly filters: readonly Filter[] };

const QUALITIES: readonly string[] = ['low', 'medium', 'high'];
const TYPES: readonly string[] = ['inner', 'outer', 'full'];

/** O filtro com o campo trocado (valor do tipo errado ou campo que o filtro não tem: o mesmo filtro). */
function withField(f: Filter, field: FilterField, value: number | boolean | string | readonly GradientStop[], locked: boolean): Filter {
  if (!(field in f)) return f;
  const rec = f as unknown as Record<string, unknown>;
  if (isNumericFilterField(field)) {
    if (typeof value !== 'number') return f;
    if ((field === 'blurX' || field === 'blurY') && 'blurX' in f && 'blurY' in f) {
      const pair = lockedBlur(f.blurX, f.blurY, field, value, locked);
      return pair.blurX === f.blurX && pair.blurY === f.blurY ? f : ({ ...f, ...pair } as Filter);
    }
    const n = clampNumeric(field, value);
    return rec[field] === n ? f : ({ ...f, [field]: n } as Filter);
  }
  if (field === 'knockout' || field === 'inner' || field === 'hideObject') {
    return typeof value === 'boolean' && rec[field] !== value ? ({ ...f, [field]: value } as Filter) : f;
  }
  if (field === 'quality' || field === 'type') {
    const ok = typeof value === 'string' && (field === 'quality' ? QUALITIES : TYPES).includes(value);
    return ok && rec[field] !== value ? ({ ...f, [field]: value } as Filter) : f;
  }
  if (field === 'stops') {
    if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') return f;
    return JSON.stringify(rec.stops) === JSON.stringify(value) ? f : ({ ...f, stops: value } as Filter);
  }
  // Cores: canônica (#rrggbb[aa]); o que não é cor não muda nada.
  const c = typeof value === 'string' ? canonicalColor(value) : undefined;
  return c && rec[field] !== c ? ({ ...f, [field]: c } as Filter) : f;
}

/** A lista depois do gesto; a mesma lista quando nada muda. `field` num número passa por lockedBlur quando é Blur. Não muta. */
export function editFilterList(list: readonly Filter[], edit: FilterListEdit): readonly Filter[] {
  const at = (i: number): boolean => Number.isInteger(i) && i >= 0 && i < list.length;
  switch (edit.kind) {
    case 'add': return [...list, defaultFilter(edit.name)];
    case 'remove': return at(edit.index) ? list.filter((_, i) => i !== edit.index) : list;
    case 'removeAll': return list.length ? [] : list;
    case 'enable': return at(edit.index) && list[edit.index]!.enabled !== edit.enabled ? list.map((f, i) => (i === edit.index ? { ...f, enabled: edit.enabled } : f)) : list;
    case 'enableAll': return list.some((f) => f.enabled !== edit.enabled) ? list.map((f) => (f.enabled === edit.enabled ? f : { ...f, enabled: edit.enabled })) : list;
    case 'move': {
      if (!at(edit.from) || edit.from === edit.to) return list;
      const to = Math.max(0, Math.min(list.length - 1, edit.to));
      if (to === edit.from) return list;
      const rest = list.filter((_, i) => i !== edit.from);
      return [...rest.slice(0, to), list[edit.from]!, ...rest.slice(to)];
    }
    case 'reset': {
      if (!at(edit.index)) return list;
      const f = list[edit.index]!;
      const fresh = { ...defaultFilter(f.name), enabled: f.enabled } as Filter;
      return JSON.stringify(fresh) === JSON.stringify(f) ? list : list.map((x, i) => (i === edit.index ? fresh : x));
    }
    case 'field': {
      if (!at(edit.index)) return list;
      const f = list[edit.index]!;
      const next = withField(f, edit.field, edit.value, edit.locked ?? false);
      return next === f ? list : list.map((x, i) => (i === edit.index ? next : x));
    }
    case 'touch': return list;
    case 'paste': {
      if (!edit.filters.length) return list;
      const to = Math.max(0, Math.min(list.length, edit.at));
      return [...list.slice(0, to), ...edit.filters, ...list.slice(to)];
    }
    case 'replace': return JSON.stringify(edit.filters) === JSON.stringify(list) ? list : edit.filters;
  }
}

/** O outro keyframe do tween depois do gesto (escolha do Flush): estrutura espelhada com neutralFilter, valores não. */
export function mirrorFilterEdit(other: readonly Filter[], edit: FilterListEdit, after: readonly Filter[]): readonly Filter[] {
  switch (edit.kind) {
    case 'add': {
      const added = after.at(-1);
      return added ? [...other, neutralFilter(added)] : other;
    }
    case 'remove': return edit.index >= 0 && edit.index < other.length ? other.filter((_, i) => i !== edit.index) : other;
    case 'removeAll': return [];
    case 'move': return editFilterList(other, edit);
    case 'paste': {
      if (!edit.filters.length) return other;
      const to = Math.max(0, Math.min(other.length, edit.at));
      return [...other.slice(0, to), ...edit.filters.map(neutralFilter), ...other.slice(to)];
    }
    case 'replace': return after.map(neutralFilter);
    default: return other;
  }
}

/**
 * O passo de cada gesto (tabela em historyPanel.ts): campo, Reset e touch gravam 2 linhas (a 1ª vazia, como o original); o resto 1.
 * Cadeado, selecionar linha e Copy não são edições.
 */
export function filterEditStep(edit: FilterListEdit): { readonly action: StepAction; readonly lines: 1 | 2 } {
  switch (edit.kind) {
    case 'add': return { action: 'filters.add', lines: 1 };
    case 'remove': return { action: 'filters.remove', lines: 1 };
    case 'removeAll': return { action: 'filters.removeAll', lines: 1 };
    case 'enable': return { action: edit.enabled ? 'filters.enable' : 'filters.disable', lines: 1 };
    case 'enableAll': return { action: edit.enabled ? 'filters.enableAll' : 'filters.disableAll', lines: 1 };
    case 'move': return { action: 'filters.order', lines: 1 };
    case 'paste': return { action: 'filters.paste', lines: 1 };
    case 'replace': return { action: 'filters.preset', lines: 1 };
    case 'field': case 'reset': case 'touch': return { action: 'filters.field', lines: 2 };
  }
}

// ---------- O que a seção mostra ----------

/** O que DISPLAY e FILTERS mostram; null no PropertiesTarget = alguma instância não aceita (Graphic). */
export interface DisplayView {
  /** null = Blending diferentes (lista em branco). */
  readonly blend: BlendMode | null;
  /** null = listas diferentes (a lista aparece vazia; o gesto vale a partir da lista vazia). */
  readonly filters: readonly Filter[] | null;
  /** Cache as bitmap; null = instâncias com valores diferentes (a caixa fica indeterminada). */
  readonly cache: boolean | null;
}

/** O valor que o clique na caixa grava: indeterminada ou desligada → ligar; ligada → desligar. */
export function cacheAsBitmapClick(cache: boolean | null): boolean {
  return cache !== true;
}

const NO_FILTERS: readonly Filter[] = [];
const filtersOf = (r: InstanceRef): readonly Filter[] => r.filters ?? NO_FILTERS;
const blendOf = (r: InstanceRef): BlendMode => r.blendMode ?? 'normal';
const sameList = (a: readonly Filter[], b: readonly Filter[]): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

export function displayView(refs: readonly InstanceRef[]): DisplayView | null {
  if (!refs.length || refs.some((r) => r.type === 'graphic')) return null;
  const mode = blendOf(refs[0]!);
  const list = filtersOf(refs[0]!);
  return {
    blend: refs.every((r) => blendOf(r) === mode) ? mode : null,
    filters: refs.every((r) => sameList(filtersOf(r), list)) ? list : null,
    cache: refs.every((r) => !!r.cacheAsBitmap === !!refs[0]!.cacheAsBitmap) ? !!refs[0]!.cacheAsBitmap : null,
  };
}

/** As instâncias selecionadas em todas as camadas (stageParts, depois o índice); [] se a seleção tem outra coisa. */
export function selectedInstanceRefs(doc: Doc, sel: PlacedSelection | null): readonly InstanceRef[] {
  const out: InstanceRef[] = [];
  for (const part of stageParts(sel)) {
    if (part.selection.lifted.floating.edges.length) return [];
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel!, part));
    if (!content) return [];
    for (const i of part.selection.groups) {
      const g = content.elements[i];
      if (!g?.instance) return [];
      out.push(g.instance);
    }
  }
  return out;
}

interface Target { readonly layer: number; /** o quadro que identifica o keyframe da instância. */ readonly frame: number; readonly index: number; readonly element: FrameElement }

/** Cada keyframe (camada, quadro) com instância selecionada, uma vez. */
const keyframesOf = (targets: readonly Target[]): [number, number][] => [...new Map(targets.map((t) => [`${t.layer}:${t.frame}`, [t.layer, t.frame] as [number, number]])).values()];

/** As instâncias selecionadas (só instâncias); null se a seleção tem outra coisa ou nada. */
function selectedTargets(doc: Doc, sel: PlacedSelection | null): readonly Target[] | null {
  if (!sel) return null;
  const out: Target[] = [];
  for (const part of stageParts(sel)) {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    if (!content || part.selection.lifted.floating.edges.length || !part.selection.groups.length) return null;
    for (const i of part.selection.groups) {
      const g = content.elements[i];
      if (!g?.instance) return null;
      out.push({ layer: part.layer, frame: stagePartFrame(sel, part), index: i, element: g });
    }
  }
  return out.length ? out : null;
}

/** `f` aplicado ao InstanceRef de cada elemento (quadro e camada dados); a ordem e a quantidade não mudam. */
function mapElements(doc: Doc, layer: number, frame: number, picks: ReadonlySet<number>, f: (r: InstanceRef) => InstanceRef): Doc {
  const content = frameContentAt(doc, layer, frame);
  if (!content) return doc;
  let changed = false;
  const elements = content.elements.map((g, i) => {
    if (!picks.has(i) || !g.instance) return g;
    const ref = f(g.instance);
    if (ref === g.instance) return g;
    changed = true;
    return { ...g, instance: ref };
  });
  return changed ? setFrameContent(doc, layer, frame, { shape: content.shape, elements }) : doc;
}

/** A instância com a lista nova (a chave sai quando vazia). */
function withFilters(r: InstanceRef, list: readonly Filter[]): InstanceRef {
  const { filters: _f, ...rest } = r;
  return list.length ? { ...rest, filters: list } : rest;
}

/** Os keyframes ligados ao de `key` por um Classic Tween que funciona (chegada do trecho de antes e partida do próprio). */
function tweenPartners(layer: Layer, key: Keyframe): Keyframe[] {
  const i = layer.keyframes.indexOf(key);
  const out: Keyframe[] = [];
  if (i < 0) return out;
  if (classicTweenState(layer, i) === 'classic') out.push(layer.keyframes[i + 1]!);
  if (i > 0 && classicTweenState(layer, i - 1) === 'classic') out.push(layer.keyframes[i - 1]!);
  return out;
}

/**
 * O gesto em todas as instâncias selecionadas (Movie Clip e Button): a lista nova é editFilterList(lista do painel, edit) — a lista
 * do painel é a comum, ou [] com listas diferentes — e vai para cada uma (sem `filters` explícito vazio: a chave sai). Para cada
 * instância que é o elemento 0 de um keyframe com Classic Tween funcionando (partida ou chegada), o elemento 0 do outro keyframe
 * recebe mirrorFilterEdit (ou os neutros da lista nova, quando a lista da instância não era a do painel). Ordem e quantidade de
 * elementos não mudam (a seleção continua). null = a seleção não é só de instâncias aceitas. O próprio `doc` quando nada muda.
 */
export function applyStageFilterEdit(doc: Doc, sel: PlacedSelection | null, edit: FilterListEdit): Doc | null {
  const targets = selectedTargets(doc, sel);
  if (!targets || targets.some((t) => t.element.instance!.type === 'graphic')) return null;
  const view = displayView(targets.map((t) => t.element.instance!));
  const panel = view?.filters ?? NO_FILTERS;
  const after = editFilterList(panel, edit);
  // Os keyframes parceiros, lidos antes de mudar o documento (o elemento 0 de cada keyframe onde está a instância).
  const mirrors: { layer: number; start: number; list: readonly Filter[] }[] = [];
  for (const t of targets) {
    if (t.index !== 0) continue;
    const layer = doc.timelines[0]!.layers[t.layer]!;
    const key = layer.keyframes.find((k) => t.frame >= k.start && t.frame < k.start + k.duration);
    if (!key) continue;
    const own = filtersOf(t.element.instance!);
    for (const other of tweenPartners(layer, key)) {
      const first = other.elements[0];
      if (!first?.instance || first.instance.type === 'graphic') continue;
      const before = filtersOf(first.instance);
      const list = sameList(own, panel) ? mirrorFilterEdit(before, edit, after) : after.map(neutralFilter);
      if (!sameList(before, list)) mirrors.push({ layer: t.layer, start: other.start, list });
    }
  }
  let next = doc;
  for (const [layer, frame] of keyframesOf(targets)) {
    const picks = new Set(targets.filter((t) => t.layer === layer && t.frame === frame).map((t) => t.index));
    next = mapElements(next, layer, frame, picks, (r) => (sameList(filtersOf(r), after) ? r : withFilters(r, after)));
  }
  for (const m of mirrors) next = mapElements(next, m.layer, m.start, new Set([0]), (r) => withFilters(r, m.list));
  return next;
}

// ---------- Campo de texto ----------

/** Os campos de texto selecionados em todas as camadas; [] se a seleção tem outra coisa (forma, grupo, instância) ou nada. */
export function selectedTextFields(doc: Doc, sel: PlacedSelection | null): readonly TextField[] {
  const targets = selectedTextTargets(doc, sel);
  return targets ? targets.map((t) => t.element.text!) : [];
}

function selectedTextTargets(doc: Doc, sel: PlacedSelection | null): readonly Target[] | null {
  if (!sel) return null;
  const out: Target[] = [];
  for (const part of stageParts(sel)) {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part));
    if (!content || part.selection.lifted.floating.edges.length || !part.selection.groups.length) return null;
    for (const i of part.selection.groups) {
      const g = content.elements[i];
      if (!g?.text) return null;
      out.push({ layer: part.layer, frame: stagePartFrame(sel, part), index: i, element: g });
    }
  }
  return out.length ? out : null;
}

/** A lista que a seção FILTERS do campo mostra: a comum; null com listas diferentes; [] sem filtro. */
export function textFiltersView(fields: readonly TextField[]): readonly Filter[] | null {
  if (!fields.length) return NO_FILTERS;
  const list = fields[0]!.filters ?? NO_FILTERS;
  return fields.every((f) => sameList(f.filters ?? NO_FILTERS, list)) ? list : null;
}

/** O campo com a lista nova (a chave sai quando vazia). */
function textWithFilters(t: TextField, list: readonly Filter[]): TextField {
  const { filters: _f, ...rest } = t;
  return list.length ? { ...rest, filters: list } : rest;
}

/**
 * O gesto do painel (editFilterList) em todos os campos selecionados; a chave sai quando a lista fica vazia. A lista do painel é a comum, ou []
 * com listas diferentes. null = a seleção não é só de campos; o próprio doc se nada muda. O Classic Tween não espelha o filtro de campo (não conferido).
 */
export function applyStageTextFilterEdit(doc: Doc, sel: PlacedSelection | null, edit: FilterListEdit): Doc | null {
  const targets = selectedTextTargets(doc, sel);
  if (!targets) return null;
  const panel = textFiltersView(targets.map((t) => t.element.text!)) ?? NO_FILTERS;
  const after = editFilterList(panel, edit);
  let next = doc;
  for (const [layer, frame] of keyframesOf(targets)) {
    const picks = new Set(targets.filter((t) => t.layer === layer && t.frame === frame).map((t) => t.index));
    const content = frameContentAt(next, layer, frame);
    if (!content) continue;
    let changed = false;
    const elements = content.elements.map((g, i) => {
      if (!picks.has(i) || !g.text || sameList(g.text.filters ?? NO_FILTERS, after)) return g;
      changed = true;
      return { ...g, text: textWithFilters(g.text, after) };
    });
    if (changed) next = setFrameContent(next, layer, frame, { shape: content.shape, elements });
  }
  return next;
}

/** Blending em todas as instâncias selecionadas aceitas; null = nada muda (o mesmo modo não grava) ou seleção sem instância aceita. */
export function applyStageBlend(doc: Doc, sel: PlacedSelection | null, mode: BlendMode): Doc | null {
  const targets = selectedTargets(doc, sel);
  if (!targets) return null;
  const accepted = targets.filter((t) => t.element.instance!.type !== 'graphic');
  if (!accepted.length) return null;
  let next = doc;
  for (const [layer, frame] of keyframesOf(accepted)) {
    const picks = new Set(accepted.filter((t) => t.layer === layer && t.frame === frame).map((t) => t.index));
    next = mapElements(next, layer, frame, picks, (r) => {
      if (blendOf(r) === mode) return r;
      const { blendMode: _b, ...rest } = r;
      return mode === 'normal' ? rest : { ...rest, blendMode: mode };
    });
  }
  return next === doc ? null : next;
}

/**
 * Cache as bitmap em todas as instâncias selecionadas aceitas (não Graphic); null = nada muda ou seleção sem instância aceita. Cada keyframe tem a sua marca
 * (não espelha no parceiro do Classic Tween).
 */
export function applyStageCacheAsBitmap(doc: Doc, sel: PlacedSelection | null, on: boolean): Doc | null {
  const targets = selectedTargets(doc, sel);
  if (!targets) return null;
  const accepted = targets.filter((t) => t.element.instance!.type !== 'graphic');
  if (!accepted.length) return null;
  let next = doc;
  for (const [layer, frame] of keyframesOf(accepted)) {
    const picks = new Set(accepted.filter((t) => t.layer === layer && t.frame === frame).map((t) => t.index));
    next = mapElements(next, layer, frame, picks, (r) => {
      if (!!r.cacheAsBitmap === on) return r;
      const { cacheAsBitmap: _c, ...rest } = r;
      return on ? { ...rest, cacheAsBitmap: true as const } : rest;
    });
  }
  return next === doc ? null : next;
}

// ---------- Classic Tween ----------

/**
 * A partida e a chegada do mesmo tamanho, alinhadas pela maior subsequência comum de nomes (no empate, passa primeiro o da partida);
 * o que falta de um lado entra como neutralFilter do outro. As mesmas listas quando já alinhadas.
 */
export function alignFilterLists(start: readonly Filter[], end: readonly Filter[]): { readonly start: readonly Filter[]; readonly end: readonly Filter[] } {
  const n = start.length;
  const m = end.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] = start[i]!.name === end[j]!.name ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const a: Filter[] = [];
  const b: Filter[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && start[i]!.name === end[j]!.name) {
      a.push(start[i++]!);
      b.push(end[j++]!);
    } else if (i < n && (j >= m || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      a.push(start[i]!);
      b.push(neutralFilter(start[i++]!));
    } else {
      a.push(neutralFilter(end[j]!));
      b.push(end[j++]!);
    }
  }
  const aligned = a.length === n && b.length === m && a.every((x, k) => x === start[k]) && b.every((x, k) => x === end[k]);
  return aligned ? { start, end } : { start: a, end: b };
}

const lerp = (a: number, b: number, f: number): number => a + (b - a) * f;
function lerpColor(a: string, b: string, f: number): string {
  const ca = parseColor(a);
  const cb = parseColor(b);
  if (!ca || !cb) return a;
  const ch = (x: number, y: number) => Math.round(lerp(x, y, f));
  return toColor({ r: ch(ca.r, cb.r), g: ch(ca.g, cb.g), b: ch(ca.b, cb.b), a: ch(ca.a, cb.a) });
}

function lerpOne(a: Filter, b: Filter, f: number): Filter {
  const out: Record<string, unknown> = { ...a };
  const bb = b as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(a)) {
    if (k === 'enabled' || k === 'name') continue;
    if (isNumericFilterField(k) && typeof v === 'number' && typeof bb[k] === 'number') out[k] = lerp(v, bb[k] as number, f);
    else if ((k === 'color' || k === 'shadowColor' || k === 'highlightColor') && typeof v === 'string' && typeof bb[k] === 'string') out[k] = lerpColor(v, bb[k] as string, f);
    else if (k === 'stops') {
      const sa = v as readonly GradientStop[];
      const sb = bb[k] as readonly GradientStop[];
      if (sa.length === sb.length) out[k] = sa.map((s, i) => ({ color: lerpColor(s.color, sb[i]!.color, f), position: Math.round(lerp(s.position, sb[i]!.position, f)) }));
    }
  }
  return out as unknown as Filter;
}

/**
 * O quadro do meio: par a par (listas já alinhadas; senão alignFilterLists antes), números em linha reta com `f`, cores por canal
 * (com alfa) arredondadas, gradientes com o mesmo número de ponteiros interpolados (senão os da partida), o resto da partida.
 */
export function lerpFilterLists(start: readonly Filter[], end: readonly Filter[], f: number): readonly Filter[] {
  const aligned = start.length === end.length && start.every((s, i) => s.name === end[i]!.name) ? { start, end } : alignFilterLists(start, end);
  return aligned.start.map((s, i) => lerpOne(s, aligned.end[i]!, f));
}

// ---------- JSON (.nfl e presets) ----------

/** JSON do .nfl e dos presets (os campos de Filter, `stops` como [[cor, posição], …]). */
export function filterToJson(f: Filter): object {
  if ('stops' in f) return { ...f, stops: f.stops.map((s) => [s.color, s.position]) };
  return { ...f };
}

/** null = inválido (nome desconhecido, campo faltando, fora da faixa do Properties, cor ilegível); quem chama decide o erro. */
export function filterFromJson(x: unknown): Filter | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  const name = o.name;
  if (typeof name !== 'string' || !(FILTER_NAMES as readonly string[]).includes(name)) return null;
  if (typeof o.enabled !== 'boolean') return null;
  const base = defaultFilter(name as FilterName);
  const out: Record<string, unknown> = { name, enabled: o.enabled };
  for (const key of Object.keys(base)) {
    if (key === 'name' || key === 'enabled') continue;
    const v = o[key];
    if (isNumericFilterField(key)) {
      const r = FILTER_FIELD_RANGE[key];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < r.min || v > r.max) return null;
      out[key] = v;
    } else if (key === 'knockout' || key === 'inner' || key === 'hideObject') {
      if (typeof v !== 'boolean') return null;
      out[key] = v;
    } else if (key === 'quality' || key === 'type') {
      if (typeof v !== 'string' || !(key === 'quality' ? QUALITIES : TYPES).includes(v)) return null;
      out[key] = v;
    } else if (key === 'stops') {
      if (!Array.isArray(v) || v.length < MIN_STOPS || v.length > MAX_STOPS) return null;
      const stops: GradientStop[] = [];
      for (const s of v) {
        if (!Array.isArray(s) || s.length !== 2) return null;
        const c = typeof s[0] === 'string' ? canonicalColor(s[0]) : undefined;
        const p = s[1];
        if (!c || typeof p !== 'number' || !Number.isInteger(p) || p < 0 || p > 255) return null;
        stops.push({ color: c, position: p });
      }
      out[key] = stops;
    } else {
      const c = typeof v === 'string' ? canonicalColor(v) : undefined;
      if (!c) return null;
      out[key] = c;
    }
  }
  return out as unknown as Filter;
}
