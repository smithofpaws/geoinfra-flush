// Shape Tween: a regra de src/core/shapeTween.ts sem o original.
import { describe, expect, it } from 'vitest';
import { keyframeAt, type Layer } from './document';
import { curveSeg, lineSeg, quantize, segmentLength, type Point } from './geometry';
import {
  cutAtFractions,
  hintedCut,
  easedFraction,
  isTweenFrame,
  keyframeContentAt,
  lerpFill,
  lerpSegment,
  lerpStroke,
  pairTween,
  shownFrameAt,
  tweenContours,
  tweenedShapeAt,
  tweenFraction,
  tweenFrameOf,
  tweenFrameShape,
  tweenSources,
  tweenState,
} from './shapeTween';
import { tweenSceneOf } from './shapeTweenScenario';
import { directedSeg, fillLoops, fillRuleOf, gradientFill, hatchFill, loopArea, ovalShape, rectangleShape, shapeFaces, transformShape, type Shape } from './shape';
import { recolorShape } from './colorEffect';
import { IDENTITY } from './affine';

const R = (l: number, t: number, r: number, b: number) => ['rect', [l, t, r, b], '#ff0000', '#000000', 1];
const layerOf = (scene: Parameters<typeof tweenSceneOf>[0], end = 20): Layer => tweenSceneOf(scene, end).timelines[0]!.layers[0]!;
const sourcesOf = (l: Layer) => [tweenSources(l.keyframes[0]!), tweenSources(l.keyframes[1]!)] as const;

describe('Ease', () => {
  it('f(t) = t + (e/100)·t·(1 − t): 0,1025 no quadro 2 de 19 com e = 100, t² com e = −100, t com 0', () => {
    expect(easedFraction(1 / 19, 100)).toBeCloseTo(0.1025, 3);
    expect(easedFraction(0.3, -100)).toBeCloseTo(0.09, 10);
    expect(easedFraction(0.3, 0)).toBe(0.3);
    const key = layerOf({ a: [R(50, 50, 150, 150)], b: [R(350, 200, 450, 300)], ease: 100 }).keyframes[0]!;
    expect(tweenFraction(key, 1)).toBeCloseTo(0.1025, 3);
  });
});

describe('contornos', () => {
  it('um retângulo dá um laço de preenchimento e uma cadeia de traço, os dois fechados, no sentido horário e começando no vértice de cima à esquerda', () => {
    const k = layerOf({ a: [R(50, 60, 250, 200)], b: [R(50, 60, 250, 200)] }).keyframes[0]!;
    const { fills, strokes } = tweenContours(tweenSources(k));
    expect(fills).toHaveLength(1);
    expect(strokes).toHaveLength(1);
    for (const c of [fills[0]!, strokes[0]!]) {
      expect(c.closed).toBe(true);
      expect(c.segs[0]!.a).toEqual([50, 60]);
      expect(c.segs[0]!.b).toEqual([250, 60]);
    }
  });
  it('o buraco de um anel é virado para o sentido horário e marcado; o laço de fora não', () => {
    const k = layerOf({ a: [['oval', [100, 100, 300, 300], '#20a040', null], ['oval', [150, 150, 250, 250], '#ffffff', null], ['hole', [200, 200]]], b: [['oval', [100, 100, 300, 300], '#20a040', null]] }).keyframes[0]!;
    const { fills } = tweenContours(tweenSources(k));
    expect(fills.map((c) => c.hole).sort()).toEqual([false, true]);
    expect(fills.every((c) => c.segs[0]!.a[0] === Math.min(...c.segs.map((s) => s.a[0])))).toBe(true);
  });
  it('a cadeia aberta começa na ponta mais à esquerda', () => {
    const k = layerOf({ a: [['line', [[300, 100], [100, 120]], '#000000', 2]], b: [['line', [[150, 50], [250, 300]], '#000000', 2]] }).keyframes[0]!;
    const { strokes } = tweenContours(tweenSources(k));
    expect(strokes[0]!.closed).toBe(false);
    expect(strokes[0]!.segs[0]!.a).toEqual([100, 120]);
  });
});

