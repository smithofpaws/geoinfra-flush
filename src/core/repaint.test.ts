// Repintar a seleção: o que Properties, Color, Swatches e Tools mudam quando algo está selecionado.
// As regras vêm do original; a comparação em twips fica em
// Aqui: o contrato de cada função, as invariantes (imutável, geometria intacta) e os casos de borda.

import { describe, expect, it } from 'vitest';
import { DEFAULT_GRADIENT as DEFAULT_GRADIENT_FOR_TEST } from './gradient';
import { emptyShape } from './shape';
import { sampleField, sampleRun, textElement } from './text/fixtures';
import { IDENTITY } from './affine';
import { ROUGH_DEFAULTS } from './roughParams';
import type { FrameContent, GroupElement } from './document';
import { propertiesTarget } from './drawingObject';
import { groupsOnly, hasShapeParts, selectAllContent, type FrameSelection } from './group';
import { replayGroupScenario, type PaintUiLayout } from './groupScenario';
import {
  clampMiterLimit,
  clampThickness,
  DEFAULT_STROKE_SETTINGS,
  DEFAULT_TOOLBAR,
  isClearChange,
  MITER_LIMITS,
  miterFieldStep,
  miterFieldText,
  parseMiterText,
  STROKE_THICKNESS_LIMITS,
  shownThickness,
  styleListChange,
  toolbarAfterEyedropper,
  toolbarStroke,
  toolbarStrokeSummary,
  repaintFrameSelection,
  repaintLifted,
  repaintShape,
  toggleSelectedParts,
  toolbarAfter,
  toolbarStyle,
  type PaintChange,
} from './repaint';
import { lassoSelect } from './lasso';
import { commitSelection, lift, marqueeSelect, moveSelection, partsAt, reliftParts, selectAll, selectionHoldsEdits, toggleParts, unionParts, type LiftedSelection } from './selection';
import { HAIRLINE_THICKNESS, cleanupShape, lineShape, mergeShapes, ovalShape, rectangleShape, sameStroke, strokeStyleItem, summarizeShape, withStrokeStyle, type Shape, type Stroke } from './shape';

const GRAY = { color: '#7b7b7b' };
const BLUE = { color: '#3366cc' };
const YELLOW = { color: '#ffcc00' };
const RED = { color: '#ff0000' };
const BLACK: Stroke = { color: '#000000', thickness: 1 };

/** Congela fundo: o repintar não pode tocar nada da entrada. */
function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** A cena base: retângulo cinza, oval azul por cima e retângulo amarelo à parte, todos com traço preto 1. */
const scene = (): Shape =>
  [
    rectangleShape({ left: 100, top: 100, right: 300, bottom: 250 }, GRAY, BLACK),
    ovalShape({ left: 220, top: 170, right: 380, bottom: 300 }, BLUE, BLACK),
    rectangleShape({ left: 420, top: 40, right: 520, bottom: 120 }, YELLOW, BLACK),
  ].reduce((acc, s) => mergeShapes(acc, s), { edges: [] } as Shape);

const regionAt = (s: Shape, p: [number, number]) => lift(s, partsAt(s, p, 2, false)!);
const strokesAt = (s: Shape, p: [number, number]) => lift(s, partsAt(s, p, 2, true)!);
const fillColors = (s: Shape) => new Set(s.edges.flatMap((e) => [e.left, e.right]).flatMap((f) => (f ? [f.color] : [])));
const strokeOf = (s: Shape) => s.edges.flatMap((e) => (e.stroke ? [e.stroke] : []));
const geometry = (s: Shape) => s.edges.map((e) => [e.seg, e.run]);
const content = (shape: Shape, elements: GroupElement[] = []): FrameContent => ({ shape, elements });
const object = (shape: Shape, extra: Partial<GroupElement> = {}): GroupElement => ({ kind: 'group', shape, elements: [], drawingObject: true, ...extra });
const group = (shape: Shape): GroupElement => ({ kind: 'group', shape, elements: [] });

describe('repaintShape', () => {
  it('fillColor troca a cor de cada lado com preenchimento (lado vazio continua vazio) e não mexe em traço nem geometria', () => {
    const s = deepFreeze(scene());
    const r = repaintShape(s, { kind: 'fillColor', color: '#00ff00' });
    expect(fillColors(r)).toEqual(new Set(['#00ff00']));
    expect(r.edges.map((e) => [e.left === null, e.right === null]).join()).toBe(s.edges.map((e) => [e.left === null, e.right === null]).join());
    expect(r.edges.map((e) => e.stroke)).toEqual(s.edges.map((e) => e.stroke));
    expect(geometry(r)).toEqual(geometry(s));
  });

  it('noFill esvazia todos os lados; noStroke tira todos os traços', () => {
    const s = scene();
    expect(fillColors(repaintShape(s, { kind: 'noFill' })).size).toBe(0);
    expect(strokeOf(repaintShape(s, { kind: 'noFill' })).length).toBe(strokeOf(s).length);
    expect(strokeOf(repaintShape(s, { kind: 'noStroke' }))).toEqual([]);
    expect(fillColors(repaintShape(s, { kind: 'noStroke' }))).toEqual(fillColors(s));
  });

  it('cada controle de traço muda só o seu atributo (aresta sem traço continua sem)', () => {
    const red4: Stroke = { color: '#cc0000', thickness: 4 };
    const s = mergeShapes(
      rectangleShape({ left: 100, top: 100, right: 300, bottom: 250 }, GRAY, BLACK),
      lineShape([400, 10], [450, 10], red4),
    );
    const one = (change: PaintChange) => strokeOf(repaintShape(s, change)).map((t) => [t.color, t.thickness, t.cap, t.join, t.miterLimit]);
    expect(one({ kind: 'thickness', thickness: 2 })).toEqual([...Array(4).fill(['#000000', 2, undefined, undefined, undefined]), ['#cc0000', 2, undefined, undefined, undefined]]);
    expect(one({ kind: 'cap', cap: 'square' }).map((t) => t.slice(0, 3))).toEqual([...Array(4).fill(['#000000', 1, 'square']), ['#cc0000', 4, 'square']]);
    expect(one({ kind: 'strokeColor', color: '#00ff00' }).map((t) => t.slice(0, 2))).toEqual([...Array(4).fill(['#00ff00', 1]), ['#00ff00', 4]]);
    expect(one({ kind: 'join', join: 'miter' }).every((t) => t[3] === 'miter')).toBe(true);
    expect(one({ kind: 'miterLimit', miterLimit: 10 }).every((t) => t[4] === 10)).toBe(true);
    // Uma forma só com preenchimento (sem traço): nada vira traço.
    const open = rectangleShape({ left: 0, top: 0, right: 10, bottom: 10 }, GRAY, null);
    expect(repaintShape(open, { kind: 'strokeColor', color: '#0000ff' })).toBe(open);
  });

  it('valor igual devolve o próprio shape e a aresta que não muda mantém a identidade (cap e join pelo valor efetivo)', () => {
    const s = scene();
    expect(repaintShape(s, { kind: 'strokeColor', color: '#000000' })).toBe(s);
    expect(repaintShape(s, { kind: 'thickness', thickness: 1 })).toBe(s);
    // Sem `cap` o original lê "round": escolher Round de novo não muda nada.
    expect(repaintShape(s, { kind: 'cap', cap: 'round' })).toBe(s);
    expect(repaintShape(s, { kind: 'join', join: 'round' })).toBe(s);
    expect(repaintShape(s, { kind: 'miterLimit', miterLimit: 3 })).toBe(s);
    expect(repaintShape(s, { kind: 'fillColor', color: '#7b7b7b' })).not.toBe(s);
    const half = mergeShapes(s, { edges: [] });
    const r = repaintShape(half, { kind: 'thickness', thickness: 1 });
    expect(r.edges.every((e, i) => e === half.edges[i])).toBe(true);
  });
});

