// Align: o painel Align, Modify > Align e os atalhos Ctrl+Alt+1 a 9 agem na seleção do palco. Alinhar, distribuir, igualar tamanho e
// espaçar, com a seleção ou o "palco" (To stage) como referência. Como o original. Código puro e imutável; as contas são em twips inteiros, como o original.

import { compose, invert, isIdentity, scaleAbout, translation, applyMatrix, type Matrix } from './affine';
import { frameContentAt, setFrameContent, type Doc, type FrameContent, type SymbolItem } from './document';
import { gridMatrix, roundHalfUp } from './fixedMatrix';
import { transformSelection } from './freeTransform';
import { quantize, type Box, type Point } from './geometry';
import { groupBounds, hasShapeParts, transformElement, translateGroup, type FrameEdit, type FrameSelection } from './group';
import type { StepAction } from './historyPanel';
import { instanceSizeBox } from './looping';
import type { StageEdit } from './multiLayer';
import { floatingAtOffset, placeStageSelection, stageParts, type PlacedSelection, type StagePart, stagePartFrame } from './selection';
import { shapeBounds, transformShape } from './shape';

/** Os 17 comandos com os ids das referências (aln-<cena>-<comando>), na ordem dos botões do painel. */
export type AlignCommand =
  | 'al-left' | 'al-hcenter' | 'al-right' | 'al-top' | 'al-vcenter' | 'al-bottom'
  | 'di-top' | 'di-vcenter' | 'di-bottom' | 'di-left' | 'di-hcenter' | 'di-right'
  | 'ma-w' | 'ma-h' | 'ma-wh'
  | 'sp-v' | 'sp-h';

export const ALIGN_COMMANDS: readonly AlignCommand[] = [
  'al-left', 'al-hcenter', 'al-right', 'al-top', 'al-vcenter', 'al-bottom',
  'di-top', 'di-vcenter', 'di-bottom', 'di-left', 'di-hcenter', 'di-right',
  'ma-w', 'ma-h', 'ma-wh',
  'sp-v', 'sp-h',
];

/**
 * Modify > Align: rótulo → comando (os 10 itens de comando). O menu só tem quatro dos oito de distribuir e igualar: Distribute Widths
 * distribui os centros horizontais, Distribute Heights os verticais. "To Stage" é o estado, fora da tabela.
 */
export const ALIGN_MENU_COMMANDS: Readonly<Record<string, AlignCommand>> = {
  Left: 'al-left',
  'Horizontal Center': 'al-hcenter',
  Right: 'al-right',
  Top: 'al-top',
  'Vertical Center': 'al-vcenter',
  Bottom: 'al-bottom',
  'Distribute Widths': 'di-hcenter',
  'Distribute Heights': 'di-vcenter',
  'Make Same Width': 'ma-w',
  'Make Same Height': 'ma-h',
};
export const TO_STAGE_LABEL = 'To Stage';

/** Retângulo em twips inteiros; right = left + largura, bottom = top + altura. */
export interface TwipRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface AlignOptions {
  /** A Library da vista: a caixa do W/H de um Graphic com vários quadros (instanceSizeBox). Ausente = groupBounds. */
  library?: readonly SymbolItem[];
  /**
   * A parte linear da vista (viewSplit(levels).linear): na edição no lugar de uma instância girada ou escalada, caixas e contas nos eixos do
   * símbolo e o resultado levado de volta por ela. null/ausente = identidade.
   */
  basis?: Matrix | null;
}

/** O "palco" do To stage: o documento na cena e na edição de grupo; o ponto de registro (0,0,0,0) na edição de símbolo. */
export function alignStageRect(doc: Doc, inSymbol: boolean): TwipRect {
  if (inSymbol) return { left: 0, top: 0, right: 0, bottom: 0 };
  return { left: 0, top: 0, right: roundHalfUp(doc.width * 20), bottom: roundHalfUp(doc.height * 20) };
}

/** Um alvo na ordem da seleção do original: camada, elemento (null = a parte solta da camada) e a caixa (sem traço, twips, nos eixos de `basis`). */
export interface AlignTarget {
  layer: number;
  element: number | null;
  box: TwipRect;
}
/** Uma camada da seleção com o conteúdo dela. */
export interface AlignPart {
  layer: number;
  content: FrameContent;
  selection: FrameSelection;
}

// ---- Caixas ----