describe('cortes e correspondência', () => {
  it('cutAtFractions corta pelo comprimento de arco e deixa as frações que caem num vértice', () => {
    const segs = [lineSeg([0, 0], [100, 0]), lineSeg([100, 0], [100, 100])];
    const cut = cutAtFractions(segs, [0.25, 0.5, 0.75]);
    expect(cut).toHaveLength(4);
    expect(cut.map((s) => segmentLength(s))).toEqual([50, 50, 50, 50]);
    expect(cut[1]!.b).toEqual([100, 0]);
  });
  it('retângulo → oval dá 10 pares e quadrado → losango, 4', () => {
    const ro = layerOf({ a: [R(50, 50, 250, 200)], b: [['oval', [300, 100, 500, 300], '#ff0000', '#000000', 1]] });
    const ten = pairTween(...sourcesOf(ro)).fills;
    expect(ten).toHaveLength(1);
    expect(ten[0]!.from).toHaveLength(10);
    const diamond = layerOf({ a: [R(200, 100, 400, 300)], b: [['poly', [[300, 58.6], [441.4, 200], [300, 341.4], [158.6, 200]], '#ff0000', '#000000', 1]] });
    const p = pairTween(...sourcesOf(diamond));
    expect(p.fills[0]!.from).toHaveLength(4);
    expect(p.fills[0]!.to).toHaveLength(4);
  });
  it('contornos com o mesmo número de trechos vão trecho a trecho: o retângulo que só achata fica retângulo (4 pares, sem chanfro)', () => {
    // Topo em 100 → 150 muda as frações dos cantos (0,388 contra 0,412 no Aula 02); a união cortaria em 6.
    const l = layerOf({ a: [R(100, 100, 400, 300)], b: [R(100, 150, 400, 300)] });
    const p = pairTween(...sourcesOf(l));
    expect(p.fills).toHaveLength(1);
    expect(p.fills[0]!.from).toHaveLength(4);
    expect(p.fills[0]!.to).toHaveLength(4);
    expect(p.strokes.every((s) => s.from.length === 4 && s.to.length === 4)).toBe(true);
  });
  it('número diferente de trechos continua cortado pela união das frações (retângulo → oval: 10 pares)', () => {
    const ro = layerOf({ a: [R(50, 50, 250, 200)], b: [['oval', [300, 100, 500, 300], '#ff0000', '#000000', 1]] });
    expect(pairTween(...sourcesOf(ro)).fills[0]!.from).toHaveLength(10);
  });
  it('com um contorno de um lado, todas as sobras vão para ele (dois retângulos → um oval)', () => {
    const l = layerOf({ a: [['rect', [50, 100, 150, 200], '#ff9900', null], ['rect', [250, 100, 350, 200], '#ff9900', null]], b: [['oval', [150, 150, 350, 300], '#ff9900', null]] });
    const p = pairTween(...sourcesOf(l));
    expect(p.fills).toHaveLength(2);
    expect(p.fills[0]!.to).toEqual(p.fills[1]!.to);
  });
  it('preenchimento que só existe num lado não gera par; traço que só existe num lado empresta o laço do preenchimento, com espessura 0 e alfa 0', () => {
    const lineRect = layerOf({ a: [['line', [[100, 100], [300, 100]], '#000000', 2]], b: [R(100, 100, 300, 250)] });
    expect(pairTween(...sourcesOf(lineRect)).fills).toEqual([]);
    const appear = layerOf({ a: [['rect', [100, 100, 300, 250], '#cccccc', null]], b: [['rect', [100, 100, 300, 250], '#cccccc', '#000000', 4]] });
    const p = pairTween(...sourcesOf(appear));
    expect(p.strokes).toHaveLength(1);
    expect(p.strokes[0]!.fromStroke.thickness).toBe(0);
    expect(p.strokes[0]!.fromStroke.color).toBe('#00000000');
    expect(p.strokes[0]!.toStroke.thickness).toBe(4);
  });
  it('reta aberta contra o retângulo fechado: a aberta ganha o trecho que volta ao começo e a fechada um de comprimento zero', () => {
    const l = layerOf({ a: [['line', [[100, 100], [300, 100]], '#000000', 2]], b: [R(100, 100, 300, 250)] });
    const p = pairTween(...sourcesOf(l));
    expect(p.strokes[0]!.from).toHaveLength(5);
    expect(segmentLength(p.strokes[0]!.to.at(-1)!)).toBe(0);
  });
});

