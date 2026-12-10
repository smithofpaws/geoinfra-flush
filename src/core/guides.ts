// Guias e réguas: o modelo das guias puxadas da régua, quem é o dono delas (a cena ou o símbolo em edição), as guias como a vista
// as mostra, o snap montado a partir do documento, a janela Edit Guides e o que o Desfazer não mexe. Como o original .
// Puro e imutável: o `StageArea` só desenha e converte o mouse; nenhum gesto daqui é passo de
// Desfazer. Todas recebem e devolvem o documento RAIZ, nunca a vista de um símbolo.

import { canonicalColor } from './color';
import type { Doc, Guide, GuideAccuracy, GuideSettings, Timeline } from './document';
import type { Point } from './geometry';
import type { GuideSnap } from './snap';
import { findSymbol } from './symbol';
import type { SymbolLevel } from './symbolEdit';

export type { Guide, GuideAccuracy, GuideSettings } from './document';

// ---- Valores da janela Edit Guides ----

/** De fábrica: #58ffff, Show e Snap marcados, Lock desmarcado, Normal. */
export const FACTORY_GUIDE_SETTINGS: GuideSettings = { color: '#58ffff', show: true, lock: false, snap: true, accuracy: 'normal' };

/** Na ordem da lista do original; `px` = gruda se a distância de tela é menor (rg-snap-acc0/1/2 a 100%, 200% e 50%). */
export const GUIDE_ACCURACY_ITEMS: readonly { readonly id: GuideAccuracy; readonly label: string; readonly px: number }[] = [
  { id: 'mustBeClose', label: 'Must be close', px: 4 },
  { id: 'normal', label: 'Normal', px: 10 },
  { id: 'canBeDistant', label: 'Can be distant', px: 16 },
];

export const guideAccuracyPx = (a: GuideAccuracy): number => GUIDE_ACCURACY_ITEMS.find((i) => i.id === a)!.px;

export const sameGuideSettings = (a: GuideSettings, b: GuideSettings): boolean =>
  a.color === b.color && a.show === b.show && a.lock === b.lock && a.snap === b.snap && a.accuracy === b.accuracy;

/** A cor na forma canônica (minúscula, sem o "ff" do alfa opaco); texto inválido volta à de fábrica. */
export function normalizeGuideSettings(s: GuideSettings): GuideSettings {
  const color = canonicalColor(s.color) ?? FACTORY_GUIDE_SETTINGS.color;
  return color === s.color ? s : { ...s, color };
}

/** Os valores do documento (ausente = fábrica). */
export const guideSettingsOf = (doc: Doc): GuideSettings => doc.guideSettings ?? FACTORY_GUIDE_SETTINGS;

/** Grava os valores; igual à fábrica some do objeto. Mesmo objeto se nada muda. */
export function setGuideSettings(doc: Doc, s: GuideSettings): Doc {
  const next = normalizeGuideSettings(s);
  if (sameGuideSettings(next, guideSettingsOf(doc))) return doc;
  if (sameGuideSettings(next, FACTORY_GUIDE_SETTINGS)) {
    const { guideSettings: _factory, ...rest } = doc;
    return rest;
  }
  return { ...doc, guideSettings: next };
}

export const rulersOn = (doc: Doc): boolean => !!doc.rulers;

/** View > Rulers: do documento (desligado some do objeto). Mesmo objeto se já está assim. */
export function setRulers(doc: Doc, on: boolean): Doc {
  if (rulersOn(doc) === on) return doc;
  if (!on) {
    const { rulers: _off, ...rest } = doc;
    return rest;
  }
  return { ...doc, rulers: true };
}

// ---- Dono e lista ----

/** De quem são as guias que se criam e se mexem: a cena (timelines[0]) ou o símbolo da edição de dentro (no lugar ou isolada). */
export type GuideOwner = { readonly kind: 'scene' } | { readonly kind: 'symbol'; readonly id: string };

export function guideOwner(levels: readonly SymbolLevel[]): GuideOwner {
  const inner = levels.at(-1);
  return inner ? { kind: 'symbol', id: inner.symbolId } : { kind: 'scene' };
}

const NONE: readonly Guide[] = [];

const timelineOf = (root: Doc, owner: GuideOwner): Timeline | undefined => (owner.kind === 'scene' ? root.timelines[0] : findSymbol(root, owner.id)?.timeline);

export const guidesOf = (root: Doc, owner: GuideOwner): readonly Guide[] => timelineOf(root, owner)?.guides ?? NONE;

const sameList = (a: readonly Guide[], b: readonly Guide[]): boolean => a.length === b.length && a.every((g, i) => g.direction === b[i]!.direction && g.at === b[i]!.at);