const toTwips = (b: Box): TwipRect => ({
  left: roundHalfUp(b.minX * 20),
  top: roundHalfUp(b.minY * 20),
  right: roundHalfUp(b.maxX * 20),
  bottom: roundHalfUp(b.maxY * 20),
});

/** A parte linear da vista, ou null quando é a identidade. */
const basisOf = (opts?: AlignOptions): Matrix | null => {
  const b = opts?.basis;
  return b && !isIdentity({ ...b, tx: 0, ty: 0 }) ? { ...b, tx: 0, ty: 0 } : null;
};

/**
 * Os alvos de `parts` na ordem da seleção: camadas crescentes (a de cima primeiro); dentro de cada uma a parte solta e depois os
 * elementos de índice decrescente (do topo da pilha para baixo). Elemento ou parte sem caixa (vazio) fica de fora.
 */
export function alignTargets(parts: readonly AlignPart[], opts?: AlignOptions): AlignTarget[] {
  return ownedTargets(parts, opts).map((o) => o.target);
}

/** Os alvos com a parte de onde vêm: com vários keyframes a mesma camada aparece em mais de uma parte. */
function ownedTargets(parts: readonly AlignPart[], opts?: AlignOptions): { target: AlignTarget; owner: AlignPart }[] {
  const basis = basisOf(opts);
  const inverse = basis ? invert(basis) : null;
  const out: { target: AlignTarget; owner: AlignPart }[] = [];
  for (const part of [...parts].sort((a, b) => a.layer - b.layer)) {
    const sel = part.selection;
    if (hasShapeParts(sel)) {
      const floating = floatingAtOffset(sel.lifted);
      const box = shapeBounds(inverse ? transformShape(floating, inverse) : floating);
      if (box) out.push({ target: { layer: part.layer, element: null, box: toTwips(box) }, owner: part });
    }
    for (const i of [...sel.groups].sort((a, b) => b - a)) {
      const element = part.content.elements[i];
      if (!element) continue;
      const seen = inverse ? transformElement(element, inverse) : element;
      const box = (opts?.library && seen.instance ? instanceSizeBox(seen, opts.library) : null) ?? groupBounds(seen);
      if (box) out.push({ target: { layer: part.layer, element: i, box: toTwips(box) }, owner: part });
    }
  }
  return out;
}

// ---- As contas ----

/** Divisão inteira do C: truncada para o zero. */
const tdiv = (a: number, b: number): number => Math.trunc(a / b);

type Axis = 'x' | 'y';
const startOf = (r: TwipRect, axis: Axis): number => (axis === 'x' ? r.left : r.top);
const endOf = (r: TwipRect, axis: Axis): number => (axis === 'x' ? r.right : r.bottom);
const sizeOf = (r: TwipRect, axis: Axis): number => endOf(r, axis) - startOf(r, axis);
const centerOf = (r: TwipRect, axis: Axis): number => tdiv(startOf(r, axis) + endOf(r, axis), 2);

type Edge = 'start' | 'center' | 'end';
const keyOf = (r: TwipRect, axis: Axis, edge: Edge): number => (edge === 'start' ? startOf(r, axis) : edge === 'end' ? endOf(r, axis) : centerOf(r, axis));

/** O eixo e a borda de um comando de alinhar ou distribuir (al-left e di-left: x, start; …). */
function axisEdge(cmd: AlignCommand): { axis: Axis; edge: Edge } {
  switch (cmd) {
    case 'al-left': case 'di-left': return { axis: 'x', edge: 'start' };
    case 'al-hcenter': case 'di-hcenter': return { axis: 'x', edge: 'center' };
    case 'al-right': case 'di-right': return { axis: 'x', edge: 'end' };
    case 'al-top': case 'di-top': return { axis: 'y', edge: 'start' };
    case 'al-vcenter': case 'di-vcenter': return { axis: 'y', edge: 'center' };
    default: return { axis: 'y', edge: 'end' };
  }
}

/**
 * A ordenação do original: "acha o maior da parte que falta (o primeiro entre iguais) e troca com o último dessa parte", repetido.
 * Devolve os índices de `keys` em ordem crescente; entre iguais o que vinha antes na seleção (mais alto na pilha) fica antes, e
 * com três iguais sai 2, 1, 3 (aln-stack-di-left-st).
 */