describe('interpolação', () => {
  it('reta com reta continua reta; reta com curva vira quadrática com o controle da reta no meio', () => {
    const a = lineSeg([0, 0], [100, 0]);
    expect(lerpSegment(a, lineSeg([0, 100], [100, 100]), 0.5).line).toBe(true);
    const mixed = lerpSegment(a, { a: [0, 100], c: [50, 200], b: [100, 100], line: false }, 0.5);
    expect(mixed.line).toBe(false);
    expect(mixed.c).toEqual([50, 100]);
  });
  it('cada canal da cor e o alfa em linha reta, arredondados (#ff0000 → #0000ff4d dá #860079ab no 10)', () => {
    expect(lerpFill({ color: '#ff0000' }, { color: '#0000ff4d' }, 9 / 19).color).toBe('#860079ab');
  });
  it('gradiente: o lado com menos ponteiros repete o último; sólida contra gradiente vira gradiente com a cor dela em todos', () => {
    const two = gradientFill({ kind: 'linear', stops: [{ color: '#ff0000', position: 0 }, { color: '#0000ff', position: 255 }], overflow: 'extend', linearRGB: false, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } });
    const three = gradientFill({ ...two.gradient!, stops: [{ color: '#00ff00', position: 0 }, { color: '#ffffff', position: 128 }, { color: '#000000', position: 255 }] });
    const mid = lerpFill(two, three, 0.5).gradient!;
    expect(mid.stops).toHaveLength(3);
    expect(mid.stops[2]!.position).toBe(255);
    expect(mid.stops[1]!.position).toBe(Math.round((255 + 128) / 2));
    const solid = lerpFill({ color: '#ff0000' }, two, 0.5).gradient!;
    expect(solid.stops.map((s) => s.position)).toEqual([0, 255]);
    expect(lerpFill({ color: '#ff0000' }, two, 0).gradient!.stops.every((s) => s.color === '#ff0000')).toBe(true);
  });
  it('o foco do radial é interpolado como as posições (Math.round), 0 sem chave', () => {
    const base = { kind: 'radial' as const, stops: [{ color: '#ff0000', position: 0 }, { color: '#0000ff', position: 255 }], overflow: 'extend' as const, linearRGB: false, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } };
    const a = gradientFill(base);
    const b = gradientFill({ ...base, focalPoint: 101 });
    expect(lerpFill(a, b, 0.5).gradient!.focalPoint).toBe(51);
    expect(lerpFill(a, b, 0).gradient).not.toHaveProperty('focalPoint');
    expect(lerpFill(b, b, 0.3).gradient!.focalPoint).toBe(101);
  });
  it('a espessura em linha reta e o resto do traço vem da partida', () => {
    const s = lerpStroke({ color: '#000000', thickness: 1, cap: 'square' }, { color: '#00ff00', thickness: 10, cap: 'none' }, 0.5);
    expect(s).toMatchObject({ color: '#008000', thickness: 5.5, cap: 'square' });
  });
});