describe('repaintLifted', () => {
  it('fillColor numa região: só os lados selecionados mudam, traços e geometria iguais, entrada intacta', () => {
    const s = deepFreeze(scene());
    const lifted = deepFreeze(regionAt(s, [150, 150]));
    const r = repaintLifted(lifted, { kind: 'fillColor', color: '#ff0000' })!;
    expect(r).not.toBeNull();
    const changed = new Set<string>();
    r.original.edges.forEach((e, i) => {
      expect(e.stroke).toBe(s.edges[i]!.stroke);
      expect(e.seg).toBe(s.edges[i]!.seg);
      if (e.left?.color !== s.edges[i]!.left?.color) changed.add(`${i}L`);
      if (e.right?.color !== s.edges[i]!.right?.color) changed.add(`${i}R`);
    });
    // Exatamente os lados selecionados, e nenhum outro (o oval e o retângulo amarelo ficam como estavam).
    expect(changed).toEqual(new Set(lifted.parts.fills));
    expect(fillColors(r.original)).toEqual(new Set(['#ff0000', '#3366cc', '#ffcc00']));
    // A parte flutuante inteira com a cor nova; o resto, as partes, o deslocamento e o original antigo não mudam.
    expect(fillColors(r.floating)).toEqual(new Set(['#ff0000']));
    expect(r.rest).toBe(lifted.rest);
    expect(r.parts).toBe(lifted.parts);
    expect([r.dx, r.dy]).toEqual([0, 0]);
    expect(lifted.original).toBe(s);
    // Aresta que nenhum lado selecionado toca mantém a identidade.
    const touched = new Set([...lifted.parts.fills].map((k) => parseInt(k, 10)));
    r.original.edges.forEach((e, i) => {
      if (!touched.has(i)) expect(e).toBe(s.edges[i]);
    });
    // O que o documento mostra ao soltar: só a região mudou de cor.
    expect(summarizeShape(commitSelection(r)).fills['#ff0000']!.regions).toBe(1);
    expect(summarizeShape(commitSelection(r)).fills['#7b7b7b']).toBeUndefined();
  });

  it('região repintada com a cor da vizinha continua separada ao soltar sem mover (keep)', () => {
    // Duas regiões sem traço, a azul ao lado da vermelha.
    const s = [rectangleShape({ left: 100, top: 100, right: 200, bottom: 200 }, RED, null), rectangleShape({ left: 200, top: 100, right: 300, bottom: 200 }, { color: '#0000ff' }, null)].reduce(
      (acc, x) => mergeShapes(acc, x),
      { edges: [] } as Shape,
    );
    const shared = s.edges.findIndex((e) => e.seg.a[0] === 200 && e.seg.b[0] === 200);
    const r = repaintLifted(regionAt(s, [250, 150]), { kind: 'fillColor', color: '#ff0000' })!;
    expect([...r.keep!]).toEqual([shared]);
    // Soltar sem mover: a aresta do meio fica (duas regiões vermelhas); sem o keep a forma inteira seria normalizada.
    expect(commitSelection(r).edges).toHaveLength(7);
    expect(cleanupShape(r.original).edges).toHaveLength(4);
    expect(summarizeShape(commitSelection(r)).fills['#ff0000']!.regions).toBe(2);
    // Outra repintura acumula o keep em vez de trocá-lo.
    const again = repaintLifted(r, { kind: 'fillColor', color: '#00ff00' })!;
    expect(again.keep!.has(shared)).toBe(true);
    // Mudança de traço não mexe no keep.
    expect(repaintLifted(r, { kind: 'strokeColor', color: '#0000ff' })).toBeNull();
  });

  it('cada controle de traço muda só o seu atributo nas arestas selecionadas (preto 1 + vermelho 4)', () => {
    const red4: Stroke = { color: '#cc0000', thickness: 4 };
    const s = mergeShapes(
      rectangleShape({ left: 100, top: 100, right: 300, bottom: 250 }, GRAY, BLACK),
      rectangleShape({ left: 250, top: 150, right: 450, bottom: 300 }, BLUE, red4),
    );
    const strokes = new Set(s.edges.flatMap((e, i) => (e.stroke ? [i] : [])));
    const lifted = lift(s, { fills: new Set(), strokes });
    const colorsAndSizes = (l: LiftedSelection) => l.original.edges.flatMap((e) => (e.stroke ? [[e.stroke.color, e.stroke.thickness]] : [])).map((x) => x.join(' '));
    const base = colorsAndSizes(lifted);
    expect(new Set(base)).toEqual(new Set(['#000000 1', '#cc0000 4']));
    const thick = repaintLifted(lifted, { kind: 'thickness', thickness: 2 })!;
    expect(new Set(colorsAndSizes(thick))).toEqual(new Set(['#000000 2', '#cc0000 2']));
    const cap = repaintLifted(lifted, { kind: 'cap', cap: 'square' })!;
    expect(colorsAndSizes(cap)).toEqual(base);
    expect(strokeOf(cap.original).every((t) => t.cap === 'square')).toBe(true);
    const color = repaintLifted(cap, { kind: 'strokeColor', color: '#00cc00' })!;
    expect(new Set(color.original.edges.flatMap((e) => (e.stroke ? [`${e.stroke.thickness} ${e.stroke.cap}`] : [])))).toEqual(new Set(['1 square', '4 square']));
    expect(strokeOf(color.original).every((t) => t.color === '#00cc00')).toBe(true);
    // Só as arestas selecionadas: o traço vermelho fica de fora quando só o preto está selecionado.
    const onlyBlack = lift(s, { fills: new Set(), strokes: new Set([...strokes].filter((i) => s.edges[i]!.stroke!.color === '#000000')) });
    const blackBlue = repaintLifted(onlyBlack, { kind: 'strokeColor', color: '#0000ff' })!;
    expect(new Set(strokeOf(blackBlue.original).map((t) => t.color))).toEqual(new Set(['#0000ff', '#cc0000']));
    // O preenchimento nunca muda por uma mudança de traço.
    expect(blackBlue.original.edges.map((e) => [e.left, e.right])).toEqual(s.edges.map((e) => [e.left, e.right]));
  });

  it('atributo que a seleção não tem ou valor igual: null', () => {
    const s = scene();
    const region = regionAt(s, [150, 150]);
    const strokes = strokesAt(s, [100, 175]);
    for (const change of [
      { kind: 'strokeColor', color: '#0000ff' },
      { kind: 'thickness', thickness: 5 },
      { kind: 'cap', cap: 'square' },
      { kind: 'join', join: 'miter' },
      { kind: 'miterLimit', miterLimit: 10 },
      { kind: 'noStroke' },
      { kind: 'fillColor', color: '#7b7b7b' },
    ] as PaintChange[]) {
      expect(repaintLifted(region, change), JSON.stringify(change)).toBeNull();
    }
    // Só traços: nenhuma região ganha cor ou perde preenchimento.
    expect(repaintLifted(strokes, { kind: 'fillColor', color: '#ff0000' })).toBeNull();
    expect(repaintLifted(strokes, { kind: 'noFill' })).toBeNull();
    // Valor igual: espessura 1, cor preta, Cap e Join padrão.
    expect(repaintLifted(strokes, { kind: 'thickness', thickness: 1 })).toBeNull();
    expect(repaintLifted(strokes, { kind: 'strokeColor', color: '#000000' })).toBeNull();
    expect(repaintLifted(strokes, { kind: 'cap', cap: 'round' })).toBeNull();
    expect(repaintLifted(strokes, { kind: 'join', join: 'round' })).toBeNull();
    expect(repaintLifted(strokes, { kind: 'miterLimit', miterLimit: 3 })).toBeNull();
  });

  it('a seleção continua: mesmas partes, dx/dy e transform; espessuras seguidas = a última (prévia ao vivo)', () => {
    const s = scene();
    const moved = moveSelection(strokesAt(s, [100, 175]), 12, 7);
    const withTransform: LiftedSelection = { ...moved, transform: { box: [[0, 0], [1, 0], [1, 1], [0, 1]], pivot: [0.5, 0.5], reshaped: false } };
    const r = repaintLifted(withTransform, { kind: 'thickness', thickness: 5 })!;
    expect(r.parts).toBe(withTransform.parts);
    expect([r.dx, r.dy]).toEqual([12, 7]);
    expect(r.transform).toBe(withTransform.transform);
    expect(r.rest).toBe(withTransform.rest);
    // Aplicar 2,94 e depois 4,88 dá o mesmo que só 4,88 (mudança de valor absoluto).
    const live = repaintLifted(repaintLifted(withTransform, { kind: 'thickness', thickness: 2.94 })!, { kind: 'thickness', thickness: 4.88 })!;
    const once = repaintLifted(withTransform, { kind: 'thickness', thickness: 4.88 })!;
    expect(live.original).toEqual(once.original);
    expect(live.floating).toEqual(once.floating);
  });

  it('edge seleção movida repintada funde com as cores novas ao soltar', () => {
    // O retângulo inteiro (duplo clique no preenchimento) arrastado por cima do oval e repintado antes de soltar.
    const s = mergeShapes(
      rectangleShape({ left: 100, top: 100, right: 250, bottom: 200 }, GRAY, BLACK),
      ovalShape({ left: 300, top: 150, right: 450, bottom: 300 }, BLUE, BLACK),
    );
    const moved = moveSelection(lift(s, partsAt(s, [150, 150], 2, true)!), 100, 50);
    const red = repaintLifted(moved, { kind: 'fillColor', color: '#ff0000' })!;
    const blue = repaintLifted(red, { kind: 'strokeColor', color: '#0000ff' })!;
    const merged = commitSelection(blue);
    // Funde como desenho novo: o retângulo vermelho cobre parte do oval, cujo traço de dentro some.
    expect(fillColors(merged)).toEqual(new Set(['#ff0000', '#3366cc']));
    expect(new Set(strokeOf(merged).map((t) => t.color))).toEqual(new Set(['#0000ff', '#000000']));
    expect(summarizeShape(merged).fills['#ff0000']!.regions).toBe(1);
    // As cores velhas não sobram.
    expect(fillColors(merged).has('#7b7b7b')).toBe(false);
    expect(merged.edges.filter((e) => e.stroke?.color === '#0000ff')).toHaveLength(6);
    expect(merged.edges.filter((e) => e.stroke?.color === '#000000')).toHaveLength(7);
  });

  it('edge retângulo de seleção: arestas do corte continuam sem traço; soltar apaga só as que ficaram com a mesma cor', () => {
    const s = mergeShapes({ edges: [] }, rectangleShape({ left: 100, top: 100, right: 300, bottom: 250 }, GRAY, BLACK));
    const marquee = marqueeSelect(s, { left: 40, top: 40, right: 200, bottom: 200 });
    const cutEdges = (shape: Shape) => shape.edges.filter((e) => !e.stroke);
    // As arestas do corte existem em `original`, sem traço.
    expect(cutEdges(marquee.original).length).toBeGreaterThan(0);
    // Traço azul: só os pedaços de dentro mudam e o corte segue sem traço; ao soltar o corte some (mesma cor dos dois lados).
    const stroked = repaintLifted(marquee, { kind: 'strokeColor', color: '#0000ff' })!;
    expect(cutEdges(stroked.original)).toHaveLength(cutEdges(marquee.original).length);
    expect(strokeOf(stroked.original).filter((t) => t.color === '#0000ff').length).toBeGreaterThan(0);
    expect(strokeOf(stroked.original).filter((t) => t.color === '#000000').length).toBeGreaterThan(0);
    const released = commitSelection(stroked);
    expect(cutEdges(released)).toHaveLength(0);
    // Os traços que o corte dividiu continuam divididos, cada metade com a sua cor.
    expect(released.edges.length).toBeGreaterThan(s.edges.length);
    // Com o preenchimento também vermelho, o corte separa vermelho de cinza e fica.
    const filled = repaintLifted(stroked, { kind: 'fillColor', color: '#ff0000' })!;
    const kept = commitSelection(filled);
    expect(cutEdges(kept).length).toBeGreaterThan(0);
    expect(kept.edges.length).toBeGreaterThan(released.edges.length);
  });
});

