import { describe, expect, it } from 'vitest';
import type { IconNode } from './iconGrid';
import { ICON_FACE_GRADIENT, ICON_LIGHT_FROM, iconVolumeProblems, volumeFor } from './iconVolume';

const el = (tag: string, attrs: Record<string, string | number> = {}, ...children: IconNode[]): IconNode => ({ tag, attrs, children });
const svg = (w: number, h: number, ...children: IconNode[]): IconNode =>
  el('svg', { viewBox: `0 0 ${w} ${h}`, width: w, height: h, fill: 'none', stroke: 'currentColor', strokeWidth: 1, strokeLinecap: 'square', shapeRendering: 'crispEdges' }, ...children);

const BODY = (): IconNode => el('rect', { x: 2.5, y: 2.5, width: 8, height: 8 });
const LINE = (): IconNode => el('path', { d: 'M4.5 12.5 L9.5 12.5' });
const DOT = (): IconNode => el('rect', { x: 5, y: 5, width: 2, height: 2 });
const LIGHT = (): IconNode => el('rect', { x: 4, y: 4, width: 2, height: 1 });

/** O que shaded monta, à mão: as sombras do plano e uma parte com corpo, linha, sólido e realce. */
function shaded(w: number, h: number, opts: { hue?: string; light?: IconNode; noShadow?: boolean } = {}): IconNode {
  const plan = volumeFor(w, h);
  const shadow = (layer: string, dx: number, dy: number): IconNode => {
    const token = layer === 'shadow' ? 'var(--icon-shadow)' : 'var(--icon-shadow-soft)';
    return el('g', { 'data-volume': layer, transform: `translate(${dx} ${dy})`, fill: token, stroke: token },
      el('g', {}, BODY()), el('g', { stroke: 'none' }, DOT()), el('g', { fill: 'none' }, LINE()));
  };
  const part = el('g', { 'data-part': 0, ...(opts.hue ? { 'data-hue': opts.hue } : {}) },
    ...(plan.face ? [el('g', { 'data-volume': 'face', fill: 'url(#icon-face)', stroke: 'none' }, BODY())] : []),
    ...(plan.face ? [el('g', { 'data-volume': 'light', fill: 'var(--icon-highlight)', stroke: 'none' }, opts.light ?? LIGHT())] : []),
    el('g', { 'data-volume': 'contour', fill: 'none' }, BODY(), LINE()),
    el('g', { 'data-volume': 'solid', fill: 'currentColor', stroke: 'none' }, DOT()),
  );
  return svg(w, h, ...(opts.noShadow ? [] : plan.shadows.map((s) => shadow(s.layer, s.dx, s.dy))), part);
}

const details = (icon: IconNode): string[] => iconVolumeProblems(icon).map((p) => `${p.at}: ${p.detail}`);

describe('volumeFor', () => {
  it('volumeFor: dois passos de sombra a partir de 12 px, um de 8 a 11 e nenhum abaixo', () => {
    expect(volumeFor(16, 16)).toEqual({ face: true, shadows: [{ dx: 1, dy: 2, layer: 'shadow-soft' }, { dx: 1, dy: 1, layer: 'shadow' }] });
    expect(volumeFor(12, 12).shadows).toHaveLength(2);
    expect(volumeFor(22, 12).shadows).toHaveLength(2);
    // O lado menor decide.
    expect(volumeFor(14, 11)).toEqual({ face: true, shadows: [{ dx: 1, dy: 1, layer: 'shadow' }] });
    expect(volumeFor(10, 10).shadows).toEqual([{ dx: 1, dy: 1, layer: 'shadow' }]);
    expect(volumeFor(10, 8).face).toBe(true);
    expect(volumeFor(9, 11).shadows).toHaveLength(1);
    expect(volumeFor(7, 16)).toEqual({ face: false, shadows: [] });
    expect(volumeFor(4, 4)).toEqual({ face: false, shadows: [] });
  });

  it('a luz vem de cima e da esquerda: o degradê vai do canto da luz ao oposto e a sombra cai para o outro lado', () => {
    expect(ICON_LIGHT_FROM).toEqual([-1, -1]);
    expect(ICON_FACE_GRADIENT).toEqual({ x1: 0, y1: 0, x2: 1, y2: 1 });
    for (const step of volumeFor(16, 16).shadows) {
      expect(Math.sign(step.dx)).toBe(-Math.sign(ICON_LIGHT_FROM[0]));
      expect(Math.sign(step.dy)).toBe(-Math.sign(ICON_LIGHT_FROM[1]));
      expect(step.dy).toBeGreaterThanOrEqual(step.dx);
    }
  });
});