describe('Shape Tween com hachura', () => {
  const at = (tx: number, a = 1) => ({ a, b: 0, c: 0, d: a, tx, ty: 0 });
  const hatched = (shape: Shape) => shape.edges.flatMap((e) => [e.left, e.right]).flatMap((f) => (f?.hatch ? [f.hatch] : []));
  /** A camada com os dois keyframes pintados com as hachuras dadas. */
  const hatchLayer = (from: ReturnType<typeof hatchFill>, to: ReturnType<typeof hatchFill>): Layer => {
    const base = layerOf({ a: [R(50, 50, 250, 200)], b: [R(60, 60, 260, 210)] });
    const [k0, k1] = base.keyframes;
    return { ...base, keyframes: [{ ...k0!, shape: rectangleShape({ left: 50, top: 50, right: 250, bottom: 200 }, from, null) }, { ...k1!, shape: rectangleShape({ left: 60, top: 60, right: 260, bottom: 210 }, to, null) }, ...base.keyframes.slice(2)] };
  };

  it('a hachura da mesma fonte interpola matriz e cor; outra fica a de partida', () => {
    const a = hatchFill({ source: { preset: 'grid' }, matrix: at(0), color: '#ff0000' });
    const b = hatchFill({ source: { preset: 'grid' }, matrix: at(10, 3), color: '#0000ff' });
    const mid = lerpFill(a, b, 0.5).hatch!;
    expect(mid.source).toEqual({ preset: 'grid' });
    expect(mid.matrix).toEqual({ a: 2, b: 0, c: 0, d: 2, tx: 5, ty: 0 });
    expect(mid.color).toBe('#800080');
    expect(lerpFill(a, b, 0).hatch!.matrix).toEqual(a.hatch!.matrix);
    // O símbolo não tem cor: só a matriz anda.
    const sa = hatchFill({ source: { symbolId: 'sym-1' }, matrix: at(0) });
    const sb = hatchFill({ source: { symbolId: 'sym-1' }, matrix: at(8) });
    const smid = lerpFill(sa, sb, 0.25).hatch!;
    expect(smid.matrix.tx).toBe(2);
    expect(smid).not.toHaveProperty('color');
    // Outra fonte, outro tipo de pintura ou o outro lado sem hachura: a de partida, inteira, sem interpolar.
    const other = hatchFill({ source: { preset: 'dots' }, matrix: at(40), color: '#00ff00' });
    expect(lerpFill(a, other, 0.7)).toBe(a);
    expect(lerpFill(a, sb, 0.7)).toBe(a);
    expect(lerpFill(a, { color: '#00ff00' }, 0.7)).toBe(a);
    expect(lerpFill({ color: '#00ff00' }, a, 0.7)).toEqual({ color: '#00ff00' });
    expect(lerpFill(a, gradientFill({ kind: 'linear', stops: [{ color: '#ff0000', position: 0 }, { color: '#0000ff', position: 255 }], overflow: 'extend', linearRGB: false, matrix: IDENTITY }), 0.5)).toBe(a);
  });

  it('o quadro do meio mostra a hachura interpolada e o F6 leva a matriz à grade', () => {
    const a = hatchFill({ source: { preset: 'brick' }, matrix: at(0), color: '#ff0000' });
    const b = hatchFill({ source: { preset: 'brick' }, matrix: at(10.03, 1), color: '#0000ff' });
    const layer = hatchLayer(a, b);
    const shown = shownFrameAt(layer, 10)!;
    if (!isTweenFrame(shown)) throw new Error('sem tween');
    expect(shown.fills).toHaveLength(1);
    expect(shown.fills[0]!.fill.hatch!.source).toEqual({ preset: 'brick' });
    const t = tweenFraction(layer.keyframes[0]!, 10);
    expect(shown.fills[0]!.fill.hatch!.matrix.tx).toBeCloseTo(10.03 * t, 10);
    // O F6: a matriz cai na grade (tx em twips) e a hachura continua a mesma fonte.
    const planar = hatched(tweenFrameShape(shown));
    expect(planar.length).toBeGreaterThan(0);
    for (const h of planar) {
      expect(h.source).toEqual({ preset: 'brick' });
      expect(Math.round(h.matrix.tx * 20)).toBeCloseTo(h.matrix.tx * 20, 9);
    }
    // Hachuras de fonte diferente: a partida fica até o fim do tween.
    const kept = hatchLayer(a, hatchFill({ source: { preset: 'dots' }, matrix: at(30), color: '#00ff00' }));
    const keptFrame = shownFrameAt(kept, 10)!;
    if (!isTweenFrame(keptFrame)) throw new Error('sem tween');
    expect(keptFrame.fills[0]!.fill.hatch).toEqual(a.hatch);
  });
});

describe('o quadro mostrado e a forma planar do F6', () => {
  const layer = layerOf({ a: [R(50, 50, 250, 200)], b: [['oval', [300, 100, 500, 300], '#ff0000', '#000000', 1]] });
  it('shownFrameAt: o keyframe é o próprio keyframe, o meio é um TweenFrame memorizado, o fim da camada é null', () => {
    expect(shownFrameAt(layer, 0)).toBe(layer.keyframes[0]);
    const shown = shownFrameAt(layer, 9)!;
    expect(isTweenFrame(shown)).toBe(true);
    expect(shownFrameAt(layer, 9)).toBe(shown);
    expect(shownFrameAt(layer, 30)).toBeNull();
  });
  it('tweenFrameShape fica na grade de twips, funde por cor e traço e não muda as fontes', () => {
    const shown = shownFrameAt(layer, 9)!;
    if (!isTweenFrame(shown)) throw new Error('sem tween');
    const before = JSON.stringify(layer.keyframes);
    const shape = tweenFrameShape(shown);
    expect(JSON.stringify(layer.keyframes)).toBe(before);
    for (const e of shape.edges) for (const p of [e.seg.a, e.seg.b]) expect(quantize(p)).toEqual(p);
    expect(shape.edges.filter((e) => e.stroke).length).toBeGreaterThan(8);
    expect(shape.edges.every((e) => e.left !== null || e.right !== null || e.stroke)).toBe(true);
    expect(tweenFrameShape(shown)).toBe(shape);
  });
  it('tweenFrameOf com a fração 0 devolve o desenho de partida (a mesma cor)', () => {
    const frame = tweenFrameOf(pairTween(...sourcesOf(layer)), 0);
    expect(frame.fills).toHaveLength(1);
    expect(frame.fills[0]!.fill.color).toBe('#ff0000');
  });
  it('dois contornos que se sobrepõem: o desenho par-ímpar leva os dois laços de uma cor numa pintura só', () => {
    const l = layerOf({ a: [['rect', [50, 100, 150, 200], '#ff9900', null], ['rect', [250, 100, 350, 200], '#ff9900', null]], b: [['oval', [150, 150, 350, 300], '#ff9900', null]] });
    const shown = shownFrameAt(l, 9)!;
    if (!isTweenFrame(shown)) throw new Error('sem tween');
    expect(shown.fills).toHaveLength(1);
    expect(shown.fills[0]!.loops).toHaveLength(2);
  });
});

