// A geometria do cursor e do trecho escolhido sobre o TextLayout (puro). Posições em px nas coordenadas do campo (antes da
// matriz do elemento). Regras ("Mouse na edição",): o clique cai no limite de letra mais perto, a linha
// vem do y, Home/End são da linha visual e ↑/↓ mantêm o x.
import type { Box, Point } from '../geometry';
import type { CaretNavigator } from './edit';
import type { TextField } from './field';
import { textOf } from './field';
import type { FontEnvironment } from './fonts';
import type { PlacedGlyph, TextLayout, TextLine } from './layout';

/** O cursor: x e o topo e o pé da linha (px do campo), mais o número da linha. */
export interface CaretBox {
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
  readonly line: number;
}

const px = (twips: number): number => twips / 20;
/** A folga de 1 px a favor do limite da direita no ↑/↓. */
const VERTICAL_BIAS_TWIPS = -20;
const isVertical = (field: TextField): boolean => field.orientation !== 'horizontal';
const glyphsOf = (layout: TextLayout, line: TextLine): readonly PlacedGlyph[] => layout.glyphs.slice(line.first, line.first + line.count);

/**
 * A linha de uma posição: a primeira em que `index` cai antes do fim, ou no fim de uma linha que acaba num '\r' (ou a última). Na quebra
 * automática (o fim de uma linha é o começo da seguinte) a posição pertence à linha de baixo, como o cursor do Windows.
 */
function lineIndexOf(layout: TextLayout, index: number): number {
  const lines = layout.lines;
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k]!;
    if (index < l.end) return k;
    if (index === l.end && (k === lines.length - 1 || lines[k + 1]!.start > index)) return k;
  }
  return Math.max(0, lines.length - 1);
}

/** O x (twips) da posição dentro da linha: a 1ª letra da posição em diante, ou o fim da última letra. */
function xInLine(layout: TextLayout, line: TextLine, index: number): number {
  const gs = glyphsOf(layout, line);
  for (const g of gs) if (g.index >= index) return g.x;
  const last = gs[gs.length - 1];
  return last ? last.x + last.advance : line.x;
}

/**
 * A posição mais perto de `x` (twips) na linha: o meio de cada letra decide. `bias` (twips) move o meio: negativo favorece o limite da direita
 * (↑/↓ do original, campo 6: o x de "dois" a 44,05 px caiu depois do "a" de "linha", que o meio da letra deixaria antes).
 */
function indexInLine(layout: TextLayout, line: TextLine, x: number, bias = 0): number {
  const gs = glyphsOf(layout, line);
  for (const g of gs) if (x < g.x + g.advance / 2 + bias) return g.index;
  const last = gs[gs.length - 1];
  return last ? last.index + 1 : line.start;
}

export function caretBox(field: TextField, layout: TextLayout, _env: FontEnvironment, index: number): CaretBox {
  const length = textOf(field).length;
  const at = Math.min(Math.max(index, 0), length);
  if (isVertical(field)) {
    // Aproximação: as letras descem pela coluna; o cursor é uma barra do tamanho da letra.
    const g = layout.glyphs.find((x) => x.index >= at) ?? layout.glyphs[layout.glyphs.length - 1];
    if (!g) return { x: field.area.maxX, top: field.area.minY, bottom: field.area.minY + 1, line: 0 };
    const after = !layout.glyphs.some((x) => x.index >= at);
    const y = after ? g.y : g.y - g.size;
    return { x: px(g.x), top: px(y), bottom: px(y) + 1, line: 0 };
  }
  const k = lineIndexOf(layout, at);
  const l = layout.lines[k];
  if (!l) return { x: field.area.minX, top: field.area.minY, bottom: field.area.maxY, line: 0 };
  return { x: px(xInLine(layout, l, at)), top: px(l.baseline - l.ascent), bottom: px(l.baseline + l.descent), line: k };
}

/** O limite de letra mais perto de p (coordenadas do campo): a linha pelo y (acima da 1ª = 1ª, abaixo da última = última). */
export function indexAt(field: TextField, layout: TextLayout, _env: FontEnvironment, p: Point): number {
  const length = textOf(field).length;
  if (isVertical(field)) {
    let best = 0;
    let bestD = Infinity;
    for (const g of layout.glyphs) {
      const d = Math.hypot(px(g.x) - p[0], px(g.y) - p[1]);
      if (d < bestD) {
        bestD = d;
        best = g.index;
      }
    }
    return Math.min(best, length);
  }
  const lines = layout.lines;
  if (lines.length === 0) return 0;
  const y = p[1] * 20;
  let k = lines.length - 1;
  for (let i = 0; i < lines.length - 1; i++) {
    const a = lines[i]!;
    const b = lines[i + 1]!;
    if (y < (a.baseline + a.descent + b.baseline - b.ascent) / 2) {
      k = i;
      break;
    }
  }
  return indexInLine(layout, lines[k]!, p[0] * 20);
}

/** Um retângulo por linha tocada, do topo (baseline − ascent) ao pé (baseline + descent) da linha; trecho vazio = []. */
export function selectionRects(field: TextField, layout: TextLayout, _env: FontEnvironment, start: number, end: number): readonly Box[] {
  if (end <= start || isVertical(field)) return [];
  const rects: Box[] = [];
  for (const l of layout.lines) {
    const a = Math.max(start, l.start);
    const b = Math.min(end, l.end);
    if (b <= a) continue;
    const x0 = xInLine(layout, l, a);
    const x1 = xInLine(layout, l, b);
    if (x1 <= x0) continue;
    rects.push({ minX: px(x0), maxX: px(x1), minY: px(l.baseline - l.ascent), maxY: px(l.baseline + l.descent) });
  }
  return rects;
}

/** Home/End e ↑/↓ sobre o layout, para edit.ts. */
export function caretNavigator(field: TextField, layout: TextLayout, _env: FontEnvironment): CaretNavigator {
  const length = textOf(field).length;
  const vertical = isVertical(field);
  return {
    lineStart(index) {
      const l = layout.lines[lineIndexOf(layout, index)];
      return l ? l.start : 0;
    },
    lineEnd(index) {
      const k = lineIndexOf(layout, index);
      const l = layout.lines[k];
      if (!l) return length;
      const next = layout.lines[k + 1];
      if (!next || next.start > l.end) return l.end; // o fim do parágrafo (antes do '\r')
      // Quebra automática: o fim visual é depois da última letra (a posição seguinte já é da linha de baixo).
      const gs = glyphsOf(layout, l);
      const last = gs[gs.length - 1];
      if (!last) return l.end;
      return last.code === 32 ? last.index : last.index + 1;
    },
    vertical(index, direction) {
      const clamped = Math.min(Math.max(index, 0), length);
      // Vertical (aproximação): a coluna anda como ←/→.
      if (vertical) return Math.min(Math.max(clamped + direction, 0), length);
      const k = lineIndexOf(layout, clamped);
      const target = layout.lines[k + direction];
      if (!target) return direction < 0 ? 0 : length;
      return indexInLine(layout, target, xInLine(layout, layout.lines[k]!, clamped), VERTICAL_BIAS_TWIPS);
    },
  };
}
