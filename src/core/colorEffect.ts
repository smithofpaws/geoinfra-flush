// Color Effect das instâncias (Properties > COLOR EFFECT): o Style e os oito campos do Advanced, a conta que desenha, a
// composição de instâncias aninhadas, o recolorir do conteúdo, o que cada campo aceita e o que o painel lembra.
// Regra do original descrita. Código puro, imutável.

import { opaqueColor, parseColor, toColor, withChannel } from './color';
import type { Doc, FrameContent, FrameElement, GroupElement } from './document';
import { frameContentAt, setFrameContent } from './document';
import { isRasterInstance } from './filterRaster';
import { mapStopColors } from './gradient';
import type { StepAction } from './historyPanel';
import { stagePartFrame, stageParts, type PlacedSelection } from './selection';
import { withBitmapRecolor, type Fill, type Shape, type Stroke } from './shape';

/** Style da lista do Color Effect, na ordem do original. */
export type ColorStyle = 'none' | 'brightness' | 'tint' | 'advanced' | 'alpha';
export const COLOR_STYLE_LIST: readonly { readonly style: ColorStyle; readonly label: string }[] = [
  { style: 'none', label: 'None' },
  { style: 'brightness', label: 'Brightness' },
  { style: 'tint', label: 'Tint' },
  { style: 'advanced', label: 'Advanced' },
  { style: 'alpha', label: 'Alpha' },
];

/** Os oito campos do Advanced (inteiros): porcentagem -100..100 e soma -255..255 de alfa, vermelho, verde e azul. */
export interface AdvancedFields {
  readonly alphaPercent: number;
  readonly alphaAmount: number;
  readonly redPercent: number;
  readonly redAmount: number;
  readonly greenPercent: number;
  readonly greenAmount: number;
  readonly bluePercent: number;
  readonly blueAmount: number;
}
export type AdvancedField = keyof AdvancedFields;
/** A ordem dos oito no .nfl e nos passos de Color Effect Advanced. */
export const ADVANCED_FIELD_ORDER: readonly AdvancedField[] = [
  'alphaPercent', 'alphaAmount', 'redPercent', 'redAmount', 'greenPercent', 'greenAmount', 'bluePercent', 'blueAmount',
];
export const IDENTITY_FIELDS: AdvancedFields = {
  alphaPercent: 100, alphaAmount: 0, redPercent: 100, redAmount: 0, greenPercent: 100, greenAmount: 0, bluePercent: 100, blueAmount: 0,
};

/**
 * O Color Effect de uma instância (None = ausente). Guarda o que o Properties mostra; os oito números que desenham vêm de
 * advancedFieldsOf. Valores sempre inteiros e dentro da faixa do campo; cor do Tint em #rrggbb (opaca).
 */
export type ColorEffect =
  | { readonly style: 'brightness'; readonly brightness: number }
  | { readonly style: 'tint'; readonly color: string; readonly percent: number }
  | { readonly style: 'alpha'; readonly alpha: number }
  | { readonly style: 'advanced'; readonly fields: AdvancedFields };

export const styleOf = (effect: ColorEffect | undefined): ColorStyle => effect?.style ?? 'none';

/** -0 nunca sai: o toEqual do Vitest separa -0 de 0. */
const z = (n: number): number => n || 0;

/** Os oito números do efeito; None → IDENTITY_FIELDS. */
export function advancedFieldsOf(effect: ColorEffect | undefined): AdvancedFields {
  if (!effect) return IDENTITY_FIELDS;
  if (effect.style === 'advanced') return effect.fields;
  if (effect.style === 'alpha') return { ...IDENTITY_FIELDS, alphaPercent: z(effect.alpha) };
  if (effect.style === 'brightness') {
    const b = effect.brightness;
    const percent = 100 - Math.abs(b);
    const amount = b > 0 ? Math.round((51 * b) / 20) : 0;
    return { ...IDENTITY_FIELDS, redPercent: percent, redAmount: z(amount), greenPercent: percent, greenAmount: z(amount), bluePercent: percent, blueAmount: z(amount) };
  }
  const c = parseColor(effect.color) ?? { r: 0, g: 0, b: 0, a: 255 };
  const p = effect.percent;
  const add = (v: number) => z(Math.round((v * p) / 100));
  return {
    ...IDENTITY_FIELDS,
    redPercent: 100 - p, redAmount: add(c.r),
    greenPercent: 100 - p, greenAmount: add(c.g),
    bluePercent: 100 - p, blueAmount: add(c.b),
  };
}