function origOrder(keys: readonly number[]): number[] {
  const order = keys.map((_, i) => i);
  for (let end = order.length - 1; end > 0; end--) {
    let max = 0;
    for (let i = 1; i <= end; i++) if (keys[order[i]!]! > keys[order[max]!]!) max = i;
    [order[max], order[end]] = [order[end]!, order[max]!];
  }
  return order;
}

/** Como cada alvo muda: a translação em twips (nos eixos de `basis`) ou a escala em volta do centro da própria caixa. */
interface Change {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
}
const none: Change = { dx: 0, dy: 0, sx: 1, sy: 1 };

const union = (rects: readonly TwipRect[]): TwipRect => ({
  left: Math.min(...rects.map((r) => r.left)),
  top: Math.min(...rects.map((r) => r.top)),
  right: Math.max(...rects.map((r) => r.right)),
  bottom: Math.max(...rects.map((r) => r.bottom)),
});

const shift = (axis: Axis, d: number): Change => (axis === 'x' ? { ...none, dx: d } : { ...none, dy: d });

function alignChanges(cmd: AlignCommand, boxes: readonly TwipRect[], ref: TwipRect): Change[] {
  const { axis, edge } = axisEdge(cmd);
  return boxes.map((b) => {
    if (edge === 'center') return shift(axis, centerOf(ref, axis) - centerOf(b, axis));
    return shift(axis, keyOf(ref, axis, edge) - keyOf(b, axis, edge));
  });
}

function distributeChanges(cmd: AlignCommand, boxes: readonly TwipRect[], stage: TwipRect | null): Change[] {
  const { axis, edge } = axisEdge(cmd);
  const n = boxes.length;
  if (stage && n === 1) return alignChanges(`al-${cmd.slice(3)}` as AlignCommand, boxes, stage);
  if (!stage && n <= 2) return boxes.map(() => none);
  const keys = boxes.map((b) => keyOf(b, axis, edge));
  const order = origOrder(keys);
  let first: number;
  let last: number;
  if (stage) {
    const offset = (b: TwipRect) => keyOf(b, axis, edge) - startOf(b, axis);
    const a = boxes[order[0]!]!;
    const z = boxes[order[n - 1]!]!;
    first = startOf(stage, axis) + offset(a);
    last = endOf(stage, axis) - sizeOf(z, axis) + offset(z);
  } else {
    first = keys[order[0]!]!;
    last = keys[order[n - 1]!]!;
  }
  const step = tdiv(last - first, n - 1);
  const out: Change[] = boxes.map(() => none);
  order.forEach((index, k) => {
    // Sem To stage os extremos ficam parados; com ele todos vão a f + k·passo (o último pode ficar 1 a 2 twips antes da borda).
    if (!stage && (k === 0 || k === n - 1)) return;
    out[index] = shift(axis, first + k * step - keys[index]!);
  });
  return out;
}

function spaceChanges(cmd: AlignCommand, boxes: readonly TwipRect[], stage: TwipRect | null): Change[] {
  const axis: Axis = cmd === 'sp-h' ? 'x' : 'y';
  const n = boxes.length;
  if (stage && n === 1) return alignChanges(axis === 'x' ? 'al-hcenter' : 'al-vcenter', boxes, stage);
  const order = origOrder(boxes.map((b) => centerOf(b, axis)));
  const total = boxes.reduce((sum, b) => sum + sizeOf(b, axis), 0);
  let pos: number;
  let gap: number;
  if (stage) {
    pos = startOf(stage, axis);
    gap = tdiv(sizeOf(stage, axis) - total, n - 1);
  } else {
    const a = boxes[order[0]!]!;
    const z = boxes[order[n - 1]!]!;
    pos = startOf(a, axis);
    gap = tdiv(endOf(z, axis) - startOf(a, axis) - total, n - 1);
  }
  const out: Change[] = boxes.map(() => none);
  for (const index of order) {
    const b = boxes[index]!;
    out[index] = shift(axis, pos - startOf(b, axis));
    pos += sizeOf(b, axis) + gap;
  }
  return out;
}

function matchChanges(cmd: AlignCommand, boxes: readonly TwipRect[], stage: TwipRect | null): Change[] {
  const wantW = cmd !== 'ma-h';
  const wantH = cmd !== 'ma-w';
  const goal = (axis: Axis): number => (stage ? sizeOf(stage, axis) : Math.max(...boxes.map((b) => sizeOf(b, axis))));
  const gx = goal('x');
  const gy = goal('y');
  return boxes.map((b) => {
    const w = sizeOf(b, 'x');
    const h = sizeOf(b, 'y');
    // Alvo de tamanho 0 (palco do símbolo) ou elemento sem tamanho no eixo: nada muda.
    const sx = wantW && w > 0 && gx > 0 && w !== gx ? gx / w : 1;
    const sy = wantH && h > 0 && gy > 0 && h !== gy ? gy / h : 1;
    return { dx: 0, dy: 0, sx, sy };
  });
}