describe('estado e keyframe novo no meio do trecho', () => {
  it('tweenState: sem Shape Tween null; com os dois keyframes com fonte "shape"; sem chegada ou com a chegada vazia "broken"', () => {
    const ok = layerOf({ a: [R(50, 50, 150, 150)], b: [R(300, 50, 400, 150)] });
    expect(tweenState(ok, 0)).toBe('shape');
    expect(tweenState(ok, 1)).toBeNull();
    expect(tweenState(layerOf({ a: [R(50, 50, 150, 150)], b: null }), 0)).toBe('broken');
    expect(tweenState(layerOf({ a: [R(50, 50, 150, 150)], b: [] }), 0)).toBe('broken');
    expect(tweenState({ ...ok, keyframes: [{ ...ok.keyframes[0]!, tween: 'none' }, ok.keyframes[1]!] }, 0)).toBeNull();
  });
  it('keyframeContentAt: undefined fora do meio do trecho; no meio de um tween que funciona a forma planar; sem chegada o conteúdo da partida; com chegada vazia nada', () => {
    const ok = layerOf({ a: [R(50, 50, 150, 150)], b: [R(300, 50, 400, 150)] });
    expect(keyframeContentAt(ok, 0)).toBeUndefined();
    expect(keyframeContentAt(ok, 19)).toBeUndefined();
    const mid = keyframeContentAt(ok, 9)!;
    expect(mid.elements).toEqual([]);
    expect(mid.shape.edges.length).toBe(4);
    const noEnd = layerOf({ a: [R(50, 50, 150, 150)], b: null });
    expect(keyframeContentAt(noEnd, 9)!.shape).toBe(noEnd.keyframes[0]!.shape);
    expect(keyframeContentAt(layerOf({ a: [R(50, 50, 150, 150)], b: [] }), 9)!.shape.edges).toEqual([]);
    expect(keyframeAt(ok, 9)).toBe(ok.keyframes[0]);
  });
  it('tweenSources: forma solta e Drawing Object postos; um grupo sozinho não serve', () => {
    const grouped = layerOf({ a: [R(50, 50, 150, 150), ['group']], b: [] }).keyframes[0]!;
    expect(tweenSources(grouped)).toHaveLength(0);
    const both = layerOf({ a: [R(50, 50, 150, 150), ['dobj', ['rect', [200, 50, 300, 150], '#3366cc', null]]], b: [] }).keyframes[0]!;
    expect(tweenSources(both)).toHaveLength(2);
  });
});

