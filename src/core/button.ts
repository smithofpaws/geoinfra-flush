// Button: a régua e a largura das células da Timeline de um símbolo Button (Up, Over, Down, Hit), a área de Hit, o botão ativo sob o mouse
// (Control > Enable Simple Buttons) e o estado do item, que é do documento. Regra do original
//. Código puro e imutável.

import type { Doc, FrameElement, SymbolItem, SymbolType } from './document';
import { pickableLayers } from './document';
import type { Point } from './geometry';
import { hitsGroup, isLocked, isLoopBlank } from './group';
import { buttonStateElement, type ButtonPress } from './looping';
import { frameCellWidth } from './timelineView';

/** Os rótulos dos quatro primeiros quadros da Timeline de um Button. */
export const BUTTON_STATE_LABELS = ['Up', 'Over', 'Down', 'Hit'] as const;

/** Largura da célula da Timeline em px: 36 na de um símbolo Button, 8 nas outras. */
export function timelineCellWidth(symbolType: SymbolType | null): number {
  return frameCellWidth('normal', symbolType);
}

export interface RulerMark {
  readonly frame: number;
  readonly text: string;
}

/**
 * Os rótulos da régua (frame a partir de 0). Button: Up, Over, Down e Hit nos quadros 0 a 3 (sempre) e o número de 5 até `frameCount`
 *. Outras: 1 e os múltiplos de 5 até `visible` (a régua das versões anteriores).
 */
export function rulerMarks(symbolType: SymbolType | null, frameCount: number, visible: number): RulerMark[] {
  if (symbolType === 'button') {
    const states = BUTTON_STATE_LABELS.map((text, frame) => ({ frame, text }));
    const numbers: RulerMark[] = [];
    for (let n = 5; n <= frameCount; n++) numbers.push({ frame: n - 1, text: String(n) });
    return [...states, ...numbers];
  }
  return [{ frame: 0, text: '1' }, ...Array.from({ length: Math.floor(visible / 5) }, (_, i) => ({ frame: (i + 1) * 5 - 1, text: String((i + 1) * 5) }))];
}

const hitMemo = new WeakMap<readonly SymbolItem[], WeakMap<FrameElement, FrameElement | null>>();

/**
 * A área de Hit de uma instância do tipo Button (instance.type, não o do símbolo): o elemento com o conteúdo do quadro Hit (o último que existe se o
 * símbolo é mais curto); null se não é Button, se o símbolo não existe ou se esse quadro está vazio (Hit em keyframe vazio).
 */
export function buttonHitElement(e: FrameElement, library: readonly SymbolItem[]): FrameElement | null {
  if (e.instance?.type !== 'button') return null;
  let inner = hitMemo.get(library);
  if (!inner) hitMemo.set(library, (inner = new WeakMap()));
  if (inner.has(e)) return inner.get(e)!;
  const shown = buttonStateElement(e, 'hit', library);
  const out = isLoopBlank(shown) || (shown.shape.edges.length === 0 && shown.elements.length === 0) ? null : shown;
  inner.set(e, out);
  return out;
}

export interface ButtonTarget {
  readonly layer: number;
  readonly index: number;
}

/**
 * O botão ativo sob `p` no quadro: camadas visíveis e destravadas de cima para baixo, elementos de cima para baixo, o primeiro cuja área de Hit
 * (hitsGroup, tolerância 0) tem `p`. Não olha o que cobre o botão (escolha do Flush). null = nenhum.
 */
export function simpleButtonAt(doc: Doc, frame: number, p: Point): ButtonTarget | null {
  const t = doc.timelines[0];
  if (!t) return null;
  const library = doc.library ?? [];
  for (const layer of pickableLayers(t, frame)) {
    const key = t.layers[layer]!.keyframes.find((k) => frame >= k.start && frame < k.start + k.duration);
    if (!key) continue;
    for (let index = key.elements.length - 1; index >= 0; index--) {
      const e = key.elements[index]!;
      if (isLocked(e)) continue;
      const hit = buttonHitElement(e, library);
      if (hit && hitsGroup(hit, p, 0)) return { layer, index };
    }
  }
  return null;
}

/** As quatro passagens do mouse num Button: entrar, apertar, soltar dentro e sair. */
export type ButtonPassage = 'up' | 'over' | 'down' | 'hit';

/** O ponteiro sobre os botões. `held` = o botão que recebeu o aperto, 'outside' = apertado fora de um botão, null = solto. */
export interface ButtonPointer<T = ButtonTarget> {
  readonly over: T | null;
  readonly held: T | 'outside' | null;
}

export const BUTTON_POINTER_IDLE: ButtonPointer = { over: null, held: null };

const sameTarget = (a: ButtonTarget | null, b: ButtonTarget | null): boolean => a === b || (!!a && !!b && a.layer === b.layer && a.index === b.index);

/** As passagens que a mudança do ponteiro dispara, na ordem. Voltar do Down ao Over não é passagem. */
export function buttonPassages<T = ButtonTarget>(
  before: ButtonPointer<T>,
  after: ButtonPointer<T>,
  same: (a: T | null, b: T | null) => boolean = sameTarget as unknown as (a: T | null, b: T | null) => boolean,
): readonly { readonly target: T; readonly passage: ButtonPassage }[] {
  const out: { target: T; passage: ButtonPassage }[] = [];
  const add = (target: T, passage: ButtonPassage): void => void out.push({ target, passage });
  const held = before.held;
  if (held === 'outside') {
    if (after.held === null && after.over) add(after.over, 'over');
  } else if (held) {
    const was = same(before.over, held as T);
    const is = same(after.over, held as T);
    if (after.held !== null) {
      if (!was && is) add(held as T, 'down');
    } else if (is) {
      add(held as T, 'hit');
    } else {
      add(held as T, 'up');
      if (after.over) add(after.over, 'over');
    }
  } else if (after.held === null) {
    if (!same(before.over, after.over)) {
      if (before.over) add(before.over, 'up');
      if (after.over) add(after.over, 'over');
    }
  } else if (after.held !== 'outside') {
    add(after.held as T, 'down');
  }
  return out;
}

/** O estado que o palco desenha: apertado sobre si = down; solto sobre um botão = over; o resto nada. */
export function buttonPressOf(p: ButtonPointer): ButtonPress | null {
  if (p.held === 'outside') return null;
  if (p.held) return sameTarget(p.over, p.held) ? { ...p.held, state: 'down' } : null;
  return p.over ? { ...p.over, state: 'over' } : null;
}

/** O símbolo da instância em `at`; null se não é instância ou o símbolo não existe. */
export function buttonSymbolAt(doc: Doc, frame: number, at: ButtonTarget): SymbolItem | null {
  const k = doc.timelines[0]?.layers[at.layer]?.keyframes.find((x) => frame >= x.start && frame < x.start + x.duration);
  const id = k?.elements[at.index]?.instance?.symbolId;
  return (id !== undefined && doc.library?.find((s) => s.id === id)) || null;
}

/** Liga ou desliga Enable Simple Buttons (a chave some desligada). Mesmo objeto se já está assim. */
export function setSimpleButtons(doc: Doc, on: boolean): Doc {
  if (!!doc.simpleButtons === on) return doc;
  if (on) return { ...doc, simpleButtons: true };
  const { simpleButtons: _off, ...rest } = doc;
  return rest;
}

/** O documento que o Desfazer, o Refazer ou o trilho do History devolveu, com o Enable Simple Buttons de agora (como keepLoopPlayback). */
export function keepSimpleButtons(present: Doc, restored: Doc): Doc {
  return setSimpleButtons(restored, !!present.simpleButtons);
}