/** A transformação que desenha: multiplicador em 256 avos e soma, por canal [r, g, b, a]. */
export interface ColorTransform {
  readonly mult: readonly [number, number, number, number];
  readonly add: readonly [number, number, number, number];
}
export const IDENTITY_TRANSFORM: ColorTransform = { mult: [256, 256, 256, 256], add: [0, 0, 0, 0] };
export const isIdentityTransform = (t: ColorTransform): boolean => t.mult.every((m) => m === 256) && t.add.every((a) => a === 0);

/** m = round(2,56·p) em inteiros (64p/25) para não depender de ponto flutuante: 100 → 256, 60 → 154, 30 → 77, -50 → -128. None → identidade. */
export function colorTransformOf(effect: ColorEffect | undefined): ColorTransform {
  if (!effect) return IDENTITY_TRANSFORM;
  const f = advancedFieldsOf(effect);
  const m = (p: number) => z(Math.round((64 * p) / 25));
  return {
    mult: [m(f.redPercent), m(f.greenPercent), m(f.bluePercent), m(f.alphaPercent)],
    add: [f.redAmount, f.greenAmount, f.blueAmount, f.alphaAmount],
  };
}

/** O efeito de fora aplicado sobre o de dentro, num só: m = floor(mo·mi/256), soma = so + floor(mo·si/256). Sem prender. */
export function composeColorTransforms(outer: ColorTransform, inner: ColorTransform): ColorTransform {
  const mult = outer.mult.map((mo, i) => Math.floor((mo * inner.mult[i]!) / 256)) as unknown as ColorTransform['mult'];
  const add = outer.add.map((so, i) => so + Math.floor((outer.mult[i]! * inner.add[i]!) / 256)) as unknown as ColorTransform['add'];
  return { mult, add };
}

const clampByte = (v: number): number => Math.max(0, Math.min(255, v));

/** Cada canal (e o alfa, 255 sem `aa`): floor(c·m/256) + soma, preso em 0..255. Cor que parseColor não lê volta igual. */
export function transformColor(color: string, t: ColorTransform): string {
  const c = parseColor(color);
  if (!c) return color;
  const ch = (v: number, i: number) => clampByte(Math.floor((v * t.mult[i]!) / 256) + t.add[i]!);
  return toColor({ r: ch(c.r, 0), g: ch(c.g, 1), b: ch(c.b, 2), a: ch(c.a, 3) });
}

// ---------- Recolorir ----------

// O preenchimento de bitmap e o de hachura não têm cor: a amostra transparente fica, e o efeito chega aos pixels e às linhas por `recolor` (withBitmapRecolor).
const recoloredPaint = (f: Fill, fn: (color: string) => string): Fill => f.bitmap || f.hatch ? f : ({ ...f, color: fn(f.color), ...(f.gradient ? { gradient: mapStopColors(f.gradient, fn) } : {}) });
const recoloredStroke = (s: Stroke, fn: (color: string) => string): Stroke => s.bitmap ? s : ({ ...s, color: fn(s.color), ...(s.gradient ? { gradient: mapStopColors(s.gradient, fn) } : {}) });

/** A forma com `f` em toda cor: lados com preenchimento, traço, e cada ponteiro de gradiente; a geometria da aresta fica. */
export function recolorShape(shape: Shape, f: (color: string) => string): Shape {
  return {
    edges: shape.edges.map((e) => ({
      ...e,
      left: e.left && recoloredPaint(e.left, f),
      right: e.right && recoloredPaint(e.right, f),
      stroke: e.stroke && recoloredStroke(e.stroke, f),
    })),
  };
}

const keyOf = (t: ColorTransform | undefined): string => (t ? `${t.mult.join(',')};${t.add.join(',')}` : '');
const recoloredShapes = new WeakMap<Shape, Map<string, Shape>>();
const appliedElements = new WeakMap<GroupElement, Map<string, GroupElement>>();

function recolorShapeBy(shape: Shape, t: ColorTransform): Shape {
  const key = keyOf(t);
  let per = recoloredShapes.get(shape);
  if (!per) recoloredShapes.set(shape, (per = new Map()));
  let out = per.get(key);
  if (!out) per.set(key, (out = withBitmapRecolor(recolorShape(shape, (c) => transformColor(c, t)), { transform: t })));
  return out;
}