/** Grava a lista no dono ([] tira o campo); mesmo objeto se igual. Símbolo que não existe: devolve `root`. */
export function setGuides(root: Doc, owner: GuideOwner, guides: readonly Guide[]): Doc {
  const t = timelineOf(root, owner);
  if (!t || sameList(t.guides ?? NONE, guides)) return root;
  const next: Timeline = guides.length ? { ...t, guides } : (({ guides: _none, ...rest }) => rest)(t);
  if (owner.kind === 'scene') return { ...root, timelines: [next, ...root.timelines.slice(1)] };
  return { ...root, library: root.library!.map((i) => (i.id === owner.id ? { ...i, timeline: next } : i)) };
}

/** A posição vai ao twip ao soltar (a 100% px inteiros, a 200% meios). */
export const quantizeGuide = (v: number): number => Math.round(v * 20) / 20;

/** Acrescenta no fim (no twip) e liga o Show se estava desligado. Não olha o Lock: com as guias travadas criar continua possível. */
export function addGuide(root: Doc, owner: GuideOwner, guide: Guide): Doc {
  const added = setGuides(root, owner, [...guidesOf(root, owner), { direction: guide.direction, at: quantizeGuide(guide.at) }]);
  const settings = guideSettingsOf(added);
  return settings.show ? added : setGuideSettings(added, { ...settings, show: true });
}

export function moveGuide(root: Doc, owner: GuideOwner, index: number, at: number): Doc {
  const list = guidesOf(root, owner);
  if (index < 0 || index >= list.length) return root;
  return setGuides(root, owner, list.map((g, i) => (i === index ? { ...g, at: quantizeGuide(at) } : g)));
}

export function removeGuide(root: Doc, owner: GuideOwner, index: number): Doc {
  const list = guidesOf(root, owner);
  if (index < 0 || index >= list.length) return root;
  return setGuides(root, owner, list.filter((_, i) => i !== index));
}

/** Clear Guides: apaga todas, também as travadas e escondidas, sem aviso. */
export const clearGuides = (root: Doc, owner: GuideOwner): Doc => setGuides(root, owner, []);

// ---- As guias na vista ----

/** Uma guia como a vista a mostra: `at` na coordenada das ferramentas (a da vista, sem o deslocamento da edição de símbolo). */
export interface PlacedGuide {
  readonly direction: Guide['direction'];
  readonly at: number;
  /** Índice na lista do dono (só nas ativas). */
  readonly index: number;
}

const offsetOf = (levels: readonly SymbolLevel[]): Point => {
  const inner = levels.at(-1);
  return inner ? [inner.view.tx, inner.view.ty] : [0, 0];
};

/** Só `a` e `d` da matriz entram (b e c: instância girada ou inclinada não foi conferida); a matriz nula não esmaga a guia. */
const scaleOf = (m: { a: number; d: number } | undefined, direction: Guide['direction']): number => {
  const v = m ? (direction === 'vertical' ? m.a : m.d) : 1;
  return Math.abs(v) < 1e-9 ? 1 : v;
};

function placeList(list: readonly Guide[], m: { a: number; d: number; tx: number; ty: number } | undefined, o: Point, withIndex: boolean): PlacedGuide[] {
  return list.map((g, index) => {
    const s = scaleOf(m, g.direction);
    const t = g.direction === 'vertical' ? (m?.tx ?? 0) - o[0] : (m?.ty ?? 0) - o[1];
    return { direction: g.direction, at: s * g.at + t, index: withIndex ? index : -1 };
  });
}

/**
 * As guias da vista: `active` = as do dono; `faded` = só quando o nível de dentro é uma instância editada no lugar, as da timeline de fora (a cena
 * ou o símbolo do nível anterior), desenhadas com fadeColor e nunca pegas nem grudadas (rg-guides-symbol-inplace). Conta: M = matriz do dono no
 * palco (identidade na cena, `level.view` no símbolo), o = a translação da vista de dentro: horizontal at = M.d·g + M.ty − o.y, vertical
 * at = M.a·g + M.tx − o.x.
 */
export function guidesInView(root: Doc, levels: readonly SymbolLevel[]): { readonly active: readonly PlacedGuide[]; readonly faded: readonly PlacedGuide[] } {
  const o = offsetOf(levels);
  const inner = levels.at(-1);
  const active = placeList(guidesOf(root, guideOwner(levels)), inner?.view, o, true);
  if (!inner || inner.mode !== 'inPlace') return { active, faded: [] };
  const outerLevel = levels.length >= 2 ? levels[levels.length - 2]! : null;
  const outerOwner: GuideOwner = outerLevel ? { kind: 'symbol', id: outerLevel.symbolId } : { kind: 'scene' };
  return { active, faded: placeList(guidesOf(root, outerOwner), outerLevel?.view, o, false) };
}