describe('hintedCut: a correspondência com shape hints', () => {
  const SQ = ['rect', [100, 100, 300, 300], '#3366cc', null];
  const TRI = ['poly', [[400, 100], [500, 300], [300, 300]], '#3366cc', null];
  const layer = layerOf({ a: [SQ], b: [TRI] });
  const [from, to] = [tweenContours(tweenSources(layer.keyframes[0]!)).fills[0]!, tweenContours(tweenSources(layer.keyframes[1]!)).fills[0]!];
  const H = (s: [number, number], e: [number, number]) => ({ start: s, end: e });
  const len = (segs: readonly { a: readonly [number, number]; b: readonly [number, number] }[]) => segs.length;

  it('sem hint válido devolve null e pairTween é o (hints vazio, fora do contorno, partida ou chegada sozinha fora)', () => {
    expect(hintedCut(from, to, [])).toBeNull();
    expect(hintedCut(from, to, [H([200, 200], [400, 200])])).toBeNull();
    expect(hintedCut(from, to, [H([100, 100], [450, 250])])).toBeNull();
    const [a, b] = sourcesOf(layer);
    expect(pairTween(a, b, [])).toEqual(pairTween(a, b));
    expect(pairTween(a, b, [H([200, 200], [400, 200])])).toEqual(pairTween(a, b));
  });
  it('um hint: os contornos continuam no ponto mais à esquerda e o hint os divide em dois trechos; a posição no começo vale P (trecho vazio)', () => {
    const cut = hintedCut(from, to, [H([300, 100], [400, 100])])!;
    // [0, h] do quadrado (a reta de cima, 200) com [0, h] do triângulo (300,300 até 400,100); o resto contra o resto.
    expect(cut.from[0]).toMatchObject({ a: [100, 100], b: [300, 100] });
    expect(cut.to[0]).toMatchObject({ a: [300, 300], b: [400, 100] });
    expect(cut.from.length).toBe(cut.to.length);
    // hint no próprio começo: o trecho vazio do quadrado vira uma reta de comprimento zero e o do triângulo, uma reta só
    const atStart = hintedCut(from, to, [H([100, 100], [400, 100])])!;
    const last = atStart.from.length - 1;
    expect(atStart.from[last]).toMatchObject({ a: [100, 100], b: [100, 100], line: true });
    expect(atStart.to[last]).toMatchObject({ a: [400, 100], b: [300, 300], line: true });
  });
  it('dois ou mais: começam no hint a; as letras b.. não escolhem o par (só a ordem ao longo do contorno)', () => {
    const ab = hintedCut(from, to, [H([100, 100], [400, 100]), H([300, 300], [300, 300])])!;
    expect(ab.from[0]!.a).toEqual([100, 100]);
    expect(ab.to[0]!.a).toEqual([400, 100]);
    // com 2 hints o contorno de chegada é horário: de (400,100) a (300,300) passa por (500,300)
    expect(ab.to[0]).toMatchObject({ a: [400, 100] });
    expect(len(ab.to)).toBeGreaterThanOrEqual(2);
    const cross = hintedCut(from, to, [H([100, 100], [400, 100]), H([100, 300], [500, 300]), H([300, 300], [300, 300])])!;
    const plain = hintedCut(from, to, [H([100, 100], [400, 100]), H([300, 300], [500, 300]), H([100, 300], [300, 300])])!;
    expect(cross.to.map((s) => [s.a, s.b])).toEqual(plain.to.map((s) => [s.a, s.b]));
  });
  it('a posição a menos de 0,15 px de um vértice vai ao vértice (sem pedaços de 1 twip)', () => {
    const exact = hintedCut(from, to, [H([100, 100], [400, 100]), H([300, 100], [500, 300])])!;
    const near = hintedCut(from, to, [H([100, 100], [400, 100]), H([300, 100.05], [500, 299.95])])!;
    expect(near.from.map((s) => [s.a, s.b])).toEqual(exact.from.map((s) => [s.a, s.b]));
  });
  it('cadeia aberta não conta hints', () => {
    expect(hintedCut({ ...from, closed: false }, to, [H([300, 100], [400, 100])])).toBeNull();
  });
  it('o quadro do meio muda com os hints e o memo é por keyframe (outro keyframe, outro par)', () => {
    const k = layer.keyframes[0]!;
    const hinted: Layer = { ...layer, keyframes: [{ ...k, hints: [H([300, 100], [400, 100])] }, layer.keyframes[1]!] };
    expect(shownFrameAt(hinted, 9)).not.toBe(shownFrameAt(layer, 9));
    expect(shownFrameAt(hinted, 9)).toBe(shownFrameAt(hinted, 9));
  });
});