describe('seleção repintada e parada: quem edita o desenho sem a seleção a solta antes (Subselection)', () => {
  const toRed: PaintChange = { kind: 'fillColor', color: '#ff0000' };

  it('repintar marca a seleção; sem repintar, nem a de clique nem a de retângulo ou laço (original != forma do documento) precisam ser soltas', () => {
    const s = scene();
    const click = regionAt(s, [150, 150]);
    expect(selectionHoldsEdits(click)).toBe(false);
    const red = repaintLifted(click, toRed)!;
    expect(selectionHoldsEdits(red)).toBe(true);
    // O documento ainda tem o cinza (content.shape não muda): só soltar leva o vermelho para o desenho.
    expect(fillColors(s).has('#ff0000')).toBe(false);
    expect(fillColors(commitSelection(red)).has('#ff0000')).toBe(true);
    // Retângulo de seleção que corta: o `original` é uma forma nova, mas nada foi repintado.
    const marquee = marqueeSelect(s, { left: 150, top: 120, right: 350, bottom: 220 });
    expect(marquee.original).not.toBe(s);
    expect(selectionHoldsEdits(marquee)).toBe(false);
    // Repintar o recorte também marca; mover já contava.
    expect(selectionHoldsEdits(repaintLifted(marquee, toRed)!)).toBe(true);
    expect(selectionHoldsEdits(moveSelection(click, 5, 0))).toBe(true);
    // Traço também.
    expect(selectionHoldsEdits(repaintLifted(strokesAt(s, [100, 175]), { kind: 'strokeColor', color: '#0000ff' })!)).toBe(true);
  });

  it('a marca continua ao somar partes com Shift (mesmo original) e ao somar com o laço', () => {
    const s = scene();
    const red = repaintLifted(regionAt(s, [150, 150]), toRed)!;
    const oval = partsAt(red.original, [330, 260], 2, false)!;
    expect(selectionHoldsEdits(reliftParts(red, toggleParts(red.parts, oval)))).toBe(true);
    expect(selectionHoldsEdits(reliftParts(red, unionParts(red.parts, oval)))).toBe(true);
    // A seleção sem marca não ganha uma ao ser refeita.
    const plain = regionAt(s, [150, 150]);
    expect(selectionHoldsEdits(reliftParts(plain, toggleParts(plain.parts, oval)))).toBe(false);
    const around = [[200, 150], [400, 150], [400, 320], [200, 320], [200, 150]] as [number, number][];
    expect(selectionHoldsEdits(lassoSelect(red.original, around, 1, red)!)).toBe(true);
    expect(selectionHoldsEdits(lassoSelect(plain.original, around, 1, plain)!)).toBe(false);
  });
});