const recoloredContents = new WeakMap<FrameContent, Map<string, FrameContent>>();

/**
 * O conteúdo com a transformação de cor, como o de uma instância com Color Effect: a forma recolorida e os elementos pelo mesmo efeito (applyColorEffects).
 * Memo por conteúdo e transformação: o mesmo objeto a cada desenho.
 */
export function recolorContent(content: FrameContent, t: ColorTransform): FrameContent {
  const key = keyOf(t);
  let per = recoloredContents.get(content);
  if (!per) recoloredContents.set(content, (per = new Map()));
  let out = per.get(key);
  if (!out) per.set(key, (out = { shape: recolorShapeBy(content.shape, t), elements: applyColorEffects(content.elements, t) }));
  return out;
}

function applyOne(g: GroupElement, outer: ColorTransform | undefined): GroupElement {
  const key = keyOf(outer);
  const cached = appliedElements.get(g)?.get(key);
  if (cached) return cached;
  // O bitmap dentro de instâncias com efeito leva a transformação composta para os pixels (só para desenhar); sem efeito de fora, fica como está.
  if (g.bitmap) {
    const out: GroupElement = outer ? { ...g, bitmap: { ...g.bitmap, recolor: { ...g.bitmap.recolor, transform: outer } } } : g;
    let perBitmap = appliedElements.get(g);
    if (!perBitmap) appliedElements.set(g, (perBitmap = new Map()));
    perBitmap.set(key, out);
    return out;
  }
  // O vídeo, como o bitmap: a transformação composta chega aos pixels do quadro.
  if (g.video) {
    const out: GroupElement = outer ? { ...g, video: { ...g.video, recolor: { ...g.video.recolor, transform: outer } } } : g;
    let perVideo = appliedElements.get(g);
    if (!perVideo) appliedElements.set(g, (perVideo = new Map()));
    perVideo.set(key, out);
    return out;
  }
  // O campo de texto leva a transformação composta das instâncias de fora até a cor das letras (só para desenhar).
  if (g.text) {
    const out: GroupElement = outer ? { ...g, text: { ...g.text, recolor: { ...g.text.recolor, transform: outer } } } : g;
    let perText = appliedElements.get(g);
    if (!perText) appliedElements.set(g, (perText = new Map()));
    perText.set(key, out);
    return out;
  }
  const effect = g.instance?.colorEffect;
  // Instância que vai para raster é uma fronteira: o efeito dela (composto com o de fora) vira post.color, aplicado depois dos
  // filtros, e o conteúdo não é recolorido pelo de fora.
  if (isRasterInstance(g) && g.instance) {
    const own = effect ? colorTransformOf(effect) : undefined;
    const prior = g.instance.post?.color;
    const total = outer && own ? composeColorTransforms(outer, own) : (outer ?? own);
    const merged = prior && total ? composeColorTransforms(total, prior) : (total ?? prior);
    const { colorEffect: _c, post: oldPost, ...rest } = g.instance;
    const { color: _pc, ...postRest } = oldPost ?? {};
    const post = { ...postRest, ...(merged && !isIdentityTransform(merged) ? { color: merged } : {}) };
    const out: GroupElement = { ...g, elements: applyList(g.elements, undefined), instance: Object.keys(post).length ? { ...rest, post } : rest };
    let perRaster = appliedElements.get(g);
    if (!perRaster) appliedElements.set(g, (perRaster = new Map()));
    perRaster.set(key, out);
    return out;
  }
  const t = effect ? (outer ? composeColorTransforms(outer, colorTransformOf(effect)) : colorTransformOf(effect)) : outer;
  const children = applyList(g.elements, t);
  let out: GroupElement;
  if (!t && children === g.elements && !effect) out = g;
  else {
    const shape = t ? recolorShapeBy(g.shape, t) : g.shape;
    out = { ...g, shape, elements: children };
    if (effect && g.instance) {
      const { colorEffect: _applied, ...rest } = g.instance;
      out = { ...out, instance: rest };
    }
  }
  let per = appliedElements.get(g);
  if (!per) appliedElements.set(g, (per = new Map()));
  per.set(key, out);
  return out;
}

function applyList(elements: readonly FrameElement[], outer: ColorTransform | undefined): readonly FrameElement[] {
  const mapped = elements.map((e) => applyOne(e, outer));
  return mapped.every((e, i) => e === elements[i]) ? elements : mapped;
}