// Um arquivo real do acervo do usuário (sobrecarga temporária), camadas Aterro (2026-11-26): um trapézio com o traço de 1 px nos três lados de cima
// (o de baixo, sem traço) que vira outro trapézio. As arestas dos quadros do meio são as que o original guardou pelo Convert to Keyframes
// (camada 10, quadros 4 a 6; a camada 5, o mesmo com a base sem traço nos dois lados, dá o mesmo desenho).
describe('traço aberto ao longo do laço de preenchimento (Aula 02 sobrecarga, camadas Aterro)', () => {
  const BROWN = { color: '#a7762e' };
  const BLACK = { color: '#000000', thickness: 1 };
  /** O trapézio de 19,85 a 224,10 com o topo em `top` e a base em `bottom`; `sides`: as arestas com traço (a 3 = a base sem). */
  const trapezoid = (top: number, bottom: number, baseStroked: boolean): Shape => {
    const corner = (a: Point, b: Point, stroked = true) => ({ seg: lineSeg(a, b), left: null, right: BROWN, stroke: stroked ? BLACK : null });
    return {
      edges: [
        corner([19.85, bottom], [41.7, top]),
        corner([41.7, top], [202.25, top]),
        corner([202.25, top], [224.1, bottom]),
        corner([224.1, bottom], [19.85, bottom], baseStroked),
      ],
    };
  };
  /** Os trechos do quadro do meio como pares de pontas ordenados, para comparar sem depender do sentido nem da ordem das arestas. */
  const ends = (s: Shape): string[] => s.edges.map((e) => [e.seg.a, e.seg.b].map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).sort().join('>')).sort();
  // O original, quadros 4, 5 e 6 do trecho 4 a 8 (fração 0,2, 0,4 e 0,6 do topo 71,05 → 73,90 e da base 122,00 → 124,85).
  const REF = [
    [0.2, 71.6, 122.55],
    [0.4, 72.2, 123.15],
    [0.6, 72.75, 123.7],
  ] as const;

  it.each([
    ['aberto (base sem traço) contra fechado', false, true],
    ['aberto contra aberto (nenhum keyframe traça a base)', false, false],
    ['fechado contra aberto', true, false],
  ] as const)('%s: o quadro do meio é o trapézio com as 4 arestas traçadas, como o do original', (_name, startBase, endBase) => {
    const pairing = pairTween([trapezoid(71.05, 122, startBase)], [trapezoid(73.9, 124.85, endBase)]);
    expect(pairing.fills).toHaveLength(1);
    expect(pairing.strokes).toHaveLength(1);
    expect(pairing.strokes[0]!.closed).toBe(true);
    expect(pairing.strokes[0]!.from).toHaveLength(4);
    expect(pairing.strokes[0]!.to).toHaveLength(4);
    for (const [fraction, top, bottom] of REF) {
      const shape = tweenFrameShape(tweenFrameOf(pairing, fraction));
      expect(shape.edges, String(fraction)).toHaveLength(4);
      expect(shape.edges.every((e) => e.stroke && e.stroke.thickness === 1), String(fraction)).toBe(true);
      expect(ends(shape), String(fraction)).toEqual(ends(trapezoid(top, bottom, true)));
    }
  });

  it('uma cadeia aberta que não está num laço de preenchimento continua aberta (só traço)', () => {
    const open = (y: number): Shape => ({ edges: [{ seg: lineSeg([10, y], [60, y]), left: null, right: null, stroke: BLACK }, { seg: lineSeg([60, y], [60, y + 40]), left: null, right: null, stroke: BLACK }] });
    const [stroke] = pairTween([open(10)], [open(30)]).strokes;
    expect(stroke!.closed).toBe(false);
    expect(stroke!.from).toHaveLength(2);
  });
});

describe('pairTween com um contorno minúsculo', () => {
  // Um laço de 250 px contra uma cadeia aberta de 0,16 px (um pedaço de traço que a fusão deixou): o limite de "mesmo ponto" é uma fração do contorno menor e passava de 100 %,
  // nenhum vértice cortava ninguém e os dois lados saíam com números de trechos diferentes (9 contra 2): o quadro do meio lançava TypeError no lerpSegment (get_frame_objects do MCP).
  const stroke = { color: '#000000', thickness: 1 };
  const edge = (a: Point, c: Point, b: Point) => ({ seg: curveSeg(a, c, b), left: null, right: null, stroke });
  const dot: Shape = { edges: [edge([321, 302], [321.03643584251404, 302.0739758014679], [321.05, 302.15])] };
  const oval = ovalShape({ left: 20, top: 200, right: 100, bottom: 260 }, { color: '#00aa00' }, null);
  // A cadeia de seis arestas que travou a semente 1012 do mcp-fuzz: o traço de um caminho aberto que passa duas vezes pelo mesmo ponto.
  const path: Shape = {
    edges: [
      edge([413, 169], [366.2796295285225, 245.24926263093948], [321.05, 302.15]),
      edge([321.05, 302.15], [190.04964921485566, 467.0502491063969], [71.75, 469.4]),
      edge([71.75, 469.4], [29.047440886497498, 470.272714933753], [-12, 449.95]),
      edge([-12, 449.95], [32.624707996845245, 461.4708520323038], [71.75, 469.4]),
      edge([71.75, 469.4], [440.2198014042517, 544.2579500347811], [321.05, 302.15]),
      edge([321.05, 302.15], [321.03643584251404, 302.0739758014679], [321, 302]),
    ],
  };

  it('pairTween: um laço contra uma cadeia de 0,16 px dá o mesmo número de trechos nos dois lados e o quadro do meio não lança', () => {
    for (const [from, to] of [[[oval], [dot]], [[dot], [oval]], [[oval], [path]], [[path], [oval]]] as const) {
      const pairing = pairTween(from, to);
      for (const pair of [...pairing.fills, ...pairing.strokes]) expect(pair.from.length).toBe(pair.to.length);
      expect(pairing.strokes.length).toBeGreaterThan(0);
      for (const f of [0, 0.3, 0.5, 1]) expect(() => tweenFrameOf(pairing, f)).not.toThrow();
    }
  });

  it('pairTween: os pares de sempre seguem como estavam (o corte pelas frações só muda quando os lados descompassam)', () => {
    const rect = rectangleShape({ left: 0, top: 0, right: 100, bottom: 100 }, { color: '#ff0000' }, null);
    expect(pairTween([rect], [rect]).fills.map((p) => [p.from.length, p.to.length])).toEqual([[4, 4]]);
    // Um quadrado contra um oval: o corte pela união dos vértices (4 + 8 → 8 e 8 não, os vértices de um caem entre os do outro).
    const mixed = pairTween([rect], [oval]).fills[0]!;
    expect(mixed.from.length).toBe(mixed.to.length);
    expect(mixed.from.length).toBeGreaterThanOrEqual(8);
    const four = pairTween([oval], [oval]);
    expect(four.fills.map((p) => [p.from.length, p.to.length])).toEqual([[8, 8]]);
  });
});