describe('repaintFrameSelection', () => {
  const select = (shape: Shape, p: [number, number], double = false): FrameSelection => ({ lifted: lift(shape, partsAt(shape, p, 2, double)!), groups: [] });

  it('noFill e noStroke soltam a seleção e apagam as arestas que ficam sem nada', () => {
    const s = scene();
    // Região sem preenchimento: as arestas (com traço) ficam, nada fica selecionado.
    const noFill = repaintFrameSelection(content(s), select(s, [150, 150]), { kind: 'noFill' })!;
    expect(noFill.selection).toBeNull();
    expect(noFill.content.shape.edges).toHaveLength(s.edges.length);
    expect(fillColors(noFill.content.shape)).toEqual(new Set(['#3366cc', '#ffcc00']));
    // Traços sem cor: as arestas ficam porque ainda separam cores diferentes (ou a cor do oval de fora).
    const noStroke = repaintFrameSelection(content(s), select(s, [100, 175], true), { kind: 'noStroke' })!;
    expect(noStroke.selection).toBeNull();
    expect(strokeOf(noStroke.content.shape)).toHaveLength(4);
    // Oval sem traço que perde o preenchimento some inteiro.
    const bare = mergeShapes(ovalShape({ left: 60, top: 60, right: 180, bottom: 180 }, BLUE, null), rectangleShape({ left: 220, top: 60, right: 370, bottom: 200 }, RED, null));
    const gone = repaintFrameSelection(content(bare), select(bare, [120, 120]), { kind: 'noFill' })!;
    expect(gone.content.shape.edges).toHaveLength(4);
    expect(gone.selection).toBeNull();
    // Linha que atravessa uma região e linha solta dentro dela, sem traço: as regiões se juntam e a solta some.
    const lines = [
      rectangleShape({ left: 100, top: 100, right: 300, bottom: 250 }, GRAY, BLACK),
      lineShape([100, 175], [300, 175], BLACK),
      lineShape([150, 130], [250, 130], BLACK),
    ].reduce((acc, x) => mergeShapes(acc, x), { edges: [] } as Shape);
    expect(lines.edges).toHaveLength(8);
    const first = repaintFrameSelection(content(lines), select(lines, [200, 175]), { kind: 'noStroke' })!;
    expect(first.content.shape.edges).toHaveLength(5);
    const second = repaintFrameSelection(content(first.content.shape), select(first.content.shape, [200, 130]), { kind: 'noStroke' })!;
    expect(second.content.shape.edges).toHaveLength(4);
  });

  it('mudança comum: content.shape não muda, a seleção continua com as mesmas partes e os mesmos groups', () => {
    const s = scene();
    const sel = select(s, [150, 150]);
    const dobj = object(rectangleShape({ left: 10, top: 300, right: 60, bottom: 350 }, GRAY, BLACK));
    const c = content(s, [dobj]);
    const edit = repaintFrameSelection(c, { ...sel, groups: [0] }, { kind: 'fillColor', color: '#ff0000' })!;
    expect(edit.content.shape).toBe(s);
    expect(edit.selection!.groups).toEqual([0]);
    expect(edit.selection!.lifted.parts).toBe(sel.lifted.parts);
    expect(fillColors(edit.selection!.lifted.floating)).toEqual(new Set(['#ff0000']));
    // O Drawing Object selecionado junto também muda.
    expect(fillColors(edit.content.elements[0]!.shape)).toEqual(new Set(['#ff0000']));
    expect(hasShapeParts(edit.selection!)).toBe(true);
  });

  it('mudança só na parte solta: o conteúdo devolvido é o mesmo objeto (nada a regravar no quadro)', () => {
    const s = scene();
    const c = content(s, [group(rectangleShape({ left: 10, top: 300, right: 60, bottom: 350 }, GRAY, BLACK))]);
    const edit = repaintFrameSelection(c, select(s, [150, 150]), { kind: 'fillColor', color: '#ff0000' })!;
    expect(edit.content).toBe(c);
    expect(edit.selection!.lifted).not.toBe(select(s, [150, 150]).lifted);
  });

  it('Drawing Object inteiro (matriz mantida), grupo comum ignorado, seleção mista', () => {
    const matrix = { ...IDENTITY, a: 2, d: 0.5 };
    const dobj = object(rectangleShape({ left: 100, top: 60, right: 300, bottom: 200 }, GRAY, BLACK), { matrix });
    const plain = group(rectangleShape({ left: 100, top: 250, right: 200, bottom: 350 }, { color: '#00cc00' }, BLACK));
    const loose = ovalShape({ left: 350, top: 150, right: 500, bottom: 300 }, BLUE, BLACK);
    const c = content(loose, [plain, dobj]);
    // Drawing Object sozinho: o objeto inteiro (preenchimento e todos os traços); a matriz e a geometria não mudam.
    const red = repaintFrameSelection(c, groupsOnly(loose, [1]), { kind: 'fillColor', color: '#ff0000' })!;
    const painted = red.content.elements[1]!;
    expect(painted.matrix).toBe(matrix);
    expect(painted.drawingObject).toBe(true);
    expect(fillColors(painted.shape)).toEqual(new Set(['#ff0000']));
    expect(geometry(painted.shape)).toEqual(geometry(dobj.shape));
    expect(red.content.elements[0]).toBe(plain);
    expect(red.content.shape).toBe(loose);
    expect(red.selection!.groups).toEqual([1]);
    const thick = repaintFrameSelection(c, groupsOnly(loose, [1]), { kind: 'thickness', thickness: 5 })!;
    expect(strokeOf(thick.content.elements[1]!.shape).every((t) => t.thickness === 5)).toBe(true);
    // Só grupo comum: nada muda (só a barra), sem passo de Desfazer.
    expect(repaintFrameSelection(c, groupsOnly(loose, [0]), { kind: 'fillColor', color: '#ff0000' })).toBeNull();
    expect(repaintFrameSelection(c, groupsOnly(loose, [0]), { kind: 'noStroke' })).toBeNull();
    // Mista: objeto + grupo → o objeto muda, o grupo não.
    const mixed = repaintFrameSelection(c, groupsOnly(loose, [0, 1]), { kind: 'fillColor', color: '#ffff00' })!;
    expect(mixed.content.elements[0]).toBe(plain);
    expect(fillColors(mixed.content.elements[1]!.shape)).toEqual(new Set(['#ffff00']));
    // Região solta + grupo: a região muda e o grupo não.
    const withLoose: FrameSelection = { lifted: lift(loose, partsAt(loose, [425, 225], 2, true)!), groups: [0] };
    const both = repaintFrameSelection(c, withLoose, { kind: 'thickness', thickness: 5 })!;
    expect(both.content.elements[0]).toBe(plain);
    expect(strokeOf(both.selection!.lifted.floating).every((t) => t.thickness === 5)).toBe(true);
    // Seleção inteira (Ctrl+A) e nenhuma mudança: o atributo que ninguém tem.
    expect(repaintFrameSelection(content({ edges: [] }, [plain]), selectAllContent(content({ edges: [] }, [plain]))!, { kind: 'noFill' })).toBeNull();
    // O Properties mostra o que mudou.
    const target = propertiesTarget(red.content, red.selection!)!;
    expect(target.kind === 'drawingObject' && target.paint.fill).toEqual(RED);
  });

  it('sem cor num Drawing Object sem traço: o objeto some e nada fica selecionado', () => {
    const dobj = object(ovalShape({ left: 100, top: 100, right: 200, bottom: 200 }, BLUE, null));
    const keep = object(rectangleShape({ left: 300, top: 100, right: 400, bottom: 200 }, GRAY, BLACK));
    const loose = rectangleShape({ left: 10, top: 10, right: 40, bottom: 40 }, GRAY, BLACK);
    const c = content(loose, [dobj, keep]);
    const edit = repaintFrameSelection(c, groupsOnly(loose, [0]), { kind: 'noFill' })!;
    expect(edit.content.elements).toEqual([keep]);
    expect(edit.content.elements[0]).toBe(keep);
    expect(edit.selection).toBeNull();
    // Com traço o objeto fica (as arestas ainda separam o vazio do traço), sem preenchimento, e nada fica selecionado.
    const stroked = repaintFrameSelection(c, groupsOnly(loose, [1]), { kind: 'noFill' })!;
    expect(stroked.content.elements).toHaveLength(2);
    expect(fillColors(stroked.content.elements[1]!.shape).size).toBe(0);
    expect(stroked.selection).toBeNull();
  });

  it('edge entrada intacta: nada do que entra é mudado (Object.freeze fundo)', () => {
    const s = scene();
    const dobj = object(rectangleShape({ left: 10, top: 300, right: 60, bottom: 350 }, GRAY, BLACK));
    const c = deepFreeze(content(s, [dobj]));
    const sel = deepFreeze({ lifted: lift(s, partsAt(s, [100, 175], 2, true)!), groups: [0] } as FrameSelection);
    for (const change of [
      { kind: 'strokeColor', color: '#0000ff' },
      { kind: 'thickness', thickness: 3 },
      { kind: 'fillColor', color: '#ff0000' },
      { kind: 'noStroke' },
      { kind: 'noFill' },
    ] as PaintChange[]) {
      expect(() => repaintFrameSelection(c, sel, change), JSON.stringify(change)).not.toThrow();
    }
    const lifted = deepFreeze(lift(s, partsAt(s, [150, 150], 2, false)!));
    expect(() => repaintLifted(lifted, { kind: 'fillColor', color: '#ff0000' })).not.toThrow();
    expect(() => repaintShape(deepFreeze(scene()), { kind: 'noStroke' })).not.toThrow();
    // E o selecionado inteiro (Ctrl+A) também.
    const all = selectAll(s);
    expect(repaintLifted(all, { kind: 'strokeColor', color: '#0000ff' })).not.toBeNull();
  });
});

describe('toggleSelectedParts (Shift+clique numa parte do desenho solto, seleção parada)', () => {
  const toRed: PaintChange = { kind: 'fillColor', color: '#ff0000' };
  const regionParts = (sel: FrameSelection, p: [number, number]) => partsAt(sel.lifted.original, p, 2, false)!;

  it('sobrando parte solta só troca a seleção: o conteúdo é o mesmo objeto e a cor repintada continua marcada', () => {
    const s = scene();
    const c = content(s);
    const red = repaintFrameSelection(c, { lifted: lift(s, partsAt(s, [150, 150], 2, false)!), groups: [] }, toRed)!;
    const edit = toggleSelectedParts(red.content, red.selection!, regionParts(red.selection!, [330, 260]));
    expect(edit.content).toBe(red.content);
    expect(hasShapeParts(edit.selection!)).toBe(true);
    expect(edit.selection!.lifted.parts.fills.size).toBeGreaterThan(red.selection!.lifted.parts.fills.size);
    expect(edit.selection!.lifted.repainted).toBe(true);
  });

  it('tirou a última parte sem grupos: funde a cor repintada no desenho e nada fica selecionado', () => {
    const s = scene();
    const red = repaintFrameSelection(content(s), { lifted: lift(s, partsAt(s, [150, 150], 2, false)!), groups: [] }, toRed)!;
    // O documento ainda tem o cinza: a cor nova só existe na seleção levantada.
    expect(fillColors(red.content.shape).has('#ff0000')).toBe(false);
    const edit = toggleSelectedParts(red.content, red.selection!, regionParts(red.selection!, [150, 150]));
    expect(edit.selection).toBeNull();
    expect(fillColors(edit.content.shape).has('#ff0000')).toBe(true);
    expect(fillColors(edit.content.shape).has('#7b7b7b')).toBe(false);
  });

  it('tirou a última parte com um Drawing Object ainda selecionado: a região fica vermelha no content.shape e o objeto continua selecionado', () => {
    const loose = rectangleShape({ left: 100, top: 100, right: 300, bottom: 250 }, GRAY, BLACK);
    const dobj = object(rectangleShape({ left: 400, top: 100, right: 500, bottom: 200 }, GRAY, BLACK));
    const both: FrameSelection = { lifted: lift(loose, partsAt(loose, [150, 150], 2, false)!), groups: [0] };
    const red = repaintFrameSelection(content(loose, [dobj]), both, toRed)!;
    // Os dois ficam vermelhos, mas só o objeto já está no documento.
    expect(fillColors(red.content.shape)).toEqual(new Set(['#7b7b7b']));
    expect(fillColors(red.content.elements[0]!.shape)).toEqual(new Set(['#ff0000']));
    const frozen = deepFreeze({ content: red.content, selection: red.selection! });
    const edit = toggleSelectedParts(frozen.content, frozen.selection, regionParts(frozen.selection, [150, 150]));
    expect(fillColors(edit.content.shape)).toEqual(new Set(['#ff0000']));
    expect(edit.content.elements).toBe(red.content.elements);
    expect(edit.selection!.groups).toEqual([0]);
    expect(hasShapeParts(edit.selection!)).toBe(false);
    // O que o Esc e o salvar fazem com "só grupos" (o desenho solto já é o do documento) agora é verdade.
    expect(summarizeShape(edit.selection!.lifted.original)).toEqual(summarizeShape(edit.content.shape));
    expect(edit.selection!.lifted.repainted).toBeUndefined();
  });
});