const isNone = (c: Change): boolean => c.dx === 0 && c.dy === 0 && c.sx === 1 && c.sy === 1;

// ---- Aplicação ----

/** A matriz (nos eixos da vista) de uma escala em volta do centro da caixa do alvo, que está nos eixos do símbolo (`basis`). */
function scaleMatrix(box: TwipRect, c: Change, basis: Matrix | null, inverse: Matrix | null): Matrix {
  const center: Point = [(box.left + box.right) / 40, (box.top + box.bottom) / 40];
  const m = scaleAbout(center, c.sx, c.sy);
  return basis && inverse ? compose(basis, compose(m, inverse)) : m;
}

/** O deslocamento em px do palco (vista) de uma translação em twips dos eixos do símbolo. */
function viewShift(c: Change, basis: Matrix | null): Point {
  const d: Point = [c.dx / 20, c.dy / 20];
  return basis ? quantize(applyMatrix(basis, d)) : d;
}

function stripMulti(sel: FrameSelection): FrameSelection {
  if (!sel.pivot && !sel.box && !sel.applied) return sel;
  return { lifted: sel.lifted, groups: sel.groups };
}

/**
 * Núcleo: as partes depois do comando (mesma ordem, mesmas camadas, mesmos índices de elementos selecionados). null = sem passo: nenhum
 * alvo, ou um alvo e `stage` null. Sem mudança com 2+ alvos (ou 1 com stage) devolve as partes com os MESMOS objetos de conteúdo (quem
 * chama grava a linha mesmo assim). `stage` null = a referência é a caixa dos alvos.
 */
export function alignParts(parts: readonly AlignPart[], cmd: AlignCommand, stage: TwipRect | null, opts?: AlignOptions): AlignPart[] | null {
  const owned = ownedTargets(parts, opts);
  const targets = owned.map((o) => o.target);
  if (targets.length === 0 || (targets.length === 1 && !stage)) return null;
  const boxes = targets.map((t) => t.box);
  let changes: Change[];
  switch (cmd.slice(0, 2)) {
    case 'al': changes = alignChanges(cmd, boxes, stage ?? union(boxes)); break;
    case 'di': changes = distributeChanges(cmd, boxes, stage); break;
    case 'ma': changes = matchChanges(cmd, boxes, stage); break;
    default: changes = spaceChanges(cmd, boxes, stage);
  }
  const basis = basisOf(opts);
  const inverse = basis ? invert(basis) : null;
  return parts.map((part): AlignPart => {
    let elements = part.content.elements;
    let lifted = part.selection.lifted;
    targets.forEach((t, k) => {
      const change = changes[k]!;
      if (owned[k]!.owner !== part || isNone(change)) return;
      const scaled = change.sx !== 1 || change.sy !== 1;
      const m = scaled ? scaleMatrix(t.box, change, basis, inverse) : translation(...viewShift(change, basis));
      if (t.element === null) {
        // A parte solta continua levantada: só o `lifted` muda, e `content.shape` fica.
        if (!scaled && !basis) {
          const [nx, ny] = quantize([lifted.dx + change.dx / 20, lifted.dy + change.dy / 20]);
          lifted = { ...lifted, dx: nx, dy: ny };
        } else lifted = transformSelection(lifted, m);
        return;
      }
      const e = elements[t.element]!;
      const next = scaled ? transformElement(e, m) : translateGroup(e, m.tx, m.ty);
      const placed = scaled && next.matrix ? { ...next, matrix: gridMatrix(next.matrix) } : next;
      elements = elements.map((x, i) => (i === t.element ? placed : x));
    });
    if (elements === part.content.elements && lifted === part.selection.lifted) return { ...part, selection: stripMulti(part.selection) };
    return {
      layer: part.layer,
      content: elements === part.content.elements ? part.content : { shape: part.content.shape, elements },
      selection: { lifted, groups: part.selection.groups },
    };
  });
}

