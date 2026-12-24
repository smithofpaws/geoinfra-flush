// O Break Apart (Ctrl+B) de um campo de texto, em duas etapas como no original: a 1ª vez
// separa as letras em campos Static, a 2ª (e a 1ª de um campo de uma letra) vira forma solta com o contorno da fonte em twips.
import { IDENTITY, applyMatrix, compose, invert, translation, type Matrix } from '../affine';
import { cubicToSegments, type Cubic } from '../cubic';
import type { FrameContent, GroupElement } from '../document';
import { curveSeg, lineSeg, quantize, samePoint, type Point, type Segment } from '../geometry';
import { commitSelection, pastedSelection } from '../selection';
import { unionOfLoops } from '../planar';
import { emptyShape, fillAt, mergeShapes, type Shape } from '../shape';
import { hasShapeParts, type FrameEdit, type FrameSelection } from '../group';
import type { TextField, TextRun } from './field';
import type { FontEnvironment } from './fonts';
import { layoutText, lineMetricsOf, type PlacedGlyph } from './layout';
import { changeTextType } from './textProps';
import { refreshTextArea } from './textTool';

/** A unidade UTF-16 que o Break Apart descarta: espaço, tabulação, '\r', '\n', espaço sem quebra (U+00A0). */
export const isBlankGlyph = (code: number): boolean => code === 0x20 || code === 0x09 || code === 0x0d || code === 0x0a || code === 0xa0;

/** O itálico sintético do raster.ts (a mesma inclinação do desenho do campo). */
const SYNTHETIC_SLANT = 0.2;

const letters = (e: GroupElement, env: FontEnvironment): { readonly field: TextField; readonly glyphs: readonly PlacedGlyph[] } | null => {
  const field = e.text;
  if (!field) return null;
  const glyphs = layoutText(field, env).glyphs.filter((g) => !isBlankGlyph(g.code) && env.files.has(g.face));
  return { field, glyphs };
};

/** Quantas letras o campo tem para o Break Apart (glyphs do layout que não são isBlankGlyph). */
export function letterCount(e: GroupElement, env: FontEnvironment): number {
  return letters(e, env)?.glyphs.length ?? 0;
}

const grid = (v: number): number => Math.round(v * 20) / 20;
/** O twip com o meio para cima (o ponto implícito das curvas TrueType cai no meio twip: ba-ab-2-norect), com folga para o erro de ponto flutuante. */
const halfUp = (p: Point): Point => [Math.floor(p[0] * 20 + 0.5 + 1e-6) / 20, Math.floor(p[1] * 20 + 0.5 + 1e-6) / 20];

/**
 * 1ª vez: um campo Static por letra, na ordem do texto (a primeira primeiro). Cada um sem nome, variável nem filtros, com um trecho só com a
 * letra (alinhamento à esquerda, entrelinha, recuo e margens 0), largura que cresce e área refeita; a matriz leva a letra para onde ela estava
 * no campo de origem (origem e linha de base de cada PlacedGlyph). null se o campo tem menos de 2 letras.
 */
export function textLetters(e: GroupElement, env: FontEnvironment): readonly GroupElement[] | null {
  const found = letters(e, env);
  if (!found || found.glyphs.length < 2) return null;
  const { field, glyphs } = found;
  const m = e.matrix ?? IDENTITY;
  const out: GroupElement[] = [];
  for (const g of glyphs) {
    const run = field.runs[g.run] ?? field.runs[0]!;
    const { filters: _filters, recolor: _recolor, ...rest } = changeTextType(field, 'static') as TextField;
    const one: TextField = {
      ...rest,
      name: '',
      variableName: '',
      autoExpand: true,
      area: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
      runs: [{ ...run, characters: String.fromCharCode(g.code), alignment: 'left', lineSpacing: 0, indent: 0, leftMargin: 0, rightMargin: 0 }],
    };
    const draft: GroupElement = { kind: 'group', shape: emptyShape(), elements: [], text: one };
    let placed = refreshTextArea(draft, env, false);
    let area = placed.text!.area;
    if (one.orientation !== 'horizontal') {
      // Vertical: a área não é refeita pelo layout; largura = tamanho, altura = avanço + 4 twips (ba-vert-1; não isolado para outros tamanhos).
      area = { minX: 0, minY: 0, maxX: run.size, maxY: grid(g.advance / 20 + 0.2) };
      placed = { ...placed, text: { ...one, area } };
    }
    const spot = layoutText(placed.text!, env).glyphs[0];
    const dx = spot ? (g.x - spot.x) / 20 : 0;
    const dy = spot ? (g.y - spot.y) / 20 : 0;
    const placedMatrix = compose(m, translation(dx, dy));
    out.push({ ...placed, matrix: { ...placedMatrix, tx: grid(placedMatrix.tx), ty: grid(placedMatrix.ty) } });
  }
  return out;
}