describe('barra de ferramentas', () => {
  it('isClearChange: só noFill e noStroke', () => {
    expect(isClearChange({ kind: 'noFill' })).toBe(true);
    expect(isClearChange({ kind: 'noStroke' })).toBe(true);
    expect(isClearChange({ kind: 'fillColor', color: '#ff0000' })).toBe(false);
    expect(isClearChange({ kind: 'thickness', thickness: 2 })).toBe(false);
  });

  it('toolbarAfter muda só o atributo repintado; noFill e noStroke guardam a cor', () => {
    expect(DEFAULT_TOOLBAR).toEqual({ fillColor: '#7b7b7b', noFill: false, strokeColor: '#000000', noStroke: false, stroke: DEFAULT_STROKE_SETTINGS });
    expect(DEFAULT_STROKE_SETTINGS).toEqual({ thickness: 1, cap: 'round', join: 'round', miterLimit: 3, style: 'solid', dash: { dash: 6, gap: 6 }, dotSpace: 3, ragged: ROUGH_DEFAULTS.ragged, stipple: ROUGH_DEFAULTS.stipple, hatched: ROUGH_DEFAULTS.hatched, sharpCorners: false, scale: 'normal', hinting: false });
    const start = deepFreeze({ fillColor: '#ff9900', noFill: true, strokeColor: '#009900', noStroke: true, stroke: { ...DEFAULT_STROKE_SETTINGS } });
    // Cor de preenchimento liga o preenchimento e deixa o traço como está.
    expect(toolbarAfter(start, { kind: 'fillColor', color: '#ff0000' })).toEqual({ ...start, fillColor: '#ff0000', noFill: false });
    expect(toolbarAfter(start, { kind: 'strokeColor', color: '#0000ff' })).toEqual({ ...start, strokeColor: '#0000ff', noStroke: false });
    expect(toolbarAfter(start, { kind: 'noFill' })).toEqual(start);
    expect(toolbarAfter({ ...start, noFill: false }, { kind: 'noFill' })).toEqual(start);
    expect(toolbarAfter({ ...start, noStroke: false }, { kind: 'noStroke' })).toEqual(start);
    // Os ajustes mudam só o ajuste (noStroke como estava).
    expect(toolbarAfter(start, { kind: 'thickness', thickness: 5 })).toEqual({ ...start, stroke: { ...start.stroke, thickness: 5 } });
    expect(toolbarAfter(start, { kind: 'cap', cap: 'square' }).stroke.cap).toBe('square');
    expect(toolbarAfter(start, { kind: 'join', join: 'miter' }).stroke.join).toBe('miter');
    expect(toolbarAfter(start, { kind: 'miterLimit', miterLimit: 10 }).stroke.miterLimit).toBe(10);
    expect(toolbarAfter(start, { kind: 'thickness', thickness: 5 }).noStroke).toBe(true);
  });

  it('toolbarStyle: No color não vale na cor que a ferramenta pinta', () => {
    const t = { ...DEFAULT_TOOLBAR, fillColor: '#ff9900', noFill: true, strokeColor: '#009900', noStroke: true, stroke: { ...DEFAULT_STROKE_SETTINGS, thickness: 5, cap: 'square' as const, join: 'miter' as const, miterLimit: 10 } };
    // Retângulo: as duas "sem cor" valem.
    expect(toolbarStyle(t, 'rectangle')).toEqual({ fill: null, stroke: null });
    // Pencil, Line, Pen e Ink Bottle só pintam com traço: o "sem cor" do traço não vale (os quatro ajustes entram).
    expect(toolbarStyle(t, 'pencil')).toEqual({ fill: null, stroke: { color: '#009900', thickness: 5, cap: 'square', join: 'miter', miterLimit: 10 } });
    expect(toolbarStyle(t, 'inkBottle').stroke).not.toBeNull();
    // Brush e Paint Bucket só pintam com preenchimento: o "sem cor" do preenchimento não vale.
    expect(toolbarStyle(t, 'brush')).toEqual({ fill: { color: '#ff9900' }, stroke: null });
    expect(toolbarStyle(t, 'paintBucket').fill).toEqual({ color: '#ff9900' });
    expect(toolbarStyle(DEFAULT_TOOLBAR, 'oval')).toEqual({ fill: { color: '#7b7b7b' }, stroke: { color: '#000000', thickness: 1, cap: 'round', join: 'round', miterLimit: 3 } });
  });
});