/**
 * Os elementos como devem ser desenhados: cada instância com Color Effect tem o conteúdo (forma e elementos de dentro, todos os
 * níveis) recolorido pelo efeito composto com `outer`; um grupo ou instância sem efeito passa `outer` adiante. As instâncias
 * devolvidas ficam SEM `colorEffect` (já aplicado): chamar de novo não aplica duas vezes. Onde não há efeito nenhum (nem
 * `outer`), devolve os mesmos objetos. Cache por elemento e transformação (WeakMap): o mesmo objeto a cada quadro, então o
 * placedElement e os caches de drawShape continuam valendo. Não muta nada.
 */
export function applyColorEffects(elements: readonly FrameElement[], outer?: ColorTransform): readonly FrameElement[] {
  return applyList(elements, outer);
}

// ---------- Campos ----------

/** Os campos do Properties: os do Brightness, Tint (%, R, G, B), Alpha e os oito do Advanced. */
export type ColorEffectField = 'brightness' | 'tintPercent' | 'tintRed' | 'tintGreen' | 'tintBlue' | 'alpha' | AdvancedField;

const pct = { min: -100, max: 100 } as const;
const amt = { min: -255, max: 255 } as const;
/** Faixa de cada campo. */
export const COLOR_EFFECT_FIELD_RANGE: Readonly<Record<ColorEffectField, { readonly min: number; readonly max: number }>> = {
  brightness: pct,
  tintPercent: { min: 0, max: 100 },
  tintRed: { min: 0, max: 255 },
  tintGreen: { min: 0, max: 255 },
  tintBlue: { min: 0, max: 255 },
  alpha: { min: 0, max: 100 },
  alphaPercent: pct, redPercent: pct, greenPercent: pct, bluePercent: pct,
  alphaAmount: amt, redAmount: amt, greenAmount: amt, blueAmount: amt,
};

/** Os campos que cada Style mostra, na ordem da seção (None: nenhum). */
export const COLOR_STYLE_FIELDS: Readonly<Record<ColorStyle, readonly ColorEffectField[]>> = {
  none: [],
  brightness: ['brightness'],
  tint: ['tintPercent', 'tintRed', 'tintGreen', 'tintBlue'],
  advanced: ADVANCED_FIELD_ORDER,
  alpha: ['alpha'],
};

const clampField = (field: ColorEffectField, v: number): number => z(Math.max(COLOR_EFFECT_FIELD_RANGE[field].min, Math.min(COLOR_EFFECT_FIELD_RANGE[field].max, v)));

/**
 * O texto confirmado num campo → o valor guardado: vírgula vale ponto; o que não é número finito (letra,
 * vazio) vale 0; Math.trunc (corta para o zero: 33,7 → 33, -33,2 → -33); preso na faixa sem aviso. Nunca -0.
 */
export function parseColorEffectField(field: ColorEffectField, text: string): number {
  const n = Number(text.trim().replace(',', '.'));
  return clampField(field, Number.isFinite(n) ? Math.trunc(n) : 0);
}

/** Arrastar o texto clicável do Advanced: start + dx (1 por pixel de tela, arredondado), preso na faixa. */
export function scrubColorField(field: AdvancedField, start: number, dxPx: number): number {
  return clampField(field, start + Math.round(dxPx));
}

const CHANNEL: Readonly<Record<'tintRed' | 'tintGreen' | 'tintBlue', 'r' | 'g' | 'b'>> = { tintRed: 'r', tintGreen: 'g', tintBlue: 'b' };

/** O valor do campo no efeito (o Advanced lê advancedFieldsOf; tintRed..Blue, os canais da cor). */
export function colorFieldValue(effect: ColorEffect | undefined, field: ColorEffectField): number {
  if (field === 'brightness') return effect?.style === 'brightness' ? effect.brightness : 0;
  if (field === 'alpha') return effect?.style === 'alpha' ? effect.alpha : 100;
  if (field === 'tintPercent') return effect?.style === 'tint' ? effect.percent : 0;
  if (field === 'tintRed' || field === 'tintGreen' || field === 'tintBlue') {
    if (effect?.style !== 'tint') return 0;
    return parseColor(effect.color)?.[CHANNEL[field]] ?? 0;
  }
  return advancedFieldsOf(effect)[field];
}

// ---------- Memória do painel e gestos ----------