/** O contorno de um glifo em segmentos (unidades do campo), laços fechados. */
function glyphLoops(g: PlacedGlyph, env: FontEnvironment, m: Matrix, run: TextRun): Segment[][] {
  const font = env.files.get(g.face);
  if (!font) return [];
  // O contorno usa a linha de base exata (a do SWF é arredondada para o pixel): ba-ab-2-norect cai 0,2 px mais baixo que o campo (72 px).
  const metrics = lineMetricsOf(run, env);
  const drop = (metrics.ascentExact - metrics.firstBaseline) / 20;
  const cmds = font.outlineOf(g.glyph);
  const k = g.size / font.metrics.unitsPerEm;
  const slant = g.syntheticItalic ? SYNTHETIC_SLANT : 0;
  const map = (fx: number, fy: number): Point => halfUp(applyMatrix(m, [(g.x + fx * k + fy * k * slant) / 20, (g.y - fy * k) / 20 + drop]));
  const loops: Segment[][] = [];
  let cur: Segment[] = [];
  let start: Point = [0, 0];
  let last: Point = [0, 0];
  const line = (to: Point) => {
    if (!samePoint(last, to)) cur.push(lineSeg(last, to));
    last = to;
  };
  const close = () => {
    if (cur.length === 0) return;
    line(start);
    if (cur.length >= 2) loops.push(cur);
    cur = [];
  };
  cmds.forEach((c, i) => {
    if (c[0] === 'M') {
      close();
      start = last = map(c[1], c[2]);
    } else if (c[0] === 'L') {
      line(map(c[1], c[2]));
    } else if (c[0] === 'Q') {
      const ctrl = map(c[1], c[2]);
      // O ponto implícito entre dois controles seguidos (TrueType) é o meio dos controles em unidades da fonte; o original o leva ao inteiro antes de
      // escalar: x de meia unidade sobe, y de meia unidade desce (ba-ab-2-norect: os 10 pontos que o arredondamento simples errava).
      const next = cmds[i + 1];
      const implied = next && next[0] === 'Q' && Math.abs(c[3] - (c[1] + next[1]) / 2) < 1e-6 && Math.abs(c[4] - (c[2] + next[2]) / 2) < 1e-6;
      const to = implied ? map(Math.ceil(c[3] - 1e-9), Math.floor(c[4] + 1e-9)) : map(c[3], c[4]);
      if (samePoint(last, to)) {
        last = to;
        return;
      }
      cur.push(curveSeg(last, ctrl, to));
      last = to;
    } else {
      const cubic: Cubic = [last, map(c[1], c[2]), map(c[3], c[4]), map(c[5], c[6])];
      if (!samePoint(cubic[0], cubic[3]) || !samePoint(cubic[0], cubic[1])) for (const s of cubicToSegments(cubic)) cur.push({ ...s, a: quantize(s.a), c: quantize(s.c), b: quantize(s.b) });
      last = cubic[3];
    }
  });
  close();
  return loops;
}

/**
 * 2ª vez (e a 1ª de um campo de uma letra): os contornos de cada letra do layout, levados pela matriz do elemento ao nível de fora, pontos na
 * grade de twips. Cada cor (com alfa) vira unionOfLoops (nonzero) e as cores se fundem na ordem do texto com mergeShapes. Sem traço.
 * O negrito sintético não engrossa (não conferido). Forma vazia sem letra.
 */