describe('Desfazer, no replay dos controles', () => {
  // Um painel de mentira: cada clique tem o seu ponto, e o seletor devolve vermelho, azul ou "sem cor" pelo x do clique.
  const LAYOUT: PaintUiLayout = {
    chips: [
      { at: [10, 10], target: 'fill', panel: 'properties' },
      { at: [20, 10], target: 'stroke', panel: 'properties' },
    ],
    pickerAt: (_opener, [x]) => (x === 100 ? '#ff0000' : x === 101 ? '#0000ff' : x === 102 ? null : undefined),
    color: { stroke: [1, 1], fill: [2, 1], none: [3, 1], hex: [4, 1] },
    swatches: { tab: [5, 1], back: [6, 1], at: () => undefined },
    fields: {
      thickness: [40, 10],
      miter: [50, 10],
      cap: { at: [60, 10], items: [[[61, 20], 'square'], [[61, 30], 'round']] },
      join: { at: [70, 10], items: [[[71, 20], 'miter']] },
    },
  };
  const play = (actions: Record<string, unknown>[]) =>
    replayGroupScenario({ steps: [['rect', [100, 100, 300, 250], '#7b7b7b', '#000000']], toolbar: { fill: '#ff9900', stroke: '#009900' }, actions }, { paint: LAYOUT });
  const grays = (r: ReturnType<typeof play>, snap: string) => r.snaps[snap]!.content.shape.edges.filter((e) => e.right?.color === '#7b7b7b' || e.left?.color === '#7b7b7b').length;
  const thicknesses = (r: ReturnType<typeof play>, snap: string) => new Set(strokeOf(r.snaps[snap]!.content.shape).map((t) => t.thickness));

  it('replay: um passo por mudança, valor igual sem passo, Ctrl+Z devolve as cores com a seleção', () => {
    const r = play([
      { click: [150, 150] },
      { clickWindow: [10, 10] },
      { clickWindow: [100, 0] },
      { snap: 'red' },
      // A mesma cor de novo: nada muda, não grava passo.
      { clickWindow: [10, 10] },
      { clickWindow: [100, 0] },
      { snap: 'again' },
      { key: 'Z', ctrl: true },
      { snap: 'undone' },
      // Sem outro passo: o segundo Ctrl+Z não faz nada.
      { key: 'Z', ctrl: true },
      { snap: 'twice' },
    ]);
    expect(grays(r, 'red')).toBe(0);
    expect(r.snaps.red!.content.shape.edges.every((e) => [e.left, e.right].every((f) => !f || f.color === '#ff0000'))).toBe(true);
    expect(r.snaps.again!.content).toEqual(r.snaps.red!.content);
    // A barra seguiu o vermelho e não entra no Desfazer.
    expect(r.snaps.again!.toolbar).toMatchObject({ fillColor: '#ff0000', strokeColor: '#009900' });
    // Ctrl+Z devolve o cinza e a região continua selecionada, com o mesmo Properties.
    expect(grays(r, 'undone')).toBeGreaterThan(0);
    expect(r.snaps.undone!.selection).not.toBeNull();
    expect(r.snaps.undone!.target).toMatchObject({ kind: 'shape', paint: { fill: { color: '#7b7b7b' }, stroke: null } });
    expect(r.snaps.undone!.toolbar.fillColor).toBe('#ff0000');
    expect(r.snaps.twice!.content).toEqual(r.snaps.undone!.content);
  });

  it('replay: sem cor solta a seleção e o Ctrl+Z a devolve selecionada', () => {
    const r = play([
      { click: [150, 150] },
      { clickWindow: [10, 10] },
      { clickWindow: [102, 0] },
      { snap: 'none' },
      { key: 'Z', ctrl: true },
      { snap: 'undone' },
    ]);
    expect(r.snaps.none!.selection).toBeNull();
    expect(r.snaps.none!.toolbar.noFill).toBe(true);
    expect(grays(r, 'none')).toBe(0);
    expect(r.snaps.undone!.selection).not.toBeNull();
    expect(grays(r, 'undone')).toBeGreaterThan(0);
  });

  it('Shift+clique que tira a última parte funde a cor repintada: a região fica vermelha e nada fica selecionado', () => {
    // A cor nova só existe dentro da seleção levantada até soltar; esvaziar a seleção sem fundir a perdia (volta ao cinza).
    const r = play([
      { click: [150, 150] },
      { clickWindow: [10, 10] },
      { clickWindow: [100, 0] },
      { snap: 'red' },
      { click: [150, 150], shift: true },
      { snap: 'deselected' },
    ]);
    expect(grays(r, 'red')).toBe(0);
    expect(r.snaps.deselected!.selection).toBeNull();
    expect(grays(r, 'deselected')).toBe(0);
    expect(r.snaps.deselected!.content).toEqual(r.snaps.red!.content);
  });

  it('Shift+clique que tira a última parte solta, com um Drawing Object ainda selecionado, funde a cor repintada no desenho', () => {
    const r = replayGroupScenario(
      {
        steps: [['rect', [100, 100, 300, 250], '#7b7b7b', '#000000'], ['on'], ['rect', [400, 100, 500, 200], '#7b7b7b', '#000000'], ['off']],
        actions: [
          { click: [150, 150] },
          { click: [450, 150], shift: true },
          // A caixa do Tools abre o seletor com qualquer seleção; o clique em x=100 escolhe vermelho.
          { clickWindow: [10, 10] },
          { clickWindow: [100, 0] },
          { snap: 'red' },
          { click: [150, 150], shift: true },
          { snap: 'deselected' },
        ],
      },
      { paint: { ...LAYOUT, chips: [{ at: [10, 10], target: 'fill', panel: 'tools' }] } },
    );
    const colorsOf = (shape: Shape) => fillColors(shape);
    // Antes do Shift+clique: a região selecionada está pintada só na seleção, o objeto já está vermelho.
    expect(colorsOf(r.snaps.red!.content.shape)).toEqual(new Set(['#ff0000']));
    expect(r.snaps.red!.selection!.groups).toEqual([0]);
    // Depois: a região continua vermelha no documento (era o que voltava ao cinza), o objeto segue selecionado.
    const after = r.snaps.deselected!;
    expect(colorsOf(after.content.shape)).toEqual(new Set(['#ff0000']));
    expect(colorsOf(after.content.elements[0]!.shape)).toEqual(new Set(['#ff0000']));
    expect(after.selection!.groups).toEqual([0]);
    expect(hasShapeParts(after.selection!)).toBe(false);
  });

  it('replay: strokeGesture grava um passo só e um Ctrl+Z volta à espessura de antes', () => {
    const r = play([
      { click: [100, 175], double: true },
      { strokeGesture: [2, 3, 4] },
      { snap: 'gesture' },
      { key: 'Z', ctrl: true },
      { snap: 'undone' },
      { key: 'Z', ctrl: true },
      { snap: 'twice' },
    ]);
    expect(thicknesses(r, 'gesture')).toEqual(new Set([4]));
    expect(thicknesses(r, 'undone')).toEqual(new Set([1]));
    expect(r.snaps.undone!.selection).not.toBeNull();
    expect(thicknesses(r, 'twice')).toEqual(new Set([1]));
    // A barra segue o último valor do gesto.
    expect(r.snaps.gesture!.toolbar.stroke.thickness).toBe(4);
  });

  it('replay: os controles de traço ficam inertes sem traço selecionado, a lista Cap grava um passo e o mesmo valor não grava', () => {
    // Só a região selecionada: o campo Stroke e a lista Cap não abrem (Properties desabilitado) e a barra não muda.
    const inert = play([
      { click: [150, 150] },
      { clickWindow: [40, 10] },
      { key: '5' },
      { key: '\r' },
      { clickWindow: [60, 10] },
      { clickWindow: [61, 20] },
      { snap: 'inert' },
    ]);
    expect(inert.snaps.inert!.toolbar.stroke).toEqual(DEFAULT_STROKE_SETTINGS);
    // Traços selecionados: espessura digitada (Ctrl+A no campo não faz nada), Cap Square e Cap Round de volta.
    const r = play([
      { click: [100, 175], double: true },
      { clickWindow: [40, 10] },
      { key: 'A', ctrl: true },
      { key: '5' },
      { key: '\r' },
      { snap: 'thick' },
      { clickWindow: [60, 10] },
      { clickWindow: [61, 20] },
      { snap: 'square' },
      { clickWindow: [60, 10] },
      { clickWindow: [61, 20] },
      { snap: 'square again' },
      { key: 'Z', ctrl: true },
      { snap: 'undone' },
    ]);
    expect(thicknesses(r, 'thick')).toEqual(new Set([5]));
    expect(strokeOf(r.snaps.square!.content.shape).every((t) => t.cap === 'square')).toBe(true);
    // Escolher Square de novo não é passo: o Ctrl+Z desfaz o primeiro Square, não um segundo.
    expect(strokeOf(r.snaps.undone!.content.shape).every((t) => t.cap === undefined && t.thickness === 5)).toBe(true);
  });

  it('replay: o campo Miter só abre com Join Miter, aplica ao confirmar e o Esc descarta', () => {
    const miters = (r: ReturnType<typeof play>, snap: string) => new Set(strokeOf(r.snaps[snap]!.content.shape).map((t) => t.miterLimit ?? 3));
    // Join Round: o clique no campo não abre, as teclas não digitam e nada grava.
    const closed = play([{ click: [100, 175], double: true }, { clickWindow: [50, 10] }, { key: '7' }, { key: '\r' }, { snap: 'closed' }]);
    expect(closed.history).toHaveLength(0);
    expect(miters(closed, 'closed')).toEqual(new Set([3]));
    // Join Miter: abrir e dar Esc grava uma linha (o Join é a primeira) e não muda o valor.
    const esc = play([{ click: [100, 175], double: true }, { clickWindow: [70, 10] }, { clickWindow: [71, 20] }, { clickWindow: [50, 10] }, { key: '7' }, { snap: 'typed' }, { key: '\u001b' }, { snap: 'esc' }]);
    expect(esc.history.map((h) => h.name)).toEqual(['Filter Order', 'Filter Order']);
    expect(miters(esc, 'typed')).toEqual(new Set([3]));
    expect(miters(esc, 'esc')).toEqual(new Set([3]));
    // Abrir, digitar 7 e Enter: duas linhas do Miter e o valor novo.
    const ok = play([{ click: [100, 175], double: true }, { clickWindow: [70, 10] }, { clickWindow: [71, 20] }, { clickWindow: [50, 10] }, { key: '7' }, { key: '\r' }, { snap: 'ok' }]);
    expect(ok.history).toHaveLength(3);
    expect(miters(ok, 'ok')).toEqual(new Set([7]));
    expect(ok.snaps.ok!.toolbar.stroke.miterLimit).toBe(7);
  });
});