describe('iconVolumeProblems', () => {
  it('o ícone sem nenhum data-volume não tem o que conferir', () => {
    expect(iconVolumeProblems(svg(16, 16, el('rect', { x: 2.5, y: 2.5, width: 8, height: 8 })))).toEqual([]);
  });

  it('o que shaded monta passa nos três tamanhos e nos pequenos sem volume', () => {
    expect(iconVolumeProblems(shaded(16, 16, { hue: 'blue' }))).toEqual([]);
    expect(iconVolumeProblems(shaded(12, 12))).toEqual([]);
    expect(iconVolumeProblems(shaded(10, 11))).toEqual([]);
  });

  it('sombra fora dos passos, face com outra geometria, realce fora do corpo e camada fora de ordem são apontados', () => {
    // Um passo a mais, ou a menos.
    const plan = shaded(16, 16);
    expect(details({ ...plan, children: [plan.children[1]!, plan.children[2]!] })[0]).toBe('svg: 1 camada(s) de sombra num ícone de 16 x 16 px, esperadas 2');
    const dup = shaded(16, 16);
    expect(details({ ...dup, children: [dup.children[0]!, dup.children[0]!, dup.children[1]!, dup.children[2]!] })[0]).toContain('3 camada(s) de sombra');
    // Sombra com o deslocamento errado ou na tinta errada.
    const moved = shaded(16, 16);
    const wrongMove: IconNode = { ...moved.children[1]!, attrs: { ...moved.children[1]!.attrs, transform: 'translate(2 2)' } };
    expect(details({ ...moved, children: [moved.children[0]!, wrongMove, moved.children[2]!] })).toEqual(['svg > g[1]: translate translate(2 2): o passo shadow pede translate(1 1)']);
    const wrongInk: IconNode = { ...moved.children[0]!, attrs: { ...moved.children[0]!.attrs, fill: 'var(--icon-shadow)' } };
    expect(details({ ...moved, children: [wrongInk, moved.children[1]!, moved.children[2]!] })).toEqual(['svg > g[0]: fill var(--icon-shadow): a camada shadow-soft pinta com var(--icon-shadow-soft)']);
    // Os dois passos trocados de lugar.
    expect(iconVolumeProblems({ ...moved, children: [moved.children[1]!, moved.children[0]!, moved.children[2]!] }).length).toBeGreaterThanOrEqual(2);
    // A sombra de outra silhueta.
    const other: IconNode = { ...moved.children[0]!, children: [el('g', {}, el('rect', { x: 3.5, y: 2.5, width: 8, height: 8 })), ...moved.children[0]!.children.slice(1)] };
    expect(details({ ...moved, children: [other, moved.children[1]!, moved.children[2]!] })).toEqual(['svg > g[0]: a sombra não é a silhueta das partes (corpos, depois sólidos, depois linhas)']);

    // A face com outra geometria que o contorno.
    const face = shaded(16, 16);
    const part = face.children[2]!;
    const badFace: IconNode = { ...part.children[0]!, children: [el('rect', { x: 3.5, y: 2.5, width: 8, height: 8 })] };
    expect(details({ ...face, children: [face.children[0]!, face.children[1]!, { ...part, children: [badFace, ...part.children.slice(1)] }] }))
      .toEqual(expect.arrayContaining(['svg > g[2] > g[0]: a geometria da face (ou do liso) não é o começo da geometria do contorno']));

    // O realce em cima do contorno (a caixa encolhida 1 px: o corpo vai de 2,5 a 10,5, então o realce fica entre 3,5 e 9,5).
    expect(details(shaded(16, 16, { light: el('rect', { x: 3, y: 4, width: 2, height: 1 }) }))[0]).toContain('realce fora do corpo');
    expect(details(shaded(16, 16, { light: el('rect', { x: 8, y: 4, width: 3, height: 1 }) }))[0]).toContain('realce fora do corpo');
    expect(iconVolumeProblems(shaded(16, 16, { light: el('rect', { x: 4, y: 4, width: 5, height: 5 }) }))).toEqual([]);

    // Camada fora da ordem: o contorno antes da face, o realce depois do contorno.
    const order = shaded(16, 16);
    const p = order.children[2]!;
    const swapped: IconNode = { ...p, children: [p.children[2]!, p.children[0]!, p.children[1]!, p.children[3]!] };
    const found = details({ ...order, children: [order.children[0]!, order.children[1]!, swapped] });
    expect(found.some((d) => d.includes('fora da ordem'))).toBe(true);
    // Realce sem face.
    const noFace: IconNode = { ...p, children: [p.children[1]!, p.children[2]!, p.children[3]!] };
    expect(details({ ...order, children: [order.children[0]!, order.children[1]!, noFace] })[0]).toBe('svg > g[2] > g[0]: realce sem face nem liso embaixo');
  });

  it('parte com tinta própria, matiz desconhecido e volume em ícone pequeno são apontados', () => {
    // Elemento com fill próprio dentro de uma camada.
    const own = shaded(16, 16);
    const part = own.children[2]!;
    const contour: IconNode = { ...part.children[2]!, children: [el('rect', { x: 2.5, y: 2.5, width: 8, height: 8, stroke: 'var(--icon-red)' }), part.children[2]!.children[1]!] };
    const found = details({ ...own, children: [own.children[0]!, own.children[1]!, { ...part, children: [part.children[0]!, part.children[1]!, contour, part.children[3]!] }] });
    expect(found).toContain('svg > g[2] > g[2] > rect[0]: stroke próprio no elemento: a tinta vem da camada');
    expect(found.some((d) => d.includes('a geometria'))).toBe(false);
    // Matiz fora da lista.
    expect(details(shaded(16, 16, { hue: 'magenta' }))).toEqual(['svg > g[2]: data-hue magenta: fora de purple, red, orange, yellow, green, cyan, blue, violet, brown']);
    // Ícone de 6 x 6 com sombra, face e realce.
    const small = shaded(6, 6, { noShadow: true });
    expect(iconVolumeProblems(small)).toEqual([]);
    const tooMuch = shaded(16, 16);
    const asSmall: IconNode = { ...tooMuch, attrs: { ...tooMuch.attrs, viewBox: '0 0 6 6', width: 6, height: 6 } };
    const smallFound = details(asSmall);
    expect(smallFound).toContain('svg: ícone de 6 x 6 px pequeno demais para face e realce: só contorno e sólidos');
    expect(smallFound).toContain('svg: 2 camada(s) de sombra num ícone de 6 x 6 px, esperadas 0');
  });

  it('o ícone liso (flat) não leva sombra, e o liso certo passa', () => {
    const flatPart = el('g', { 'data-part': 0, 'data-hue': 'violet' },
      el('g', { 'data-volume': 'flat', fill: 'var(--icon-flat)', stroke: 'none' }, BODY()),
      el('g', { 'data-volume': 'light', fill: 'var(--icon-highlight)', stroke: 'none' }, LIGHT()),
      el('g', { 'data-volume': 'contour', fill: 'none' }, BODY()),
    );
    expect(iconVolumeProblems(svg(16, 16, flatPart))).toEqual([]);
    const shadow = el('g', { 'data-volume': 'shadow', transform: 'translate(1 1)', fill: 'var(--icon-shadow)', stroke: 'var(--icon-shadow)' }, el('g', {}, BODY()));
    expect(details(svg(16, 16, shadow, flatPart))[0]).toBe('svg: ícone liso (flat) com 1 camada(s) de sombra: não leva sombra');
  });

  it('a parte só de sólidos deixa a camada do liso vazia e passa sem contorno; o liso com corpo e sem contorno é apontado', () => {
    const emptyFlat = el('g', { 'data-volume': 'flat', fill: 'var(--icon-flat)', stroke: 'none' });
    const solid = el('g', { 'data-volume': 'solid', fill: 'currentColor', stroke: 'none' }, DOT());
    expect(iconVolumeProblems(svg(16, 16, el('g', { 'data-part': 0, 'data-hue': 'violet' }, emptyFlat, solid)))).toEqual([]);
    const body = el('g', { 'data-volume': 'flat', fill: 'var(--icon-flat)', stroke: 'none' }, BODY());
    expect(details(svg(16, 16, el('g', { 'data-part': 0 }, body, solid)))).toEqual(['svg > g[0] > g[0]: face sem contorno por cima']);
  });

  it('filho solto da raiz e camada desconhecida dentro de uma parte são apontados', () => {
    const icon = shaded(16, 16);
    expect(details({ ...icon, children: [...icon.children, el('rect', { x: 1, y: 1, width: 2, height: 2 })] })).toEqual(['svg > rect[3]: filho da raiz que não é sombra (data-volume) nem parte (data-part)']);
    const part = icon.children[2]!;
    const odd = details({ ...icon, children: [icon.children[0]!, icon.children[1]!, { ...part, children: [...part.children, el('g', { 'data-volume': 'glow' })] }] });
    expect(odd).toEqual(['svg > g[2] > g[4]: camada glow dentro de uma parte: só face, flat, light, contour e solid']);
  });

  it('não muda o desenho recebido', () => {
    const icon = shaded(16, 16, { hue: 'blue' });
    const before = JSON.stringify(icon);
    iconVolumeProblems(icon);
    expect(JSON.stringify(icon)).toBe(before);
  });
});