/** Uma camada (o replay e a edição de nível nos testes): alignParts com uma parte. */
export function alignFrameSelection(content: FrameContent, sel: FrameSelection, cmd: AlignCommand, stage: TwipRect | null, opts?: AlignOptions): FrameEdit | null {
  const out = alignParts([{ layer: 0, content, selection: sel }], cmd, stage, opts);
  return out && { content: out[0]!.content, selection: out[0]!.selection };
}

/**
 * O documento que as ferramentas enxergam (a `view` do App), seleção do quadro sel.frame. `doc` com o conteúdo de cada camada trocado só se
 * mudou; selection = placeStageSelection(sel.frame, partes, current ?? sel.layer); current = a camada de MAIOR índice entre as partes com
 * parte solta (aln-ui-ml: a de baixo; aln-ui-ml2-s3g1), null se só elementos (a atual não muda: aln-ui-ml2-g1g2).
 */
export function alignStageSelection(doc: Doc, sel: PlacedSelection, cmd: AlignCommand, stage: TwipRect | null, opts?: AlignOptions): StageEdit | null {
  const parts: AlignPart[] = [];
  const frames: number[] = [];
  for (const p of stageParts(sel)) {
    const at = stagePartFrame(sel, p);
    const content = frameContentAt(doc, p.layer, at);
    if (!content) continue;
    parts.push({ layer: p.layer, content, selection: p.selection });
    frames.push(at);
  }
  const next = alignParts(parts, cmd, stage, opts);
  if (!next) return null;
  let out = doc;
  parts.forEach((p, i) => {
    if (next[i]!.content !== p.content) out = setFrameContent(out, p.layer, frames[i]!, next[i]!.content);
  });
  const loose = next.filter((p) => hasShapeParts(p.selection)).map((p) => p.layer);
  const current = loose.length ? Math.max(...loose) : null;
  const placed: StagePart[] = next.map((p, i) => ({ layer: p.layer, frame: frames[i]!, selection: p.selection }));
  return { doc: out, selection: placeStageSelection(sel.frame, placed, current ?? sel.layer), current };
}

const ACTIONS: Record<string, Extract<StepAction, `align.${string}`>> = {
  al: 'align.align',
  di: 'align.distribute',
  ma: 'align.match',
  sp: 'align.space',
};
export const alignStepAction = (cmd: AlignCommand): Extract<StepAction, `align.${string}`> => ACTIONS[cmd.slice(0, 2)]!;

const SHORTCUT_COMMANDS: Record<string, AlignCommand> = {
  Digit1: 'al-left',
  Digit2: 'al-hcenter',
  Digit3: 'al-right',
  Digit4: 'al-top',
  Digit5: 'al-vcenter',
  Digit6: 'al-bottom',
  Digit7: 'di-hcenter',
  Digit9: 'di-vcenter',
};

/** Ctrl+Alt+Digit1..6 → al-*, Digit7 → di-hcenter, Digit9 → di-vcenter, com Shift 7 → ma-w e 9 → ma-h, Ctrl+Alt+Digit8 → 'toStage'; o resto null. */
export function alignShortcut(e: { code: string; ctrl: boolean; alt: boolean; shift: boolean; meta?: boolean }): AlignCommand | 'toStage' | null {
  if (!e.ctrl || !e.alt || e.meta) return null;
  if (e.code === 'Digit8') return e.shift ? null : 'toStage';
  if (e.shift) return e.code === 'Digit7' ? 'ma-w' : e.code === 'Digit9' ? 'ma-h' : null;
  return SHORTCUT_COMMANDS[e.code] ?? null;
}

// ---- Preferência do programa (userData/align.json) ----

export interface AlignPrefs {
  toStage: boolean;
}
export const FACTORY_ALIGN_PREFS: AlignPrefs = { toStage: false };

/** null, JSON inválido, sem `version` 1 ou campo de outro tipo → FACTORY_ALIGN_PREFS. Nunca lança. */
export function parseAlignPrefs(text: string | null): AlignPrefs {
  if (text === null) return FACTORY_ALIGN_PREFS;
  try {
    const v = JSON.parse(text) as { version?: unknown; toStage?: unknown } | null;
    if (v && typeof v === 'object' && v.version === 1 && typeof v.toStage === 'boolean') return { toStage: v.toStage };
  } catch {
    // Arquivo estragado: volta ao de fábrica.
  }
  return FACTORY_ALIGN_PREFS;
}

export const serializeAlignPrefs = (p: AlignPrefs): string => JSON.stringify({ version: 1, toStage: p.toStage });