describe('acertos (core)', () => {
  /** Duas regiões vizinhas sem traço (vermelha e azul), as duas selecionadas juntas. */
  const twoRegions = () => {
    const s = mergeShapes(rectangleShape({ left: 100, top: 100, right: 200, bottom: 200 }, RED, null), rectangleShape({ left: 200, top: 100, right: 300, bottom: 200 }, BLUE, null));
    const parts = unionParts(partsAt(s, [150, 150], 2, false)!, partsAt(s, [250, 150], 2, false)!);
    return { s, sel: { lifted: lift(s, parts), groups: [] } as FrameSelection };
  };
  const bare = (s: Shape) => s.edges.filter((e) => !e.stroke && !e.left && !e.right);

  it('sem cor depois de repintar: o keep velho não deixa aresta sem traço nem preenchimento', () => {
    const { s, sel } = twoRegions();
    const green = repaintFrameSelection(content(s), sel, { kind: 'fillColor', color: '#00ff00' })!;
    expect(green.selection!.lifted.keep?.size).toBeGreaterThan(0);
    const none = repaintFrameSelection(green.content, green.selection!, { kind: 'noFill' })!;
    expect(none.selection).toBeNull();
    expect(bare(none.content.shape)).toHaveLength(0);
    expect(none.content.shape.edges).toHaveLength(0);
  });

  it('repaintLifted com sem cor tira de keep só as arestas que ficaram sem nada', () => {
    const { s, sel } = twoRegions();
    const green = repaintLifted(deepFreeze(sel.lifted), { kind: 'fillColor', color: '#00ff00' })!;
    const keep = green.keep!;
    expect(keep.size).toBeGreaterThan(0);
    deepFreeze(green);
    // noStroke: a aresta verde|verde segue com preenchimento, então continua em keep (a região segue separada da vizinha).
    const noStroke = repaintLifted(green, { kind: 'noStroke' });
    expect(noStroke === null || (noStroke.keep && [...keep].every((i) => noStroke.keep!.has(i)))).toBe(true);
    // noFill: ficam sem nada, saem de keep.
    const noFill = repaintLifted(green, { kind: 'noFill' })!;
    expect(noFill.keep).toBeUndefined();
    expect(green.keep).toBe(keep);
    expect(s.edges.length).toBeGreaterThan(0);
  });

  it('clampThickness e clampMiterLimit usam STROKE_THICKNESS_LIMITS e MITER_LIMITS', () => {
    expect(STROKE_THICKNESS_LIMITS).toEqual({ min: 0.1, max: 200 });
    expect(MITER_LIMITS).toEqual({ min: 1, max: 60 });
    expect(clampThickness(0)).toBe(STROKE_THICKNESS_LIMITS.min);
    expect(clampThickness(1e6)).toBe(STROKE_THICKNESS_LIMITS.max);
    expect(clampMiterLimit(-4)).toBe(MITER_LIMITS.min);
    expect(clampMiterLimit(100)).toBe(MITER_LIMITS.max);
    expect(clampMiterLimit(2.5)).toBe(2.5);
  });

  it('parseMiterText: decimais guardados, 0, negativo, letra e vazio viram 1, acima de 60 vira 60, vírgula vale ponto', () => {
    expect(parseMiterText('2.5')).toBe(2.5);
    expect(parseMiterText('2,5')).toBe(2.5);
    expect(parseMiterText(' 7 ')).toBe(7);
    expect(parseMiterText('0')).toBe(1);
    expect(parseMiterText('-4')).toBe(1);
    expect(parseMiterText('x')).toBe(1);
    expect(parseMiterText('')).toBe(1);
    expect(parseMiterText('100')).toBe(60);
  });

  it('miterFieldText: inteiro mais próximo; misturado vazio', () => {
    expect(miterFieldText(2.4)).toBe('2');
    expect(miterFieldText(2.5)).toBe('3');
    expect(miterFieldText(2.6)).toBe('3');
    expect(miterFieldText(3)).toBe('3');
    expect(miterFieldText('mixed')).toBe('');
  });

  it('miterFieldStep: abrir grava sem mudar, confirmar grava sempre, cancelar não grava', () => {
    expect(miterFieldStep({ kind: 'open' })).toEqual({ records: true, change: null });
    expect(miterFieldStep({ kind: 'confirm', text: null })).toEqual({ records: true, change: null });
    expect(miterFieldStep({ kind: 'confirm', text: '7' })).toEqual({ records: true, change: { kind: 'miterLimit', miterLimit: 7 } });
    expect(miterFieldStep({ kind: 'cancel' })).toEqual({ records: false, change: null });
  });

});

describe('estilos de traço na barra e na seleção', () => {
  const bar = (stroke: Partial<typeof DEFAULT_STROKE_SETTINGS> = {}) => ({ ...DEFAULT_TOOLBAR, stroke: { ...DEFAULT_STROKE_SETTINGS, ...stroke } });
  const after = (t: typeof DEFAULT_TOOLBAR, c: PaintChange) => toolbarAfter(t, c);

  it('sameStroke distingue padrão, parâmetros, Sharp corners, Scale e Hinting; Hairline = Solid 0,05', () => {
    const solid: Stroke = { color: '#000000', thickness: 1 };
    expect(sameStroke(solid, { ...solid, pattern: { kind: 'dashed', dash: 6, gap: 6 } })).toBe(false);
    expect(sameStroke({ ...solid, pattern: { kind: 'dashed', dash: 6, gap: 6 } }, { ...solid, pattern: { kind: 'dashed', dash: 6, gap: 6 } })).toBe(true);
    expect(sameStroke({ ...solid, pattern: { kind: 'dashed', dash: 6, gap: 6 } }, { ...solid, pattern: { kind: 'dashed', dash: 6, gap: 7 } })).toBe(false);
    expect(sameStroke({ ...solid, pattern: { kind: 'dotted', space: 3 } }, { ...solid, pattern: { kind: 'dashed', dash: 3, gap: 3 } })).toBe(false);
    expect(sameStroke(solid, { ...solid, sharpCorners: true })).toBe(false);
    expect(sameStroke(solid, { ...solid, scale: 'none' })).toBe(false);
    expect(sameStroke(solid, { ...solid, hinting: true })).toBe(false);
    const hair = { color: '#000000', thickness: HAIRLINE_THICKNESS };
    expect(sameStroke(hair, { color: '#000000', thickness: 0.05 })).toBe(true);
    expect(strokeStyleItem(hair)).toBe('hairline');
  });

  it('withStrokeStyle normaliza e devolve o mesmo objeto quando nada muda', () => {
    const s: Stroke = { color: '#000000', thickness: 1 };
    expect(withStrokeStyle(s, { pattern: null, scale: 'normal', hinting: false, sharpCorners: false })).toBe(s);
    const d = withStrokeStyle(s, { pattern: { kind: 'dashed', dash: 6, gap: 6 }, hinting: true });
    expect(d).toEqual({ ...s, pattern: { kind: 'dashed', dash: 6, gap: 6 }, hinting: true });
    expect(withStrokeStyle(d, { pattern: null, hinting: false })).toEqual(s);
    expect(Object.keys(withStrokeStyle(d, { pattern: null, hinting: false }))).toEqual(['color', 'thickness']);
  });

  it('styleListChange usa a memória da barra (Dashed depois de 10/4 sai 10/4)', () => {
    let t = bar();
    expect(styleListChange(t, 'dashed')).toMatchObject({ kind: 'strokePattern', pattern: { kind: 'dashed', dash: 6, gap: 6 } });
    t = after(t, { kind: 'strokeDialog', pattern: { kind: 'dashed', dash: 10, gap: 4 }, thickness: 1, sharpCorners: false });
    t = after(t, styleListChange(t, 'solid'));
    expect(t.stroke.style).toBe('solid');
    expect(styleListChange(t, 'dashed')).toMatchObject({ pattern: { kind: 'dashed', dash: 10, gap: 4 } });
    expect(styleListChange(t, 'dotted')).toMatchObject({ pattern: { kind: 'dotted', space: 3 } });
  });

  it('toolbarAfter: 1 → Hairline → Dashed volta a 1', () => {
    let t = bar();
    t = after(t, styleListChange(t, 'hairline'));
    expect(t.stroke).toMatchObject({ style: 'hairline', thickness: 1 });
    expect(toolbarStroke(t).thickness).toBe(HAIRLINE_THICKNESS);
    t = after(t, styleListChange(t, 'dashed'));
    expect(t.stroke).toMatchObject({ style: 'dashed', thickness: 1 });
    expect(toolbarStroke(t)).toEqual({ color: '#000000', thickness: 1, cap: 'round', join: 'round', miterLimit: 3, pattern: { kind: 'dashed', dash: 6, gap: 6 } });
  });

  it('thickness com Hairline vira Solid', () => {
    let t = after(bar(), { kind: 'hairline' });
    t = after(t, { kind: 'thickness', thickness: 3 });
    expect(t.stroke).toMatchObject({ style: 'solid', thickness: 3 });
    expect(toolbarStroke(t).pattern).toBeUndefined();
  });

  it('restyle do Hairline selecionado com Dashed recebe a espessura da barra', () => {
    const hair = lineShape([0, 0], [50, 0], { color: '#000000', thickness: HAIRLINE_THICKNESS });
    const painted = repaintShape(hair, { kind: 'strokePattern', pattern: { kind: 'dashed', dash: 6, gap: 6 }, thickness: 4 });
    expect(painted.edges[0]!.stroke).toEqual({ color: '#000000', thickness: 4, pattern: { kind: 'dashed', dash: 6, gap: 6 } });
    // Num traço comum a espessura própria fica.
    const thick = lineShape([0, 0], [50, 0], { color: '#000000', thickness: 2 });
    expect(repaintShape(thick, { kind: 'strokePattern', pattern: { kind: 'dotted', space: 3 }, thickness: 4 }).edges[0]!.stroke!.thickness).toBe(2);
  });

  it('mudar para o mesmo estilo devolve a mesma forma (nenhum passo)', () => {
    const solid = lineShape([0, 0], [50, 0], BLACK);
    expect(repaintShape(solid, { kind: 'strokePattern', pattern: null, thickness: 1 })).toBe(solid);
    expect(repaintShape(solid, { kind: 'strokeScale', scale: 'normal' })).toBe(solid);
    expect(repaintShape(solid, { kind: 'strokeHinting', hinting: false })).toBe(solid);
    const hair = lineShape([0, 0], [50, 0], { color: '#000000', thickness: HAIRLINE_THICKNESS });
    expect(repaintShape(hair, { kind: 'hairline' })).toBe(hair);
    const changed = repaintShape(solid, { kind: 'hairline' });
    expect(changed.edges[0]!.stroke).toEqual({ color: '#000000', thickness: HAIRLINE_THICKNESS });
  });

  it('o OK da janela grava padrão, espessura e Sharp corners; Scale e Hinting só o próprio atributo', () => {
    const s = lineShape([0, 0], [50, 0], { color: '#000000', thickness: 1, pattern: { kind: 'dashed', dash: 6, gap: 6 } });
    const ok = repaintShape(s, { kind: 'strokeDialog', pattern: { kind: 'dotted', space: 5 }, thickness: 2, sharpCorners: true });
    expect(ok.edges[0]!.stroke).toEqual({ color: '#000000', thickness: 2, pattern: { kind: 'dotted', space: 5 }, sharpCorners: true });
    expect(repaintShape(s, { kind: 'strokeScale', scale: 'none' }).edges[0]!.stroke).toEqual({ ...s.edges[0]!.stroke, scale: 'none' });
    expect(repaintShape(s, { kind: 'strokeHinting', hinting: true }).edges[0]!.stroke).toEqual({ ...s.edges[0]!.stroke, hinting: true });
  });

  it('toolbarStyle: o traço do desenho leva o estilo, sem espalhar os campos da barra', () => {
    const t = bar({ style: 'dashed', dash: { dash: 10, gap: 4 }, sharpCorners: true, hinting: true });
    const stroke = toolbarStyle(t, 'line').stroke!;
    expect(stroke).toEqual({ color: '#000000', thickness: 1, cap: 'round', join: 'round', miterLimit: 3, pattern: { kind: 'dashed', dash: 10, gap: 4 }, sharpCorners: true, hinting: true });
    expect(stroke).not.toHaveProperty('style');
    expect(stroke).not.toHaveProperty('dotSpace');
  });

  it('toolbarAfterEyedropper leva estilo, memória, espessura e Sharp corners', () => {
    const picked = { kind: 'stroke' as const, stroke: { color: '#112233', thickness: 2, pattern: { kind: 'dashed' as const, dash: 10, gap: 4 }, sharpCorners: true as const, scale: 'none' as const, hinting: true as const } };
    const r = toolbarAfterEyedropper(bar(), picked);
    expect(r.tool).toBe('inkBottle');
    expect(r.toolbar.stroke).toMatchObject({ style: 'dashed', dash: { dash: 10, gap: 4 }, thickness: 2, sharpCorners: true, scale: 'none', hinting: true });
    const hair = toolbarAfterEyedropper(bar({ thickness: 5 }), { kind: 'stroke', stroke: { color: '#000000', thickness: HAIRLINE_THICKNESS } });
    expect(hair.toolbar.stroke).toMatchObject({ style: 'hairline', thickness: 5 });
  });

  it('shownThickness: o Hairline mostra 0.10', () => {
    expect(shownThickness(HAIRLINE_THICKNESS)).toBe(0.1);
    expect(shownThickness(3)).toBe(3);
    expect(toolbarStrokeSummary(after(bar(), { kind: 'hairline' })).style).toBe('hairline');
  });
});