/** O que o painel lembra de cada Style (preferência do programa: fora do documento e do Desfazer). */
export interface ColorEffectMemory {
  readonly brightness: number;
  readonly tint: { readonly color: string; readonly percent: number };
  readonly alpha: number;
}
/** De fábrica (valores apagados do registro do original): Brightness 0, Tint #ffffff 50%, Alpha 100. */
export const FACTORY_COLOR_EFFECT_MEMORY: ColorEffectMemory = { brightness: 0, tint: { color: '#ffffff', percent: 50 }, alpha: 100 };

/** Cada Style recebe o valor da instância que o tem (a última na ordem dada vence); Advanced e None não mudam nada. Mesmo objeto se nada muda. */
export function rememberColorEffects(memory: ColorEffectMemory, effects: readonly (ColorEffect | undefined)[]): ColorEffectMemory {
  let next = memory;
  for (const e of effects) {
    if (e?.style === 'brightness' && next.brightness !== e.brightness) next = { ...next, brightness: e.brightness };
    else if (e?.style === 'alpha' && next.alpha !== e.alpha) next = { ...next, alpha: e.alpha };
    else if (e?.style === 'tint' && (next.tint.color !== e.color || next.tint.percent !== e.percent)) next = { ...next, tint: { color: e.color, percent: e.percent } };
  }
  return next;
}

/** Um gesto da seção: escolher um Style, confirmar um campo (já com parseColorEffectField) ou escolher a cor do Tint. */
export type ColorEffectChange =
  | { readonly kind: 'style'; readonly style: ColorStyle }
  | { readonly kind: 'field'; readonly field: ColorEffectField; readonly value: number }
  | { readonly kind: 'tintColor'; readonly color: string };

/**
 * O efeito de uma instância depois do gesto. Style: None → undefined; Brightness, Tint e Alpha → o valor de `memory`;
 * Advanced → os oito números do efeito atual. Campo: só aquele valor muda (o Tint fora do Tint parte de memory.tint).
 * tintColor → Tint com a cor (opaca) e a porcentagem de antes. Não muta nada.
 */
export function changeColorEffect(effect: ColorEffect | undefined, change: ColorEffectChange, memory: ColorEffectMemory): ColorEffect | undefined {
  const tintBase = effect?.style === 'tint' ? { color: effect.color, percent: effect.percent } : memory.tint;
  if (change.kind === 'style') {
    switch (change.style) {
      case 'none': return undefined;
      case 'brightness': return { style: 'brightness', brightness: memory.brightness };
      case 'tint': return { style: 'tint', color: memory.tint.color, percent: memory.tint.percent };
      case 'alpha': return { style: 'alpha', alpha: memory.alpha };
      case 'advanced': return { style: 'advanced', fields: advancedFieldsOf(effect) };
    }
  }
  if (change.kind === 'tintColor') return { style: 'tint', color: opaqueColor(change.color), percent: tintBase.percent };
  const { field, value } = change;
  if (field === 'brightness') return { style: 'brightness', brightness: value };
  if (field === 'alpha') return { style: 'alpha', alpha: value };
  if (field === 'tintPercent') return { style: 'tint', color: tintBase.color, percent: value };
  if (field === 'tintRed' || field === 'tintGreen' || field === 'tintBlue') {
    return { style: 'tint', color: opaqueColor(withChannel(tintBase.color, CHANNEL[field], value)), percent: tintBase.percent };
  }
  return { style: 'advanced', fields: { ...advancedFieldsOf(effect), [field]: value } };
}

/** O passo de cada gesto (tabela em historyPanel.ts). */
export function colorEffectStepAction(change: ColorEffectChange): StepAction {
  if (change.kind === 'style') {
    switch (change.style) {
      case 'brightness': return 'colorEffect.styleBrightness';
      case 'tint': return 'colorEffect.styleTint';
      case 'alpha': return 'colorEffect.styleAlpha';
      case 'advanced': return 'colorEffect.styleAdvanced';
      case 'none': return 'colorEffect.styleNone';
    }
  }
  if (change.kind === 'tintColor') return 'colorEffect.tint';
  switch (change.field) {
    case 'brightness': return 'colorEffect.brightness';
    case 'alpha': return 'colorEffect.alpha';
    case 'tintPercent': case 'tintRed': case 'tintGreen': case 'tintBlue': return 'colorEffect.tint';
    default: return 'colorEffect.advanced';
  }
}

// ---------- O que a seção mostra ----------