/** O inverso para o dono de agora, no twip: o valor gravado para o ponto `p` da vista (|a| ou |d| < 1e-9 vale 1). */
export function guideValueFromView(levels: readonly SymbolLevel[], direction: Guide['direction'], p: Point): number {
  const inner = levels.at(-1);
  const s = scaleOf(inner?.view, direction);
  return quantizeGuide((direction === 'vertical' ? p[0] : p[1]) / s);
}

/** A guia ativa pega em `p` (a até `tolerance`, unidades da vista): a mais perto, empate a de maior índice; devolve o índice na lista do dono. */
export function pickGuide(guides: readonly PlacedGuide[], p: Point, tolerance: number): number | null {
  let best: PlacedGuide | null = null;
  let bestDistance = Infinity;
  for (const g of guides) {
    const d = Math.abs(g.at - (g.direction === 'vertical' ? p[0] : p[1]));
    if (d > tolerance + 1e-9) continue;
    if (d < bestDistance - 1e-9 || (Math.abs(d - bestDistance) <= 1e-9 && best && g.index > best.index)) [best, bestDistance] = [g, d];
  }
  return best ? best.index : null;
}

/** O snap das guias do dono para um gesto: null com o Snap to Guides desligado ou sem guias; raio = px da precisão × `pixel` (1 / escala de tela). */
export function guideSnapOf(root: Doc, levels: readonly SymbolLevel[], pixel: number): GuideSnap | null {
  const settings = guideSettingsOf(root);
  if (!settings.snap) return null;
  const { active } = guidesInView(root, levels);
  if (!active.length) return null;
  return {
    horizontal: active.filter((g) => g.direction === 'horizontal').map((g) => g.at),
    vertical: active.filter((g) => g.direction === 'vertical').map((g) => g.at),
    radius: guideAccuracyPx(settings.accuracy) * pixel,
  };
}

// ---- Desfazer ----

/**
 * O Desfazer não mexe nas réguas, nos valores da janela nem nas guias: `restored` com os de `present` (cenas pelo índice, símbolos pelo id).
 * Cena ou símbolo que `present` não tem fica com o que `restored` trazia. Mesmo objeto se nada muda.
 */
export function keepGuides(present: Doc, restored: Doc): Doc {
  let doc = setRulers(setGuideSettings(restored, guideSettingsOf(present)), rulersOn(present));
  // As cenas pelo índice (as guias são de cada cena; a atual é a timelines[0]).
  const timelines = doc.timelines.map((t, i) => {
    const p = present.timelines[i];
    if (!p || sameList(t.guides ?? NONE, p.guides ?? NONE)) return t;
    return p.guides?.length ? { ...t, guides: p.guides } : (({ guides: _none, ...rest }) => rest)(t);
  });
  if (timelines.some((t, i) => t !== doc.timelines[i])) doc = { ...doc, timelines };
  if (doc.library) {
    const library = doc.library.map((item) => {
      const p = findSymbol(present, item.id);
      if (!p || sameList(item.timeline.guides ?? NONE, p.timeline.guides ?? NONE)) return item;
      const timeline = p.timeline.guides?.length ? { ...item.timeline, guides: p.timeline.guides } : (({ guides: _none, ...rest }) => rest)(item.timeline);
      return { ...item, timeline };
    });
    if (library.some((i, k) => i !== doc.library![k])) doc = { ...doc, library };
  }
  return doc;
}

/** O que cada gesto de réguas e guias faz com o "*" do documento. Nenhum grava passo nem linha do History. */
export type GuideGesture = 'create' | 'move' | 'remove' | 'dialogOk' | 'clear' | 'show' | 'lock' | 'snap' | 'rulers';

export const GUIDE_GESTURE_MARKS_CHANGED: Readonly<Record<GuideGesture, boolean>> = {
  create: true,
  move: true,
  // Tirar a guia arrastando é um mover.
  remove: true,
  dialogOk: true,
  clear: false,
  show: false,
  lock: false,
  // Snap to Guides pelo menu ou atalho não marca, como Show e Lock.
  snap: false,
  rulers: false,
};

// ---- A janela Edit Guides ----

/** Os valores mostrados e se o Clear All foi apertado (só vale se a janela terminar em OK). */
export interface GuidesDialog {
  readonly settings: GuideSettings;
  readonly clearAll: boolean;
}

export const openGuidesDialog = (doc: Doc): GuidesDialog => ({ settings: guideSettingsOf(doc), clearAll: false });

/** OK: aplica os valores e, com clearAll, esvazia as guias do dono. Cancel e Esc: o chamador só fecha, sem tocar no documento. */
export function confirmGuidesDialog(root: Doc, owner: GuideOwner, d: GuidesDialog): Doc {
  const applied = setGuideSettings(root, d.settings);
  return d.clearAll ? clearGuides(applied, owner) : applied;
}