describe('Ragged, Stippled e Hatched na barra', () => {
  const bar = (stroke: Partial<typeof DEFAULT_STROKE_SETTINGS> = {}) => ({ ...DEFAULT_TOOLBAR, stroke: { ...DEFAULT_STROKE_SETTINGS, ...stroke } });
  const after = (t: typeof DEFAULT_TOOLBAR, c: PaintChange) => toolbarAfter(t, c);
  const wild = { pattern: 'dotted', waveHeight: 'wild', waveLength: 'long' } as const;

  it('toolbarStroke de cada estilo', () => {
    expect(toolbarStroke(bar({ style: 'ragged' })).pattern).toEqual({ kind: 'ragged', ...ROUGH_DEFAULTS.ragged });
    expect(toolbarStroke(bar({ style: 'stippled' })).pattern).toEqual({ kind: 'stipple', ...ROUGH_DEFAULTS.stipple });
    expect(toolbarStroke(bar({ style: 'hatched' })).pattern).toEqual({ kind: 'hatched', ...ROUGH_DEFAULTS.hatched });
  });

  it('styleListChange sem seleção usa a memória de cada estilo', () => {
    let t = bar();
    t = after(t, { kind: 'strokeDialog', pattern: { kind: 'ragged', ...wild }, thickness: 1, sharpCorners: false });
    t = after(t, styleListChange(t, 'solid'));
    expect(styleListChange(t, 'ragged')).toMatchObject({ kind: 'strokePattern', pattern: { kind: 'ragged', ...wild } });
    // Cada estilo com a sua memória: o Stippled continua de fábrica.
    expect(styleListChange(t, 'stippled')).toMatchObject({ pattern: { kind: 'stipple', ...ROUGH_DEFAULTS.stipple } });
    expect(styleListChange(t, 'hatched')).toMatchObject({ pattern: { kind: 'hatched', ...ROUGH_DEFAULTS.hatched } });
  });

  it('styleListChange com seleção aplica a fábrica e a barra fica com ela', () => {
    let t = after(bar(), { kind: 'strokeDialog', pattern: { kind: 'ragged', ...wild }, thickness: 1, sharpCorners: false });
    const change = styleListChange(t, 'ragged', true);
    expect(change).toMatchObject({ pattern: { kind: 'ragged', ...ROUGH_DEFAULTS.ragged } });
    t = after(t, change);
    expect(t.stroke.ragged).toEqual(ROUGH_DEFAULTS.ragged);
    expect(t.stroke.style).toBe('ragged');
    // Solid e Dashed não mudam com a seleção.
    expect(styleListChange(t, 'dashed', true)).toEqual(styleListChange(t, 'dashed'));
  });

  it('toolbarAfter da janela guarda os parâmetros do estilo (cada um com os seus)', () => {
    let t = bar();
    t = after(t, { kind: 'strokeDialog', pattern: { kind: 'stipple', dotSize: 'large', variation: 'one-size', density: 'very-dense' }, thickness: 4, sharpCorners: true });
    expect(t.stroke).toMatchObject({ style: 'stippled', stipple: { dotSize: 'large', variation: 'one-size', density: 'very-dense' }, ragged: ROUGH_DEFAULTS.ragged, sharpCorners: true });
    t = after(t, { kind: 'strokePattern', pattern: { kind: 'hatched', hatchThickness: 'thick', space: 'close', jiggle: 'wild', rotate: 'free', curve: 'very-curved', length: 'random' }, thickness: 4 });
    expect(t.stroke.hatched).toMatchObject({ hatchThickness: 'thick', length: 'random' });
    expect(t.stroke.stipple.dotSize).toBe('large');
  });

  it('Eyedropper leva o estilo e os parâmetros para a memória da barra; Ink Bottle põe o traço inteiro', () => {
    const picked: Stroke = { color: '#336699', thickness: 4, pattern: { kind: 'ragged', ...wild } };
    const r = toolbarAfterEyedropper(bar(), { kind: 'stroke', stroke: picked } as never);
    expect(r.tool).toBe('inkBottle');
    expect(r.toolbar.stroke).toMatchObject({ style: 'ragged', ragged: wild, thickness: 4 });
    expect(toolbarStroke(r.toolbar)).toMatchObject({ pattern: { kind: 'ragged', ...wild } });
  });
});

describe('repaintFrameSelection: o texto escolhido', () => {
  const run = sampleRun({ characters: 'AB' });
  const textEl = (over: Partial<GroupElement> = {}): GroupElement => textElement(sampleField({ runs: [run, sampleRun({ characters: 'C', fillColor: '#ff0000' })] }), over);
  const content = (): FrameContent => ({ shape: emptyShape(), elements: [textEl()] });
  const sel = (c: FrameContent): FrameSelection => groupsOnly(c.shape, [0])!;

  it('fillColor pinta as letras do campo de texto escolhido (com alfa); os outros campos não', () => {
    const c: FrameContent = { shape: emptyShape(), elements: [textEl(), textEl()] };
    const edit = repaintFrameSelection(c, groupsOnly(c.shape, [0])!, { kind: 'fillColor', color: '#00FF0080' })!;
    expect(edit.content.elements[0]!.text!.runs.map((r) => r.fillColor)).toEqual(['#00ff0080']);
    expect(edit.content.elements[1]).toBe(c.elements[1]);
    expect(edit.selection).not.toBeNull();
  });
  it('gradiente, sem cor, traço e a mesma cor não mexem no texto (null = nada, sem passo)', () => {
    const c = content();
    const s = sel(c);
    for (const change of [{ kind: 'noFill' }, { kind: 'strokeColor', color: '#123456' }, { kind: 'thickness', thickness: 3 }, { kind: 'fillGradient', gradient: DEFAULT_GRADIENT_FOR_TEST, fit: 'none', gesture: 'swatch' }] as unknown as PaintChange[]) {
      expect(repaintFrameSelection(c, s, change), change.kind).toBeNull();
    }
    const painted = repaintFrameSelection(c, s, { kind: 'fillColor', color: '#ff0000' })!;
    expect(painted.content.elements[0]!.text!.runs).toHaveLength(1); // as letras ficam iguais e os trechos se juntam
    const same = { shape: painted.content.shape, elements: painted.content.elements };
    expect(repaintFrameSelection(same, sel(same), { kind: 'fillColor', color: '#ff0000' })).toBeNull();
  });
});