export function textOutline(e: GroupElement, env: FontEnvironment): Shape {
  const found = letters(e, env);
  if (!found) return emptyShape();
  const m = e.matrix ?? IDENTITY;
  const byColor = new Map<string, Segment[][]>();
  for (const g of found.glyphs) {
    const loops = glyphLoops(g, env, m, found.field.runs[g.run] ?? found.field.runs[0]!);
    if (loops.length === 0) continue;
    const list = byColor.get(g.color) ?? [];
    list.push(...loops);
    byColor.set(g.color, list);
  }
  let shape = emptyShape();
  for (const [color, loops] of byColor) shape = mergeShapes(shape, unionOfLoops(loops, { color }));
  return shape;
}

/**
 * A cor (com alfa) da letra de `e` cujo desenho cobre p (nível de fora), ou null: sem texto, sem o arquivo da fonte, espaço, ou p fora do
 * contorno (também dentro da caixa da letra). Sem tolerância. Letras sobrepostas: a última do texto. As letras longe de p são descartadas pela
 * posição e pelo tamanho antes de montar contorno (um campo longo não monta todos).
 */
export function letterColorAt(e: GroupElement, p: Point, env: FontEnvironment): string | null {
  const found = letters(e, env);
  if (!found) return null;
  const m = e.matrix ?? IDENTITY;
  const inverse = invert(m);
  if (!inverse) return null;
  const [x, y] = applyMatrix(inverse, p);
  for (let i = found.glyphs.length - 1; i >= 0; i--) {
    const g = found.glyphs[i]!;
    // Folga larga (dois corpos) para acentos, descendentes e o itálico que saem do avanço.
    const slack = (2 * g.size) / 20;
    if (x < g.x / 20 - slack || x > (g.x + g.advance) / 20 + slack || y < g.y / 20 - 2 * slack || y > g.y / 20 + 2 * slack) continue;
    const loops = glyphLoops(g, env, m, found.field.runs[g.run] ?? found.field.runs[0]!);
    if (loops.length && fillAt(unionOfLoops(loops, { color: g.color }), p)) return g.color;
  }
  return null;
}

/**
 * Break Apart dos campos selecionados (quem chama é breakApartSelection): campo de 2+ letras → textLetters no lugar dele na pilha com a
 * primeira letra em cima (todas na seleção); campo de 1 letra → sai da pilha e o textOutline vai para a forma nova, solta e selecionada (se
 * funde ao soltar). null = nada mudou.
 */
export function breakApartTexts(content: FrameContent, sel: FrameSelection, env: FontEnvironment): FrameEdit | null {
  const chosen = new Set(sel.groups);
  const elements: GroupElement[] = [];
  const groups: number[] = [];
  let piece = emptyShape();
  let changed = false;
  content.elements.forEach((element, i) => {
    if (!chosen.has(i) || !element.text) {
      if (chosen.has(i)) groups.push(elements.length);
      elements.push(element);
      return;
    }
    const count = letterCount(element, env);
    if (count >= 2) {
      const list = textLetters(element, env);
      if (list) {
        changed = true;
        // A primeira letra fica em cima: a pilha guarda de baixo para cima.
        for (const letter of [...list].reverse()) {
          groups.push(elements.length);
          elements.push(letter);
        }
        return;
      }
    } else if (count === 1) {
      changed = true;
      piece = mergeShapes(piece, textOutline(element, env));
      return;
    }
    groups.push(elements.length);
    elements.push(element);
  });
  if (!changed) return null;
  if (piece.edges.length === 0) {
    // Sem forma nova (só letras): a parte solta selecionada continua selecionada.
    return { content: { shape: content.shape, elements }, selection: { lifted: sel.lifted, groups } };
  }
  // A parte solta de antes se solta; a forma nova vira a seleção que se funde ao soltar.
  const base = hasShapeParts(sel) ? commitSelection(sel.lifted) : content.shape;
  return { content: { shape: base, elements }, selection: { lifted: pastedSelection(base, piece), groups: groups.filter((g) => !!elements[g]) } };
}