describe('tweenedShapeAt: a forma do quadro do meio, só para desenhar', () => {
  // Um anel (furo no meio) que se move: o de fora e o buraco, com pontos fora da grade no meio do caminho.
  const ring = (x: number) => [['oval', [x, 100, x + 201, 301], '#20a040', null], ['oval', [x + 50, 150, x + 151, 251], '#ffffff', null], ['hole', [x + 100, 200]]];
  const layer = layerOf({ a: ring(100) as never, b: ring(333) as never });

  it('null fora do meio de um Shape Tween que funciona', () => {
    expect(tweenedShapeAt(layer, 0)).toBeNull();
    expect(tweenedShapeAt(layer, 19)).toBeNull();
    expect(tweenedShapeAt(layer, 50)).toBeNull();
    expect(tweenedShapeAt(layerOf({ a: [R(0, 0, 10, 10)], b: null }), 3)).toBeNull();
    const still: Layer = { ...layer, keyframes: [{ ...layer.keyframes[0]!, tween: 'none' }, layer.keyframes[1]!] };
    expect(tweenedShapeAt(still, 3)).toBeNull();
  });

  it('pontos na grade de twips, o de fora com área positiva e o buraco com negativa', () => {
    const shape = tweenedShapeAt(layer, 7)!;
    for (const e of shape.edges) for (const p of [e.seg.a, e.seg.b]) expect(quantize(p)).toEqual(p);
    const faces = shapeFaces(shape);
    expect(faces).toHaveLength(1);
    const areas = faces[0]!.loops.map((l) => loopArea(l.map((es) => directedSeg(shape, es))));
    expect(areas).toHaveLength(2);
    expect(areas[0]).toBeGreaterThan(0);
    expect(areas[1]).toBeLessThan(0);
  });

  it('um Fill por cor, com a marca par-ímpar, que atravessa transformShape e recolorShape; a forma do F6 não tem a marca', () => {
    const shape = tweenedShapeAt(layer, 7)!;
    const fills = new Set(shape.edges.map((e) => e.right).filter((f) => f !== null));
    expect(fills.size).toBe(1);
    expect([...fills][0]!.evenOdd).toBe(true);
    expect(fillLoops(transformShape(shape, { a: 2, b: 0, c: 0, d: 2, tx: 5, ty: 5 }))[0]!.fill.evenOdd).toBe(true);
    expect(fillLoops(recolorShape(shape, () => '#0000ff'))[0]!.fill.evenOdd).toBe(true);
    const planarShape = keyframeContentAt(layer, 7)!.shape;
    expect(fillLoops(planarShape).every((f) => f.fill.evenOdd === undefined)).toBe(true);
    expect(fillRuleOf(fills.values().next().value!)).toBe('evenodd');
    expect(fillRuleOf({ color: '#ff0000' })).toBe('nonzero');
  });

  it('o mesmo objeto por quadro', () => {
    expect(tweenedShapeAt(layer, 7)).toBe(tweenedShapeAt(layer, 7));
    expect(tweenedShapeAt(layer, 8)).not.toBe(tweenedShapeAt(layer, 7));
  });
});