/** O que a seção mostra para uma ou mais instâncias. */
export interface ColorEffectView {
  /** null = Styles diferentes: lista em branco, sem campos, nenhum item marcado. */
  readonly style: ColorStyle | null;
  /** Cada campo de COLOR_STYLE_FIELDS[style]; null = valores diferentes. */
  readonly values: Readonly<Partial<Record<ColorEffectField, number | null>>>;
  /** Só no Tint: a cor da caixa; null = cores diferentes ("---"). */
  readonly tintColor?: string | null;
}

export function colorEffectView(effects: readonly (ColorEffect | undefined)[]): ColorEffectView {
  const style = styleOf(effects[0]);
  if (effects.some((e) => styleOf(e) !== style)) return { style: null, values: {} };
  const values: Partial<Record<ColorEffectField, number | null>> = {};
  for (const field of COLOR_STYLE_FIELDS[style]) {
    const first = colorFieldValue(effects[0], field);
    values[field] = effects.every((e) => colorFieldValue(e, field) === first) ? first : null;
  }
  if (style !== 'tint') return { style, values };
  const colors = effects.map((e) => (e?.style === 'tint' ? e.color : ''));
  return { style, values, tintColor: colors.every((c) => c === colors[0]) ? colors[0]! : null };
}

/** O texto de um campo: o inteiro, ou "-" quando null. */
export const colorFieldText = (v: number | null | undefined): string => (v === null ? '-' : v === undefined ? '' : String(v));

// ---------- Seleção do palco ----------

/** Os efeitos das instâncias selecionadas, em todas as camadas (stageParts, depois o índice); [] se a seleção tem outra coisa além de instâncias. */
export function selectedInstanceEffects(doc: Doc, sel: PlacedSelection | null): readonly (ColorEffect | undefined)[] {
  const out: (ColorEffect | undefined)[] = [];
  for (const part of stageParts(sel)) {
    if (part.selection.lifted.floating.edges.length) return [];
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel!, part));
    if (!content) return [];
    for (const i of part.selection.groups) {
      const g = content.elements[i];
      if (!g?.instance) return [];
      out.push(g.instance.colorEffect);
    }
  }
  return out;
}

/**
 * `f` aplicado ao efeito de cada instância selecionada (todas as camadas da seleção, no quadro dela); a ordem e a quantidade de
 * elementos não mudam, então a seleção continua valendo. null = a seleção não é só de instâncias. Devolve o próprio `doc`
 * quando nenhum efeito muda. Sem `colorEffect` explícito `undefined` (a chave sai). Não muta nada.
 */
export function updateSelectedColorEffects(
  doc: Doc,
  sel: PlacedSelection | null,
  f: (e: ColorEffect | undefined) => ColorEffect | undefined,
): Doc | null {
  if (!sel) return null;
  const parts = stageParts(sel);
  // Só instâncias: qualquer outra coisa na seleção (forma solta, grupo comum) e nada acontece.
  const onlyInstances = parts.every((p) => {
    const content = frameContentAt(doc, p.layer, stagePartFrame(sel, p));
    return !!content && !p.selection.lifted.floating.edges.length && p.selection.groups.length > 0 && p.selection.groups.every((i) => content.elements[i]?.instance);
  });
  if (!onlyInstances) return null;
  let any = false;
  let next = doc;
  for (const part of parts) {
    const content = frameContentAt(doc, part.layer, stagePartFrame(sel, part))!;
    const picked = new Set(part.selection.groups);
    let changed = false;
    const elements = content.elements.map((g, i) => {
      if (!picked.has(i) || !g.instance) return g;
      const before = g.instance.colorEffect;
      const after = f(before);
      if (sameEffect(before, after)) return g;
      changed = true;
      const { colorEffect: _old, ...rest } = g.instance;
      return { ...g, instance: after ? { ...rest, colorEffect: after } : rest };
    });
    if (changed) {
      any = true;
      next = setFrameContent(next, part.layer, stagePartFrame(sel, part), { shape: content.shape, elements });
    }
  }
  return any ? next : doc;
}

const sameEffect = (a: ColorEffect | undefined, b: ColorEffect | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** O gesto em todas as instâncias selecionadas: updateSelectedColorEffects com changeColorEffect. */
export function applyStageColorEffect(doc: Doc, sel: PlacedSelection | null, change: ColorEffectChange, memory: ColorEffectMemory): Doc | null {
  return updateSelectedColorEffects(doc, sel, (e) => changeColorEffect(e, change, memory));
}
